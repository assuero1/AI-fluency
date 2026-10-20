import 'server-only';
import { getEnv } from '@/lib/env';
import type { MeaningVerdict } from './meaning-verification';

export type StoredMeaningVerdict = MeaningVerdict & { content_key: string; next_review_at: string | null };
function config() {
  const url = getEnv('SUPABASE_URL');
  const key = getEnv('SUPABASE_SERVICE_ROLE_KEY');
  return url && key ? { url, headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' } } : null;
}
// Only the server can approve content; authenticated clients cannot forge a verdict.
export async function readMeaningVerdicts(keys: string[]): Promise<StoredMeaningVerdict[]> {
  const cfg = config();
  if (!cfg || !keys.length) return [];
  try {
    const rows: StoredMeaningVerdict[] = [];
    for (let i = 0; i < keys.length; i += 100) {
      const response = await fetch(`${cfg.url}/rest/v1/meaning_verifications?content_key=in.(${keys.slice(i, i + 100).join(',')})&select=content_key,verdict,reason,next_review_at`, { headers: cfg.headers, signal: AbortSignal.timeout(5000) });
      if (!response.ok) return [];
      rows.push(...await response.json() as StoredMeaningVerdict[]);
    }
    return rows.filter(row => row.verdict === 'valid' || (row.next_review_at && Date.parse(row.next_review_at) > Date.now()));
  } catch { return []; }
}
export async function writeMeaningVerdicts(rows: Array<MeaningVerdict & { content_key: string }>) {
  const cfg = config();
  if (!cfg || !rows.length) return;
  try {
    const response = await fetch(`${cfg.url}/rest/v1/meaning_verifications?on_conflict=content_key`, {
      method: 'POST', headers: { ...cfg.headers, Prefer: 'resolution=merge-duplicates' }, signal: AbortSignal.timeout(5000),
      body: JSON.stringify(rows.map(({ content_key, verdict, reason }) => ({ content_key, verdict, reason, checked_at: new Date().toISOString(), next_review_at: verdict === 'valid' ? null : new Date(Date.now() + 6 * 60 * 60 * 1000).toISOString() }))),
    });
    if (!response.ok) console.warn('meaning_verification_store_unavailable', { status: response.status });
  } catch { console.warn('meaning_verification_store_unavailable'); }
}
