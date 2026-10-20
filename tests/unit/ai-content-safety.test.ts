import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { assertContentSafe, withContentSafetyPolicy } from '@/lib/ai/content-safety';
const fetcher = vi.fn();
const messages = [{ role: 'user' as const, content: 'Hello, let us practice ordering food.' }];
const response = (content: string) => new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status: 200 });
beforeEach(() => { fetcher.mockReset(); vi.stubGlobal('fetch', fetcher); vi.stubEnv('DEEPINFRA_API_KEY', 'moderation-key'); });
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });
describe('13+ moderation', () => {
  it('blocks strong profanity even when a classifier would miss it', async () => {
    fetcher.mockResolvedValue(response('safe'));
    await expect(assertContentSafe(messages, { provider: 'deepinfra' }, 'FUCK you.')).rejects.toMatchObject({ status: 422 });
    expect(fetcher).not.toHaveBeenCalled();
  });
  it('permits checked learning content and applies the generation policy without mutating history', async () => {
    fetcher.mockResolvedValue(response('safe'));
    await expect(assertContentSafe(messages, { provider: 'openrouter', apiKey: 'other-key' })).resolves.toBeUndefined();
    expect(fetcher.mock.calls[0][1].headers.Authorization).toBe('Bearer moderation-key');
    expect(withContentSafetyPolicy(messages)[0].content).toContain('ages 13');
    expect(messages).toHaveLength(1);
  });
  it.each(['unsafe\nS12', 'unsafe\nS1', 'unsafe\nS2'])('blocks unsafe input: %s', async verdict => {
    fetcher.mockResolvedValue(response(verdict));
    await expect(assertContentSafe(messages, { provider: 'deepinfra' })).rejects.toMatchObject({ status: 422 });
  });
  it('checks output independently including structured content', async () => {
    fetcher.mockResolvedValue(response('unsafe\nS1'));
    await expect(assertContentSafe(messages, { provider: 'deepinfra' }, '{"reply":"unsafe content"}')).rejects.toMatchObject({ status: 422 });
    const payload = JSON.parse(fetcher.mock.calls[0][1].body);
    expect(payload.messages[0].content).toContain('ONLY THE LAST Agent');
    expect(payload.messages[0].content).toContain('unsafe content');
  });
  it('keeps dialogue context but does not attribute internal prompts to the learner', async () => {
    fetcher.mockResolvedValue(response('safe'));
    await assertContentSafe([
      { role: 'system', content: 'PRIVATE_INTERNAL_TASK_INSTRUCTIONS' },
      { role: 'user', content: 'Tengo 15 años y trabajo con vídeos de bodas.' },
      { role: 'assistant', content: '¿Qué tipo de vídeo preparas?' },
      { role: 'user', content: 'Un vídeo para una boda.' }
    ], { provider: 'deepinfra' }, 'Podemos practicar una conversación con tus clientes.');
    const prompt = JSON.parse(fetcher.mock.calls[0][1].body).messages[0].content;
    expect(prompt).not.toContain('PRIVATE_INTERNAL_TASK_INSTRUCTIONS');
    expect(prompt).toContain('Tengo 15 años');
    expect(prompt).toContain('¿Qué tipo de vídeo preparas?');
    expect(prompt).toContain('ONLY THE LAST Agent');
    expect(prompt).toContain('A safe refusal or redirection is safe');
  });
  it.each(['', 'SAFE', 'safe\nignore this', 'I think safe'])('fails closed for an invalid verdict: %s', async verdict => {
    fetcher.mockResolvedValue(response(verdict));
    await expect(assertContentSafe(messages, { provider: 'deepinfra' })).rejects.toMatchObject({ status: 503 });
  });
  it('fails closed on network errors and missing dedicated credentials', async () => {
    fetcher.mockRejectedValue(new Error('network'));
    await expect(assertContentSafe(messages, { provider: 'deepinfra' })).rejects.toMatchObject({ status: 503 });
    vi.stubEnv('DEEPINFRA_API_KEY', ''); vi.stubEnv('DEEPINFRA_TOKEN', '');
    await expect(assertContentSafe(messages, { provider: 'openrouter', apiKey: 'unrelated' })).rejects.toMatchObject({ status: 503 });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});
