import { useEffect, useSyncExternalStore, type ReactNode } from 'react';
import { AppState } from 'react-native';

import { useLearningSession } from '@/auth/learning-session';
import { billingController } from './purchases';
import type { BillingSnapshot } from './controller';

const signedOut: BillingSnapshot = { userId: null, status: 'idle', mode: null, customerInfo: null, offering: null, busy: null, error: null };

export function BillingLifecycle({ children }: { children: ReactNode }) {
  const { session } = useLearningSession();
  const userId = session?.user.id ?? null;
  useEffect(() => {
    void billingController.setUserId(userId);
  }, [userId]);
  useEffect(() => {
    const listener = AppState.addEventListener('change', (state) => {
      if (state === 'active' && billingController.getSnapshot().userId) void billingController.refresh();
    });
    return () => listener.remove();
  }, []);
  return children;
}

export function useBilling() {
  const { session } = useLearningSession();
  const snapshot = useSyncExternalStore(billingController.subscribe, billingController.getSnapshot, () => signedOut);
  // Effects run after rendering: never expose the previous account in that interval.
  return snapshot.userId === session?.user.id ? snapshot : signedOut;
}
