import 'server-only';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { getEnv } from '@/lib/env';
import { getTeableClient } from '@/lib/supabase/client';
import type { SurfaceAnalysis } from './surface-vocabulary';

export type SurfaceVocabularyCacheScope = { conversationId: string; userId: string; profileId: string };
export type SurfaceVocabularyCacheEntry = { expires: number; value: SurfaceAnalysis };
type Session = { user_id: string; language_profile_id: string; conversation_id: string; configuration_json?: string };
type Payload = { version: 1; scope: SurfaceVocabularyCacheScope; entries: Record<string, SurfaceVocabularyCacheEntry> };
const CACHE_FIELD = 'surfaceVocabularyAnalysisV1';

function canonicalJson(value: unknown): string {
  const order = (item: unknown): unknown => Array.isArray(item) ? item.map(order) : item && typeof item === 'object' ? Object.fromEntries(Object.keys(item).sort().map(key => [key, order((item as Record<string, unknown>)[key])])) : item;
  return JSON.stringify(order(value));
}
// configuration_json is JSONB: PostgreSQL can reorder every object on round-trip.
function signature(payload: Payload, key: string) { return createHmac('sha256', key).update(canonicalJson(payload)).digest('hex'); }
export function readSignedSurfaceCache(envelope: unknown, scope: SurfaceVocabularyCacheScope, key: string, now = Date.now()): Record<string, SurfaceVocabularyCacheEntry> {
  if (!key || !envelope || typeof envelope !== 'object') return {};
  const { payload, signature: signed } = envelope as { payload?: Payload; signature?: unknown };
  if (!payload || payload.version !== 1 || typeof signed !== 'string' || !/^[a-f0-9]{64}$/.test(signed)) return {};
  if (!payload.scope || payload.scope.conversationId !== scope.conversationId || payload.scope.userId !== scope.userId || payload.scope.profileId !== scope.profileId) return {};
  const expected = signature(payload, key);
  if (!timingSafeEqual(Buffer.from(signed, 'hex'), Buffer.from(expected, 'hex'))) return {};
  if (!payload.entries || typeof payload.entries !== 'object' || Array.isArray(payload.entries)) return {};
  return Object.fromEntries(Object.entries(payload.entries).filter(([hash, entry]) => /^[a-f0-9]{64}$/.test(hash) && entry && Number.isFinite(entry.expires) && entry.expires > now && entry.expires <= now + 600_000 && entry.value && typeof entry.value.lemma === 'string' && typeof entry.value.translation === 'string' && typeof entry.value.partOfSpeech === 'string' && (entry.value.uncertain === true ? entry.value.translation === '' && !entry.value.matchedSenseId : Boolean(entry.value.translation) && typeof entry.value.isNewSense === 'boolean')));
}
export function signSurfaceCache(entries: Record<string, SurfaceVocabularyCacheEntry>, scope: SurfaceVocabularyCacheScope, key: string) {
  const payload: Payload = { version: 1, scope, entries };
  return { payload, signature: signature(payload, key) };
}
function configuration(value?: string): Record<string, unknown> {
  try { const parsed: unknown = JSON.parse(value ?? '{}'); return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {}; } catch { return {}; }
}
export async function loadSurfaceVocabularyCache(scope: SurfaceVocabularyCacheScope) {
  const key = getEnv('SUPABASE_SERVICE_ROLE_KEY');
  if (!key) return null;
  try {
  const client = getTeableClient();
  const filters = [{ field: 'conversation_id', value: scope.conversationId }, { field: 'user_id', value: scope.userId }, { field: 'language_profile_id', value: scope.profileId }];
  const sessions = await client.listRecordsWhereAll<Session>('practiceSessions', filters);
  const session = sessions.find(row => configuration(row.fields.configuration_json).vocabularyModel === 'surface-v1');
  if (!session) return null;
  const entries = readSignedSurfaceCache(configuration(session.fields.configuration_json)[CACHE_FIELD], scope, key);
  return {
    entries,
    async write(additions: Record<string, SurfaceVocabularyCacheEntry>) {
      try {
      if (!Object.entries(additions).some(([hash, entry]) => canonicalJson(entries[hash]) !== canonicalJson(entry))) return;
      // Refresh before merging so unrelated configuration fields are preserved.
      const fresh = await client.getRecord<Session>('practiceSessions', session.id);
      if (fresh.fields.user_id !== scope.userId || fresh.fields.language_profile_id !== scope.profileId || fresh.fields.conversation_id !== scope.conversationId) return;
      const config = configuration(fresh.fields.configuration_json);
      if (config.vocabularyModel !== 'surface-v1') return;
      const previous = readSignedSurfaceCache(config[CACHE_FIELD], scope, key);
      const merged = Object.fromEntries(Object.entries({ ...previous, ...additions }).filter(([, entry]) => entry.expires > Date.now()).slice(-2000));
      await client.updateRecord<Session>('practiceSessions', session.id, { configuration_json: JSON.stringify({ ...config, [CACHE_FIELD]: signSurfaceCache(merged, scope, key) }) });
      } catch { console.warn("surface_vocabulary_cache_unavailable"); }
    }
  };
  } catch { console.warn("surface_vocabulary_cache_unavailable"); return null; }
}
