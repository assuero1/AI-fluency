const flags = {
  EN: { country: 'Estados Unidos', asset: 'en' },
  ES: { country: 'Espanha', asset: 'es' },
  FR: { country: 'França', asset: 'fr' },
  IT: { country: 'Itália', asset: 'it' },
  JA: { country: 'Japão', asset: 'ja' },
  ZH: { country: 'China', asset: 'zh' },
  HI: { country: 'Índia', asset: 'hi' },
} as const;

export function languageFlagFor(code: string) {
  return flags[code.toUpperCase() as keyof typeof flags] ?? null;
}
