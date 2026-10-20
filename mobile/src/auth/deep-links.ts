import { translateUi, type InterfaceLocale } from "@talkito/contracts";
export type RecoveryLink =
  | { type: 'recovery'; accessToken: string; refreshToken: string }
  | { type: 'recovery_code'; code: string }
  | { type: 'expired' }
  | { type: 'invalid'; reason: 'malformed' | 'wrong_path' | 'missing_credentials' };

export function parseRecoveryLink(rawUrl: string | null | undefined): RecoveryLink {
  if (!rawUrl) return { type: 'invalid', reason: 'missing_credentials' };
  let url: URL;
  try { url = new URL(rawUrl); } catch { return { type: 'invalid', reason: 'malformed' }; }

  const routeParts = [url.hostname, ...url.pathname.split('/')].filter(Boolean);
  if (!routeParts.includes('reset-password')) return { type: 'invalid', reason: 'wrong_path' };

  const query = new URLSearchParams(url.search);
  const fragment = new URLSearchParams(url.hash.replace(/^#/, ''));
  const parameter = (name: string) => fragment.get(name) ?? query.get(name);
  const errorCode = parameter('error_code') ?? '';
  const errorDescription = parameter('error_description') ?? '';
  if (/expired/i.test(errorCode) || /expired|expirado/i.test(errorDescription)) return { type: 'expired' };

  const accessToken = parameter('access_token');
  const refreshToken = parameter('refresh_token');
  if (accessToken && refreshToken && parameter('type') === 'recovery') {
    if (jwtIsExpired(accessToken)) return { type: 'expired' };
    return { type: 'recovery', accessToken, refreshToken };
  }

  const code = parameter('code');
  if (code) return { type: 'recovery_code', code };
  return { type: 'invalid', reason: 'missing_credentials' };
}

export function validateNewPassword(password: string, confirmation: string, locale: InterfaceLocale = "pt-BR"): string | null {
  if (password.length < 8) return translateUi(locale, "auth.newPasswordShort");
  if (password !== confirmation) return translateUi(locale, "auth.passwordMismatch");
  return null;
}

function jwtIsExpired(token: string) {
  const payload = token.split('.')[1];
  if (!payload) return false;
  try {
    const normalized = payload.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(payload.length / 4) * 4, '=');
    const decoded = JSON.parse(globalThis.atob(normalized)) as { exp?: unknown };
    return typeof decoded.exp === 'number' && decoded.exp * 1000 <= Date.now();
  } catch { return false; }
}
