import {
  createAudioPlayer,
  clearPreloadedSource,
  clearAllPreloadedSources,
  getPreloadedSources,
  preload as preloadAudio,
  setAudioModeAsync,
  type AudioPlayer,
  type AudioSource,
  type AudioStatus,
} from 'expo-audio';
import { DEFAULT_AUDIO_RATE, type CaptionedSpeech } from '@talkito/contracts';

import {
  audioStatusFromNative,
  clampAudioPosition,
  normalizePlaybackRate,
  shouldPlayCosmeticAudio,
  type PlaybackRate,
} from './audio-state';
import {
  stopAllSegmentedSpeech,
  type SegmentedAudioAdapter,
  type SpeechPriorityLease,
} from './SegmentedSpeechPlayer';
import { tracePlayback } from './playback-diagnostics';
import type { LocalSpeechPlaylist } from './LocalSpeechPlaylist';
import { speechGenerationCoordinator } from './speech-generation';

export type AudioCoordinatorState = {
  status: 'idle' | 'loading' | 'playing' | 'buffering' | 'paused' | 'ended' | 'error';
  currentTime: number;
  duration: number;
  rate: PlaybackRate;
  ownerId?: string;
  error?: string;
  playbackId?: number;
  sentenceIndex?: number;
};

const initialState: AudioCoordinatorState = { status: 'idle', currentTime: 0, duration: 0, rate: DEFAULT_AUDIO_RATE };
const MAX_NATIVE_PRELOADS = 2;

class AudioCoordinator {
  private player: AudioPlayer | null = null;
  private playlist: LocalSpeechPlaylist | null = null;
  private subscription: { remove(): void } | null = null;
  private listeners = new Set<(state: AudioCoordinatorState) => void>();
  private ownerListeners = new Map<string, Set<(state: AudioCoordinatorState) => void>>();
  private state = initialState;
  private playbackGeneration = 0;
  private callbackGeneration = 0;
  private lifecycle = Promise.resolve();
  private recognitionActive = false;
  private reservationVersion = 0;
  private speechReservation: SpeechPriorityLease | null = null;
  private preparedQueues = new Map<string, { key: string; queue: LocalSpeechPlaylist }>();
  private nativePreloads = new Map<string, AudioSource>();

  subscribe(listener: (state: AudioCoordinatorState) => void) {
    this.listeners.add(listener);
    listener(this.state);
    return () => { this.listeners.delete(listener); };
  }

  subscribeForOwner(ownerId: string, listener: (state: AudioCoordinatorState) => void) {
    const listeners = this.ownerListeners.get(ownerId) ?? new Set();
    listeners.add(listener);
    this.ownerListeners.set(ownerId, listeners);
    listener(this.state.ownerId === ownerId ? this.state : initialState);
    return () => {
      listeners.delete(listener);
      if (!listeners.size) this.ownerListeners.delete(ownerId);
    };
  }

  private emit(next: AudioCoordinatorState) {
    const previousOwnerId = this.state.ownerId;
    this.state = next;
    this.listeners.forEach((listener) => listener(next));
    if (previousOwnerId && previousOwnerId !== next.ownerId) {
      this.ownerListeners.get(previousOwnerId)?.forEach((listener) => listener(initialState));
    }
    if (next.ownerId) this.ownerListeners.get(next.ownerId)?.forEach((listener) => listener(next));
  }

  async play(
    source: AudioSource,
    rate: number,
    headers?: Record<string, string>,
    ownerId = 'global',
    signal?: AbortSignal,
    startTime = 0,
    playbackId?: number,
    speechLease?: SpeechPriorityLease,
    queuePart?: { part: CaptionedSpeech; sentenceIndex: number },
  ) {
    const reservation = speechLease ?? this.reserveSpeech(ownerId);
    const generation = ++this.playbackGeneration;
    return this.serialize(() => this.startPlayback({
      source, rate, headers, ownerId, signal, startTime, playbackId, generation, cosmetic: false,
      speechLease: reservation, queuePart,
    })).finally(() => {
      if (!speechLease) reservation();
    });
  }

