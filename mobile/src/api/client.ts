import { localizeLanguageApiError } from "@/i18n/api-errors";
import { translateUi, interfaceLocaleFor } from '@talkito/contracts';
import { learningScopeController } from '@/api/query-keys';
import { getSupabaseClient } from '@/auth/client';
import { ApiRequestError, classifyRequestFailure, isRetryableStatus, shouldHandleSessionExpiry } from '@/api/errors';
import { signOutLearningSession } from '@/auth/session-cleanup';

import { resolveRequestTimeoutMs } from '@/api/request-timeout';
let lastExpiredToken: string | null = null;

export type ApiRequestMetrics = {
  responseBytes: number;
  headersMs: number;
  downloadMs: number;
  parseMs: number;
  totalMs: number;
  serverTiming: string | null;
};

export type ApiRequestInit = RequestInit & {
  onMetrics?: (metrics: ApiRequestMetrics) => void;
  timeoutMs?: number;
};

async function handleSessionExpiry(token: string) {
  const currentToken = (await getSupabaseClient().auth.getSession()).data.session?.access_token ?? null;
  if (!shouldHandleSessionExpiry(401, token, lastExpiredToken, currentToken)) return;
  lastExpiredToken = token;
  void signOutLearningSession();
}

function apiBaseUrl() {
  const value = process.env.EXPO_PUBLIC_API_URL?.trim().replace(/\/+$/, '');
  if (!value) throw new Error('O serviço do Talkito não está configurado.');
  return value;
}

export async function apiRequest<T>(path: string, init?: ApiRequestInit): Promise<T> {
  const languageScope = learningScopeController.getSnapshot().scope;
  const locale = interfaceLocaleFor(languageScope?.nativeLanguageCode ?? "pt-BR");
  const startedAt = performance.now();
  const { onMetrics, timeoutMs, ...requestInit } = init ?? {};
  const { data } = await getSupabaseClient().auth.getSession();
  const token = data.session?.access_token;
  if (!token) {
    void handleSessionExpiry('__missing_session__').catch(() => undefined);
    throw new ApiRequestError(translateUi(locale, "network.expired"), { status: 401 });
  }

  const controller = new AbortController();
  let timedOut = false;
  let callerAborted = init?.signal?.aborted ?? false;
  const abortFromCaller = () => { callerAborted = true; controller.abort(); };
  init?.signal?.addEventListener('abort', abortFromCaller, { once: true });
  if (callerAborted) controller.abort();
  const timeout = setTimeout(() => { timedOut = true; controller.abort(); }, resolveRequestTimeoutMs(path, requestInit.method, timeoutMs));
  try {
    const response = await fetch(`${apiBaseUrl()}${path}`, {
      ...requestInit,
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        'X-Talkito-Learning-Contract': '2',
        ...(languageScope ? { 'X-Talkito-Language-Settings-Version': String(languageScope.languageSettingsVersion ?? 1), 'X-Talkito-Interface-Locale': interfaceLocaleFor(languageScope.nativeLanguageCode ?? 'pt-BR') } : {}),
        Authorization: `Bearer ${token}`,
        ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
        ...init?.headers,
      },
    });
    const headersAt = performance.now();
    let payload: (T & { error?: string; code?: string }) | null;
    if (onMetrics) {
      const raw = await response.text();
      const downloadedAt = performance.now();
      const parseStartedAt = performance.now();
      try {
        payload = JSON.parse(raw) as T & { error?: string; code?: string };
      } catch {
        payload = null;
      }
      const parsedAt = performance.now();
      onMetrics({
        responseBytes: utf8ByteLength(raw),
        headersMs: Number((headersAt - startedAt).toFixed(1)),
        downloadMs: Number((downloadedAt - headersAt).toFixed(1)),
        parseMs: Number((parsedAt - parseStartedAt).toFixed(1)),
        totalMs: Number((parsedAt - startedAt).toFixed(1)),
        serverTiming: response.headers.get('server-timing'),
      });
    } else {
      payload = (await response.json().catch(() => null)) as (T & { error?: string; code?: string }) | null;
    }
    if (!response.ok) {
      if (response.status === 401) void handleSessionExpiry(token).catch(() => undefined);
      throw new ApiRequestError(localizeLanguageApiError(payload?.code, payload?.error ?? 'Não foi possível acessar o Talkito.', languageScope?.nativeLanguageCode ?? 'pt-BR'), { code: payload?.code, status: response.status, retryable: isRetryableStatus(response.status) });
    }
    if (!payload) throw new ApiRequestError(translateUi(locale, "network.invalidResponse"), { retryable: true });
    return payload;
  } catch (error) {
    if (error instanceof ApiRequestError) throw error;
    throw classifyRequestFailure({ callerAborted, timedOut }, locale);
  } finally {
    clearTimeout(timeout);
    init?.signal?.removeEventListener('abort', abortFromCaller);
  }
}

function utf8ByteLength(value: string) {
  let bytes = 0;
  for (const character of value) {
    const codePoint = character.codePointAt(0) ?? 0;
    bytes += codePoint <= 0x7f ? 1 : codePoint <= 0x7ff ? 2 : codePoint <= 0xffff ? 3 : 4;
  }
  return bytes;
}
