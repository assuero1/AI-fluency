// Synthetic provider-only lexical comparison. No learner identity or database access.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { build } from 'rolldown';
import { readEnv } from './qa-env.mjs';

const aiKey = /^(AI_|OPENROUTER_|DEEPINFRA_)/;
const round = value => Math.round(value * 1000) / 1000;
const sum = (items, field) => items.reduce((total, item) => total + (item[field] ?? 0), 0);
const percentile = (values, fraction) => {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  if (fraction === 0.5) return round((sorted[Math.floor((sorted.length - 1) / 2)] + sorted[Math.ceil((sorted.length - 1) / 2)]) / 2);
  return sorted[Math.max(0, Math.ceil(sorted.length * fraction) - 1)];
};

async function attachPricing(evidence, directory) {
  const source = 'https://openrouter.ai/api/v1/models';
  const response = await fetch(source);
  if (!response.ok) throw new Error('Official model pricing unavailable');
  const models = await response.json();
  const model = models.data.find(item => item.id === 'deepseek/deepseek-v4-flash');
  const endpointSource = 'https://openrouter.ai/api/v1/models/deepseek/deepseek-v4-flash/endpoints';
  const endpointResponse = await fetch(endpointSource);
  const endpoints = endpointResponse.ok ? await endpointResponse.json() : null;
  const routedEndpoints = endpoints?.data?.endpoints?.filter(item => item.tag === 'baidu/fp8')
    .map(item => ({ name: item.name, provider: item.provider_name, tag: item.tag, pricing: item.pricing })) ?? [];
  const snapshot = { checkedAt: new Date().toISOString(), openrouter: { source,
    model: model ? { id: model.id, canonicalSlug: model.canonical_slug, pricing: model.pricing } : null,
    endpointSource, routedEndpoints }, deepinfra: { model: 'meta-llama/Llama-Guard-4-12B',
    source: 'https://deepinfra.com/meta-llama/Llama-Guard-4-12B', pricing: null,
    reason: 'Official model page did not expose readable rates; moderation dollars omitted.' } };
  const pricingFile = evidence.methodology.scenarios.includes('mixed-large') ? 'provider-pricing-large.json' : 'provider-pricing.json';
  fs.writeFileSync(path.join(directory, pricingFile), JSON.stringify(snapshot, null, 2) + '\n');
  const rate = routedEndpoints[0]?.pricing;
  for (const row of evidence.samples) {
    const costs = row.requests.filter(request => typeof request.reportedCostUsd === 'number');
    const completion = row.requests.filter(request => request.model === 'deepseek/deepseek-v4-flash');
    // Tariff equivalent ignores cache discounts; distinct from charged usage.cost.
    const eligible = rate ? completion.filter(request => request.inferenceProvider === 'Baidu' && typeof request.promptTokens === 'number' && typeof request.completionTokens === 'number') : [];
    row.cost = { providerReportedUsd: costs.length ? sum(costs, 'reportedCostUsd') : row.calls === 0 ? 0 : null,
      requestsWithReportedCost: costs.length, requestsWithCostCapture: row.requests.filter(request => 'reportedCostUsd' in request).length,
      requestsWithoutCostCapture: row.requests.filter(request => !('reportedCostUsd' in request)).length,
      completionTariffEquivalentInputUsd: row.calls === 0 ? 0 : rate && eligible.length ? eligible.reduce((total, request) => total + request.promptTokens * Number(rate.prompt), 0) : null,
      completionTariffEquivalentOutputUsd: row.calls === 0 ? 0 : rate && eligible.length ? eligible.reduce((total, request) => total + request.completionTokens * Number(rate.completion), 0) : null,
      tariffEquivalentCoveredRequests: eligible.length, moderationUsd: null };
  }
  for (const summary of evidence.summaries) for (const branch of ['old', 'new']) {
    const rows = evidence.samples.filter(row => row.scenario === summary.scenario && row.cacheState === summary.cacheState && row.branch === branch);
    summary.branches[branch].durationMedianMs = percentile(rows.map(row => row.durationMs), 0.5);
    summary.branches[branch].localPlanMedianMs = percentile(rows.map(row => row.planMs), 0.5);
    summary.paired.medianDurationDeltaMs = percentile(summary.paired.samples.map(row => row.durationMs), 0.5);
    summary.paired.medianCallDelta = percentile(summary.paired.samples.map(row => row.calls), 0.5);
    summary.paired.medianTokenDelta = percentile(summary.paired.samples.map(row => row.totalTokens), 0.5);
    summary.branches[branch].cost = { providerReportedUsd: rows.some(row => row.cost.providerReportedUsd !== null) ? rows.reduce((total, row) => total + (row.cost.providerReportedUsd ?? 0), 0) : null,
      requestsWithReportedCost: rows.reduce((total, row) => total + row.cost.requestsWithReportedCost, 0),
      requestsWithoutCostCapture: rows.reduce((total, row) => total + row.cost.requestsWithoutCostCapture, 0),
      completionTariffEquivalentInputUsd: rows.some(row => row.cost.completionTariffEquivalentInputUsd !== null) ? rows.reduce((total, row) => total + (row.cost.completionTariffEquivalentInputUsd ?? 0), 0) : null,
      completionTariffEquivalentOutputUsd: rows.some(row => row.cost.completionTariffEquivalentOutputUsd !== null) ? rows.reduce((total, row) => total + (row.cost.completionTariffEquivalentOutputUsd ?? 0), 0) : null,
      moderationUsd: null };
  }
  evidence.methodology.statistics = 'Median averages the two middle observations for even samples; p95 uses nearest rank, descriptive only.';
  evidence.pricing = { snapshot, currency: 'USD', fullChargedCostUsd: null,
    explanation: 'usage.cost is actual provider-reported cost for captured responses only. Any responses preceding cost instrumentation remain omitted and counted per sample. Tariff equivalents use separate observed prompt/completion tokens at the routed endpoint list rate only when the response confirms Baidu, ignoring cache discounts; not an invoice. Moderation rates unavailable, so total dollars remain incomplete.' };
}

