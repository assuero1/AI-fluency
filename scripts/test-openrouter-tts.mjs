// Real transport probes with short synthetic text; no changes to server configuration.
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createRequire } from "node:module";
import nextEnv from "@next/env";

const root = fileURLToPath(new URL("../", import.meta.url));
nextEnv.loadEnvConfig(root, true, { info() {}, error() {} });
const grokOnly = process.argv.includes("--grok");
const baselineOnly = process.argv.includes("--baseline");
const hasKey = process.env.OPENROUTER_TTS_API_KEY?.trim() || process.env.OPENROUTER_API_KEY?.trim();
if (!baselineOnly && (!hasKey || hasKey.startsWith("replace-with"))) {
  console.error("Teste real bloqueado: preencha OPENROUTER_TTS_API_KEY em .env.local e execute npm run test:tts:openrouter.");
  process.exit(2);
}
if (spawnSync("ffprobe", ["-version"], { stdio: "ignore" }).status !== 0
  || spawnSync("ffmpeg", ["-version"], { stdio: "ignore" }).status !== 0) {
  console.error("Instale ffmpeg/ffprobe para verificar duração e decodificação dos arquivos gerados.");
  process.exit(2);
}
const outputDir = await fs.mkdtemp(path.join(os.tmpdir(), "talkito-openrouter-tts-"));
// Use the Vite runtime already installed with the project's Vitest dependency.
const vitestRequire = createRequire(import.meta.resolve("vitest/package.json"));
const { createServer } = await import(pathToFileURL(vitestRequire.resolve("vite")).href);
const vite = await createServer({
  configFile: false, root, logLevel: "error", appType: "custom",
  server: { middlewareMode: true, watch: null, hmr: false, ws: false },
  resolve: { alias: { "@": root, "server-only": path.join(root, "tests/stubs/server-only.ts") } }
});
const realFetch = globalThis.fetch;
const language = process.env.TTS_TEST_LANGUAGE === "pt" ? "pt" : "en";
const text = language === "pt" ? "Olá! Vamos praticar uma nova palavra hoje." : "Hello! Let's practice a new word today.";
const results = [];
try {
  const { OpenRouterTTSProvider } = await vite.ssrLoadModule("/lib/tts/openrouter/provider.ts");
  const { DeepInfraKokoroTTSProvider } = await vite.ssrLoadModule("/lib/tts/deepinfra-kokoro/provider.ts");
  const { synthesizeDeepInfraKokoroSpeech } = await vite.ssrLoadModule("/lib/tts/deepinfra-kokoro/client.ts");
  const kokoro = "hexgrad/kokoro-82m";
  const gemini = "google/gemini-3.8-flash-lite-tts";
  const cases = grokOnly ? [
    { name: "deepinfra-primary", primary: true },
    { name: "openrouter-grok", model: "x-ai/grok-voice-tts-1.0" },
    { name: "fallback-deepinfra-to-grok", primary: true, model: "x-ai/grok-voice-tts-1.0", forceDeepinfra: true }
  ] : [
    { name: "deepinfra-kokoro-baseline", direct: true },
    { name: "openrouter-kokoro", model: kokoro },
    { name: "openrouter-gemini", model: gemini },
    { name: "fallback-kokoro-to-gemini", model: kokoro, fallback: gemini, forcedFailures: 1 },
    { name: "fallback-openrouter-to-deepinfra", model: kokoro, fallback: gemini, forcedFailures: 2, directFallback: true },
    { name: "fallback-gemini-to-kokoro", model: gemini, fallback: kokoro, forcedFailures: 1 },
    { name: "fallback-gemini-to-deepinfra", model: gemini, forcedFailures: 1, directFallback: true }
  ];
  for (const testCase of baselineOnly ? cases.filter((testCase) => testCase.direct) : cases) {
    process.env.OPENROUTER_TTS_MODEL = testCase.model ?? kokoro;
    process.env.OPENROUTER_TTS_FALLBACK_MODELS = testCase.fallback ?? "";
    process.env.OPENROUTER_TTS_DEEPINFRA_FALLBACK = String(Boolean(testCase.directFallback));
    process.env.DEEPINFRA_KOKORO_OPENROUTER_FALLBACK = String(Boolean(testCase.primary));
    if (testCase.primary) process.env.OPENROUTER_TTS_MODEL = "x-ai/grok-voice-tts-1.0";
    let remainingFailures = testCase.forcedFailures ?? 0;
    globalThis.fetch = async (url, options) => {
      if (testCase.forceDeepinfra && String(url).includes("/v1/inference/")) return new Response(null, { status: 503 });
      if (String(url).endsWith("/audio/speech") && remainingFailures > 0) {
        remainingFailures--;
        return new Response(null, { status: 503 });
      }
      return realFetch(url, options);
    };
    const started = performance.now();
    try {
      const result = testCase.direct
        ? await synthesizeDeepInfraKokoroSpeech(text, { languageCode: language, format: "mp3", timeoutMs: 12000 })
        : testCase.primary ? await new DeepInfraKokoroTTSProvider().synthesizeSpeech(text, { languageCode: language })
        : await new OpenRouterTTSProvider().synthesizeSpeech(text, { languageCode: language });
      const outputPath = path.join(outputDir, `${testCase.name}.${result.outputFormat}`);
      await fs.writeFile(outputPath, result.audioBuffer);
      const probe = spawnSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "json", outputPath], { encoding: "utf8" });
      const duration = Number(JSON.parse(probe.stdout || "{}").format?.duration);
      const decode = spawnSync("ffmpeg", ["-v", "error", "-xerror", "-i", outputPath, "-f", "null", "-"], { encoding: "utf8" });
      if (probe.status !== 0 || decode.status !== 0 || !Number.isFinite(duration) || duration <= 0) throw new Error("Generated audio failed decoding or duration validation.");
      if ((testCase.forcedFailures || testCase.forceDeepinfra) && !result.fallbackUsed) throw new Error("The fallback was not exercised.");
      const evidence = { name: testCase.name, ok: true, model: result.model ?? "hexgrad/Kokoro-82M",
        api: result.api ?? "deepinfra", fallbackUsed: result.fallbackUsed ?? false,
        forcedFailures: testCase.forceDeepinfra ? 1 : testCase.forcedFailures ?? 0, latencyMs: Math.round(performance.now() - started),
        audioSeconds: duration, bytes: result.audioBuffer.length, voice: result.voice, outputPath };
      results.push(evidence); console.log(JSON.stringify(evidence));
    } catch (error) {
      // Never print provider bodies or request headers.
      const evidence = { name: testCase.name, ok: false, status: error?.status ?? null,
        error: error?.name ?? "Error", latencyMs: Math.round(performance.now() - started) };
      results.push(evidence); console.error(JSON.stringify(evidence));
    } finally { globalThis.fetch = realFetch; }
  }
  await fs.writeFile(path.join(outputDir, "evidence.json"), JSON.stringify({ language, results }, null, 2));
  console.log(`Evidence: ${path.join(outputDir, "evidence.json")}`);
  if (results.some((result) => !result.ok)) process.exitCode = 1;
} finally { globalThis.fetch = realFetch; await vite.close(); }
