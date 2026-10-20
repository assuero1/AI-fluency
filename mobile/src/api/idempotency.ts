export type IdempotencySlot = {
  get(key: string): string;
  clear(key?: string): void;
};

export function createIdempotencySlot(createId: () => string = randomId): IdempotencySlot {
  let current: { key: string; id: string } | null = null;
  return {
    get(key) {
      if (!current || current.key !== key) current = { key, id: createId() };
      return current.id;
    },
    clear(key) {
      if (!key || current?.key === key) current = null;
    },
  };
}

function randomId() {
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}
