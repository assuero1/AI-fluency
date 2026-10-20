import * as SecureStore from 'expo-secure-store';
import type { SupportedStorage } from '@supabase/supabase-js';

const CHUNK_SIZE = 1_800;
const META_SUFFIX = '.chunk-meta';

type ChunkMetadata = {
  version: 1;
  generation: string;
  chunks: number;
  length: number;
};

const locks = new Map<string, Promise<void>>();

function metadataKey(key: string) {
  return `${key}${META_SUFFIX}`;
}

function chunkKey(key: string, generation: string, index: number) {
  return `${key}.chunk.${generation}.${index}`;
}

function parseMetadata(value: string | null): ChunkMetadata | null {
  if (!value) return null;
  try {
    const parsed = JSON.parse(value) as Partial<ChunkMetadata>;
    if (
      parsed.version !== 1 ||
      typeof parsed.generation !== 'string' ||
      !Number.isInteger(parsed.chunks) ||
      !Number.isInteger(parsed.length) ||
      Number(parsed.chunks) < 1 ||
      Number(parsed.length) < 0
    ) {
      return null;
    }
    return parsed as ChunkMetadata;
  } catch {
    return null;
  }
}

async function removeGeneration(key: string, metadata: ChunkMetadata | null) {
  if (!metadata) return;
  await Promise.all(
    Array.from({ length: metadata.chunks }, (_, index) =>
      SecureStore.deleteItemAsync(chunkKey(key, metadata.generation, index)),
    ),
  );
}

async function withKeyLock<T>(key: string, operation: () => Promise<T>): Promise<T> {
  const previous = locks.get(key) ?? Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  const chain = previous.then(() => current);
  locks.set(key, chain);
  await previous;
  try {
    return await operation();
  } finally {
    release();
    if (locks.get(key) === chain) locks.delete(key);
  }
}

async function getItem(key: string): Promise<string | null> {
  return withKeyLock(key, async () => {
    const rawMetadata = await SecureStore.getItemAsync(metadataKey(key));
    const metadata = parseMetadata(rawMetadata);
    if (!metadata) {
      return SecureStore.getItemAsync(key);
    }

    const parts = await Promise.all(
      Array.from({ length: metadata.chunks }, (_, index) =>
        SecureStore.getItemAsync(chunkKey(key, metadata.generation, index)),
      ),
    );
    if (parts.some((part) => part === null)) {
      throw new Error('Secure session storage is incomplete. Sign in again.');
    }
    const value = parts.join('');
    if (value.length !== metadata.length) {
      throw new Error('Secure session storage failed its integrity check. Sign in again.');
    }
    return value;
  });
}

async function setItem(key: string, value: string): Promise<void> {
  return withKeyLock(key, async () => {
    const previous = parseMetadata(await SecureStore.getItemAsync(metadataKey(key)));
    const generation = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
    const chunks = Math.max(1, Math.ceil(value.length / CHUNK_SIZE));

    await Promise.all(
      Array.from({ length: chunks }, (_, index) =>
        SecureStore.setItemAsync(
          chunkKey(key, generation, index),
          value.slice(index * CHUNK_SIZE, (index + 1) * CHUNK_SIZE),
        ),
      ),
    );
    const metadata: ChunkMetadata = { version: 1, generation, chunks, length: value.length };
    await SecureStore.setItemAsync(metadataKey(key), JSON.stringify(metadata));
    await SecureStore.deleteItemAsync(key);
    await removeGeneration(key, previous);
  });
}

async function removeItem(key: string): Promise<void> {
  return withKeyLock(key, async () => {
    const metadata = parseMetadata(await SecureStore.getItemAsync(metadataKey(key)));
    await Promise.all([
      SecureStore.deleteItemAsync(key),
      SecureStore.deleteItemAsync(metadataKey(key)),
      removeGeneration(key, metadata),
    ]);
  });
}

export const secureSessionStorage: SupportedStorage = { getItem, setItem, removeItem };

export async function verifySecureSessionStorage(): Promise<{ bytes: number; matches: boolean }> {
  const key = 'talkito.storage-probe';
  const payload = JSON.stringify({ access_token: 'a'.repeat(4_096), refresh_token: 'r'.repeat(4_096) });
  try {
    await setItem(key, payload);
    const restored = await getItem(key);
    return { bytes: payload.length, matches: restored === payload };
  } finally {
    await removeItem(key);
  }
}
