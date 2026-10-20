import fs from 'node:fs';
import assert from 'node:assert/strict';
import { readEnv } from './qa-env.mjs';
const env = readEnv('.env.local'), ref = 'wrxnyfjqpniaucjdkobc';
assert.equal(new URL(env.SUPABASE_URL).hostname, `${ref}.supabase.co`);
const migrationPath = 'supabase/migrations/20261020160405_batch_known_vocabulary_usage.sql';
const migration = fs.readFileSync(migrationPath,'utf8'), test = fs.readFileSync('supabase/tests/batch_known_vocabulary_usage.sql','utf8');
assert.ok(!/\b(delete from|truncate|alter table|update public\.)\b/i.test(migration));
async function sql(query) {
  const response = await fetch(`https://api.supabase.com/v1/projects/${ref}/database/query`, {
    method: 'POST', headers: { Authorization: `Bearer ${env.SUPABASE_ACCESS_TOKEN}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ query }),
  });
  if (!response.ok) { const body = await response.json(); throw Error(`SQL HTTP ${response.status}: ${body.message ?? body.error ?? 'failed'}`); }
  return response.json();
}
const mode = process.argv[2];
if (!['dryrun','apply','test'].includes(mode)) throw Error('Use dryrun|apply|test');
const inspect = `select p.oid::regprocedure::text signature, p.prosecdef security_definer from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname='record_known_vocabulary_usage_batch'`;
if (mode === 'dryrun') {
  const body = migration.replace(/^begin;$/m,'').replace(/^commit;$/m,'');
  console.log(JSON.stringify(await sql(test.replace('begin;', () => `begin;\n${body}`))));
} else if (mode === 'apply') {
  const before = await sql(inspect);
  assert.equal(before.length,0,'Do not replace an existing batch function');
  await sql(migration);
  const after = await sql(inspect); assert.equal(after.length,1); assert.equal(after[0].security_definer,false);
  fs.mkdirSync('docs/verification/auditoria-integral/evidencias/rodada12-mobile',{recursive:true});
  fs.writeFileSync('docs/verification/auditoria-integral/evidencias/rodada12-mobile/batch-migration.json',JSON.stringify({ at:new Date().toISOString(), projectRef:ref, migration:migrationPath, noBackfill:true, before, after },null,2)+'\n');
  console.log(JSON.stringify({applied:true,securityInvoker:true,noBackfill:true}));
} else console.log(JSON.stringify(await sql(test)));
