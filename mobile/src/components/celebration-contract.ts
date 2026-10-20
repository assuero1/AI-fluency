import AsyncStorage from '@react-native-async-storage/async-storage';

type CelebrationStorage = Pick<typeof AsyncStorage, 'getItem' | 'setItem'>;

const queues = new Map<string, Promise<void>>();

export function celebrationPlan(input: { firstPresentation: boolean; reducedMotion: boolean }) {
  return {
    feedback: input.firstPresentation,
    animate: input.firstPresentation && !input.reducedMotion,
    particles: input.firstPresentation && !input.reducedMotion,
  };
}

export function claimCelebrationEvent(
  eventKey: string,
  scopeKey: string,
  storage: CelebrationStorage = AsyncStorage,
): Promise<boolean> {
  const key = `talkito:celebration:${encodeURIComponent(scopeKey)}`;
  const previous = queues.get(key) ?? Promise.resolve();
  let claimed = false;
  const current = previous.catch(() => undefined).then(async () => {
    const seen = parseKeys(await storage.getItem(key));
    if (seen.includes(eventKey)) return;
    claimed = true;
    await storage.setItem(key, JSON.stringify([...seen, eventKey].slice(-100)));
  });
  const tail = current.then(() => undefined, () => undefined);
  queues.set(key, tail);
  return current.then(() => claimed).finally(() => {
    if (queues.get(key) === tail) queues.delete(key);
  });
}

function parseKeys(value: string | null) {
  if (!value) return [] as string[];
  try {
    const parsed = JSON.parse(value) as unknown;
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : [];
  } catch {
    return [] as string[];
  }
}
