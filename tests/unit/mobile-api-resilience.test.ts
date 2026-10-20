import { describe, expect, it } from 'vitest';

import { ApiRequestError, createNetworkError, isRetryableStatus, shouldHandleSessionExpiry, shouldRetryApiQuery } from '../../mobile/src/api/errors';
import { resolveRequestTimeoutMs } from '../../mobile/src/api/request-timeout';
import { deriveDeviceConnectivity } from '../../mobile/src/network/policy';

describe('mobile API resilience', () => {
  it('classifies temporary HTTP failures for safe query retries', () => {
    expect(isRetryableStatus(408)).toBe(true);
    expect(isRetryableStatus(429)).toBe(true);
    expect(isRetryableStatus(503)).toBe(true);
    expect(isRetryableStatus(400)).toBe(false);
    expect(isRetryableStatus(401)).toBe(false);
  });

  it('retries a temporary query once and never retries a permanent failure', () => {
    const temporary = new ApiRequestError('temporário', { retryable: true });
    const permanent = new ApiRequestError('permanente', { retryable: false });

    expect(shouldRetryApiQuery(0, temporary)).toBe(true);
    expect(shouldRetryApiQuery(1, temporary)).toBe(false);
    expect(shouldRetryApiQuery(0, permanent)).toBe(false);
  });

  it('gives distinct guidance for timeout and unavailable connection', () => {
    expect(createNetworkError(true).message).toContain('demorou demais');
    expect(createNetworkError(false).message).toContain('Sem conexão');
  });

  it('handles one expired session per access token', () => {
    expect(shouldHandleSessionExpiry(401, 'token-a', null)).toBe(true);
    expect(shouldHandleSessionExpiry(401, 'token-a', 'token-a')).toBe(false);
    expect(shouldHandleSessionExpiry(403, 'token-a', null)).toBe(false);
    expect(shouldHandleSessionExpiry(401, 'token-b', 'token-a')).toBe(true);
  });

  it('derives the offline banner only from the device network state', () => {
    expect(deriveDeviceConnectivity({ isConnected: true, isInternetReachable: true })).toEqual({
      isConnected: true,
      isInternetReachable: true,
      isOffline: false,
    });
    expect(deriveDeviceConnectivity({ isConnected: false, isInternetReachable: false }).isOffline).toBe(true);
  });
});

describe('conversation request deadlines', () => {
  it.each([
    '/api/conversations/start',
    '/api/conversations/abc/messages',
    '/api/conversations/abc/teacher/messages',
    '/api/conversations/abc/actions',
    '/api/conversations/abc/end',
  ])('allows the server completion and empty-response retry for %s', (path) => {
    expect(resolveRequestTimeoutMs(path, 'POST')).toBe(60_000);
  });

  it('keeps reads, unrelated mutations and explicit deadlines unchanged', () => {
    expect(resolveRequestTimeoutMs('/api/conversations/abc/messages')).toBe(20_000);
    expect(resolveRequestTimeoutMs('/api/voice/captioned', 'POST')).toBe(20_000);
    expect(resolveRequestTimeoutMs('/api/conversations/abc/abandon', 'POST')).toBe(20_000);
    expect(resolveRequestTimeoutMs('/api/conversations/abc/messages', 'POST', 1200)).toBe(1200);
  });
});

it('localizes network errors while preserving retry policy', () => {
 expect(createNetworkError(true, 'en-US').message).toContain('connection took too long');
 expect(createNetworkError(false, 'es-ES').message).toContain('Sin conexión');
 expect(createNetworkError(false, 'es-ES').retryable).toBe(true);
});

it('does not sign out a new account after an old token expires', () => {
 expect(shouldHandleSessionExpiry(401, 'old-token', null, 'new-token')).toBe(false);
 expect(shouldHandleSessionExpiry(401, '__missing_session__', null, 'new-token')).toBe(false);
 expect(shouldHandleSessionExpiry(401, 'same-token', null, 'same-token')).toBe(true);
});


describe('vocabulary AI request deadlines', () => {
  it.each([
    ['/api/conversations/abc/vocabulary/candidates', 'GET'],
    ['/api/conversations/abc/vocabulary/candidates', 'POST'],
    ['/api/conversations/abc/vocabulary', 'POST'],
    ['/api/conversations/abc/vocabulary/selection', 'POST'],
  ])('allows sequential analysis, repair and meaning verification for %s %s', (path, method) => {
    expect(resolveRequestTimeoutMs(path, method)).toBe(120_000);
  });

  it('keeps input-only reads, background preparation and unrelated methods bounded', () => {
    expect(resolveRequestTimeoutMs('/api/conversations/abc/vocabulary/candidates?mode=input')).toBe(20_000);
    expect(resolveRequestTimeoutMs('/api/conversations/abc/vocabulary/candidates', 'DELETE')).toBe(20_000);
    expect(resolveRequestTimeoutMs('/api/conversations/abc/vocabulary', 'GET')).toBe(20_000);
    expect(resolveRequestTimeoutMs('/api/practice/new-words', 'POST')).toBe(20_000);
    expect(resolveRequestTimeoutMs('/api/practice/flashcards', 'POST')).toBe(20_000);
    expect(resolveRequestTimeoutMs('/api/conversations/abc/vocabulary', 'POST', 1200)).toBe(1200);
  });
});


it('budgets synchronous practice verification without extending completion or background generation', () => {
  expect(resolveRequestTimeoutMs('/api/practice/new-words/judge', 'POST')).toBe(120_000);
  expect(resolveRequestTimeoutMs('/api/practice/flashcards/attempt', 'POST')).toBe(60_000);
  expect(resolveRequestTimeoutMs('/api/practice/new-words/complete', 'POST')).toBe(20_000);
  expect(resolveRequestTimeoutMs('/api/practice/flashcards/preview', 'POST')).toBe(20_000);
});
