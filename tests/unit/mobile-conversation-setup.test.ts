import { describe, expect, it } from 'vitest';

import { buildConversationStart, createConversationStartController, createSingleFlightAction, mergeTopicSuggestion, validateConversationGoal, validatePracticeWordCount } from '../../mobile/src/features/home/contract';

describe('mobile conversation setup', () => {
  it('validates optional learner message goals from 1 through 50', () => {
    expect(validateConversationGoal(false, '')).toEqual({ valid: true, value: 0 });
    expect(validateConversationGoal(true, '12')).toEqual({ valid: true, value: 12 });
    expect(validateConversationGoal(true, '0').valid).toBe(false);
    expect(validateConversationGoal(true, '51').valid).toBe(false);
    expect(validateConversationGoal(true, '2.5').valid).toBe(false);
  });

  it('forces free practice to conversation and preserves simulation for a topic', () => {
    expect(buildConversationStart({ title: 'Conversa livre', mode: 'free_conversation' }, 'simulation', false, '')).toMatchObject({
      interactionMode: 'conversation',
      targetUserMessageCount: 0,
    });
    expect(buildConversationStart({ title: 'Hotel', mode: 'custom_topic' }, 'simulation', true, '8')).toMatchObject({
      title: 'Hotel',
      interactionMode: 'simulation',
      targetUserMessageCount: 8,
    });
  });

  it('limits optional practice words to the number of +0 words available', () => {
    expect(validatePracticeWordCount(false, '', 5)).toEqual({ valid: true, value: 0 });
    expect(validatePracticeWordCount(true, '3', 5)).toEqual({ valid: true, value: 3 });
    expect(validatePracticeWordCount(true, '6', 5).valid).toBe(false);
    expect(validatePracticeWordCount(true, '1', 0).valid).toBe(false);
    expect(buildConversationStart(
      { title: 'Hotel', mode: 'custom_topic' }, 'conversation', false, '',
      { enabled: true, input: '3', available: 5 },
    )).toMatchObject({ huntWordCount: 3 });
  });

  it('allows only one topic suggestion request while the first tap is pending', async () => {
    let calls = 0;
    let release!: (value: string) => void;
    const pending = new Promise<string>((resolve) => { release = resolve; });
    const action = createSingleFlightAction();

    const first = action.run(async () => { calls += 1; return pending; });
    const second = action.run(async () => { calls += 1; return 'duplicated'; });
    expect(action.pending()).toBe(true);
    expect(calls).toBe(1);
    await expect(second).resolves.toBeNull();
    release('Viagens');
    await expect(first).resolves.toBe('Viagens');
    expect(action.pending()).toBe(false);
  });

  it('allows one conversation POST and blocks cancellation while confirmation is pending', async () => {
    const controller = createConversationStartController();
    let posts = 0;
    let release!: () => void;
    const pending = new Promise<void>((resolve) => { release = resolve; });
    const first = controller.start(async () => { posts += 1; await pending; return 'conversation-1'; });
    const second = controller.start(async () => { posts += 1; return 'conversation-2'; });

    expect(controller.canCancel()).toBe(false);
    expect(posts).toBe(1);
    await expect(second).resolves.toBeNull();
    release();
    await expect(first).resolves.toBe('conversation-1');
    expect(controller.canCancel()).toBe(true);
  });

  it('puts a suggested topic first, removes duplicate titles and caps the visible list', () => {
    const existing = [
      { id: '1', title: 'Trabalho', meta: 'A', badge: 'B' },
      { id: '2', title: 'Viagens', meta: 'C', badge: 'D' },
      { id: '3', title: 'Rotina', meta: 'E', badge: 'F' },
    ];
    const suggestion = { id: '4', title: 'Viagens', meta: 'Nova', badge: 'IA' };
    expect(mergeTopicSuggestion(existing, suggestion)).toEqual([
      suggestion,
      existing[0],
      existing[2],
    ]);
  });
});
