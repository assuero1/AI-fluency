import { useCallback, useEffect, useRef, useState } from 'react';

/** Show pull-to-refresh only for a refresh started by the user. */
export function useManualRefresh(refetch: () => Promise<unknown>) {
  const [refreshing, setRefreshing] = useState(false);
  const mounted = useRef(false);
  const inFlight = useRef(false);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const onRefresh = useCallback(() => {
    if (inFlight.current) return;
    inFlight.current = true;
    setRefreshing(true);
    void refetch().catch(() => undefined).finally(() => {
      inFlight.current = false;
      if (mounted.current) setRefreshing(false);
    });
  }, [refetch]);

  return { refreshing, onRefresh };
}
