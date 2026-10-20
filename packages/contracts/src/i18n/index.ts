import { ptBR } from './pt-BR';
import { es } from './es';
import { en } from './en';
import type { InterfaceLocale, NativeLanguageCode } from '../languages';
import type { UiMessage, UiMessageKey, UiTranslationArgs } from './types';
export * from './types';
export const uiCatalogs = { 'pt-BR': ptBR, es, en } as const;
const placeholders = (text: string) => [...new Set([...text.matchAll(/\{(\w+)\}/g)].map(match => match[1]))].sort().join(',');
const forms = (message: UiMessage) => typeof message === 'string' ? [message] : Object.values(message);

// Android Hermes can provide Intl.NumberFormat without Intl.PluralRules.
// These are the cardinal "one" rules for the three supported UI locales.
function pluralCategory(locale: InterfaceLocale, count: number): Intl.LDMLPluralRule {
  if (typeof Intl.PluralRules === 'function') return new Intl.PluralRules(locale).select(count);
  const absolute = Math.abs(count);
  if (locale === 'pt-BR') return Math.floor(absolute) <= 1 ? 'one' : 'other';
  if (locale === 'es-ES') return absolute === 1 ? 'one' : 'other';
  return absolute === 1 && Number.isInteger(count) ? 'one' : 'other';
}

export function validateUiCatalogs(catalogs: Record<NativeLanguageCode, Record<string, UiMessage>>): string[] {
  const errors: string[] = [];
  for (const [code, catalog] of Object.entries(catalogs)) {
    for (const key of Object.keys(catalog)) if (!(key in ptBR)) errors.push(`${code}:${key}:unknown`);
    for (const [key, reference] of Object.entries(ptBR)) {
      const message = catalog[key];
      if (!message) { errors.push(`${code}:${key}:missing`); continue; }
      if (typeof message !== typeof reference) errors.push(`${code}:${key}:plural`);
      const expected = placeholders(forms(reference)[0]);
      if (forms(message).some(text => placeholders(text) !== expected)) errors.push(`${code}:${key}:placeholders`);
    }
  }
  return errors;
}

export function translateUi<K extends UiMessageKey>(locale: InterfaceLocale, key: K, ...args: UiTranslationArgs<K>): string {
  const code = locale === 'es-ES' ? 'es' : locale === 'en-US' ? 'en' : 'pt-BR';
  let message: UiMessage | undefined = uiCatalogs[code][key];
  if (!message) {
    if (process.env.NODE_ENV !== 'production') throw new Error(`Missing UI message: ${key}`);
    console.warn(JSON.stringify({ event: 'ui_message_missing', locale, key }));
    message = ptBR[key];
    if (!message) return String(key);
  }
  const params = (args[0] ?? {}) as Record<string, string | number>;
  if (typeof message !== 'string') {
    if (typeof params.count !== 'number' || !Number.isFinite(params.count)) throw new Error('Missing UI parameter: count');
    const category = pluralCategory(locale, params.count);
    message = message[category] ?? message.other;
  }
  return message.replace(/\{(\w+)\}/g, (_, name: string) => {
    if (!(name in params)) throw new Error(`Missing UI parameter: ${name}`);
    return typeof params[name] === 'number' ? new Intl.NumberFormat(locale).format(params[name]) : String(params[name]);
  });
}
