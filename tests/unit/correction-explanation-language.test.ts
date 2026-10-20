import { describe, expect, it, vi } from 'vitest';
import { correctionExplanationNeedsTranslation, resolveCorrectionExplanation } from '../../lib/learning/correction-explanation';
describe('correction explanation language', () => {
  it('always normalizes chat correction explanations, including short ambiguous prose', async () => {
    const translate = vi.fn().mockResolvedValue({ translation: "O verbo correto é 'pensar'." });
    const text = "'Piensar' no existe en español; el verbo correcto es 'pensar'.";
    expect(await resolveCorrectionExplanation(text, 'es', 'pt-BR', translate, undefined, { alwaysTranslate: true }))
      .toBe("O verbo correto é 'pensar'.");
    expect(translate).toHaveBeenCalledWith(text, 'auto', 'pt-BR');
  });
  it('uses the native fallback when normalization returns the observed Spanish prose again', async () => {
    const text = "'Piensar' no existe en español; el verbo correcto es 'pensar'.";
    expect(await resolveCorrectionExplanation(text, 'es', 'pt-BR', vi.fn().mockResolvedValue({ translation: text }), undefined, { alwaysTranslate: true }))
      .toBe('A forma corrigida soa mais natural no contexto.');
  });
  it.each([
    ['Use the past tense because this action happened yesterday.', 'pt-BR'],
    ['Recuerda que se dice "pensar", no "piensar".', 'pt-BR'],
    ['La forma correcta es "mañana", sin la letra extra al final.', 'en'],
    ['O correto é usar o passado porque a ação aconteceu ontem.', 'es'],
  ] as const)('detects foreign Latin-script explanations: %s', (text, native) => {
    expect(correctionExplanationNeedsTranslation(text, native)).toBe(true);
  });
  it.each([
    ['Use o passado porque a ação aconteceu ontem.', 'pt-BR'],
    ['La forma correcta es "pensar", sin una i extra.', 'es'],
    ['Use the past tense because this action happened yesterday.', 'en'],
    ['Use "the past tense" para falar de ontem.', 'pt-BR'],
    ['Use "pensar" para que a frase tenha sentido.', 'pt-BR'],
  ] as const)('retains native explanations and target examples: %s', (text, native) => {
    expect(correctionExplanationNeedsTranslation(text, native)).toBe(false);
  });
  it('detects target script prose while retaining quoted target examples in native prose', () => {
    expect(correctionExplanationNeedsTranslation('「昨日は過去なので過去形を使います。」')).toBe(true);
    expect(correctionExplanationNeedsTranslation('(昨天是过去。)')).toBe(true);
    expect(correctionExplanationNeedsTranslation('「昨日」は過去なので、動詞は過去形「行きました」を使います。')).toBe(true);
    expect(correctionExplanationNeedsTranslation('在中文里，表示过去发生的动作通常要加‘了’（le）。')).toBe(true);
    expect(correctionExplanationNeedsTranslation('Use “行きました” (ikimashita) para falar do passado.')).toBe(false);
    expect(correctionExplanationNeedsTranslation('Use “去了学校” to describe going to school.', 'en')).toBe(false);
  });
  it('repairs foreign prose in the session native language without changing the correction', async () => {
    const translate = vi.fn().mockResolvedValue({translation:'Use o passado para falar de ontem.'});
    expect(await resolveCorrectionExplanation('昨日は過去です。', 'ja', 'pt-BR', translate)).toBe('Use o passado para falar de ontem.');
    expect(translate).toHaveBeenCalledWith('昨日は過去です。', 'ja', 'pt-BR');
  });
  it('bounds auxiliary translation latency while preserving a native fallback', async () => {
    vi.useFakeTimers();
    try {
      const pending = resolveCorrectionExplanation('昨日は過去です。', 'ja', 'en', vi.fn(() => new Promise(() => undefined)));
      await vi.advanceTimersByTimeAsync(5_000);
      expect(await pending).toBe('The corrected form sounds more natural in this context.');
    } finally { vi.useRealTimers(); }
  });
  it('uses native fallback if translation fails or still returns foreign prose', async () => {
    expect(await resolveCorrectionExplanation('昨日は過去です。', 'ja', 'es', vi.fn().mockRejectedValue(new Error('offline')))).toBe('La forma corregida suena más natural en este contexto.');
    expect(await resolveCorrectionExplanation('昨天是过去。', 'zh', 'en', vi.fn().mockResolvedValue({translation:'昨天是过去。'}))).toBe('The corrected form sounds more natural in this context.');
  });
});
