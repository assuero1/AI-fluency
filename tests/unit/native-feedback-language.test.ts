import { describe, expect, it, vi } from 'vitest';
import { correctionExplanationNeedsTranslation, resolveCorrectionExplanation } from '../../lib/learning/correction-explanation';
describe('native feedback prose', () => {
  it('detects the observed Portuguese feedback in a Spanish session', () => {
    expect(correctionExplanationNeedsTranslation("Parece que você não escreveu uma tradução válida. Tente novamente traduzindo 'I read a book' para o espanhol.", 'es')).toBe(true);
    expect(correctionExplanationNeedsTranslation("Parece que você não escreveu uma tradução válida. Lembre-se de que '水' significa 'agua'.", 'es')).toBe(true);
  });
  it('keeps native prose and quoted foreign examples', () => {
    expect(correctionExplanationNeedsTranslation("Tu traducción no tiene sentido. Intenta de nuevo: 'I read a book'.", 'es')).toBe(false);
    expect(correctionExplanationNeedsTranslation("Sua tradução não corresponde. Tente novamente: 'Your book is here'.", 'pt-BR')).toBe(false);
    expect(correctionExplanationNeedsTranslation("Your translation needs a correction. Try again: 'você não escreveu'.", 'en')).toBe(false);
    expect(correctionExplanationNeedsTranslation('Your translation needs a correction. Please try again.', 'es')).toBe(true);
  });
  it('uses caller fallback without changing a judgment when repair fails', async () => {
    const translate = vi.fn().mockRejectedValue(new Error('offline'));
    expect(await resolveCorrectionExplanation('Você não escreveu uma tradução válida. Tente novamente.', 'auto', 'es', translate, 'Tu traducción no corresponde al sentido de esta frase.')).toBe('Tu traducción no corresponde al sentido de esta frase.');
    expect(translate).toHaveBeenCalled();
  });
});
