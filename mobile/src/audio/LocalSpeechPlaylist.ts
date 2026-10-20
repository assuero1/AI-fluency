import { createAudioPlaylist, type AudioPlaylist, type AudioPlaylistStatus } from 'expo-audio';
import { tracePlayback } from './playback-diagnostics';
import * as FileSystem from 'expo-file-system/legacy';
import type { CaptionedSpeech } from '@talkito/contracts';

// Expo 57's Android playlist drops AudioSource.headers. Only authenticated,
// bounded temporary files may enter this queue; never put bearer tokens in URLs.
const MAX_FILE_BYTES = 8 * 1024 * 1024;
const MAX_SESSION_BYTES = 32 * 1024 * 1024;
let nextSession = 0;
const processStartedAt = Date.now();
let orphanCleanup: Promise<void> | undefined;
function cleanupPreviousProcessFiles() {
  if (!orphanCleanup) orphanCleanup = (async () => {
    if (!FileSystem.cacheDirectory) return;
    const names = await FileSystem.readDirectoryAsync(FileSystem.cacheDirectory);
    const stale = names.filter((name) => {
      const match = /^talkito-voice-(\d+)-\d+-\d+\.(audio|mp3|wav|m4a|aac|flac|ogg|opus)$/.exec(name);
      return match && Number(match[1]) < processStartedAt;
    });
    await Promise.all(stale.map((name) => FileSystem.deleteAsync(`${FileSystem.cacheDirectory}${name}`, { idempotent: true })));
  })().catch((error) => { orphanCleanup = undefined; throw error; });
  return orphanCleanup;
}
export type LocalPlaylistStatus = AudioPlaylistStatus & { sentenceIndex: number; error?: { message?: string } };

export class LocalSpeechPlaylist {
  private playlist: AudioPlaylist | null = null;
  private subscription: { remove(): void } | null = null;
  private controller = new AbortController();
  private files = new Set<string>();
  private indices: number[] = [];
  private bytes = 0;
  private playRequested = false;
  private lastPlayingIndex = -1;
  private lastStatusKey = '';
  private disposal: Promise<void> | null = null;
  private appendChain: Promise<void> = Promise.resolve();
  private pending = new Map<number, Promise<string>>();
  private readonly prefix = `${FileSystem.cacheDirectory}talkito-voice-${Date.now()}-${++nextSession}-`;

  constructor(private onStatus: (status: LocalPlaylistStatus) => void) {}

  setListener(listener: (status: LocalPlaylistStatus) => void) { this.onStatus = listener; }

  get currentTime(): number | null { return this.playlist?.currentTime ?? null; }

  async prepare(part: CaptionedSpeech, sentenceIndex: number, headers?: Record<string, string>) {
    if (!FileSystem.cacheDirectory) throw new Error('Armazenamento temporário indisponível.');
    if (this.controller.signal.aborted) throw new Error('Reprodução cancelada.');
    const cached = this.pending.get(sentenceIndex);
    if (cached) return cached;
    const job = this.download(part.audioUrl, sentenceIndex, headers).catch((error) => {
      this.pending.delete(sentenceIndex);
      throw error;
    });
    this.pending.set(sentenceIndex, job);
    return job;
  }

  async start(part: CaptionedSpeech, index: number, rate: number, seconds: number, headers?: Record<string, string>) {
    const uri = await this.prepare(part, index, headers);
    this.assertActive();
    const playlist = createAudioPlaylist({ sources: [{ uri }], updateInterval: 50, loop: 'none' });
    this.playlist = playlist;
    this.indices = [index];
    this.subscription = playlist.addListener('playlistStatusUpdate', (status) => {
      if (this.controller.signal.aborted || playlist !== this.playlist) return;
      if (status.playing) this.lastPlayingIndex = status.currentIndex;
      // Some clients expose a stopped tail through periodic status only. Never
      // seek ahead while sound is playing, buffering, or after an explicit pause.
      const stoppedAtTail = this.playRequested && !status.playing && status.isLoaded
        && !status.isBuffering && this.lastPlayingIndex === status.currentIndex
        && status.currentIndex === this.indices.length - 1 && status.duration > 0
        && status.currentTime >= status.duration - 0.005;
      const didJustFinish = status.didJustFinish || stoppedAtTail;
      const sentenceIndex = this.indices[status.currentIndex] ?? index;
      const key = `${sentenceIndex}:${status.playing}:${status.isBuffering}:${didJustFinish}`;
      if (key !== this.lastStatusKey) {
        this.lastStatusKey = key;
        tracePlayback('native-queue', { sentenceIndex, playing: status.playing, loaded: status.isLoaded, buffering: status.isBuffering, time: status.currentTime, duration: status.duration, ended: didJustFinish });
      }
      this.onStatus({ ...status, didJustFinish, sentenceIndex });
    });
    playlist.playbackRate = rate;
    if (seconds > 0) await playlist.seekTo(seconds);
    this.assertActive();
    this.playRequested = true;
    tracePlayback('queue-start', { index });
    playlist.play();
  }

