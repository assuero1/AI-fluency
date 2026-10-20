import { QueryClient } from '@tanstack/react-query';

import { shouldRetryApiQuery } from './errors';

export function createMobileQueryClient() {
  return new QueryClient({
    defaultOptions: {
      // Keep recently visited screens ready without refetching on every short app switch.
      // Learning mutations invalidate the affected domains explicitly.
      queries: { retry: shouldRetryApiQuery, staleTime: 5 * 60_000, gcTime: 30 * 60_000, refetchOnWindowFocus: true, refetchOnReconnect: true },
      // `always` executes once and surfaces the offline error immediately. It
      // prevents TanStack from parking a POST and replaying it on reconnection.
      mutations: { retry: false, networkMode: 'always' },
    },
  });
}

export const mobileQueryClient = createMobileQueryClient();
