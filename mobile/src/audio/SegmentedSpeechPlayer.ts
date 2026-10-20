import { DEFAULT_AUDIO_RATE, splitIntoSentences, type AudioRate, type CaptionedSpeech, type WordTimestamp } from '@talkito/contracts';

import { tracePlayback } from './playback-diagnostics';
import { createPlaybackMetrics, type FirstPlayingMetric } from './playback-metrics';

export type SpeechPlaybackStatus = 'idle' | 'loading' | 'playing' | 'buffering' | 'paused' | 'ended' | 'error';
export type SpeechPlaybackState = {
  status: SpeechPlaybackStatus;
  sentenceIndex: number;
  currentTime: number;
  duration: number;
  rate: AudioRate;
  words: WordTimestamp[];
  error?: string;
};

export type SegmentedAdapterState = {
  status: SpeechPlaybackStatus;
  currentTime: number;
  duration: number;
  rate: AudioRate;
  ownerId?: string;
  playbackId?: number;
  sentenceIndex?: number;
  error?: string;
};

export type SpeechPriorityLease = (() => void) & {
  readonly ownerId: string;
  readonly version: number;
  readonly permitted: boolean;
};

export type SegmentedAudioAdapter = {
  preload?(part: CaptionedSpeech, options: { ownerId: string; signal: AbortSignal }): Promise<void>;
  clearPreload?(ownerId: string): Promise<void>;
  reserveSpeech?(ownerId: string): SpeechPriorityLease;
  /** Leitura síncrona da posição atual do owner, quando o player nativo expõe. */
  currentTime?(ownerId: string): number | null;
  enqueue?(part: CaptionedSpeech, options: { ownerId: string; playbackId: number; sentenceIndex: number; signal: AbortSignal }): Promise<boolean>;
  play(part: CaptionedSpeech, options: { sentenceIndex: number; rate: AudioRate; ownerId: string; playbackId: number; startTime: number; signal: AbortSignal; speechLease?: SpeechPriorityLease }): Promise<boolean | void>;
  pause(ownerId?: string): void;
  resume(ownerId?: string): void;
  stop(ownerId?: string): Promise<void>;
  seekTo(position: number, ownerId?: string): Promise<void>;
  setRate(rate: AudioRate, ownerId?: string): void;
  subscribeForOwner(ownerId: string, listener: (state: SegmentedAdapterState) => void): () => void;
};

type Options = {
  text: string;
  languageCode: string;
  ownerId: string;
  request: (text: string, signal: AbortSignal) => Promise<CaptionedSpeech>;
  adapter: SegmentedAudioAdapter;
  initialRate?: AudioRate;
  onFirstPlaying?: (metric: FirstPlayingMetric) => void;
};

const players = new Set<SegmentedSpeechPlayer>();
let claimedPlayer: SegmentedSpeechPlayer | null = null;
const activeListeners = new Set<() => void>();
/** Cadência do relógio visual projetado entre eventos nativos (ms). */
export const SPEECH_CLOCK_TICK_MS = 100;
export function subscribeActiveSpeech(listener: () => void) { activeListeners.add(listener); return () => { activeListeners.delete(listener); }; }
export function getActiveSpeechPlayer() { return claimedPlayer; }
export function getActiveSpeechSnapshot() { return claimedPlayer?.getSnapshot() ?? null; }
function notifyActiveSpeech() { activeListeners.forEach((listener) => listener()); }


export function pauseActiveSegmentedSpeech() {
  if (claimedPlayer && ['playing', 'loading', 'buffering'].includes(claimedPlayer.getSnapshot().status)) claimedPlayer.pause();
}