  enqueue(part: CaptionedSpeech, index: number, headers?: Record<string, string>) {
    const append = this.appendChain.then(async () => {
      if (this.indices.includes(index)) return;
      const uri = await this.prepare(part, index, headers);
      this.assertActive();
      if (!this.playlist || this.indices.includes(index)) return;
      this.indices.push(index);
      try { this.playlist.add({ uri }); tracePlayback('queue-append', { index, count: this.indices.length }); }
      catch (error) { this.indices.pop(); throw error; }
    });
    this.appendChain = append.catch(() => undefined);
    return append;
  }

  pause() { this.playRequested = false; tracePlayback('queue-pause'); this.playlist?.pause(); }
  resume() { this.playRequested = true; tracePlayback('queue-resume'); this.playlist?.play(); }
  setRate(rate: number) { if (this.playlist) this.playlist.playbackRate = rate; }
  async seekTo(seconds: number) { await this.playlist?.seekTo(seconds); }

  dispose() {
    if (!this.disposal) this.disposal = this.disposeInternal();
    return this.disposal;
  }

  private async disposeInternal() {
    this.playRequested = false;
    this.controller.abort();
    this.subscription?.remove();
    this.subscription = null;
    this.playlist?.pause();
    this.playlist?.destroy();
    this.playlist = null;
    await Promise.allSettled(this.pending.values());
    await Promise.all([...this.files].map((uri) => FileSystem.deleteAsync(uri, { idempotent: true })));
    this.files.clear();
    this.pending.clear();
  }

  private assertActive() {
    if (this.controller.signal.aborted) throw new Error('Reprodução cancelada.');
  }

  private async download(url: string, index: number, headers?: Record<string, string>) {
    await cleanupPreviousProcessFiles();
    this.assertActive();
    let uri = `${this.prefix}${index}.audio`;
    this.files.add(uri);
    let oversized = false;
    const task = FileSystem.createDownloadResumable(url, uri, { headers }, (progress) => {
      if (progress.totalBytesWritten > MAX_FILE_BYTES || progress.totalBytesExpectedToWrite > MAX_FILE_BYTES) {
        oversized = true;
        void task.cancelAsync().catch(() => undefined);
      }
    });
    const cancel = () => { void task.cancelAsync().catch(() => undefined); };
    this.controller.signal.addEventListener('abort', cancel, { once: true });
    try {
      const response = await task.downloadAsync();
      tracePlayback('voice-download', { status: response?.status, index });
      this.assertActive();
      if (oversized || !response || response.status < 200 || response.status >= 300) throw new Error('Não foi possível preparar a voz.');
      const info = await FileSystem.getInfoAsync(uri);
      if (!info.exists || info.isDirectory || info.size > MAX_FILE_BYTES || this.bytes + info.size > MAX_SESSION_BYTES) throw new Error('Limite temporário de áudio atingido.');
      const contentType = Object.entries(response.headers ?? {}).find(([name]) => name.toLowerCase() === 'content-type')?.[1]?.split(';')[0].trim().toLowerCase();
      const extensions: Record<string, string> = {
        'audio/mpeg': 'mp3', 'audio/mp3': 'mp3',
        'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/wave': 'wav',
        'audio/mp4': 'm4a', 'audio/x-m4a': 'm4a', 'audio/aac': 'aac',
        'audio/flac': 'flac', 'audio/ogg': 'ogg', 'audio/opus': 'opus',
      };
      const extension = contentType && extensions[contentType];
      if (!extension) throw new Error('Formato de áudio não reconhecido.');
      const playableUri = `${this.prefix}${index}.${extension}`;
      // AVFoundation cannot load the same MP3 bytes under an unknown .audio extension.
      await FileSystem.moveAsync({ from: uri, to: playableUri });
      this.files.delete(uri);
      uri = playableUri;
      this.files.add(uri);
      this.bytes += info.size;
      return uri;
    } catch (error) {
      await FileSystem.deleteAsync(uri, { idempotent: true });
      this.files.delete(uri);
      throw error;
    } finally {
      this.controller.signal.removeEventListener('abort', cancel);
    }
  }
}
