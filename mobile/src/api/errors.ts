import { translateUi, type InterfaceLocale } from "@talkito/contracts";
export class ApiRequestError extends Error {
  readonly status?: number;
  readonly code?: string;
  readonly retryable: boolean;

  constructor(message: string, options: { status?: number; retryable?: boolean; code?: string } = {}) {
    super(message);
    this.name = 'ApiRequestError';
    this.status = options.status;
    this.code = options.code;
    this.retryable = options.retryable ?? false;
  }
}

export class ApiRequestCancelledError extends ApiRequestError {
  constructor(locale: InterfaceLocale = "pt-BR") {
    super(translateUi(locale, "network.cancelled"), { retryable: false });
    this.name = 'ApiRequestCancelledError';
  }
}

export function isRetryableStatus(status: number) {
  return status === 408 || status === 425 || status === 429 || status >= 500;
}

export function createNetworkError(timedOut: boolean, locale: InterfaceLocale = "pt-BR") {
  return new ApiRequestError(
    timedOut
      ? translateUi(locale, "network.timeout")
      : translateUi(locale, "network.disconnected"),
    { retryable: true },
  );
}

export function classifyRequestFailure({ callerAborted, timedOut }: { callerAborted: boolean; timedOut: boolean }, locale: InterfaceLocale = "pt-BR") {
  return callerAborted ? new ApiRequestCancelledError(locale) : createNetworkError(timedOut, locale);
}

export function shouldRetryApiQuery(failureCount: number, error: Error) {
  return failureCount < 1 && error instanceof ApiRequestError && error.retryable;
}

export function shouldHandleSessionExpiry(status: number, token: string, lastHandledToken: string | null, currentToken: string | null = token) {
  const stillCurrent = token === '__missing_session__' ? currentToken === null || currentToken === token : currentToken === token;
  return status === 401 && token !== lastHandledToken && stillCurrent;
}