async function runWorker() {
  // Workers receive ONLY provider configuration; no database/session variables.
  const api = createRequire(import.meta.url)(workerData.bundle);
  const nativeFetch = globalThis.fetch;
  const requests = [];
  const permitted = new Set(['api.deepinfra.com', 'openrouter.ai', 'api.openai.com']);
  for (const key of ['AI_BASE_URL', 'OPENROUTER_BASE_URL']) {
    if (process.env[key]) permitted.add(new URL(process.env[key]).hostname);
  }
  globalThis.fetch = async (input, init) => {
    const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
    if (!permitted.has(url.hostname)) throw new Error('Forbidden non-provider network destination');
    let payload = {};
    try { payload = JSON.parse(init?.body ?? '{}'); } catch { /* Record metadata only. */ }
    const request = { model: typeof payload.model === 'string' ? payload.model : null,
      kind: /guard|moderation/i.test(payload.model ?? '') || url.pathname.includes('moderation') ? 'moderation' : 'completion',
      status: null, ok: false, durationMs: null, promptTokens: null, completionTokens: null, totalTokens: null, reportedCostUsd: null, reportedCostDetails: null, cachedPromptTokens: null };
    requests.push(request);
    const started = performance.now();
    try {
      const response = await nativeFetch(input, init);
      request.status = response.status;
      request.ok = response.ok;
      try {
        const body = await response.clone().json();
        const usage = body.usage;
        if (typeof usage?.prompt_tokens_details?.cached_tokens === 'number') request.cachedPromptTokens = usage.prompt_tokens_details.cached_tokens;
        if (typeof usage?.cost === 'number') request.reportedCostUsd = usage.cost;
        if (usage?.cost_details && typeof usage.cost_details === 'object') {
          // Preserve numeric billing fields only; never copy arbitrary provider text.
          request.reportedCostDetails = Object.fromEntries(Object.entries(usage.cost_details).filter(([, value]) => typeof value === 'number' && Number.isFinite(value)));
        }
        for (const [output, key] of [['promptTokens', 'prompt_tokens'], ['completionTokens', 'completion_tokens'], ['totalTokens', 'total_tokens']]) {
          if (typeof usage?.[key] === 'number') request[output] = usage[key];
        }
        if (typeof body.model === 'string') request.model = body.model;
        if (typeof body.provider === 'string') request.inferenceProvider = body.provider;
      } catch { /* Missing provider usage remains explicitly unknown. */ }
      return response;
    } catch (error) {
      request.errorName = error?.name ?? 'Error';
      throw error;
    } finally { request.durationMs = round(performance.now() - started); }
  };
  const { scenario, pair, branch, warm, large } = workerData;
  const translations = large ? { cat: 'gato', dog: 'cachorro', bird: 'pássaro', fish: 'peixe', horse: 'cavalo', cow: 'vaca', pig: 'porco', sheep: 'ovelha', goat: 'cabra', duck: 'pato', hen: 'galinha', bear: 'urso', lion: 'leão', tiger: 'tigre', wolf: 'lobo', fox: 'raposa', deer: 'veado', mouse: 'rato', rabbit: 'coelho', monkey: 'macaco', apple: 'maçã', bread: 'pão', milk: 'leite', water: 'água', rice: 'arroz' } : { cats: 'gatos', drink: 'beber', milk: 'leite' };
  const registered = large ? Object.keys(translations).slice(0, 20) : scenario === 'allknown' ? ['cats', 'drink', 'milk'] : scenario === 'mixed' ? ['cats'] : [];
  const fixture = large ? Object.keys(translations).join(', ') + '.' : 'Cats drink milk.';
  const known = registered.map((lemma, index) => ({ lemma, senses: [translations[lemma]], senseRecords: [{
    id: `00000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`,
    translation: translations[lemma], translationLocale: 'pt-BR', context: fixture,
  }] }));
  // Numeric nonce changes context/cache identity without introducing lexical tokens.
  const messages = [{ id: `synthetic-${scenario}-${pair}`, fields: { role: 'user', text: `${fixture} ${10000 + pair}.` } }];
  const runs = [];
  for (const cacheState of warm ? ['cold', 'warm'] : ['cold']) {
    const requestOffset = requests.length;
    const start = performance.now();
    const extractionStart = performance.now();
    const all = api.extractContextualVocabularyCandidates(messages, [], 'en');
    const extractionMs = performance.now() - extractionStart;
    let targets = all;
    let planMs = 0;
    let eligibleOccurrences = all.length;
    if (branch === 'new') {
      const localStart = performance.now();
      const plan = api.buildChatVocabularyPlan({ messages, language: 'en', knownSpellings: registered, inventoryVersion: 'synthetic-v1' });
      planMs = performance.now() - localStart;
      const ids = new Set(plan.unknown.flatMap(group => group.occurrences.filter(item => item.eligible).map(item => item.id)));
      targets = all.filter(candidate => ids.has(candidate.id));
      eligibleOccurrences = plan.unknown.reduce((count, group) => count + group.eligibleCount, 0);
    }
    let result = {};
    let error = null;
    try { result = await api.analyzeSurfaceVocabulary(targets, 'en', known, 'pt-BR'); }
    catch (failure) { error = { name: failure?.name ?? 'Error', status: failure?.status ?? null }; }
    const captured = requests.slice(requestOffset);
    const uncertainCount = Object.values(result).filter(item => item.uncertain).length;
    const missingCount = Math.max(0, targets.length - Object.keys(result).length);
    runs.push({ cacheState, scenario, pair, branch, ok: !error && uncertainCount === 0 && missingCount === 0,
      error, durationMs: round(performance.now() - start), extractionMs: round(extractionMs), planMs: round(planMs),
      observedOccurrences: all.length, eligibleAnalysisOccurrences: eligibleOccurrences, analyzedOccurrences: targets.length,
      resultCount: Object.keys(result).length, uncertainCount, missingCount,
      indexBytes: Buffer.byteLength(JSON.stringify(registered)), calls: captured.length,
      moderationCalls: captured.filter(item => item.kind === 'moderation').length,
      completionCalls: captured.filter(item => item.kind === 'completion').length,
      failedCalls: captured.filter(item => !item.ok).length,
      requestsWithUsage: captured.filter(item => item.totalTokens !== null).length,
      promptTokens: sum(captured, 'promptTokens'), completionTokens: sum(captured, 'completionTokens'), totalTokens: sum(captured, 'totalTokens'), requests: captured });
  }
  parentPort.postMessage(runs);
}