  async playCosmetic(source: AudioSource, ownerId = 'gamification') {
    if (!this.canPlayCosmetic()) return false;
    const generation = ++this.playbackGeneration;
    return this.serialize(() => this.startPlayback({
      source, rate: 1, ownerId, generation, cosmetic: true, startTime: 0,
    }));
  }

  reserveSpeech(ownerId: string) {
    const version = ++this.reservationVersion;
    const lease = Object.assign(
      () => {
        if (this.speechReservation === lease) this.speechReservation = null;
      },
      { ownerId, version, permitted: !this.recognitionActive },
    );
    this.speechReservation = lease;
    this.playbackGeneration += 1;
    return lease;
  }

  pause(ownerId?: string) {
    if (ownerId && this.state.ownerId !== ownerId) return;
    this.playlist?.pause();
    this.player?.pause();
  }

  resume(ownerId?: string) {
    if (ownerId && this.state.ownerId !== ownerId) return;
    // A resumed message has a new priority lease, but reuses its native player.
    this.callbackGeneration = this.playbackGeneration;
    this.playlist?.resume();
    this.player?.play();
  }

  toggle(ownerId?: string) {
    if (ownerId && this.state.ownerId !== ownerId) return;
    if (this.state.status === 'playing' || this.state.status === 'buffering' || this.state.status === 'loading') this.pause(ownerId);
    else if (this.state.status === 'ended') void this.replay(ownerId);
    else this.resume(ownerId);
  }

  async replay(ownerId?: string) {
    if (!this.player || (ownerId && this.state.ownerId !== ownerId)) return;
    await this.player.seekTo(0);
    this.player.play();
  }

  async seekTo(position: number, ownerId?: string) {
    if (ownerId && this.state.ownerId !== ownerId) return;
    const seconds = clampAudioPosition(position, this.state.duration);
    if (this.playlist) await this.playlist.seekTo(seconds);
    else await this.player?.seekTo(seconds);
  }

  async seekBy(deltaSeconds: number, ownerId?: string) {
    await this.seekTo(this.state.currentTime + deltaSeconds, ownerId);
  }

  setRate(rate: number, ownerId?: string) {
    if (ownerId && this.state.ownerId !== ownerId) return;
    const normalizedRate = normalizePlaybackRate(rate);
    this.playlist?.setRate(normalizedRate);
    this.player?.setPlaybackRate(normalizedRate, 'medium');
    if (!ownerId || this.state.ownerId === ownerId) this.emit({ ...this.state, rate: normalizedRate });
  }

  async stop(ownerId?: string) {
    if (ownerId && this.state.ownerId !== ownerId) return;
    const generation = ++this.playbackGeneration;
    await this.serialize(async () => {
      if (generation !== this.playbackGeneration) return;
      await this.releasePlayer();
      this.emit(initialState);
    });
  }

  async prepareForRecognition() {
    this.recognitionActive = true;
    speechGenerationCoordinator.invalidate();
    this.invalidateSpeechReservation();
    await stopAllSegmentedSpeech();
    await this.stop();
    await this.serialize(() => setAudioModeAsync({
      allowsRecording: true,
      playsInSilentMode: true,
      shouldPlayInBackground: false,
      interruptionMode: 'doNotMix',
    }));
  }

  async finishRecognition() {
    this.recognitionActive = false;
    await this.serialize(() => setAudioModeAsync({
      allowsRecording: false,
      playsInSilentMode: true,
      shouldPlayInBackground: false,
      interruptionMode: 'doNotMix',
    }));
  }

  clearPreloads() {
    return this.serialize(async () => {
      const prepared = [...this.preparedQueues.values()];
      this.preparedQueues.clear();
      await Promise.all(prepared.map(({ queue }) => queue.dispose()));
      this.nativePreloads.clear();
      await clearAllPreloadedSources();
    });
  }

