import type { FlashcardType } from './flashcards';

export const nativeLanguageCodes = ['pt-BR', 'es', 'en'] as const;
export const targetLanguageCodes = ['en', 'es', 'fr', 'it', 'ja', 'zh', 'hi'] as const;
export type NativeLanguageCode = typeof nativeLanguageCodes[number];
export type TargetLanguageCode = typeof targetLanguageCodes[number];
export type InterfaceLocale = 'pt-BR' | 'es-ES' | 'en-US';
export type LanguageContext = {
  nativeLanguageCode: NativeLanguageCode;
  interfaceLocale: InterfaceLocale;
  targetLanguageCode: TargetLanguageCode;
  languageSettingsVersion: number;
};
export type SessionLanguageSnapshot = {
  nativeLanguageCode: NativeLanguageCode;
  targetLanguageCode: TargetLanguageCode;
  contentContractVersion: 2;
};
export type LegacySessionSnapshot = {
  nativeLanguageCode: 'pt-BR';
  targetLanguageCode: TargetLanguageCode;
  contentContractVersion: 1;
};
export const nativeLanguages = [
  { code: 'pt-BR', name: 'Português (Brasil)' },
  { code: 'es', name: 'Español' },
  { code: 'en', name: 'English' },
] as const;

/** Write validation deliberately does not accept read aliases. */
export function isNativeLanguageCode(value: unknown): value is NativeLanguageCode {
  return nativeLanguageCodes.some(code => code === value);
}
export function isTargetLanguageCode(value: unknown): value is TargetLanguageCode {
  return targetLanguageCodes.some(code => code === value);
}
export function normalizeNativeLanguage(value: unknown): NativeLanguageCode {
  if (typeof value !== 'string') return 'pt-BR';
  const base = value.trim().replace(/_/g, '-').toLowerCase().split('-')[0];
  return base === 'es' || base === 'en' ? base : 'pt-BR';
}
export function interfaceLocaleFor(code: NativeLanguageCode): InterfaceLocale {
  return { 'pt-BR': 'pt-BR', es: 'es-ES', en: 'en-US' }[code] as InterfaceLocale;
}
export function speechLocaleFor(code: NativeLanguageCode | TargetLanguageCode): string {
  return { 'pt-BR': 'pt-BR', es: 'es-ES', en: 'en-US', fr: 'fr-FR', it: 'it-IT', ja: 'ja-JP', zh: 'zh-CN', hi: 'hi-IN' }[code];
}
export function answerLanguageFor(type: FlashcardType, snapshot: SessionLanguageSnapshot | LegacySessionSnapshot): NativeLanguageCode | TargetLanguageCode {
  return type === 'target_to_native' || type === 'listening' ? snapshot.nativeLanguageCode : snapshot.targetLanguageCode;
}

/** Additive fields: absence in a legacy response always means PT/contract 1. */
export type SessionLanguageMetadata = {
  nativeLanguageCode?: NativeLanguageCode;
  targetLanguageCode?: TargetLanguageCode;
  contentContractVersion?: 1 | 2;
};
