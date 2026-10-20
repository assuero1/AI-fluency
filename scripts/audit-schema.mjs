// Apply only the explicitly named audit migration, or run its transactional
// pgTAP tests. No table scans or bulk reapplication of historical migrations.
import fs from 'node:fs';
import path from 'node:path';
import { readEnv, required, assertQaEnvironment } from './qa-env.mjs';

const action = process.argv[2];
const file = process.argv[3];
const expectedRef = process.argv[4];
if (!['apply', 'test', 'inspect'].includes(action)) throw new Error('Use audit-schema.mjs apply|test|inspect <file-or-empty> <expected-project-ref>');
const env = readEnv('.env.local');
const qa = readEnv('.env.qa.local');
assertQaEnvironment(qa);
const base = required(env, 'SUPABASE_URL');
if (base.replace(/\/+$/, '') !== required(qa, 'SUPABASE_URL').replace(/\/+$/, '') || !expectedRef || new URL(base).hostname.split('.')[0] !== expectedRef) {
  throw new Error('Established and QA project identity must match the explicitly requested project.');
}
let query;
if (action === 'inspect') {
  query = "select current_setting('server_version') as version, exists(select 1 from pg_available_extensions where name='pgtap') as pgtap_available";
} else {
  const target = path.resolve(file);
  const allowedRoot = path.resolve(action === 'apply' ? 'supabase/migrations' : 'supabase/tests') + path.sep;
  if (!target.startsWith(allowedRoot) || !target.endsWith('.sql')) throw new Error('SQL file must be under the corresponding project directory.');
  query = fs.readFileSync(target, 'utf8');
  if (action === 'test' && (!/^begin;/i.test(query.trim()) || !/rollback;\s*$/i.test(query))) throw new Error('Tests must be enclosed in BEGIN/ROLLBACK.');
  if (action === 'test') {
    // Management API returns only the last statement's rows. Capture every
    // assertion, otherwise an early failure followed by a pass would be hidden.
    query = query.replace(/^begin;/i, 'begin;\ncreate temporary table audit_results(ordinal bigint generated always as identity, result text) on commit drop;\ngrant insert, select on audit_results to authenticated;\ngrant usage, select on sequence audit_results_ordinal_seq to authenticated;')
      .replace(/^select (plan|ok|is|throws_ok|lives_ok)\(/gm, 'insert into audit_results(result) select $1(')
      .replace(/^select \* from finish\(\);/gm, 'insert into audit_results(result) select * from finish();\nselect jsonb_agg(result order by ordinal) as audit_results from audit_results;');
  }
}
const response = await fetch(`https://api.supabase.com/v1/projects/${expectedRef}/database/query`, {
  method: 'POST', headers: { Authorization: `Bearer ${required(env, 'SUPABASE_ACCESS_TOKEN')}`, 'Content-Type': 'application/json' },
  body: JSON.stringify({ query }), signal: AbortSignal.timeout(60000),
});
const result = await response.json();
if (!response.ok) throw new Error(`Audit SQL ${response.status}: ${JSON.stringify(result)}`);
console.log(JSON.stringify({ action, file: file ? path.basename(file) : undefined, result }, null, 2));
if (action === 'test' && JSON.stringify(result).includes('not ok')) throw new Error('pgTAP audit reported a failing assertion.');
