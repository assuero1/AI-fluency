import { describe, expect, it } from 'vitest';
import { extractUserVocabularyCandidates, isVocabularyStopword } from '../../lib/learning/vocabulary-selection';
function message(text: string) { return { id: 'm', fields: { role: 'user' as const, text, conversation_id: 'c', user_id: 'u', audio_url: '', transcript_text: text, language_detected: '', tokens_used: 0, created_at: '' } }; }
describe('multilingual vocabulary extraction', () => {
  it('preserves Portuguese cognates that are lexical words in the target', () => {
    expect(isVocabularyStopword('sim', 'en', 'pt-BR')).toBe(false);
    expect(isVocabularyStopword('sou', 'fr', 'en')).toBe(false);
  });
  it('segments Chinese words instead of treating a sentence as one lemma', () => {
    const tokens = extractUserVocabularyCandidates([message('我喜欢猫')], [], 'zh', 'en').map(item => item.text);
    expect(tokens).toContain('猫');
    expect(tokens).not.toContain('我喜欢猫');
  });
  it('keeps Hindi vowel marks intact', () => {
    const tokens = extractUserVocabularyCandidates([message('मुझे किताब पसंद है')], [], 'hi', 'es').map(item => item.text);
    expect(tokens).toContain('किताब');
  });
});