export class SegmentedSpeechPlayer {
  readonly sentences: string[];
  private state: SpeechPlaybackState;
  private listeners = new Set<(state: SpeechPlaybackState) => void>();
  private parts = new Map<number, Promise<CaptionedSpeech>>();
  private resolvedParts = new Map<number, CaptionedSpeech>();
  private controllers = new Map<number, AbortController>();
  private generation = 0;
  private preloadGeneration = 0;
  private disposed = false;
  private mounted = false;
  private autoPlayConsumed = false;
  private sourceReady = false;
  private handlingEnded = false;
  private playbackSequence = 0;
  private activePlaybackId: number | null = null;
  private callbacksAllowed = false;
  private releasePriority: SpeechPriorityLease | null = null;
  private unsubscribeAdapter: (() => void) | null = null;
  private metrics = createPlaybackMetrics();
  private clockTicker: ReturnType<typeof setInterval> | null = null;
  private clockAnchor: { time: number; at: number } | null = null;

  constructor(private readonly options: Options) {
    this.sentences = splitIntoSentences(options.text);
    this.state = {
      status: 'idle', sentenceIndex: 0, currentTime: 0, duration: 0,
      rate: options.initialRate ?? DEFAULT_AUDIO_RATE, words: [],
    };
  }

  getSnapshot() { return this.state; }
  getOwnerId() { return this.options.ownerId; }

  mount() {
    if (this.disposed || this.mounted) return;
    this.mounted = true;
    this.unsubscribeAdapter = this.options.adapter.subscribeForOwner(
      this.options.ownerId,
      (state) => this.handleAdapterState(state),
    );
    players.add(this);
  }

  subscribe(listener: (state: SpeechPlaybackState) => void) {
    this.listeners.add(listener);
    listener(this.state);
    this.syncClockTicker();
    return () => { this.listeners.delete(listener); };
  }

  async playAutomaticallyOnce() {
    if (this.autoPlayConsumed) return;
    this.autoPlayConsumed = true;
    if (this.state.status === 'idle' && (!claimedPlayer || claimedPlayer === this)) await this.toggle();
  }

  async preload() {
    if (this.disposed || !this.sentences.length) return;
    const preloadGeneration = ++this.preloadGeneration;
    try {
      const part = await this.load(0);
      if (this.disposed || preloadGeneration !== this.preloadGeneration) return;
      const controller = new AbortController();
      this.controllers.set(-2, controller);
      await this.options.adapter.preload?.(part, { ownerId: this.options.ownerId, signal: controller.signal });
      if (this.controllers.get(-2) === controller) this.controllers.delete(-2);
      return !controller.signal.aborted && preloadGeneration === this.preloadGeneration;
    } catch { return false; /* Speculative failures remain retryable. */ }
  }

  async cancelPreload() {
    this.preloadGeneration += 1;
    if (this.state.status === 'idle') {
      const requestController = this.controllers.get(0);
      requestController?.abort();
      if (requestController) {
        this.controllers.delete(0);
        this.parts.delete(0);
      }
    }
    const controller = this.controllers.get(-2);
    controller?.abort();
    if (controller) this.controllers.delete(-2);
    await this.options.adapter.clearPreload?.(this.options.ownerId);
  }

  async toggle() {
    tracePlayback('toggle', { status: this.state.status, sentence: this.state.sentenceIndex });
    if (this.disposed || !this.sentences.length) return;
    this.mount();
    if (['loading', 'playing', 'buffering'].includes(this.state.status)) { this.pause(); return; }
    this.claim();
    if (this.state.status === 'paused' && this.sourceReady) {
      this.reserveSpeechPriority();
      this.callbacksAllowed = true;
      this.metrics.begin(this.options.ownerId, this.state.sentenceIndex);
      this.handlingEnded = false;
      this.options.adapter.resume(this.options.ownerId);
      this.emit({ status: 'playing' });
      this.prefetchNext(this.state.sentenceIndex);
      return;
    }
    const index = this.state.status === 'ended' ? 0 : this.state.sentenceIndex;
    await this.playAt(index, this.state.status === 'paused' ? this.state.currentTime : 0, true);
  }

  pause() {
    tracePlayback('pause-request', { status: this.state.status, sentence: this.state.sentenceIndex });
    if (this.disposed || !['loading', 'playing', 'buffering'].includes(this.state.status)) return;
    this.callbacksAllowed = false;
    this.invalidatePending();
    this.handlingEnded = false;
    this.options.adapter.pause(this.options.ownerId);
    this.metrics.cancel();
    this.releaseSpeechPriority();
    this.emit({ status: 'paused' });
  }

