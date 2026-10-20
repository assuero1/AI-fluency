import { describe, expect, it } from 'vitest';
import { aggregateDailyFeedback, normalizeSummary, parseFeedbackLanguageHistory } from '../../lib/learning/feedback';
const identity = { user_id: 'u', language_profile_id: 'p', date: '2026-10-10', created_at: '2026-10-10T10:00:00Z' };
describe('daily feedback original language history', () => {
  it('preserves prior-language text while keeping one day’s counters and score weights', () => {
    const pt = aggregateDailyFeedback(undefined, { ...normalizeSummary({}, [], []), suggested_topics: [{ title: 'Rotina', reason: 'Praticar' }] }, 3, 0, identity, { nativeLanguageCode: 'pt-BR', conversationId: 'pt-conv' });
    const es = aggregateDailyFeedback(pt, normalizeSummary({}, [], [], 'es'), 2, 1, identity, { nativeLanguageCode: 'es', conversationId: 'es-conv' });
    expect(es.native_language_code).toBe('es');
    expect(es.new_words_count).toBe(5);
    expect(es.suggested_topics).not.toContain('Rotina');
    const history = JSON.parse(es.content_language_snapshots!);
    expect(history['pt-conv'].nativeLanguageCode).toBe('pt-BR');
    expect(history['pt-conv'].strengths).toContain('Você');
    expect(history['es-conv'].nativeLanguageCode).toBe('es');
    expect(history['es-conv'].strengths).toContain('Mantuviste');
    expect(es.correction_score).toBe(pt.correction_score);
  });
});

it('reads original feedback DTO without translating text and rejects corrupt entries', () => {
  const history = parseFeedbackLanguageHistory(JSON.stringify({
    old: { nativeLanguageCode: 'pt-BR', strengths: 'Você manteve o ritmo.', recommended_focus: 'Rotina', recurring_errors: ['artigos', 9], suggested_topics: [{title:'Casa', reason:'Praticar'}, {}] },
    current: { nativeLanguageCode: 'en', strengths: 'You kept a steady pace.' },
    bad: { nativeLanguageCode: 'fr', strengths: 'Invalid native' }
  }));
  expect(history).toHaveLength(2);
  expect(history[0]).toMatchObject({conversationId:'old',nativeLanguageCode:'pt-BR',strengths:'Você manteve o ritmo.',recommendedFocus:'Rotina',recurringErrors:['artigos'],suggestedTopics:[{title:'Casa',reason:'Praticar'}]});
  expect(parseFeedbackLanguageHistory('{')).toEqual([]);
  expect(parseFeedbackLanguageHistory('[]')).toEqual([]);
});
