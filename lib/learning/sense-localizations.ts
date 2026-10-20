import { assertVerifiedMeanings } from "./meaning-verification";
import 'server-only';
import { createHash } from 'node:crypto';
import { isNativeLanguageCode, type NativeLanguageCode } from '@talkito/contracts';
import { createChatCompletion } from '@/lib/ai/client';
import { getTeableClient } from '@/lib/supabase/client';
import type { WordFields, WordSenseFields } from './conversations';
import { LanguageContextError } from './native-language';

export function senseTranslationHash(sense: Pick<WordSenseFields, 'translation' | 'translation_locale' | 'example_sentence'>) {
  const translation = sense.translation.normalize('NFC');
  const context = sense.example_sentence ?? '';
  return createHash('sha256').update(`2|${sense.translation_locale ?? 'pt-BR'}|${Buffer.byteLength(translation)}:${translation}|${Buffer.byteLength(context)}:${context}`).digest('hex');
}
export async function resolveSenseLocalization(input: { userId: string; profileId: string; senseId: string; nativeLanguageCode: NativeLanguageCode }): Promise<{ translation: string; nativeLanguageCode: NativeLanguageCode; source: 'original' | 'localized' }> {
  if (!isNativeLanguageCode(input.nativeLanguageCode)) throw new LanguageContextError('invalid_native_language', 400);
  const client = getTeableClient();
  const sense = await client.getRecord<WordSenseFields>('wordSenses', input.senseId);
  const word = await client.getRecord<WordFields>('words', sense.fields.word_id);
  if (sense.fields.user_id !== input.userId || word.fields.user_id !== input.userId || word.fields.language_profile_id !== input.profileId) throw new LanguageContextError('sense_not_found', 404);
  const originalLocale = sense.fields.translation_locale ?? 'pt-BR';
  if (originalLocale === input.nativeLanguageCode) return { translation: sense.fields.translation, nativeLanguageCode: input.nativeLanguageCode, source: 'original' };
  const hash = senseTranslationHash(sense.fields);
  const cached = await client.getSenseLocalization(input.senseId, input.nativeLanguageCode);
  if (cached?.sourceTranslationHash === hash) return { translation: cached.translation, nativeLanguageCode: input.nativeLanguageCode, source: 'localized' };
  try {
    const result = await createChatCompletion([
      { role: 'system', content: `Traduza apenas o significado indicado para ${{ 'pt-BR': 'português brasileiro', es: 'espanhol', en: 'inglês' }[input.nativeLanguageCode]}. Preserve o sentido específico, sem acrescentar outros sentidos. A frase é contexto, não é o texto a traduzir. Responda apenas com a tradução do significado, sem markdown.` },
      { role: 'user', content: JSON.stringify({ word: word.fields.display_text || word.fields.lemma, meaning: sense.fields.translation, sourceLanguage: originalLocale, context: sense.fields.example_sentence ?? '' }) },
    ], { temperature: 0, maxTokens: 160, disableThinking: true });
    const translation = result.content.trim();
    if (!translation || translation.length > 1200) throw new Error('Invalid gloss');
    const profile = await client.getRecord<import('./profile').LanguageProfileFields>('languageProfiles', input.profileId);
    await assertVerifiedMeanings([{ id: sense.id, lemma: word.fields.display_text || word.fields.lemma, translation, context: sense.fields.example_sentence }], profile.fields.language_code, input.nativeLanguageCode);
    const saved = await client.saveSenseLocalization({ ...input, translation, sourceTranslationHash: hash });
    return { translation: saved.translation, nativeLanguageCode: input.nativeLanguageCode, source: 'localized' };
  } catch {
    throw new LanguageContextError('translation_unavailable', 503);
  }
}

/** Presentation projection only: callers must keep originals for persistence. */
export async function projectSensesForNativeLanguage(input: {
  userId: string; profileId: string; words: import('@/lib/supabase/client').TeableRecord<WordFields>[];
  sensesByWord: Map<string, import('@/lib/supabase/client').TeableRecord<WordSenseFields>[]>;
  nativeLanguageCode: NativeLanguageCode;
  tolerateUnavailable?: boolean;
}) {
  const { createWordSense, synthesizeLegacySense } = await import('./word-senses');
  const projected = new Map<string, import('@/lib/supabase/client').TeableRecord<WordSenseFields>[]>();
  const pending: Array<{ wordId: string; sense: import('@/lib/supabase/client').TeableRecord<WordSenseFields> }> = [];
  for (const word of input.words) {
    let senses = input.sensesByWord.get(word.id) ?? [];
    if (!senses.length && (word.fields.translation_locale ?? 'pt-BR') !== input.nativeLanguageCode) {
      try {
        const profile = await getTeableClient().getRecord<import('./profile').LanguageProfileFields>('languageProfiles', input.profileId);
        await assertVerifiedMeanings([{ id: word.id, lemma: word.fields.display_text || word.fields.lemma, translation: word.fields.translation || '' }], profile.fields.language_code, word.fields.translation_locale ?? 'pt-BR');
        const primary = await createWordSense({ ...synthesizeLegacySense(word), source: 'backfill' });
        senses = [primary];
      } catch (error) {
        if (!input.tolerateUnavailable) throw error;
        // Ephemeral exclusion only; never suspend the original SRS record.
        senses = [{ id: '', fields: { ...synthesizeLegacySense(word), review_state: 'suspended' } }];
      }
    }
    const copies = senses.map(sense => ({ ...sense, fields: { ...sense.fields } }));
    projected.set(word.id, copies);
    for (const sense of copies) if (sense.fields.review_state !== 'suspended' && (sense.fields.translation_locale ?? 'pt-BR') !== input.nativeLanguageCode) pending.push({ wordId: word.id, sense });
  }
  let index = 0;
  await Promise.all(Array.from({ length: Math.min(3, pending.length) }, async () => {
    while (index < pending.length) {
      const item = pending[index++];
      try {
        const localized = await resolveSenseLocalization({ userId: input.userId, profileId: input.profileId, senseId: item.sense.id, nativeLanguageCode: input.nativeLanguageCode });
        item.sense.fields = { ...item.sense.fields, translation: localized.translation, translation_locale: localized.nativeLanguageCode };
      } catch (error) {
        if (!input.tolerateUnavailable) throw error;
        item.sense.fields = { ...item.sense.fields, review_state: 'suspended' };
      }
    }
  }));
  return projected;
}