  async seek(sentenceIndex: number, seconds = 0) {
    if (this.disposed || !this.sentences.length) return;
    const index = Math.min(Math.max(Math.floor(sentenceIndex), 0), this.sentences.length - 1);
    const sameSentence = index === this.state.sentenceIndex;
    const knownWords = this.resolvedParts.get(index)?.words ?? [];
    this.callbacksAllowed = false;
    this.options.adapter.pause(this.options.ownerId);
    this.invalidatePending();
    this.sourceReady = false;
    this.activePlaybackId = null;
    this.releaseSpeechPriority();
    // Palavras já resolvidas mantêm o destaque por palavra durante o re-setup;
    // a duração só é mantida quando o track é o mesmo da frase atual.
    this.emit({ sentenceIndex: index, currentTime: Math.max(0, seconds), duration: sameSentence ? this.state.duration : 0, words: knownWords, status: 'paused', error: undefined });
    this.claim();
    await this.playAt(index, Math.max(0, seconds), true);
  }

  setRate(rate: AudioRate) {
    if (this.disposed) return;
    this.emit({ rate });
    this.options.adapter.setRate(rate, this.options.ownerId);
  }

  async stop() {
    if (this.disposed) return;
    this.callbacksAllowed = false;
    this.activePlaybackId = null;
    this.invalidatePending();
    this.sourceReady = false;
    this.metrics.cancel();
    this.releaseSpeechPriority();
    if (this.clockTicker !== null) { clearInterval(this.clockTicker); this.clockTicker = null; }
    this.clockAnchor = null;
    if (claimedPlayer === this) { claimedPlayer = null; notifyActiveSpeech(); }
    await this.options.adapter.stop(this.options.ownerId);
    await this.cancelPreload();
    this.emit({ status: 'idle', sentenceIndex: 0, currentTime: 0, duration: 0, words: [], error: undefined });
  }

