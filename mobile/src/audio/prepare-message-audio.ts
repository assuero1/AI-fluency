import { splitIntoSentences } from '@talkito/contracts';
import { requestCaptionedSpeech } from '../api/speech';
import { createSegmentedAudioAdapter } from './AudioCoordinator';
import { getSupabaseClient } from '../auth/client';
import type { LearningScope } from '../api/query-keys';

// Bound the extra wait: text must remain usable if the voice service is slow.
export async function prepareMessageAudio(input: { id: string; text: string; languageCode: string; scope: LearningScope; signal: AbortSignal; budgetMs?: number }) {
  const first = splitIntoSentences(input.text)[0];
  if (!first || input.signal.aborted) return false;
  const controller = new AbortController();
  const cancel = () => controller.abort();
  input.signal.addEventListener('abort', cancel, { once: true });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const work = (async () => {
    const part = await requestCaptionedSpeech({ text: first, languageCode: input.languageCode, scope: input.scope, signal: controller.signal });
    const adapter = createSegmentedAudioAdapter(async () => {
      const session = (await getSupabaseClient().auth.getSession()).data.session;
      if (!session) throw new Error('Sessão indisponível.');
      return { Authorization: `Bearer ${session.access_token}` };
    });
    if (controller.signal.aborted) return false;
    await adapter.preload?.(part, { ownerId: `message-audio:${input.id}`, signal: controller.signal });
    return !controller.signal.aborted;
  })().catch(() => false);
  try {
    return await Promise.race([work, new Promise<false>((resolve) => { timer = setTimeout(() => { controller.abort(); resolve(false); }, input.budgetMs ?? 900); })]);
  } finally {
    if (timer) clearTimeout(timer);
    input.signal.removeEventListener('abort', cancel);
  }
}