  preloadSpeech(part: CaptionedSpeech, ownerId: string, signal: AbortSignal, headers?: Record<string, string>) {
    return this.serialize(async () => {
      if (signal.aborted) return false;
      const implementation = await import('./LocalSpeechPlaylist').catch(() => null);
      if (!implementation || signal.aborted) return false;
      const key = JSON.stringify({ url: part.audioUrl, headers });
      if (this.preparedQueues.get(ownerId)?.key === key) return true;
      await this.clearPreloadInternal(ownerId);
      while (this.preparedQueues.size >= MAX_NATIVE_PRELOADS) {
        const oldest = this.preparedQueues.keys().next().value;
        if (!oldest) break;
        await this.clearPreloadInternal(oldest);
      }
      const queue = new implementation.LocalSpeechPlaylist(() => undefined);
      const cancel = () => { void queue.dispose().catch(() => undefined); };
      signal.addEventListener('abort', cancel, { once: true });
      try {
        await queue.prepare(part, 0, headers);
        if (signal.aborted) { await queue.dispose(); return false; }
        this.preparedQueues.set(ownerId, { key, queue });
        return true;
      } catch { await queue.dispose(); return false; }
      finally { signal.removeEventListener('abort', cancel); }
    });
  }

  preload(source: AudioSource, ownerId: string, signal: AbortSignal) {
    return this.serialize(async () => {
      if (signal.aborted) return;
      const existing = this.nativePreloads.get(ownerId);
      if (existing && JSON.stringify(existing) === JSON.stringify(source)) return;
      await this.clearPreloadInternal(ownerId);
      while (this.nativePreloads.size >= MAX_NATIVE_PRELOADS) {
        const oldestOwner = this.nativePreloads.keys().next().value;
        if (typeof oldestOwner !== 'string') break;
        await this.clearPreloadInternal(oldestOwner);
      }
      await preloadAudio(source, { preferredForwardBufferDuration: 10 });
      if (signal.aborted) {
        await clearPreloadedSource(source);
        return;
      }
      this.nativePreloads.set(ownerId, source);
      await this.capRetainedNativePreloads();
    });
  }

  clearPreload(ownerId: string) {
    return this.serialize(() => this.clearPreloadInternal(ownerId));
  }

  /** Posição síncrona do owner ativo, para relógio visual sem esperar evento nativo. */
  currentTimeForOwner(ownerId?: string): number | null {
    if (!ownerId || this.state.ownerId !== ownerId) return null;
    if (this.playlist) return this.playlist.currentTime;
    return this.player?.currentTime ?? null;
  }

  private handleStatus(status: AudioStatus, ownerId: string, playbackId?: number) {
    this.emit({
      status: audioStatusFromNative(status),
      currentTime: status.currentTime,
      duration: status.duration,
      rate: normalizePlaybackRate(status.playbackRate),
      ownerId,
      playbackId,
      ...(status.error ? { error: status.error } : {}),
    });
  }

