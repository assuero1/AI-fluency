const preferredRegions: Record<string, string> = {
  en: 'en-US', es: 'es-ES', fr: 'fr-FR', it: 'it-IT',
  ja: 'ja-JP', zh: 'zh-CN', hi: 'hi-IN', pt: 'pt-BR',
};

function normalize(locale: string) {
  return locale.replace(/_/g, '-').toLowerCase();
}

export function defaultSpeechLocale(locale: string) {
  return preferredRegions[normalize(locale)] ?? locale;
}

/** Return the device's exact identifier, keeping recognition in the lesson language. */
export function resolveSpeechLocale(requested: string, supported: readonly string[]) {
  const desired = normalize(requested);
  const language = desired.split('-')[0];
  const preferred = normalize(defaultSpeechLocale(requested));
  return supported.find((item) => normalize(item) === desired)
    ?? supported.find((item) => normalize(item) === preferred)
    ?? supported.find((item) => normalize(item).split('-')[0] === language)
    ?? null;
}
