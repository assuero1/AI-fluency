import { describe, expect, it, vi } from 'vitest';

const achievementStorageValues = vi.hoisted(() => new Map<string, string>());
const achievementStorage = vi.hoisted(() => ({
  getItem: vi.fn(async (key: string) => achievementStorageValues.get(key) ?? null),
  setItem: vi.fn(async (key: string, value: string) => { achievementStorageValues.set(key, value); }),
  removeItem: vi.fn(async (key: string) => { achievementStorageValues.delete(key); }),
}));
vi.mock('@react-native-async-storage/async-storage', () => ({ default: achievementStorage }));

import { createSpeechGenerationCoordinator, runSpeechGeneration } from '../../mobile/src/audio/speech-generation';
import { consumeCleanupNoticeParam, createCleanupNoticeController } from '../../mobile/src/features/chat/cleanup-notice';
import { runTerminalCleanup } from '../../mobile/src/features/chat/terminal-cleanup';
import { createTeacherRequestController } from '../../mobile/src/features/chat/teacher-request';
import { handleChatAppState, createChatExitController, mapChatRedirect } from '../../mobile/src/features/chat/useChatExit';
import { storePendingAchievements } from '../../mobile/src/features/gamification/achievements';
import { createSpeechRecognitionLifecycle, observeSpeechRestoration } from '../../mobile/src/speech/speech-recognition-lifecycle';