  async dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.callbacksAllowed = false;
    this.activePlaybackId = null;
    this.invalidatePending();
    this.metrics.cancel();
    this.releaseSpeechPriority();
    if (this.clockTicker !== null) { clearInterval(this.clockTicker); this.clockTicker = null; }
    this.clockAnchor = null;
    if (claimedPlayer === this) { claimedPlayer = null; notifyActiveSpeech(); }
    if (this.mounted) players.delete(this);
    this.unsubscribeAdapter?.();
    this.unsubscribeAdapter = null;
    this.mounted = false;
    await this.options.adapter.stop(this.options.ownerId);
    await this.cancelPreload();
    this.listeners.clear();
  }

  private async playAt(index: number, startTime: number, userInitiated: boolean) {
    if (this.disposed || index < 0 || index >= this.sentences.length) return;
    if (userInitiated) this.claim();
    const generation = ++this.generation;
    this.sourceReady = false;
    this.metrics.begin(this.options.ownerId, index);
    const knownWords = this.resolvedParts.get(index)?.words ?? [];
    this.emit({ status: 'loading', sentenceIndex: index, currentTime: startTime, duration: 0, words: knownWords, error: undefined });
    try {
      // Start every remaining synthesis NOW, in parallel with the current part:
      // waiting for the current part first serialized cold starts (each phrase
      // only began synthesizing after the previous one resolved).
      for (let next = index + 1; next < this.sentences.length; next++) void this.load(next).catch(() => undefined);
      const part = await this.load(index);
      if (!this.isCurrent(generation)) return;
      const controller = new AbortController();
      this.controllers.set(-1, controller);
      const playbackId = ++this.playbackSequence;
      this.activePlaybackId = playbackId;
      this.callbacksAllowed = true;
      this.emit({ words: part.words });
      const started = await this.options.adapter.play(part, {
        sentenceIndex: index,
        rate: this.state.rate,
        ownerId: this.options.ownerId,
        playbackId,
        startTime,
        signal: controller.signal,
        speechLease: this.releasePriority ?? undefined,
      });
      if (!this.isCurrent(generation)) return;
      if (started === false) {
        this.callbacksAllowed = false;
        this.activePlaybackId = null;
        this.sourceReady = false;
        this.metrics.cancel();
        this.releaseSpeechPriority();
        this.emit({ status: 'paused' });
        return;
      }
      this.sourceReady = true;
      this.handlingEnded = false;
      this.prefetchNext(index);
    } catch (error) {
      if (this.isCurrent(generation)) {
        this.callbacksAllowed = false;
        this.activePlaybackId = null;
        this.sourceReady = false;
        this.parts.delete(index);
        this.releaseSpeechPriority();
        this.emit({ status: 'error', error: errorMessage(error) });
      }
    } finally {
      this.controllers.delete(-1);
    }
  }

  private load(index: number) {
    const existing = this.parts.get(index);
    if (existing) return existing;
    const controller = new AbortController();
    this.controllers.set(index, controller);
    const task = this.options.request(this.sentences[index], controller.signal).then((part) => { if (!controller.signal.aborted) this.resolvedParts.set(index, part); return part; }).catch((error) => {
      if (this.parts.get(index) === task) this.parts.delete(index);
      throw error;
    }).finally(() => {
      if (this.controllers.get(index) === controller) this.controllers.delete(index);
    });
    this.parts.set(index, task);
    return task;
  }

  private prefetchNext(index: number) {
    const next = index + 1;
    if (next >= this.sentences.length || this.disposed) return;
    const generation = this.generation;
    // At most two upcoming synthesis requests; append in sentence order.
    const following = next + 1 < this.sentences.length ? this.load(next + 1).catch(() => null) : Promise.resolve(null);
    void this.load(next).then(async (part) => {
      if (!this.isCurrent(generation) || this.state.sentenceIndex !== index) return;
      const controller = new AbortController();
      this.controllers.set(-2, controller);
      if (this.options.adapter.enqueue && this.activePlaybackId !== null) {
        await this.options.adapter.enqueue(part, { ownerId: this.options.ownerId, playbackId: this.activePlaybackId, sentenceIndex: next, signal: controller.signal });
        const second = await following;
        if (second && !controller.signal.aborted && this.isCurrent(generation) && this.state.sentenceIndex === index) await this.options.adapter.enqueue(second, { ownerId: this.options.ownerId, playbackId: this.activePlaybackId, sentenceIndex: next + 1, signal: controller.signal });
      } else await this.options.adapter.preload?.(part, { ownerId: this.options.ownerId, signal: controller.signal });
      if (this.controllers.get(-2) === controller) this.controllers.delete(-2);
    }).catch(() => undefined);
  }

  private handleAdapterState(adapterState: SegmentedAdapterState) {
    if (
      this.disposed
      || claimedPlayer !== this
      || !this.callbacksAllowed
      || adapterState.ownerId !== this.options.ownerId
      || adapterState.playbackId !== this.activePlaybackId
    ) return;
    if (adapterState.sentenceIndex !== undefined && adapterState.sentenceIndex !== this.state.sentenceIndex) {
      const index = adapterState.sentenceIndex;
      const part = this.resolvedParts.get(index);
      if (!part) return;
      this.handlingEnded = false;
      this.emit({ sentenceIndex: index, words: part.words, currentTime: adapterState.currentTime });
      this.prefetchNext(index);
    }
    if (adapterState.status === 'ended') {
      // Native preparation/track changes can emit paused before ended.
      // User pause, stop and ownership changes already disable callbacks above.
      if (this.handlingEnded) return;
      this.handlingEnded = true;
      if (this.state.sentenceIndex + 1 >= this.sentences.length) {
        this.sourceReady = false;
        this.callbacksAllowed = false;
        this.activePlaybackId = null;
        this.releaseSpeechPriority();
        if (claimedPlayer === this) { claimedPlayer = null; notifyActiveSpeech(); }
        this.emit({ status: 'ended', currentTime: adapterState.currentTime, duration: adapterState.duration });
        return;
      }
      const next = this.state.sentenceIndex + 1;
      this.callbacksAllowed = false;
      this.activePlaybackId = null;
      this.emit({ status: 'buffering', currentTime: adapterState.currentTime, duration: adapterState.duration });
      void this.playAt(next, 0, false);
      return;
    }
    if (adapterState.status === 'idle' && this.state.status === 'loading') return;
    // A transient native paused event must not latch the entire message off.
    if (adapterState.status === 'playing') {
      const metric = this.metrics.markFirstPlaying();
      if (metric) this.options.onFirstPlaying?.(metric);
    }
    this.emit({
      status: adapterState.status,
      currentTime: adapterState.currentTime,
      duration: adapterState.duration,
      rate: adapterState.rate,
      ...(adapterState.error ? { error: adapterState.error } : {}),
    });
  }

  private claim() {
    this.mount();
    if (claimedPlayer && claimedPlayer !== this) claimedPlayer.loseOwnership();
    claimedPlayer = this;
    this.reserveSpeechPriority();
  }

  private loseOwnership() {
    this.callbacksAllowed = false;
    this.activePlaybackId = null;
    this.invalidatePending();
    this.sourceReady = false;
    this.metrics.cancel();
    this.releaseSpeechPriority();
    this.options.adapter.pause(this.options.ownerId);
    this.emit({ status: 'paused' });
  }

  private reserveSpeechPriority() {
    if (!this.releasePriority) this.releasePriority = this.options.adapter.reserveSpeech?.(this.options.ownerId) ?? null;
  }

  private releaseSpeechPriority() {
    this.releasePriority?.();
    this.releasePriority = null;
  }

  private invalidatePending() {
    this.generation += 1;
    for (const [key, controller] of this.controllers) {
      controller.abort();
      if (key >= 0) this.parts.delete(key);
    }
    this.controllers.clear();
  }

  private isCurrent(generation: number) { return !this.disposed && generation === this.generation && claimedPlayer === this; }

  /** Mantém um relógio visual contínuo enquanto toca (eventos nativos chegam a cada 50ms). */
  private syncClockTicker() {
    const shouldRun = !this.disposed && this.state.status === 'playing';
    if (shouldRun && this.clockTicker === null) {
      this.clockTicker = setInterval(() => this.tickClock(), SPEECH_CLOCK_TICK_MS);
    } else if (!shouldRun && this.clockTicker !== null) {
      clearInterval(this.clockTicker);
      this.clockTicker = null;
    }
  }

  private tickClock() {
    if (this.disposed || this.state.status !== 'playing') return;
    const polled = this.options.adapter.currentTime?.(this.options.ownerId);
    if (polled != null && Number.isFinite(polled)) {
      if (Math.abs(polled - this.state.currentTime) >= 0.01) this.emit({ currentTime: polled });
      return;
    }
    const anchor = this.clockAnchor;
    if (!anchor) return;
    const projected = anchor.time + ((Date.now() - anchor.at) / 1000) * this.state.rate;
    const ceiling = Number.isFinite(this.state.duration) && this.state.duration > 0 ? this.state.duration : projected;
    const next = Math.min(projected, ceiling);
    if (Math.abs(next - this.state.currentTime) >= 0.01) this.emit({ currentTime: next });
  }

  private emit(patch: Partial<SpeechPlaybackState>) {
    if (this.disposed) return;
    if ((patch.status && patch.status !== this.state.status) || (patch.sentenceIndex !== undefined && patch.sentenceIndex !== this.state.sentenceIndex)) tracePlayback('message-state', { from: this.state.status, to: patch.status ?? this.state.status, sentence: patch.sentenceIndex ?? this.state.sentenceIndex });
    this.state = { ...this.state, ...patch };
    if (patch.currentTime !== undefined && this.state.status === 'playing') this.clockAnchor = { time: this.state.currentTime, at: Date.now() };
    this.listeners.forEach((listener) => listener(this.state));
    if (claimedPlayer === this) notifyActiveSpeech();
    this.syncClockTicker();
  }
}

export async function stopAllSegmentedSpeech() {
  await Promise.all([...players].map((player) => player.stop()));
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : 'Não foi possível reproduzir o áudio.';
}