  private async startPlayback(input: {
    source: AudioSource;
    rate: number;
    headers?: Record<string, string>;
    ownerId: string;
    signal?: AbortSignal;
    startTime: number;
    playbackId?: number;
    generation: number;
    cosmetic: boolean;
    speechLease?: SpeechPriorityLease;
    queuePart?: { part: CaptionedSpeech; sentenceIndex: number };
  }): Promise<boolean> {
    if (!this.canStart(input)) return false;
    await this.releasePlayer();
    if (!this.canStart(input)) return false;
    await setAudioModeAsync({
      allowsRecording: false,
      playsInSilentMode: true,
      shouldPlayInBackground: false,
      interruptionMode: 'doNotMix',
    });
    if (!this.canStart(input)) return false;
    const normalizedRate = normalizePlaybackRate(input.rate);
    this.emit({ ...initialState, status: 'loading', rate: normalizedRate, ownerId: input.ownerId, playbackId: input.playbackId });
    try {
      if (input.queuePart) {
        const implementation = await import('./LocalSpeechPlaylist').catch(() => null);
        if (!implementation) return this.startPlayback({ ...input, queuePart: undefined });
        const { LocalSpeechPlaylist } = implementation;
        if (!this.canStart(input)) return false;
        const prepared = this.preparedQueues.get(input.ownerId);
        const reusable = input.queuePart.sentenceIndex === 0 && prepared?.key === JSON.stringify({ url: input.queuePart.part.audioUrl, headers: input.headers });
        const queue = reusable ? prepared.queue : new LocalSpeechPlaylist(() => undefined);
        if (reusable) this.preparedQueues.delete(input.ownerId);
        queue.setListener((status) => {
          if (queue !== this.playlist || this.recognitionActive) return;
          this.emit({ status: status.error ? 'error' : audioStatusFromNative(status), currentTime: status.currentTime, duration: status.duration, rate: normalizePlaybackRate(status.playbackRate), ownerId: input.ownerId, playbackId: input.playbackId, sentenceIndex: status.sentenceIndex, ...(status.error ? { error: status.error.message ?? 'Falha na fila de áudio.' } : {}) });
        });
        this.playlist = queue;
        const cancel = () => { void queue.dispose().catch(() => undefined); };
        input.signal?.addEventListener('abort', cancel, { once: true });
        try {
          await queue.start(input.queuePart.part, input.queuePart.sentenceIndex, normalizedRate, input.startTime, input.headers);
          if (!this.canStart(input)) { await this.releasePlayer(); return false; }
          return true;
        } catch (error) {
          tracePlayback('queue-error', { message: errorMessage(error) });
          tracePlayback('queue-fallback');
          // Older development clients and unavailable temporary storage use the
          // regular authenticated player. Cancellation must never start fallback.
          await this.releasePlayer();
          if (!this.canStart(input)) return false;
        } finally { input.signal?.removeEventListener('abort', cancel); }
      }
      const resolvedSource = typeof input.source === 'string' ? { uri: input.source, headers: input.headers } : input.source;
      const player = createAudioPlayer(resolvedSource, {
        updateInterval: 50,
        keepAudioSessionActive: true,
      });
      if (!this.canStart(input)) { player.release(); return false; }
      this.player = player;
      this.callbackGeneration = input.generation;
      this.subscription = player.addListener('playbackStatusUpdate', (status: AudioStatus) => {
        if (this.callbackGeneration !== this.playbackGeneration || player !== this.player) return;
        this.handleStatus(status, input.ownerId, input.playbackId);
      });
      player.setPlaybackRate(normalizedRate, 'medium');
      if (input.startTime > 0) await player.seekTo(input.startTime);
      if (!this.canStart(input) || player !== this.player) {
        await this.releasePlayer();
        return false;
      }
      await this.clearPreloadInternal(input.ownerId);
      player.play();
      return true;
    } catch (error) {
      if (input.generation === this.playbackGeneration) {
        await this.releasePlayer();
        this.emit({ ...initialState, status: 'error', rate: normalizedRate, ownerId: input.ownerId, playbackId: input.playbackId, error: errorMessage(error) });
      }
      throw error;
    }
  }

  private canStart(input: { generation: number; ownerId: string; signal?: AbortSignal; cosmetic: boolean; speechLease?: SpeechPriorityLease }) {
    if (input.signal?.aborted || input.generation !== this.playbackGeneration || this.recognitionActive) return false;
    if (input.cosmetic) {
      if (this.speechReservation) return false;
      if (this.state.ownerId === input.ownerId && this.state.status === 'loading') return true;
      return this.canPlayCosmetic();
    }
    return input.speechLease?.permitted === true
      && input.speechLease.ownerId === input.ownerId
      && this.speechReservation === input.speechLease;
  }

  private canPlayCosmetic() {
    return !this.speechReservation
      && shouldPlayCosmeticAudio({ recognitionActive: this.recognitionActive, status: this.state.status, ownerId: this.state.ownerId });
  }

  private invalidateSpeechReservation() {
    this.reservationVersion += 1;
    this.speechReservation = null;
    this.playbackGeneration += 1;
  }

  private async clearPreloadInternal(ownerId: string) {
    const prepared = this.preparedQueues.get(ownerId);
    this.preparedQueues.delete(ownerId);
    await prepared?.queue.dispose();
    const source = this.nativePreloads.get(ownerId);
    if (!source) return;
    this.nativePreloads.delete(ownerId);
    await clearPreloadedSource(source);
  }