describe('mobile chat exit controller', () => {
  it('ignores a system overlay but reconciles after a real background transition', async () => {
    const reconcile = vi.fn().mockResolvedValue(undefined);
    const suspend = vi.fn();
    handleChatAppState('inactive', reconcile, suspend);
    expect(suspend).not.toHaveBeenCalled();
    handleChatAppState('background', reconcile, suspend);
    expect(suspend).toHaveBeenCalledOnce();
    handleChatAppState('active', reconcile, suspend);
    expect(reconcile).toHaveBeenCalledOnce();
  });

  it('opens the shared abandon confirmation for Back and cancels without a POST', () => {
    const postAbandon = vi.fn();
    const controller = createChatExitController({
      initialStatus: 'active',
      postAbandon,
      postFinish: vi.fn(),
      reconcileStatus: vi.fn(),
      cleanupAbandon: vi.fn(),
      completeFinish: vi.fn(),
      navigate: vi.fn(),
    });

    controller.leave({ type: 'GO_BACK' });
    expect(controller.getSnapshot().dialog).toBe('abandon');
    expect(postAbandon).not.toHaveBeenCalled();

    controller.leave({ type: 'GO_BACK' });
    expect(controller.getSnapshot().dialog).toBeNull();
    expect(controller.getSnapshot().status).toBe('active');
    expect(postAbandon).not.toHaveBeenCalled();

    controller.leave();
    controller.continue();
    expect(controller.getSnapshot().dialog).toBeNull();
  });

  it('single-flights a delayed abandon, performs terminal cleanup once and blocks stale audio', async () => {
    const speech = createSpeechGenerationCoordinator();
    let finishSynthesis!: (audio: string) => void;
    const played: string[] = [];
    const staleAudio = runSpeechGeneration(
      speech,
      'message:old',
      () => new Promise<string>((resolve) => { finishSynthesis = resolve; }),
      async (audio) => { played.push(audio); },
    );
    let resolveAbandon!: (result: { status: string; redirectTo: string }) => void;
    const postAbandon = vi.fn(() => new Promise<{ status: string; redirectTo: string }>((resolve) => { resolveAbandon = resolve; }));
    const events: string[] = [];
    const controller = createChatExitController({
      initialStatus: 'active',
      postAbandon,
      postFinish: vi.fn(),
      reconcileStatus: vi.fn(),
      cleanupAbandon: vi.fn(async () => { speech.invalidate(); events.push('cleanup'); }),
      completeFinish: vi.fn(),
      navigate: vi.fn((destination) => { events.push(`navigate:${destination.pathname}`); }),
    });

    controller.leave({ type: 'GO_BACK' });
    const first = controller.abandon();
    const second = controller.abandon();
    await Promise.resolve();
    expect(postAbandon).toHaveBeenCalledTimes(1);
    expect(controller.getSnapshot().busy).toBe('abandon');

    resolveAbandon({ status: 'abandoned', redirectTo: '/' });
    await Promise.all([first, second]);
    expect(events).toEqual(['cleanup', 'navigate:/home']);
    expect(controller.getSnapshot().status).toBe('abandoned');

    finishSynthesis('old-private-audio');
    await expect(staleAudio).resolves.toBe(false);
    expect(played).toEqual([]);
  });

  it('preserves the active conversation after an uncertain abandon and reconciles before retrying', async () => {
    const cleanup = vi.fn();
    const navigate = vi.fn();
    const postAbandon = vi.fn().mockRejectedValue(new Error('Sem conexão'));
    const reconcileStatus = vi.fn().mockResolvedValue('abandoned');
    const controller = createChatExitController({
      initialStatus: 'active',
      postAbandon,
      postFinish: vi.fn(),
      reconcileStatus,
      cleanupAbandon: cleanup,
      completeFinish: vi.fn(),
      navigate,
    });

    controller.leave();
    await controller.abandon();
    expect(controller.getSnapshot()).toMatchObject({
      status: 'active',
      dialog: 'abandon',
      needsReconciliation: true,
      error: 'Sem conexão',
    });
    expect(cleanup).not.toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();

    await controller.abandon();
    expect(reconcileStatus).toHaveBeenCalledTimes(1);
    expect(postAbandon).toHaveBeenCalledTimes(1);
    expect(cleanup).toHaveBeenCalledTimes(1);
    expect(navigate).toHaveBeenCalledWith({ pathname: '/home' });
  });

  it('never treats active pending reconciliation as terminal after continuing or leaving again', async () => {
    const navigate = vi.fn();
    const reconcileStatus = vi.fn().mockRejectedValueOnce(new Error('Ainda offline')).mockResolvedValueOnce('active');
    const controller = createChatExitController({
      initialStatus: 'active',
      postAbandon: vi.fn().mockRejectedValue(new Error('Sem conexão')),
      postFinish: vi.fn(),
      reconcileStatus,
      cleanupAbandon: vi.fn(),
      completeFinish: vi.fn(),
      navigate,
    });

    controller.leave();
    await controller.abandon();
    controller.continue();
    expect(controller.getSnapshot()).toMatchObject({ status: 'active', dialog: null, needsReconciliation: true, canMutate: false });

    controller.leave();
    expect(controller.getSnapshot().dialog).toBe('abandon');
    expect(navigate).not.toHaveBeenCalled();

    controller.continue();
    await controller.reconcile();
    expect(controller.getSnapshot()).toMatchObject({ status: 'active', needsReconciliation: true, error: 'Ainda offline' });
    await controller.reconcile();
    expect(controller.getSnapshot()).toMatchObject({ status: 'active', needsReconciliation: false, canMutate: true, error: null });
  });

  it('navigates after a confirmed terminal POST even when local cleanup fails', async () => {
    const navigate = vi.fn();
    const onCleanupError = vi.fn();
    const controller = createChatExitController({
      conversationId: 'conversation-1',
      initialStatus: 'active',
      postAbandon: vi.fn().mockResolvedValue({ status: 'abandoned', redirectTo: '/' }),
      postFinish: vi.fn(),
      reconcileStatus: vi.fn(),
      cleanupAbandon: vi.fn().mockRejectedValue(new Error('Falha no player local')),
      completeFinish: vi.fn(),
      navigate,
      onCleanupError,
    });

    controller.leave();
    await controller.abandon();

    expect(controller.getSnapshot()).toMatchObject({ status: 'abandoned', canMutate: false });
    expect(onCleanupError).toHaveBeenCalledWith(expect.objectContaining({ message: 'Falha no player local' }), 'abandon');
    expect(navigate).toHaveBeenCalledOnce();
    expect(navigate).toHaveBeenCalledWith({ pathname: '/home', params: { cleanupNotice: 'A conversa foi encerrada, mas parte da limpeza local não foi concluída.' } });
  });

  it('runs every concrete cleanup family, aggregates failures and observes rejected promises', async () => {
    const calls: string[] = [];
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);
    const cleanup = runTerminalCleanup([
      { family: 'audio-playback', run: async () => { calls.push('audio'); throw new Error('player'); } },
      { family: 'dictation', run: async () => { calls.push('dictation'); throw new Error('audio mode'); } },
      { family: 'achievements-storage', run: async () => { calls.push('storage'); throw new Error('disk'); } },
      { family: 'learning-cache', run: async () => { calls.push('cache'); } },
    ]);

    try {
      await expect(cleanup).rejects.toMatchObject({
        failures: [
          { family: 'audio-playback', message: 'player' },
          { family: 'dictation', message: 'audio mode' },
          { family: 'achievements-storage', message: 'disk' },
        ],
      });
      await Promise.resolve();
    } finally {
      process.off('unhandledRejection', unhandled);
    }
    expect(calls).toEqual(['audio', 'dictation', 'storage', 'cache']);
    expect(unhandled).not.toHaveBeenCalled();
  });

  it('coordinates abort followed by native end into one observed audio restoration', async () => {
    const unhandled = vi.fn();
    const observed: string[] = [];
    const finishRecognition = vi.fn().mockRejectedValue(new Error('audio mode failed'));
    const lifecycle = createSpeechRecognitionLifecycle(finishRecognition);
    process.on('unhandledRejection', unhandled);
    lifecycle.begin();

    try {
      const terminal = lifecycle.stop(() => {
        observeSpeechRestoration(lifecycle.finish(), (error) => observed.push(error.message));
      });
      await expect(terminal).rejects.toThrow('audio mode failed');
      await Promise.resolve();
    } finally {
      process.off('unhandledRejection', unhandled);
    }

    expect(finishRecognition).toHaveBeenCalledOnce();
    expect(observed).toEqual(['audio mode failed']);
    expect(unhandled).not.toHaveBeenCalled();
  });

  it('consumes a cleanup route notice once, clears the parameter without a loop and drops it on blur', () => {
    const controller = createCleanupNoticeController();
    const routeParams: { cleanupNotice?: string } = { cleanupNotice: 'Falha local observada' };
    const clearRouteParameter = vi.fn(() => { routeParams.cleanupNotice = undefined; });
    let rendered: string | null = null;
    const renderRoute = () => {
      consumeCleanupNoticeParam(controller, routeParams.cleanupNotice, (notice) => { rendered = notice; }, clearRouteParameter);
    };

    renderRoute();
    expect(rendered).toBe('Falha local observada');
    expect(clearRouteParameter).toHaveBeenCalledOnce();
    expect(routeParams.cleanupNotice).toBeUndefined();

    renderRoute();
    expect(clearRouteParameter).toHaveBeenCalledOnce();
    controller.blur();
    rendered = controller.getSnapshot().notice;
    expect(rendered).toBeNull();

    renderRoute();
    expect(rendered).toBeNull();
    expect(clearRouteParameter).toHaveBeenCalledOnce();
  });

  it('merges the achievement queue in FIFO order and deduplicates stable keys', async () => {
    achievementStorageValues.clear();
    achievementStorage.setItem.mockClear();
    const scope = { userId: 'user-a', profileId: 'profile-a' };
    achievementStorageValues.set('talkito:pending-achievements:user-a:profile-a', JSON.stringify([
      { key: 'earlier', title: 'Anterior', description: 'Já aguardava.' },
      { key: 'duplicate', title: 'Primeira versão', description: 'Mantida.' },
    ]));

    await storePendingAchievements([
      { key: 'duplicate', title: 'Versão repetida', description: 'Não substitui.' },
      { key: 'new-one', title: 'Nova', description: 'Entrou agora.' },
      { key: 'new-one', title: 'Nova repetida', description: 'Não duplica.' },
    ], scope);

    expect(JSON.parse(achievementStorageValues.get('talkito:pending-achievements:user-a:profile-a') ?? '[]')).toEqual([
      { key: 'earlier', title: 'Anterior', description: 'Já aguardava.' },
      { key: 'duplicate', title: 'Primeira versão', description: 'Mantida.' },
      { key: 'new-one', title: 'Nova', description: 'Entrou agora.' },
    ]);
  });

  it('propagates achievement storage failure into the terminal cleanup channel', async () => {
    achievementStorageValues.clear();
    achievementStorage.setItem.mockRejectedValueOnce(new Error('storage unavailable'));
    const navigate = vi.fn();
    const controller = createChatExitController({
      initialStatus: 'active',
      postAbandon: vi.fn(),
      postFinish: vi.fn().mockResolvedValue({ status: 'completed', achievementsUnlocked: [{ key: 'new-one' }] }),
      reconcileStatus: vi.fn(),
      cleanupAbandon: vi.fn(),
      completeFinish: (result) => runTerminalCleanup([
        { family: 'achievements-storage', run: () => storePendingAchievements(result.achievementsUnlocked as never[], { userId: 'u', profileId: 'p' }) },
      ]),
      navigate,
    });

    controller.requestFinish();
    await controller.finish();

    expect(navigate).toHaveBeenCalledWith({
      pathname: '/summary',
      params: { conversationId: '', cleanupNotice: 'A conversa foi encerrada, mas parte da limpeza local não foi concluída.' },
    });
  });

  it('recovers persisted achievements before completing a reconciled finish', async () => {
    const recovered = [{ key: 'first-chat', title: 'Primeira conversa', description: 'Concluiu uma conversa.' }];
    achievementStorageValues.clear();
    achievementStorageValues.set('talkito:pending-achievements:u:p', JSON.stringify([{ key: 'queued', title: 'Na fila', description: 'Anterior.' }]));
    const completeFinish = vi.fn(async (result) => {
      if (result.achievementsUnlocked?.length) await storePendingAchievements(result.achievementsUnlocked as never[], { userId: 'u', profileId: 'p' });
    });
    const postFinish = vi.fn().mockRejectedValue(new Error('Resposta perdida'));
    const recoverFinishResult = vi.fn().mockResolvedValue({ status: 'completed', achievementsUnlocked: recovered });
    const controller = createChatExitController({
      conversationId: 'conversation-1',
      initialStatus: 'active',
      postAbandon: vi.fn(),
      postFinish,
      reconcileStatus: vi.fn().mockResolvedValue('completed'),
      recoverFinishResult,
      cleanupAbandon: vi.fn(),
      completeFinish,
      navigate: vi.fn(),
    });

    controller.requestFinish();
    await controller.finish();
    await controller.finish();

    expect(postFinish).toHaveBeenCalledOnce();
    expect(recoverFinishResult).toHaveBeenCalledOnce();
    expect(completeFinish).toHaveBeenCalledWith(expect.objectContaining({ achievementsUnlocked: recovered }));
    expect(JSON.parse(achievementStorageValues.get('talkito:pending-achievements:u:p') ?? '[]')).toEqual([
      { key: 'queued', title: 'Na fila', description: 'Anterior.' },
      ...recovered,
    ]);
  });

  it('cancels and awaits a teacher request before starting abandonment', async () => {
    const teacher = createTeacherRequestController();
    const request = teacher.begin();
    expect(request).not.toBeNull();
    const order: string[] = [];
    request!.signal.addEventListener('abort', () => order.push('teacher-aborted'));
    const controller = createChatExitController({
      initialStatus: 'active',
      postAbandon: vi.fn(async () => { order.push('abandon-post'); return { status: 'abandoned' }; }),
      postFinish: vi.fn(),
      reconcileStatus: vi.fn(),
      prepareTerminal: () => teacher.cancelAndWait(),
      cleanupAbandon: vi.fn(),
      completeFinish: vi.fn(),
      navigate: vi.fn(),
    });

    controller.leave();
    const abandoning = controller.abandon();
    await Promise.resolve();
    expect(order).toEqual(['teacher-aborted']);
    expect(teacher.canClose()).toBe(false);

    teacher.finish(request!);
    await abandoning;
    expect(order).toEqual(['teacher-aborted', 'abandon-post']);
    expect(teacher.canClose()).toBe(true);
  });

  it('blocks mutations while suspended and becomes read-only when the server reports completion', async () => {
    const controller = createChatExitController({
      initialStatus: 'active',
      postAbandon: vi.fn(),
      postFinish: vi.fn(),
      reconcileStatus: vi.fn().mockResolvedValue('completed'),
      cleanupAbandon: vi.fn(),
      completeFinish: vi.fn(),
      navigate: vi.fn(),
    });

    controller.suspend();
    expect(controller.getSnapshot().canMutate).toBe(false);
    await controller.reconcile();
    expect(controller.getSnapshot()).toMatchObject({ status: 'completed', canMutate: false, needsReconciliation: false });
  });

  it('stores the finish result before invalidation/navigation and maps the summary destination', async () => {
    const order: string[] = [];
    const controller = createChatExitController({
      initialStatus: 'active',
      postAbandon: vi.fn(),
      postFinish: vi.fn().mockResolvedValue({
        status: 'completed',
        redirectTo: '/resumo?conversationId=conversation-1',
        achievementsUnlocked: [{ key: 'first-chat' }],
      }),
      reconcileStatus: vi.fn(),
      cleanupAbandon: vi.fn(),
      completeFinish: vi.fn(async () => { order.push('store-and-invalidate'); }),
      navigate: vi.fn((destination) => { order.push(`navigate:${destination.pathname}`); }),
    });

    controller.requestFinish();
    await controller.finish();

    expect(order).toEqual(['store-and-invalidate', 'navigate:/summary']);
    expect(controller.getSnapshot()).toMatchObject({ status: 'completed', dialog: null, canMutate: false });
  });

  it('maps only known web redirects to native destinations', () => {
    expect(mapChatRedirect('/', 'conversation-1')).toEqual({ pathname: '/home' });
    expect(mapChatRedirect('/resumo?conversationId=conversation-2', 'conversation-1')).toEqual({ pathname: '/summary', params: { conversationId: 'conversation-2' } });
    expect(mapChatRedirect('/unexpected', 'conversation-1', 'finish')).toEqual({ pathname: '/summary', params: { conversationId: 'conversation-1' } });
  });
});
