import type { TeableRecord } from '@/lib/supabase/client';
import type { WordFields, WordSenseFields } from './conversations';
import { verifyVocabularyMeanings } from './meaning-verification';
import { synthesizeLegacySense } from './word-senses';

/** Keep approval decisions separate from SRS: excluding a meaning never erases progress. */
export async function selectVerifiedReviewSenses(
  words: TeableRecord<WordFields>[], sensesByWord: Map<string, TeableRecord<WordSenseFields>[]>, targetLanguage: string, nativeLanguage: string,
) {
  const entries = words.flatMap(word => {
    const senses = sensesByWord.get(word.id) ?? [];
    return (senses.length ? senses : [{ id: '', fields: synthesizeLegacySense(word) }])
      .filter(sense => sense.fields.review_state !== 'suspended')
      .map((sense, index) => ({ word, sense, candidate: {
        id: `${word.id}:${index}`, lemma: word.fields.display_text || word.fields.lemma,
        translation: sense.fields.translation || '', partOfSpeech: sense.fields.part_of_speech, context: sense.fields.example_sentence,
      } }));
  });
  const verdicts = await verifyVocabularyMeanings(entries.map(entry => entry.candidate), targetLanguage, nativeLanguage, { tolerateUnavailable: true });
  const approved = new Map<string, TeableRecord<WordSenseFields>[]>();
  for (const entry of entries) if (verdicts.get(entry.candidate.id)?.verdict === 'valid') {
    approved.set(entry.word.id, [...(approved.get(entry.word.id) ?? []), entry.sense]);
  }
  return { words: words.filter(word => approved.has(word.id)), sensesByWord: approved };
}
