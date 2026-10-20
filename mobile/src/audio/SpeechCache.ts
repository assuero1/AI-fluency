import type { CaptionedSpeech } from '@talkito/contracts';

export type SpeechCacheScope = { userId: string; profileId: string };
export type SpeechCacheKey = {
  scope: SpeechCacheScope;
  languageCode: string;
  voice: string;
  format: string;
  text: string;
};

type Entry<T> = {
  scope: SpeechCacheScope;
  languageCode: string;
  voice: string;
  format: string;
  normalizedText: string;
  controller: AbortController;
  task: Promise<T>;
  waiterCount: number;
  settled: boolean;
};

export function normalizeSpeechText(text: string) {
  return text.normalize('NFC').replace(/\s+/g, ' ').trim();
}

export class SpeechCache<T> {
  private readonly entries = new Map<string, Entry<T>>();
  private readonly maxEntries: number;

  constructor(options: { maxEntries?: number } = {}) {
    this.maxEntries = Math.max(1, Math.floor(options.maxEntries ?? 40));
  }

  get size() { return this.entries.size; }

  getOrCreate(key: SpeechCacheKey, load: (signal: AbortSignal) => Promise<T>, waiterSignal?: AbortSignal) {
    if (waiterSignal?.aborted) return Promise.reject(cancellationError());
    const normalizedText = normalizeSpeechText(key.text);
    const storageKey = serializeKey(key, normalizedText);
    const existing = this.entries.get(storageKey);
    if (existing?.normalizedText === normalizedText) {
      this.entries.delete(storageKey);
      this.entries.set(storageKey, existing);
      return this.waitForEntry(storageKey, existing, waiterSignal);
    }
    const controller = new AbortController();
    let resolveTask!: (value: T) => void;
    let rejectTask!: (error: unknown) => void;
    const task = new Promise<T>((resolve, reject) => {
      resolveTask = resolve;
      rejectTask = reject;
    });
    const entry: Entry<T> = {
      scope: key.scope,
      languageCode: normalizeConfig(key.languageCode),
      voice: normalizeConfig(key.voice),
      format: normalizeConfig(key.format),
      normalizedText,
      controller,
      task,
      waiterCount: 0,
      settled: false,
    };
    void task.catch(() => undefined);
    this.entries.set(storageKey, entry);
    const waiter = this.waitForEntry(storageKey, entry, waiterSignal);
    let loaded: Promise<T>;
    try {
      loaded = load(controller.signal);
    } catch (error) {
      loaded = Promise.reject(error);
    }
    void Promise.resolve(loaded).then(
      (value) => {
        entry.settled = true;
        resolveTask(value);
      },
      (error) => {
        entry.settled = true;
        if (this.entries.get(storageKey) === entry) this.entries.delete(storageKey);
        rejectTask(error);
      },
    );
    this.trim();
    return waiter;
  }

  invalidateScope(scope: { userId: string; profileId?: string }) {
    for (const [key, entry] of this.entries) {
      if (entry.scope.userId === scope.userId && (!scope.profileId || entry.scope.profileId === scope.profileId)) {
        entry.controller.abort();
        this.entries.delete(key);
      }
    }
  }

  invalidateConfiguration(configuration: { voice: string; format: string; languageCode?: string }) {
    const voice = normalizeConfig(configuration.voice);
    const format = normalizeConfig(configuration.format);
    const language = configuration.languageCode ? normalizeConfig(configuration.languageCode) : null;
    for (const [key, entry] of this.entries) {
      if (entry.voice !== voice || entry.format !== format || (language && entry.languageCode !== language)) {
        entry.controller.abort();
        this.entries.delete(key);
      }
    }
  }

  clear() {
    for (const entry of this.entries.values()) entry.controller.abort();
    this.entries.clear();
  }

  /** Safe diagnostics: stable hashes and config only, never text or credentials. */
  debugKeys() { return [...this.entries.keys()]; }

  private trim() {
    while (this.entries.size > this.maxEntries) {
      const oldest = this.entries.keys().next().value;
      if (typeof oldest !== 'string') break;
      const entry = this.entries.get(oldest);
      this.entries.delete(oldest);
      if (entry && !entry.settled) entry.controller.abort();
    }
  }

  private waitForEntry(storageKey: string, entry: Entry<T>, signal?: AbortSignal) {
    entry.waiterCount += 1;
    let active = true;
    let rejectWaiter!: (error: unknown) => void;
    const release = () => {
      if (!active) return;
      active = false;
      signal?.removeEventListener('abort', abort);
      entry.waiterCount = Math.max(0, entry.waiterCount - 1);
      if (!entry.settled && entry.waiterCount === 0) {
        if (this.entries.get(storageKey) === entry) this.entries.delete(storageKey);
        entry.controller.abort();
      }
    };
    const abort = () => {
      release();
      rejectWaiter(cancellationError());
    };
    return new Promise<T>((resolve, reject) => {
      rejectWaiter = reject;
      signal?.addEventListener('abort', abort, { once: true });
      void entry.task.then(
        (value) => { if (active) { release(); resolve(value); } },
        (error) => { if (active) { release(); reject(error); } },
      );
    });
  }
}

export const mobileSpeechCache = new SpeechCache<CaptionedSpeech>({ maxEntries: 40 });

function normalizeConfig(value: string) { return value.trim().toLocaleLowerCase(); }

function cancellationError() { return new Error('A solicitação foi cancelada.'); }

function serializeKey(key: SpeechCacheKey, normalizedText: string) {
  const digest = hashText(normalizedText);
  return [
    encodeURIComponent(key.scope.userId),
    encodeURIComponent(key.scope.profileId),
    encodeURIComponent(normalizeConfig(key.languageCode)),
    encodeURIComponent(normalizeConfig(key.voice)),
    encodeURIComponent(normalizeConfig(key.format)),
    `${normalizedText.length}:${digest}`,
  ].join('|');
}

function hashText(value: string) {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}