async function runMain() {
  const root = process.cwd();
  const large = process.argv.includes('--large');
  const outputName = large ? 'provider-perf-large.json' : 'provider-perf.json';
  if (process.argv.includes('--enrich-only')) {
    const directory = path.join(root, 'docs/verification/auditoria-integral/evidencias/rodada08-vocabulario-hibrido');
    const output = path.join(directory, outputName);
    const evidence = JSON.parse(fs.readFileSync(output, 'utf8'));
    if (!evidence.completedAt) throw new Error('Wait for benchmark completion before enriching');
    await attachPricing(evidence, directory);
    fs.writeFileSync(output, JSON.stringify(evidence, null, 2) + '\n');
    console.log('Pricing enriched; omissions remain explicit.');
    return;
  }
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'talkito-round08-provider-'));
  const directory = path.join(root, 'docs/verification/auditoria-integral/evidencias/rodada08-vocabulario-hibrido');
  const output = path.join(directory, outputName);
  const pairsArg = process.argv.find(arg => arg.startsWith('--pairs='));
  const pairs = pairsArg ? Number(pairsArg.split('=')[1]) : large ? 5 : 10;
  if (!Number.isSafeInteger(pairs) || pairs < 1 || pairs > 10) throw new Error('pairs must be 1..10');
  const dryRun = process.argv.includes('--dry-run');
  const warm = process.argv.includes('--warm');
  const providerEnv = {};
  for (const source of [readEnv('.env.local'), process.env]) {
    for (const [key, value] of Object.entries(source)) if (aiKey.test(key) && typeof value === 'string') providerEnv[key] = value.replace(/^(['"])(.*)\1$/, '$2');
  }
  providerEnv.AI_MODEL_SOURCE = 'env';
  const evidence = {
    syntheticOnly: true, personalDataAccessed: false, databaseAccessAllowed: false, modelSource: 'env',
    startedAt: new Date().toISOString(), pairsPerScenario: pairs, requestedWarm: warm,
    pricing: { usd: null, reason: 'Model rates not independently verified; only observed provider tokens and calls reported.' },
    methodology: { scenarios: large ? ['mixed-large'] : ['allknown', 'mixed', 'allnew'], fixture: large ? '25 concrete common nouns; 20 known animal spellings + 5 unknown food/drink spellings; numeric nonce.' : 'Cats drink milk. <numeric nonce>.', language: 'en', native: 'pt-BR',
      old: 'Current surface-v1 lexical analyzer receives all observed user occurrences.',
      new: 'Shared local plan filters exact registered spellings before the same analyzer.',
      isolation: 'Fresh worker/module per branch and pair; no database env; cold first, optional same-worker warm repeat.',
      order: 'Alternate old/new order within each pair; identical synthetic input and inventory for paired branches.',
      measurement: 'global fetch response.clone usage; includes moderation, verification and retries; missing usage explicitly counted.',
      limits: ['Provider-only lexical path, excludes conversation/audio/curriculum generation, mobile network and DB.', 'Warm means application memory cache; provider-side cache state cannot be controlled.', large ? '25-spelling noun-list fixture; latency measured on host, not Android.' : 'Tiny three-spelling fixture; latency measured on host, not Android.', 'Token sums are reported usage only; absent usage is not proof of zero billing.', 'HTTP wrapper inspects cloned JSON before returning; timing includes that measurement overhead.'] }, samples: [], summaries: [],
  };
  const save = () => { fs.mkdirSync(directory, { recursive: true }); fs.writeFileSync(output, JSON.stringify(evidence, null, 2) + '\n'); };
  try {
    fs.symlinkSync(path.join(root, 'node_modules'), path.join(temporary, 'node_modules'));
    fs.writeFileSync(path.join(temporary, 'deny-database.mjs'), "export function getTeableClient() { throw new Error('Database forbidden in provider-only benchmark'); }\n");
    fs.writeFileSync(path.join(temporary, 'deny-settings.mjs'), "export async function getActiveModelOverride() { throw new Error('Database model settings forbidden'); }\n");
    fs.writeFileSync(path.join(temporary, 'access.mjs'), "export class LearningStateError extends Error { constructor(message,status=409) { super(message); this.status=status; } }\n");
    fs.writeFileSync(path.join(temporary, 'entry.ts'), `export { analyzeSurfaceVocabulary } from ${JSON.stringify(path.join(root, 'lib/learning/surface-vocabulary.ts'))};\nexport { buildChatVocabularyPlan, extractContextualVocabularyCandidates } from '@talkito/contracts';\n`);
    const bundle = path.join(temporary, 'benchmark.cjs');
    await build({ plugins: [{ name: 'deny-database', resolveId(id, importer) {
      if (id === '@/lib/supabase/client') return path.join(temporary, 'deny-database.mjs');
      if (id === './model-settings' && importer?.endsWith('/lib/ai/config.ts')) return path.join(temporary, 'deny-settings.mjs');
      if (id === './access' && importer?.includes('/lib/learning/')) return path.join(temporary, 'access.mjs');
    } }], input: path.join(temporary, 'entry.ts'), platform: 'node',
      external: id => !id.startsWith('.') && !id.startsWith('/') && !id.startsWith('@/') && id !== 'server-only' && id !== '@talkito/contracts',
      resolve: { alias: { '@': root, 'server-only': path.join(root, 'tests/stubs/server-only.ts'), '@talkito/contracts': path.join(root, 'packages/contracts/src/index.ts') } },
      output: { file: bundle, format: 'cjs', codeSplitting: false }, logLevel: 'silent' });
    if (dryRun) { console.log('Provider benchmark bundle validated; no provider calls.'); return; }
    save();
    for (const scenario of evidence.methodology.scenarios) {
      for (let pair = 0; pair < pairs; pair++) {
        for (const branch of pair % 2 === 0 ? ['old', 'new'] : ['new', 'old']) {
          const samples = await new Promise((resolve, reject) => {
            const worker = new Worker(fileURLToPath(import.meta.url), { workerData: { bundle, scenario, pair, branch, warm, large }, env: providerEnv });
            let delivered = false;
            worker.once('message', value => { delivered = true; resolve(value); });
            worker.once('error', reject);
            worker.once('exit', code => { if (!delivered) reject(new Error(`Benchmark worker exited ${code}`)); });
          });
          evidence.samples.push(...samples);
          save();
          console.log(`${scenario} pair ${pair + 1}/${pairs} ${branch}: ${samples.every(sample => sample.ok) ? 'PASS' : 'INCOMPLETE'} calls=${sum(samples, 'calls')} tokens=${sum(samples, 'totalTokens')}`);
        }
      }
    }
    for (const scenario of evidence.methodology.scenarios) for (const cacheState of warm ? ['cold', 'warm'] : ['cold']) {
      const item = { scenario, cacheState, branches: {}, paired: {} };
      for (const branch of ['old', 'new']) {
        const rows = evidence.samples.filter(sample => sample.scenario === scenario && sample.cacheState === cacheState && sample.branch === branch);
        item.branches[branch] = { samples: rows.length, successfulSamples: rows.filter(row => row.ok).length,
          durationMedianMs: percentile(rows.map(row => row.durationMs), 0.5), durationP95Ms: percentile(rows.map(row => row.durationMs), 0.95),
          localPlanMedianMs: percentile(rows.map(row => row.planMs), 0.5), calls: sum(rows, 'calls'), moderationCalls: sum(rows, 'moderationCalls'),
          completionCalls: sum(rows, 'completionCalls'), failedCalls: sum(rows, 'failedCalls'), requestsWithUsage: sum(rows, 'requestsWithUsage'),
          promptTokens: sum(rows, 'promptTokens'), completionTokens: sum(rows, 'completionTokens'), totalTokens: sum(rows, 'totalTokens') };
      }
      const delta = [];
      for (let pair = 0; pair < pairs; pair++) {
        const old = evidence.samples.find(row => row.scenario === scenario && row.cacheState === cacheState && row.pair === pair && row.branch === 'old');
        const next = evidence.samples.find(row => row.scenario === scenario && row.cacheState === cacheState && row.pair === pair && row.branch === 'new');
        delta.push({ pair, bothSuccessful: old.ok && next.ok, durationMs: round(next.durationMs - old.durationMs), calls: next.calls - old.calls, totalTokens: next.totalTokens - old.totalTokens });
      }
      item.paired = { convention: 'new minus old; includes incomplete pairs explicitly', samples: delta,
        medianDurationDeltaMs: percentile(delta.map(row => row.durationMs), 0.5), medianCallDelta: percentile(delta.map(row => row.calls), 0.5), medianTokenDelta: percentile(delta.map(row => row.totalTokens), 0.5) };
      evidence.summaries.push(item);
    }
    await attachPricing(evidence, directory);
    evidence.completedAt = new Date().toISOString();
    evidence.allKnownZeroLexicalCalls = large ? null : evidence.samples.filter(row => row.scenario === 'allknown' && row.branch === 'new').every(row => row.calls === 0);
    save();
    if (evidence.allKnownZeroLexicalCalls === false || evidence.samples.some(row => !row.ok)) process.exitCode = 1;
  } finally { fs.rmSync(temporary, { recursive: true, force: true }); }
}

if (isMainThread) await runMain();
else await runWorker();
