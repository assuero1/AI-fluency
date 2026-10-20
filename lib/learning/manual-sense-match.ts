import 'server-only';
import type { NativeLanguageCode } from '@talkito/contracts';
import { createChatCompletion } from '@/lib/ai/client';
import type { TeableRecord } from '@/lib/supabase/client';
import type { WordSenseFields } from './conversations';
import { LanguageContextError } from './native-language';
import { validateSenseMatch } from './sense-identity-match';

/** Compare meanings across languages without using the translated gloss as an ID. */
export async function matchManualSense(input: {
  lemma: string; translation: string; exampleSentence?: string; nativeLanguageCode: NativeLanguageCode;
  senses: readonly TeableRecord<WordSenseFields>[];
}) {
  if (!input.senses.length || input.senses.every(sense => (sense.fields.translation_locale ?? 'pt-BR') === input.nativeLanguageCode)) return null;
  try {
    const result = await createChatCompletion([
      { role: 'system', content: 'Compare the proposed word meaning with the existing senses, accounting for their different gloss languages and example contexts. A translation of an existing meaning is known_sense, never new_sense. Return JSON only: {"sense_status":"known_sense"|"new_sense","matchedSenseId":existing ID|null}. Use only IDs supplied for this word. Choose new_sense only when the proposed meaning is distinct.' },
      { role: 'user', content: JSON.stringify({ lemma: input.lemma, proposed: { translation: input.translation, translationLocale: input.nativeLanguageCode, context: input.exampleSentence ?? '' }, existing: input.senses.map(sense => ({ id: sense.id, translation: sense.fields.translation, translationLocale: sense.fields.translation_locale ?? 'pt-BR', context: sense.fields.example_sentence ?? '' })) }) },
    ], { temperature: 0, maxTokens: 180, disableThinking: true });
    const parsed: unknown = JSON.parse(result.content.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '').trim());
    const match = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? validateSenseMatch(parsed as Record<string, unknown>, input.senses) : null;
    if (!match) throw new Error('Invalid sense decision');
    return match;
  } catch {
    throw new LanguageContextError('sense_comparison_unavailable', 503);
  }
}