  private async capRetainedNativePreloads() {
    const retained = [...new Set(await getPreloadedSources())];
    if (retained.length <= MAX_NATIVE_PRELOADS) return;
    const trackedUris = new Set(
      [...this.nativePreloads.values()].map(sourceUri).filter((uri): uri is string => Boolean(uri)),
    );
    const evictionOrder = [
      ...retained.filter((uri) => !trackedUris.has(uri)),
      ...retained.filter((uri) => trackedUris.has(uri)),
    ];
    let retainedCount = retained.length;
    for (const uri of evictionOrder) {
      if (retainedCount <= MAX_NATIVE_PRELOADS) break;
      await clearPreloadedSource(uri);
      retainedCount -= 1;
      for (const [ownerId, source] of this.nativePreloads) {
        if (sourceUri(source) === uri) this.nativePreloads.delete(ownerId);
      }
    }
  }

  async enqueue(part: CaptionedSpeech, sentenceIndex: number, ownerId: string, playbackId: number, headers?: Record<string, string>) {
    if (this.state.ownerId !== ownerId || this.state.playbackId !== playbackId || !this.playlist) return false;
    const queue = this.playlist;
    try { await queue.enqueue(part, sentenceIndex, headers); } catch { tracePlayback('queue-append-failed', { sentenceIndex }); return false; }
    return queue === this.playlist;
  }

  private async releasePlayer() {
    const queue = this.playlist;
    this.playlist = null;
    this.subscription?.remove();
    this.subscription = null;
    const player = this.player;
    this.player = null;
    player?.pause();
    player?.release();
    await queue?.dispose();
  }

  private serialize<T>(operation: () => Promise<T> | T): Promise<T> {
    const result = this.lifecycle.then(operation, operation);
    this.lifecycle = result.then(() => undefined, () => undefined);
    return result;
  }
}

export const audioCoordinator = new AudioCoordinator();

export function createSegmentedAudioAdapter(getHeaders?: () => Promise<Record<string, string> | undefined>): SegmentedAudioAdapter {
  // Activate only in the native comparison build until physical playback is measured.
  const nativeQueue = process.env.EXPO_PUBLIC_NATIVE_VOICE_QUEUE !== '0';
  return {
    async preload(part, options) {
      const headers = await getHeaders?.();
      if (options.signal.aborted) return;
      if (nativeQueue && await audioCoordinator.preloadSpeech(part, options.ownerId, options.signal, headers)) return;
      if (!options.signal.aborted) await audioCoordinator.preload({ uri: part.audioUrl, headers }, options.ownerId, options.signal);
    },
    clearPreload: (ownerId) => audioCoordinator.clearPreload(ownerId),
    reserveSpeech: (ownerId) => audioCoordinator.reserveSpeech(ownerId),
    currentTime: (ownerId: string) => audioCoordinator.currentTimeForOwner(ownerId),
    async play(part: CaptionedSpeech, options) {
      const headers = await getHeaders?.();
      if (options.signal.aborted) return false;
      return audioCoordinator.play(
        part.audioUrl,
        options.rate,
        headers,
        options.ownerId,
        options.signal,
        options.startTime,
        options.playbackId,
        options.speechLease,
        nativeQueue ? { part, sentenceIndex: options.sentenceIndex } : undefined,
      );
    },
    ...(nativeQueue ? { enqueue: async (part: CaptionedSpeech, options: { ownerId: string; playbackId: number; sentenceIndex: number; signal: AbortSignal }) => {
      const headers = await getHeaders?.();
      if (options.signal.aborted) return false;
      return audioCoordinator.enqueue(part, options.sentenceIndex, options.ownerId, options.playbackId, headers);
    } } : {}),
    pause: (ownerId) => audioCoordinator.pause(ownerId),
    resume: (ownerId) => audioCoordinator.resume(ownerId),
    stop: (ownerId) => audioCoordinator.stop(ownerId),
    seekTo: (position, ownerId) => audioCoordinator.seekTo(position, ownerId),
    setRate: (rate, ownerId) => audioCoordinator.setRate(rate, ownerId),
    subscribeForOwner: (ownerId, listener) => audioCoordinator.subscribeForOwner(ownerId, listener),
  };
}

export function clearNativeAudioPreloads() { return audioCoordinator.clearPreloads(); }

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : 'Falha desconhecida no áudio.';
}

function sourceUri(source: AudioSource) {
  if (typeof source === 'string') return source;
  return typeof source === 'object' && source && 'uri' in source && typeof source.uri === 'string' ? source.uri : null;
}
