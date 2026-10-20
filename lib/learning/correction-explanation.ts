import type { NativeLanguageCode } from '@talkito/contracts';

const fallback = {
  'pt-BR': 'A forma corrigida soa mais natural no contexto.',
  es: 'La forma corregida suena más natural en este contexto.',
  en: 'The corrected form sounds more natural in this context.'
};

/** Target examples may use other scripts; explanatory prose must use Latin script. */
const proseMarkers: Record<NativeLanguageCode, Set<string>> = {
  'pt-BR': new Set('você vocês não tradução traduções tente novamente escreveu lembre português palavra precisa corrigida correto correta passado ação aconteceu ontem porque para que uma sem'.split(' ')),
  es: new Set('tú traducción traducciones intenta vuelve escribiste recuerda español inglés necesitas usaste debes correcta correcto dice escribe sin letra una que del porque para el en existe'.split(' ')),
  en: new Set('your translation translations please again try means does doesn needs corrected the past tense because this action happened yesterday should instead use to after infinitive without with must verb spelling sentence'.split(' '))
};
const otherProseMarkers = [
  new Set('vous votre faut utilisez infinitif passé parce hier sans cette phrase'.split(' ')),
  new Set('il gli della nella usa passato perché ieri senza questa frase'.split(' ')),
];

export function correctionExplanationNeedsTranslation(text: string, nativeLanguageCode: NativeLanguageCode = 'pt-BR') {
  const prose = text.replace(/「[^」]*」|『[^』]*』|“[^”]*”|‘[^’]*’|"[^"]*"|'[^']*'|\([^)]*\)|（[^）]*）/gu, '');
  const letters = prose.match(/\p{L}/gu) ?? [];
  if (!letters.length) return /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Devanagari}]/u.test(text);
  const foreign = letters.filter(letter => !/\p{Script=Latin}/u.test(letter)).length;
  if (foreign > 0 && foreign >= letters.length / 2) return true;
  const words = new Set(prose.toLocaleLowerCase().normalize('NFC').match(/\p{L}+/gu) ?? []);
  const score = (code: NativeLanguageCode) => [...proseMarkers[code]].filter(word => words.has(word)).length;
  const nativeScore = score(nativeLanguageCode);
  return (['pt-BR', 'es', 'en'] as const).some(code => code !== nativeLanguageCode && score(code) >= 2 && score(code) > nativeScore)
    || otherProseMarkers.some(markers => {
      const foreignScore = [...markers].filter(word => words.has(word)).length;
      return foreignScore >= 2 && foreignScore > nativeScore;
    });
}

export async function resolveCorrectionExplanation(
  text: string | undefined,
  targetLanguageCode: string,
  nativeLanguageCode: NativeLanguageCode,
  translate: (text: string, source: string, native: NativeLanguageCode) => Promise<{translation: string}>,
  fallbackText = fallback[nativeLanguageCode],
  options: { alwaysTranslate?: boolean } = {}
) {
  const explanation = text?.trim();
  if (!explanation) return fallbackText;
  if (!options.alwaysTranslate && !correctionExplanationNeedsTranslation(explanation, nativeLanguageCode)) return explanation;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const result = await Promise.race([
      translate(explanation, options.alwaysTranslate ? 'auto' : targetLanguageCode, nativeLanguageCode),
      new Promise<never>((_resolve, reject) => { timer = setTimeout(() => reject(new Error('Correction explanation deadline')), 5_000); })
    ]);
    const translated = result.translation.trim();
    if (translated && !correctionExplanationNeedsTranslation(translated, nativeLanguageCode)) return translated;
  } catch {
    // Preserve the original/corrected fragments even when auxiliary translation fails.
  } finally {
    if (timer) clearTimeout(timer);
  }
  return fallbackText;
}
