// Synthetic vocabulary benchmark: provider destinations only, no account or database access.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { Worker, isMainThread, workerData, parentPort } from 'node:worker_threads';
import { build } from 'rolldown';
import { readEnv } from './qa-env.mjs';
const out = 'docs/verification/auditoria-integral/evidencias/rodada12-mobile';
const temp = '/private/tmp/talkito-round12-provider';
if (!isMainThread) {
  const api = createRequire(import.meta.url)(workerData.bundle);
  const native = globalThis.fetch, requests = [];
  globalThis.fetch = async (input, init) => {
    const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
    if (!['openrouter.ai', 'api.deepinfra.com', 'api.openai.com'].includes(url.hostname)) throw Error('Database/network forbidden');
    const payload = JSON.parse(init?.body ?? '{}'), started = performance.now();
    const record = { model: payload.model, inputCharacters: JSON.stringify(payload.messages ?? []).length };
    requests.push(record);
    try {
      const response = await native(input, init), body = await response.clone().json();
      Object.assign(record, { status: response.status, model: body.model ?? payload.model, provider: body.provider,
        promptTokens: body.usage?.prompt_tokens ?? null, outputTokens: body.usage?.completion_tokens ?? null,
        tokens: body.usage?.total_tokens ?? null, costUsd: body.usage?.cost ?? null });
      return response;
    } finally { record.durationMs = Math.round(performance.now() - started); }
  };
  const words = workerData.scenario === 'spelling' ? ['corazon', 'esta', 'mañana', 'comeré']
    : ['gato','perro','pájaro','caballo','vaca','cerdo','oveja','cabra','pato','gallina','oso','león','tigre','lobo','zorro','conejo'];
  const text = workerData.scenario === 'spelling' ? 'Mi corazon esta contento. Mañana comeré arroz.' : `En la granja y el zoológico veo estos animales: ${words.join(', ')}.`;
  const messages = [{ id: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee', fields: { role: 'user', text } }];
  const candidates = api.extractContextualVocabularyCandidates(messages, [], 'es').filter(item => words.includes(item.normalized));
  const started = performance.now();
  let result, error;
  try { result = await api.analyzeSurfaceVocabulary(candidates, 'es', [], 'pt-BR', workerData.branch === 'new' ? { compact: true } : {}); }
  catch (e) { error = e.message; }
  parentPort.postMessage({ branch: workerData.branch, pair: workerData.pair, scenario: workerData.scenario,
    durationMs: Math.round(performance.now() - started), candidateCount: candidates.length, requests, error,
    results: result ? candidates.map(item => ({ spelling: item.text, translation: result[item.id]?.translation, uncertain: Boolean(result[item.id]?.uncertain) })) : [] });
} else {
  fs.mkdirSync(out, { recursive: true }); fs.mkdirSync(temp, { recursive: true });
  const root = process.cwd(), providerEnv = Object.fromEntries(Object.entries(readEnv('.env.local')).filter(([key]) => /^(AI_|OPENROUTER_|DEEPINFRA_)/.test(key)));
  Object.assign(providerEnv, { AI_MODEL_SOURCE: 'env', AI_PROVIDER: 'openrouter', OPENROUTER_AI_MODEL: 'xiaomi/mimo-v2.6-flash:nitro' });
  // Same established provider/model/routing for both branches. No Supabase secrets enter workers.
  fs.writeFileSync(`${temp}/deny.mjs`, "export function getTeableClient(){throw Error('Database forbidden')}\n");
  fs.writeFileSync(`${temp}/settings.mjs`, "export async function getActiveModelOverride(){throw Error('Database forbidden')}\n");
  fs.writeFileSync(`${temp}/access.mjs`, "export class LearningStateError extends Error{constructor(m,s=409){super(m);this.status=s}}\n");
  if (!fs.existsSync(`${temp}/node_modules`)) fs.symlinkSync(`${root}/node_modules`, `${temp}/node_modules`);
  for (const [branch, base] of [['old', '/private/tmp/talkito-round10-api'], ['new', root]]) {
    fs.writeFileSync(`${temp}/${branch}.ts`, `export { analyzeSurfaceVocabulary } from ${JSON.stringify(`${base}/lib/learning/surface-vocabulary.ts`)}; export { extractContextualVocabularyCandidates } from '@talkito/contracts';`);
    await build({ plugins: [{ name: 'deny-db', resolveId(id, importer) {
      if (id === '@/lib/supabase/client') return `${temp}/deny.mjs`;
      if (id === './model-settings' && importer?.endsWith('/lib/ai/config.ts')) return `${temp}/settings.mjs`;
      if (id === './access' && importer?.includes('/lib/learning/')) return `${temp}/access.mjs`;
    } }], input: `${temp}/${branch}.ts`, platform: 'node',
      external: id => !id.startsWith('.') && !id.startsWith('/') && !id.startsWith('@/') && id !== 'server-only' && id !== '@talkito/contracts',
      resolve: { alias: { '@': base, 'server-only': `${root}/tests/stubs/server-only.ts`, '@talkito/contracts': `${base}/packages/contracts/src/index.ts` } },
      output: { file: `${temp}/${branch}.cjs`, format: 'cjs', codeSplitting: false }, logLevel: 'silent' });
  }
  const samples = [];
  const run = data => new Promise((resolve, reject) => {
    const worker = new Worker(new URL(import.meta.url), { workerData: { ...data, bundle: `${temp}/${data.branch}.cjs` }, env: { PATH: process.env.PATH, ...providerEnv } });
    worker.on('message', resolve); worker.on('error', reject); worker.on('exit', code => { if (code) reject(Error(`Worker ${code}`)); });
  });
  for (const scenario of ['animals', 'spelling']) for (let pair = 0; pair < (scenario === 'animals' ? 3 : 1); pair++) {
    for (const branch of pair % 2 ? ['new', 'old'] : ['old', 'new']) {
      const result = await run({ branch, pair, scenario }); samples.push(result);
      fs.writeFileSync(`${out}/provider-perf.json`, JSON.stringify({ syntheticOnly: true, databaseForbidden: true,
        model: providerEnv.OPENROUTER_AI_MODEL, at: new Date().toISOString(), samples }, null, 2) + '\n');
      console.log(JSON.stringify({ branch, pair, scenario, ms: result.durationMs, calls: result.requests.length,
        tokens: result.requests.reduce((n, row) => n + (row.tokens ?? 0), 0), unresolved: result.results.filter(row => row.uncertain).length, error: result.error }));
    }
  }
}
