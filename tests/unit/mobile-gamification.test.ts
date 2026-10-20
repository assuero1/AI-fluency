import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  chartPoints,
  comboAfterAnswer,
  enabledFeedbackChannels,
  initialComboState,
  normalizeFeedbackPreferences,
} from "@talkito/contracts";
import {
  clearPendingAchievements,
  consumePendingAchievements,
  createScopedAchievementConsumer,
  createAchievementToastDeliveryController,
  readPendingAchievements,
  storePendingAchievements,
  takePendingAchievements,
} from '../../mobile/src/features/gamification/achievements';

describe("mobile gamification contracts", () => {
  afterEach(() => { vi.useRealTimers(); });
  it('waits for the system motion preference in celebration, toast and streak modal', () => {
    for (const path of [
      '../../mobile/src/components/SessionCelebration.tsx',
      '../../mobile/src/features/gamification/AchievementToast.tsx',
      '../../mobile/src/features/gamification/StreakMilestoneModal.tsx',
    ]) {
      const source = readFileSync(new URL(path, import.meta.url), 'utf8');
      expect(source).toContain('useReducedMotionPreference');
      expect(source).toContain('reducedMotion === null');
    }
  });
  it("enables sound and haptics by default and preserves explicit opt-outs", () => {
    expect(normalizeFeedbackPreferences(null)).toEqual({ soundEnabled: true, hapticsEnabled: true });
    expect(normalizeFeedbackPreferences({ soundEnabled: false, hapticsEnabled: false })).toEqual({ soundEnabled: false, hapticsEnabled: false });
    expect(normalizeFeedbackPreferences({ soundEnabled: "no", hapticsEnabled: 1 })).toEqual({ soundEnabled: true, hapticsEnabled: true });
  });

  it("suppresses both feedback channels as soon as they are disabled", () => {
    expect(enabledFeedbackChannels({ soundEnabled: false, hapticsEnabled: false })).toEqual({ sound: false, haptics: false });
  });

  it("tracks the current and maximum combo and marks a broken streak", () => {
    let combo = initialComboState();
    for (let index = 0; index < 5; index += 1) combo = comboAfterAnswer(combo, true);

    expect(combo).toEqual({ streak: 5, maxStreak: 5, onFire: true, justBroke: false });
    expect(comboAfterAnswer(combo, false)).toEqual({ streak: 0, maxStreak: 5, onFire: false, justBroke: true });
  });

  it('usa a mesma geometria de linha do web, inclusive para escala e série plana', () => {
    expect(chartPoints([0, 5, 10], 100, 50)).toBe('0,50 50,25 100,0');
    expect(chartPoints([5, 5, 5], 100, 50)).toBe('0,25 50,25 100,25');
    expect(chartPoints([], 100, 50)).toBe('');
  });

  it('consome conquistas pendentes uma vez e não repete a recompensa ao reabrir', async () => {
    const values = new Map<string, string>();
    const storage = {
      getItem: async (key: string) => values.get(key) ?? null,
      setItem: async (key: string, value: string) => { values.set(key, value); },
      removeItem: async (key: string) => { values.delete(key); },
    };
    const scope = { userId: 'u', profileId: 'p' };
    await storePendingAchievements([
      { key: 'first', title: 'Primeira', description: 'Uma vez.' },
    ], scope, storage);
    expect(await takePendingAchievements(scope, storage)).toHaveLength(1);
    expect(await takePendingAchievements(scope, storage)).toEqual([]);

    const unlock = { key: 'first', title: 'Primeira', description: 'Uma vez.' };
    const shown: string[] = [];
    const toast = createAchievementToastDeliveryController({ consumePresented: ignorePresented, ownerId: 'once', publish: (presentation) => { if (presentation) shown.push(presentation.item.key); }, storage });
    await toast.start([unlock]);
    await toast.acknowledgeCurrent();
    const reopen = createAchievementToastDeliveryController({ consumePresented: ignorePresented, ownerId: 'reopen', publish: (presentation) => { if (presentation) shown.push(`again:${presentation.item.key}`); }, storage });
    await expect(reopen.start([unlock])).resolves.toBe(false);
    expect(shown).toEqual(['first']);
  });

  it('isola fila pendente entre perfis, serializa mounts e ignora legado sem vazar', async () => {
    const values = new Map<string, string>();
    const storage = {
      getItem: async (key: string) => values.get(key) ?? null,
      setItem: async (key: string, value: string) => { values.set(key, value); },
      removeItem: async (key: string) => { values.delete(key); },
    };
    const a = { userId: 'user', profileId: 'a' };
    const b = { userId: 'user', profileId: 'b' };
    const unlock = { key: 'restored', title: 'Restaurada', description: 'Após crash.' };
    values.set('talkito:pending-achievements', JSON.stringify([{ key: 'legacy', title: 'Global', description: 'Não atribuível.' }]));
    await storePendingAchievements([unlock], a, storage);
    expect(await takePendingAchievements(b, storage)).toEqual([]);
    const concurrent = await Promise.all([takePendingAchievements(a, storage), takePendingAchievements(a, storage)]);
    expect(concurrent.flat()).toEqual([unlock]);
    expect(values.has('talkito:pending-achievements')).toBe(false);

    await storePendingAchievements([unlock], a, storage);
    await clearPendingAchievements({ userId: 'user' }, storage);
    expect(await takePendingAchievements(a, storage)).toEqual([]);
  });

  it('mantém A persistido quando o escopo muda para B durante a leitura de A', async () => {
    const values = new Map<string, string>([
      ['talkito:pending-achievements:u:a', JSON.stringify([{ key: 'a', title: 'A', description: 'A' }])],
    ]);
    let release!: () => void;
    const blocked = new Promise<void>((resolve) => { release = resolve; });
    let blockA = true;
    const storage = {
      getItem: async (key: string) => { if (key.endsWith(':u:a') && blockA) { blockA = false; await blocked; } return values.get(key) ?? null; },
      setItem: async (key: string, value: string) => { values.set(key, value); },
      removeItem: async (key: string) => { values.delete(key); },
    };
    const published: Array<{ scopeKey: string; items: Array<{ key: string }> }> = [];
    const consumer = createScopedAchievementConsumer((batch) => published.push(batch));
    const loadingA = consumer.enter({ userId: 'u', profileId: 'a' }, storage);
    const loadingB = consumer.enter({ userId: 'u', profileId: 'b' }, storage);
    release();
    await Promise.all([loadingA, loadingB]);
    expect(published.at(-1)).toEqual({ scopeKey: 'u:b', items: [] });
    expect((await readPendingAchievements({ userId: 'u', profileId: 'a' }, storage)).map((item) => item.key)).toEqual(['a']);
  });

  it('ordena clear depois de store em voo sem ressuscitar a recompensa', async () => {
    const values = new Map<string, string>();
    let release!: () => void;
    const blocked = new Promise<void>((resolve) => { release = resolve; });
    let firstRead = true;
    const storage = {
      getItem: async (key: string) => { if (key.endsWith(':u:p') && firstRead) { firstRead = false; await blocked; } return values.get(key) ?? null; },
      setItem: async (key: string, value: string) => { values.set(key, value); },
      removeItem: async (key: string) => { values.delete(key); },
    };
    const scope = { userId: 'u', profileId: 'p' };
    const storing = storePendingAchievements([{ key: 'a', title: 'A', description: 'A' }], scope, storage);
    const clearing = clearPendingAchievements(scope, storage);
    release();
    await Promise.all([storing, clearing]);
    expect(await readPendingAchievements(scope, storage)).toEqual([]);
  });

  it('consome só as chaves entregues e preserva itens armazenados depois da leitura', async () => {
    const values = new Map<string, string>();
    const storage = {
      getItem: async (key: string) => values.get(key) ?? null,
      setItem: async (key: string, value: string) => { values.set(key, value); },
      removeItem: async (key: string) => { values.delete(key); },
    };
    const scope = { userId: 'u', profileId: 'p' };
    const first = { key: 'a', title: 'A', description: 'A' };
    const later = { key: 'b', title: 'B', description: 'B' };
    await storePendingAchievements([first], scope, storage);
    const delivery = await readPendingAchievements(scope, storage);
    await storePendingAchievements([later], scope, storage);
    await consumePendingAchievements(delivery, scope, storage);
    expect((await readPendingAchievements(scope, storage)).map((item) => item.key)).toEqual(['b']);
  });

  it('cancela uma montagem antes da entrega sem retirar a recompensa persistida', async () => {
    const values = new Map<string, string>([
      ['talkito:pending-achievements:u:p', JSON.stringify([{ key: 'a', title: 'A', description: 'A' }])],
    ]);
    let release!: () => void;
    const blocked = new Promise<void>((resolve) => { release = resolve; });
    const storage = {
      getItem: async (key: string) => { await blocked; return values.get(key) ?? null; },
      setItem: async (key: string, value: string) => { values.set(key, value); },
      removeItem: async (key: string) => { values.delete(key); },
    };
    const published: Array<{ scopeKey: string; items: Array<{ key: string }> }> = [];
    const consumer = createScopedAchievementConsumer((batch) => published.push(batch));
    const loading = consumer.enter({ userId: 'u', profileId: 'p' }, storage);
    consumer.cancel();
    release();
    await loading;
    expect(published).toEqual([{ scopeKey: 'u:p', items: [] }]);
    expect(JSON.parse(values.get('talkito:pending-achievements:u:p') ?? '[]')).toHaveLength(1);
  });

  it('confirma e remove somente o item que completou a apresentação', async () => {
    const values = new Map<string, string>();
    const storage = memoryStorage(values);
    const scope = { userId: 'u', profileId: 'p' };
    const items = [
      { key: 'a', title: 'A', description: 'A' },
      { key: 'b', title: 'B', description: 'B' },
    ];
    await storePendingAchievements(items, scope, storage);
    const presentations: Array<string | null> = [];
    const delivered: string[] = [];
    const controller = createAchievementToastDeliveryController({
      consumePresented: async (item) => {
        delivered.push(item.key);
        await consumePendingAchievements([item], scope, storage);
      },
      ownerId: 'mount-1',
      publish: (presentation) => presentations.push(presentation?.item.key ?? null),
      storage,
    });

    await expect(controller.start(items, 'u:p')).resolves.toBe(true);
    expect(presentations.at(-1)).toBe('a');
    expect((await readPendingAchievements(scope, storage)).map((item) => item.key)).toEqual(['a', 'b']);
    await expect(controller.acknowledgeCurrent()).resolves.toBe(true);
    expect(delivered).toEqual(['a']);
    expect((await readPendingAchievements(scope, storage)).map((item) => item.key)).toEqual(['b']);
    expect(presentations.at(-1)).toBe('b');

    await controller.cancel();
    const reopened: Array<string | null> = [];
    const reopen = createAchievementToastDeliveryController({ consumePresented: ignorePresented, ownerId: 'mount-2', publish: (presentation) => reopened.push(presentation?.item.key ?? null), storage });
    await expect(reopen.start(await readPendingAchievements(scope, storage), 'u:p')).resolves.toBe(true);
    expect(reopened.at(-1)).toBe('b');
    await reopen.cancel();
  });

  it('releases a post-write claim when Summary switches A→B before delivery, then reopens A', async () => {
    const values = new Map<string, string>();
    let switchScope: Promise<boolean> | null = null;
    let switched = false;
    const storage = {
      ...memoryStorage(values),
      setItem: async (key: string, value: string) => {
        values.set(key, value);
        if (key.includes('achievement-toast-lease:u%3Aa') && !switched) {
          switched = true;
          switchScope = controller.start([{ key: 'b', title: 'B', description: 'B' }], 'u:b');
        }
      },
    };
    const presentations: Array<string> = [];
    const controller = createAchievementToastDeliveryController({ consumePresented: ignorePresented, ownerId: 'summary', publish: (presentation) => { if (presentation) presentations.push(`${presentation.scopeKey}:${presentation.item.key}`); }, storage });
    await expect(controller.start([{ key: 'a', title: 'A', description: 'A' }], 'u:a')).resolves.toBe(false);
    await switchScope;
    expect(presentations).toEqual(['u:b:b']);
    await controller.cancel();

    const reopened: string[] = [];
    const reopenA = createAchievementToastDeliveryController({ consumePresented: ignorePresented, ownerId: 'reopen-a', publish: (presentation) => { if (presentation) reopened.push(presentation.item.key); }, storage });
    await expect(reopenA.start([{ key: 'a', title: 'A', description: 'A' }], 'u:a')).resolves.toBe(true);
    expect(reopened).toEqual(['a']);
    await reopenA.cancel();
  });

  it('keeps Summary pending when Toast unmounts after lease setItem and before delivery, then reopens', async () => {
    const values = new Map<string, string>();
    const scope = { userId: 'u', profileId: 'a' };
    const item = { key: 'a', title: 'A', description: 'A' };
    let cancelled = false;
    const storage = {
      ...memoryStorage(values),
      setItem: async (key: string, value: string) => {
        values.set(key, value);
        if (key.includes('achievement-toast-lease:u%3Aa') && !cancelled) {
          cancelled = true;
          void controller.cancel();
        }
      },
    };
    const presentations: string[] = [];
    const controller = createAchievementToastDeliveryController({ consumePresented: ignorePresented, ownerId: 'unmounting', publish: (presentation) => { if (presentation) presentations.push(presentation.item.key); }, storage });
    await storePendingAchievements([item], scope, storage);
    let toastStart: Promise<boolean> | null = null;
    const summaryConsumer = createScopedAchievementConsumer((batch) => {
      if (batch.items.length) toastStart = controller.start(batch.items, batch.scopeKey);
    });
    await summaryConsumer.enter(scope, storage);
    await expect(toastStart).resolves.toBe(false);
    expect(presentations).toEqual([]);
    expect((await readPendingAchievements(scope, storage)).map((pending) => pending.key)).toEqual(['a']);

    const reopened: string[] = [];
    const reopen = createAchievementToastDeliveryController({ consumePresented: ignorePresented, ownerId: 'reopen', publish: (presentation) => { if (presentation) reopened.push(presentation.item.key); }, storage });
    await expect(reopen.start(await readPendingAchievements(scope, storage), 'u:a')).resolves.toBe(true);
    expect(reopened).toEqual(['a']);
    await reopen.cancel();
  });

  it('prevents duplicate mounts while a lease is live and safely recovers an expired lease', async () => {
    const values = new Map<string, string>();
    const storage = memoryStorage(values);
    const item = { key: 'a', title: 'A', description: 'A' };
    let now = 100;
    const firstShown: string[] = [];
    const secondShown: string[] = [];
    const first = createAchievementToastDeliveryController({ consumePresented: ignorePresented, leaseMs: 1_000, now: () => now, ownerId: 'first', publish: (presentation) => { if (presentation) firstShown.push(presentation.item.key); }, storage });
    const second = createAchievementToastDeliveryController({ consumePresented: ignorePresented, leaseMs: 1_000, now: () => now, ownerId: 'second', publish: (presentation) => { if (presentation) secondShown.push(presentation.item.key); }, storage });
    const [firstAccepted, secondAccepted] = await Promise.all([first.start([item], 'u:p'), second.start([item], 'u:p')]);
    expect([firstAccepted, secondAccepted].filter(Boolean)).toHaveLength(1);
    expect([...firstShown, ...secondShown]).toEqual(['a']);

    now = 1_101;
    const recovered: string[] = [];
    const recovery = createAchievementToastDeliveryController({ consumePresented: ignorePresented, leaseMs: 1_000, now: () => now, ownerId: 'recovery', publish: (presentation) => { if (presentation) recovered.push(presentation.item.key); }, storage });
    await expect(recovery.start([item], 'u:p')).resolves.toBe(true);
    expect(recovered).toEqual(['a']);
    await expect(first.acknowledgeCurrent()).resolves.toBe(false);
    await expect(second.acknowledgeCurrent()).resolves.toBe(false);
    await recovery.cancel();
  });

  it('blur cancels before 4.2s, stays idle while blurred, and Back resumes A then B in FIFO order', async () => {
    const values = new Map<string, string>();
    const storage = memoryStorage(values);
    const items = [{ key: 'a', title: 'A', description: 'A' }, { key: 'b', title: 'B', description: 'B' }];
    const delivered: string[] = [];
    const shown: string[] = [];
    const delivery = createAchievementToastDeliveryController({
      consumePresented: (item) => { delivered.push(item.key); },
      ownerId: 'focus-bound',
      publish: (presentation) => { if (presentation) shown.push(presentation.item.key); },
      storage,
    });
    await delivery.start(items, 'u:p');
    const aClaim = shown.at(-1);
    expect(aClaim).toBe('a');
    await delivery.cancel();
    await expect(delivery.acknowledgeCurrent()).resolves.toBe(false);
    await expect(delivery.acknowledgeCurrent()).resolves.toBe(false);
    expect(delivered).toEqual([]);

    await delivery.start(items, 'u:p');
    await delivery.acknowledgeCurrent();
    expect(delivered).toEqual(['a']);
    expect(shown.at(-1)).toBe('b');
    await delivery.cancel();
    expect(delivered).toEqual(['a']);
    await delivery.start(items, 'u:p');
    expect(shown.at(-1)).toBe('b');
    await delivery.acknowledgeCurrent();
    expect(delivered).toEqual(['a', 'b']);
  });

  it('background releases the lease and does not acknowledge until active focus reacquires it', async () => {
    const values = new Map<string, string>();
    const storage = memoryStorage(values);
    const item = { key: 'a', title: 'A', description: 'A' };
    const delivered: string[] = [];
    const delivery = createAchievementToastDeliveryController({ consumePresented: (value) => { delivered.push(value.key); }, ownerId: 'appstate', publish: () => undefined, storage });
    await delivery.start([item], 'u:p');
    await delivery.cancel();
    await expect(delivery.acknowledgeCurrent()).resolves.toBe(false);
    expect(delivered).toEqual([]);
    const activeAgain = createAchievementToastDeliveryController({ consumePresented: (value) => { delivered.push(value.key); }, ownerId: 'active-again', publish: () => undefined, storage });
    await activeAgain.start([item], 'u:p');
    await activeAgain.acknowledgeCurrent();
    expect(delivered).toEqual(['a']);
  });

  it('background during A commit prevents automatic B acquisition until focus returns', async () => {
    const values = new Map<string, string>();
    const storage = memoryStorage(values);
    const items = [{ key: 'a', title: 'A', description: 'A' }, { key: 'b', title: 'B', description: 'B' }];
    let releaseA!: () => void;
    let enteredA!: () => void;
    const waitA = new Promise<void>((resolve) => { releaseA = resolve; });
    const aStarted = new Promise<void>((resolve) => { enteredA = resolve; });
    const shown: string[] = [];
    const delivery = createAchievementToastDeliveryController({ consumePresented: ignorePresented, ownerId: 'background-commit', publish: (value) => { if (value) shown.push(value.item.key); }, storage });
    await delivery.start(items, 'u:p');
    const ackA = delivery.acknowledgeCurrent(undefined, async () => { enteredA(); await waitA; });
    await aStarted;
    await delivery.cancel();
    releaseA();
    await expect(ackA).resolves.toBe(true);
    expect(shown).toEqual(['a']);

    await delivery.start(items, 'u:p');
    expect(shown).toEqual(['a', 'b']);
    await delivery.cancel();
  });

  it('lets B complete while A has a delayed acknowledgment from an older scope', async () => {
    const values = new Map<string, string>();
    const storage = memoryStorage(values);
    let releaseA!: () => void;
    let enteredA!: () => void;
    const waitA = new Promise<void>((resolve) => { releaseA = resolve; });
    const aStarted = new Promise<void>((resolve) => { enteredA = resolve; });
    const delivered: string[] = [];
    const controller = createAchievementToastDeliveryController({ consumePresented: ignorePresented, ownerId: 'cross-scope', publish: () => undefined, storage });
    await controller.start([{ key: 'a', title: 'A', description: 'A' }], 'u:a');
    const ackA = controller.acknowledgeCurrent(undefined, async (item) => { enteredA(); await waitA; delivered.push(item.key); });
    await aStarted;
    await controller.start([{ key: 'b', title: 'B', description: 'B' }], 'u:b');
    await expect(controller.acknowledgeCurrent(undefined, async (item) => { delivered.push(item.key); })).resolves.toBe(true);
    expect(delivered).toEqual(['b']);
    releaseA();
    await expect(ackA).resolves.toBe(true);
    expect(delivered).toEqual(['b', 'a']);
  });

  it('does not let a second mount skip to B while A is committing in the same scope', async () => {
    const values = new Map<string, string>();
    const storage = memoryStorage(values);
    const items = [{ key: 'a', title: 'A', description: 'A' }, { key: 'b', title: 'B', description: 'B' }];
    let releaseA!: () => void;
    let enteredA!: () => void;
    const waitA = new Promise<void>((resolve) => { releaseA = resolve; });
    const aStarted = new Promise<void>((resolve) => { enteredA = resolve; });
    const firstShown: string[] = [];
    const secondShown: string[] = [];
    const first = createAchievementToastDeliveryController({ consumePresented: ignorePresented, ownerId: 'same-1', publish: (value) => { if (value) firstShown.push(value.item.key); }, storage });
    const second = createAchievementToastDeliveryController({ consumePresented: ignorePresented, ownerId: 'same-2', publish: (value) => { if (value) secondShown.push(value.item.key); }, storage });
    await first.start(items, 'u:p');
    const ackA = first.acknowledgeCurrent(undefined, async () => { enteredA(); await waitA; });
    await aStarted;
    await expect(second.start(items, 'u:p')).resolves.toBe(false);
    expect(secondShown).toEqual([]);
    releaseA();
    await expect(ackA).resolves.toBe(true);
    expect(firstShown).toEqual(['a', 'b']);
    await first.cancel();
    await second.cancel();
  });

  it('keeps a presented journal across consume failure and background, then recovers A without replay before B', async () => {
    const values = new Map<string, string>();
    const storage = memoryStorage(values);
    const scope = { userId: 'u', profileId: 'p' };
    const items = [{ key: 'a', title: 'A', description: 'A' }, { key: 'b', title: 'B', description: 'B' }];
    await storePendingAchievements(items, scope, storage);
    const presentations: string[] = [];
    const controller = createAchievementToastDeliveryController({ consumePresented: ignorePresented, ownerId: 'recover-consume', publish: (value) => { if (value) presentations.push(value.item.key); }, storage });
    await controller.start(items, 'u:p');
    await expect(controller.acknowledgeCurrent(undefined, async () => { throw new Error('storage offline'); })).rejects.toThrow('storage offline');
    expect(JSON.parse(values.get('talkito:shown-achievement-toasts:u:p') ?? '[]')).toEqual(['a']);
    expect((await readPendingAchievements(scope, storage)).map((pending) => pending.key)).toEqual(['a', 'b']);
    await controller.cancel();

    let recoveryStarted!: () => void;
    let releaseRecovery!: () => void;
    const recoveryEntered = new Promise<void>((resolve) => { recoveryStarted = resolve; });
    const recoveryBlocked = new Promise<void>((resolve) => { releaseRecovery = resolve; });
    const foreground = createAchievementToastDeliveryController({
      consumePresented: async (presented) => { recoveryStarted(); await recoveryBlocked; await consumePendingAchievements([presented], scope, storage); },
      ownerId: 'foreground',
      publish: (value) => { if (value) presentations.push(value.item.key); },
      storage,
    });
    const recovering = foreground.start(await readPendingAchievements(scope, storage), 'u:p');
    await recoveryEntered;
    expect(presentations).toEqual(['a']);
    expect((await readPendingAchievements(scope, storage)).map((pending) => pending.key)).toEqual(['a', 'b']);
    releaseRecovery();
    await expect(recovering).resolves.toBe(true);
    expect((await readPendingAchievements(scope, storage)).map((pending) => pending.key)).toEqual(['b']);
    expect(presentations).toEqual(['a', 'b']);
    await foreground.acknowledgeCurrent();
    expect(await readPendingAchievements(scope, storage)).toEqual([]);
  });

  it('recovers an expired presented journal after restart without UI or feedback, then presents B', async () => {
    const values = new Map<string, string>();
    const storage = memoryStorage(values);
    const scope = { userId: 'u', profileId: 'p' };
    const items = [{ key: 'a', title: 'A', description: 'A' }, { key: 'b', title: 'B', description: 'B' }];
    await storePendingAchievements(items, scope, storage);
    values.set('talkito:shown-achievement-toasts:u:p', JSON.stringify(['a']));
    values.set('talkito:achievement-toast-lease:u%3Ap', JSON.stringify({ claimId: 'dead:1:a', ownerId: 'dead', generation: 1, scopeKey: 'u:p', expiresAt: 99, itemKey: 'a', phase: 'consume-pending' }));
    const presentations: string[] = [];
    const recovered: string[] = [];
    const restart = createAchievementToastDeliveryController({
      leaseMs: 1_000,
      now: () => 100,
      consumePresented: async (item) => { recovered.push(item.key); await consumePendingAchievements([item], scope, storage); },
      ownerId: 'restart',
      publish: (value) => { if (value) presentations.push(value.item.key); },
      storage,
    });
    await expect(restart.start(await readPendingAchievements(scope, storage), 'u:p')).resolves.toBe(true);
    expect(recovered).toEqual(['a']);
    expect(presentations).toEqual(['b']);
    expect((await readPendingAchievements(scope, storage)).map((item) => item.key)).toEqual(['b']);
    await restart.cancel();
  });

  it('uses the same required factory binding as AchievementToast to consume recovered A before publishing B', async () => {
    const values = new Map<string, string>();
    const storage = memoryStorage(values);
    const scope = { userId: 'u', profileId: 'p' };
    const items = [{ key: 'a', title: 'A', description: 'A' }, { key: 'b', title: 'B', description: 'B' }];
    await storePendingAchievements(items, scope, storage);
    values.set('talkito:shown-achievement-toasts:u:p', JSON.stringify(['a']));
    values.set('talkito:achievement-toast-lease:u%3Ap', JSON.stringify({ claimId: 'dead:1:a', ownerId: 'dead', generation: 1, scopeKey: 'u:p', expiresAt: 0, itemKey: 'a', phase: 'consume-pending' }));
    const published: string[] = [];
    const runtimeFactoryArgs = {
      consumePresented: (item: { key: string; title: string; description: string }) => consumePendingAchievements([item], scope, storage),
      now: () => 100,
      ownerId: 'component-runtime',
      publish: (value: { item: { key: string } } | null) => { if (value) published.push(value.item.key); },
      storage,
    };
    const runtime = createAchievementToastDeliveryController(runtimeFactoryArgs);
    await expect(runtime.start(await readPendingAchievements(scope, storage), 'u:p')).resolves.toBe(true);
    expect(published).toEqual(['b']);
    expect((await readPendingAchievements(scope, storage)).map((item) => item.key)).toEqual(['b']);
    await runtime.acknowledgeCurrent();
    expect(await readPendingAchievements(scope, storage)).toEqual([]);
  });

  it('schedules one monotonic retry for a live orphan presenting lease and resumes at expiry', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(100);
    const values = new Map<string, string>();
    let reads = 0;
    const base = memoryStorage(values);
    const storage = { ...base, getItem: async (key: string) => { reads += 1; return base.getItem(key); } };
    const item = { key: 'a', title: 'A', description: 'A' };
    values.set('talkito:achievement-toast-lease:u%3Ap', JSON.stringify({ claimId: 'crashed:1:a', ownerId: 'crashed', generation: 1, scopeKey: 'u:p', expiresAt: 500, itemKey: 'a', phase: 'presenting' }));
    const published: string[] = [];
    const runtime = createAchievementToastDeliveryController({ consumePresented: async () => undefined, leaseMs: 1_000, ownerId: 'mounted', publish: (value) => { if (value) published.push(value.item.key); }, storage });
    await expect(runtime.start([item], 'u:p')).resolves.toBe(false);
    const readsWhileWaiting = reads;
    await vi.advanceTimersByTimeAsync(399);
    expect(published).toEqual([]);
    expect(reads).toBe(readsWhileWaiting);
    await vi.advanceTimersByTimeAsync(1);
    expect(published).toEqual(['a']);
    await runtime.cancel();
  });

  it('reschedules monotonically when another owner renews the orphan lease', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(100);
    const values = new Map<string, string>();
    const storage = memoryStorage(values);
    const a = { key: 'a', title: 'A', description: 'A' };
    values.set('talkito:achievement-toast-lease:u%3Aa', JSON.stringify({ claimId: 'crashed:1:a', ownerId: 'crashed', generation: 1, scopeKey: 'u:a', expiresAt: 500, itemKey: 'a', phase: 'presenting' }));
    const published: string[] = [];
    const runtime = createAchievementToastDeliveryController({ consumePresented: async () => undefined, ownerId: 'mounted', publish: (value) => { if (value) published.push(`${value.scopeKey}:${value.item.key}`); }, storage });
    await runtime.start([a], 'u:a');
    values.set('talkito:achievement-toast-lease:u%3Aa', JSON.stringify({ claimId: 'renewed:2:a', ownerId: 'other', generation: 2, scopeKey: 'u:a', expiresAt: 900, itemKey: 'a', phase: 'presenting' }));
    await vi.advanceTimersByTimeAsync(400);
    expect(published).toEqual([]);
    await vi.advanceTimersByTimeAsync(400);
    expect(published).toEqual(['u:a:a']);
    await runtime.cancel();
  });

  it('cancels an orphan retry when the mounted Toast switches scope', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(100);
    const values = new Map<string, string>();
    const storage = memoryStorage(values);
    const a = { key: 'a', title: 'A', description: 'A' };
    const b = { key: 'b', title: 'B', description: 'B' };
    values.set('talkito:achievement-toast-lease:u%3Aa', JSON.stringify({ claimId: 'crashed:1:a', ownerId: 'crashed', generation: 1, scopeKey: 'u:a', expiresAt: 500, itemKey: 'a', phase: 'presenting' }));
    const published: string[] = [];
    const runtime = createAchievementToastDeliveryController({ consumePresented: ignorePresented, ownerId: 'mounted-scope', publish: (value) => { if (value) published.push(`${value.scopeKey}:${value.item.key}`); }, storage });
    await runtime.start([a], 'u:a');
    await runtime.start([b], 'u:b');
    expect(published).toEqual(['u:b:b']);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(published).toEqual(['u:b:b']);
    await runtime.cancel();
  });

  it('keeps repeated recovery failures durable across restarts and permits only one recovery mount', async () => {
    const values = new Map<string, string>();
    const storage = memoryStorage(values);
    const scope = { userId: 'u', profileId: 'p' };
    const items = [{ key: 'a', title: 'A', description: 'A' }, { key: 'b', title: 'B', description: 'B' }];
    await storePendingAchievements(items, scope, storage);
    values.set('talkito:shown-achievement-toasts:u:p', JSON.stringify(['a']));
    values.set('talkito:achievement-toast-lease:u%3Ap', JSON.stringify({ claimId: 'dead:1:a', ownerId: 'dead', generation: 1, scopeKey: 'u:p', expiresAt: 0, itemKey: 'a', phase: 'consume-pending' }));
    let attempts = 0;
    const failing = createAchievementToastDeliveryController({
      now: () => 100,
      consumePresented: async () => { attempts += 1; throw new Error('offline'); },
      ownerId: 'failed-restart', publish: () => undefined, storage,
    });
    await expect(failing.start(items, 'u:p')).rejects.toThrow('offline');
    await failing.cancel();
    const restartedFailure = createAchievementToastDeliveryController({ now: () => 100, consumePresented: async () => { attempts += 1; throw new Error('still offline'); }, ownerId: 'failed-again', publish: () => undefined, storage });
    await expect(restartedFailure.start(items, 'u:p')).rejects.toThrow('still offline');
    await restartedFailure.cancel();
    expect(attempts).toBe(2);
    expect(JSON.parse(values.get('talkito:shown-achievement-toasts:u:p') ?? '[]')).toEqual(['a']);

    const recovered: string[] = [];
    const first = createAchievementToastDeliveryController({ now: () => 100, consumePresented: async (item) => { recovered.push(item.key); await consumePendingAchievements([item], scope, storage); }, ownerId: 'recovery-1', publish: () => undefined, storage });
    const second = createAchievementToastDeliveryController({ now: () => 100, consumePresented: async (item) => { recovered.push(`duplicate:${item.key}`); }, ownerId: 'recovery-2', publish: () => undefined, storage });
    const accepted = await Promise.all([first.start(items, 'u:p'), second.start(items, 'u:p')]);
    expect(accepted.filter(Boolean)).toHaveLength(1);
    expect(recovered).toEqual(['a']);
    expect((await readPendingAchievements(scope, storage)).map((item) => item.key)).toEqual(['b']);
    await first.cancel();
    await second.cancel();
  });

  it('preserves A recovery journal when the mounted controller switches to scope B', async () => {
    const values = new Map<string, string>();
    const storage = memoryStorage(values);
    const scopeA = { userId: 'u', profileId: 'a' };
    const a = { key: 'a', title: 'A', description: 'A' };
    const b = { key: 'b', title: 'B', description: 'B' };
    await storePendingAchievements([a], scopeA, storage);
    const presentations: string[] = [];
    const mounted = createAchievementToastDeliveryController({ consumePresented: ignorePresented, ownerId: 'switching', publish: (value) => { if (value) presentations.push(`${value.scopeKey}:${value.item.key}`); }, storage });
    await mounted.start([a], 'u:a');
    await expect(mounted.acknowledgeCurrent(undefined, async () => { throw new Error('offline'); })).rejects.toThrow('offline');
    await mounted.start([b], 'u:b');
    expect(presentations).toEqual(['u:a:a', 'u:b:b']);
    await mounted.cancel();

    const recovered: string[] = [];
    const reopenA = createAchievementToastDeliveryController({ consumePresented: async (item) => { recovered.push(item.key); await consumePendingAchievements([item], scopeA, storage); }, ownerId: 'reopen-a', publish: (value) => { if (value) presentations.push(`repeat:${value.item.key}`); }, storage });
    await expect(reopenA.start(await readPendingAchievements(scopeA, storage), 'u:a')).resolves.toBe(true);
    expect(recovered).toEqual(['a']);
    expect(presentations).toEqual(['u:a:a', 'u:b:b']);
    expect(await readPendingAchievements(scopeA, storage)).toEqual([]);
  });

  it('keys Summary and resets Toast presentation atomically by scope', () => {
    const summary = readFileSync(new URL('../../mobile/src/features/summary/SummaryScreen.tsx', import.meta.url), 'utf8');
    const toast = readFileSync(new URL('../../mobile/src/features/gamification/AchievementToast.tsx', import.meta.url), 'utf8');
    expect(summary).toMatch(/key=\{currentAchievementScope \? achievementScopeKey\(currentAchievementScope\)/);
    expect(summary).toMatch(/createScopedAchievementConsumer|consumePendingAchievements/);
    expect(summary).toContain('consumePendingAchievements([item]');
    expect(summary).toContain('onPresented={consumeAchievement}');
    expect(toast).toContain('presentation?.scopeKey === normalizedScopeKey');
    expect(toast).toContain('const timer = setTimeout(() => { void acknowledge(); }, 4_200)');
    expect(toast).toMatch(/useIsFocused|useFocusEffect/);
    expect(toast).toContain('AppState.addEventListener');
    expect(toast).toContain("appState === 'active'");
    expect(toast).toContain('consumePresented:');
    expect(toast).toContain('consumePresented: onPresented');
    expect(toast).not.toContain('filterUnseenAchievements');
    expect(toast).not.toContain('onConsumed');
  });

  it('mantém o reconhecimento isolado por perfil de aprendizagem', async () => {
    const values = new Map<string, string>();
    const storage = {
      getItem: async (key: string) => values.get(key) ?? null,
      setItem: async (key: string, value: string) => { values.set(key, value); },
      removeItem: async (key: string) => { values.delete(key); },
    };
    const unlock = { key: 'first_conversation', title: 'Primeiro passo', description: 'Concluiu uma conversa.' };

    const a = createAchievementToastDeliveryController({ consumePresented: ignorePresented, ownerId: 'a', publish: () => undefined, storage });
    await expect(a.start([unlock], 'user-a:profile-a')).resolves.toBe(true);
    await a.acknowledgeCurrent();
    const reopenA = createAchievementToastDeliveryController({ consumePresented: ignorePresented, ownerId: 'a2', publish: () => undefined, storage });
    await expect(reopenA.start([unlock], 'user-a:profile-a')).resolves.toBe(false);
    const b = createAchievementToastDeliveryController({ consumePresented: ignorePresented, ownerId: 'b', publish: () => undefined, storage });
    await expect(b.start([unlock], 'user-b:profile-b')).resolves.toBe(true);
    await b.cancel();
    const c1 = createAchievementToastDeliveryController({ consumePresented: ignorePresented, ownerId: 'c1', publish: () => undefined, storage });
    const c2 = createAchievementToastDeliveryController({ consumePresented: ignorePresented, ownerId: 'c2', publish: () => undefined, storage });
    const concurrent = await Promise.all([c1.start([unlock], 'user-c:profile-c'), c2.start([unlock], 'user-c:profile-c')]);
    expect(concurrent.filter(Boolean)).toHaveLength(1);
    await c1.cancel();
    await c2.cancel();
  });
});

function memoryStorage(values: Map<string, string>) {
  return {
    getItem: async (key: string) => values.get(key) ?? null,
    setItem: async (key: string, value: string) => { values.set(key, value); },
    removeItem: async (key: string) => { values.delete(key); },
  };
}

async function ignorePresented() { return undefined; }
