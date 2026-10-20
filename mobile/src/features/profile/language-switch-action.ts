export async function withProfileLanguageSwitchLock<T>(
  lock: { current: boolean },
  setPending: (pending: boolean) => void,
  operation: () => T | Promise<T>,
): Promise<T | undefined> {
  if (lock.current) return undefined;
  lock.current = true;
  setPending(true);
  try {
    return await operation();
  } finally {
    setPending(false);
    lock.current = false;
  }
}
