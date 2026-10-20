import { translateUi, type InterfaceLocale } from "@talkito/contracts";
export type AuthMode = 'login' | 'signup' | 'reset';

type AuthFields = {
  name?: string;
  email: string;
  password: string;
};

type ValidatedAuthFields =
  | { error: string }
  | { email: string; password?: string; name?: string };

export function validateAuthForm(mode: AuthMode, fields: AuthFields, locale: InterfaceLocale = "pt-BR"): ValidatedAuthFields {
  const email = fields.email.trim();
  const name = fields.name?.trim() ?? '';

  if (mode === 'signup' && !name) return { error: translateUi(locale, "auth.nameRequired") };
  if (!email) return { error: translateUi(locale, "auth.emailRequired") };
  if (mode === 'reset') return { email };
  if (!fields.password) return { error: translateUi(locale, "auth.credentialsRequired") };
  if (mode === 'signup' && fields.password.length < 8) {
    return { error: translateUi(locale, "auth.passwordShort") };
  }

  return mode === 'signup'
    ? { name, email, password: fields.password }
    : { email, password: fields.password };
}
