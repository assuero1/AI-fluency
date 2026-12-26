vi.mock("@/lib/ai/content-safety", async () => ({ ...await vi.importActual("@/lib/ai/content-safety"), assertContentSafe: vi.fn(), withContentSafetyPolicy: (messages: unknown) => messages }));
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const override = vi.hoisted(() => vi.fn());
vi.mock("@/lib/ai/model-settings", () => ({ getActiveModelOverride: override }));
import { getAiConfig, getAiStatus } from "@/lib/ai/config";

beforeEach(() => {
  vi.stubEnv("OPENROUTER_AI_FALLBACKS", "");
  vi.stubEnv("OPENROUTER_ATTEMPT_TIMEOUT_MS", "");
  for (const name of ["AI_BASE_URL", "AI_API_KEY", "AI_CHAT_MODEL", "AI_MODEL_SOURCE", "OPENROUTER_BASE_URL", "OPENROUTER_API_KEY", "OPENROUTER_AI_MODEL", "OPENROUTER_PROVIDERS", "OPENROUTER_ONLY_PROVIDERS", "OPENROUTER_ALLOW_FALLBACKS", "OPENROUTER_REQUIRE_PARAMETERS", "OPENROUTER_PROVIDER_SORT"]) vi.stubEnv(name, "");
  vi.stubEnv("AI_PROVIDER", "openrouter");
  override.mockReset();
  override.mockResolvedValue({ chatModel: null });
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });
describe("OpenRouter config", () => {
  it("loads ordered model/provider pairs without exposing the key", async () => {
    vi.stubEnv("OPENROUTER_AI_FALLBACKS", JSON.stringify([{ model: "deepseek/deepseek-v4.1-flash", provider: "inference-net/fp8" }, { model: "xiaomi/mimo-v2.6-flash", provider: "makora/fp8" }]));
    expect((await getAiConfig()).openRouterFallbacks.map(x => x.provider)).toEqual(["inference-net/fp8", "makora/fp8"]);
    expect((await getAiStatus()).openRouterAttemptTimeoutMs).toBe(8000);
  });
  it.each(["bad-json", "{}", '[{"model":"model"}]', '[{"model":"model","provider":""}]', '[{"model":"model","provider":"valid","only":["other"]}]'])("rejects malformed fallback config %s", async value => {
    vi.stubEnv("OPENROUTER_AI_FALLBACKS", value);
    await expect(getAiConfig()).rejects.toThrow("OPENROUTER_AI_FALLBACKS");
  });
  it("ignores inactive fallback config for direct DeepInfra", async () => {
    vi.stubEnv("AI_PROVIDER", "deepinfra"); vi.stubEnv("OPENROUTER_AI_FALLBACKS", "invalid");
    vi.stubEnv("OPENROUTER_ATTEMPT_TIMEOUT_MS", "invalid");
    expect((await getAiConfig()).openRouterFallbacks).toEqual([]);
  });
  it.each(["0", "500", "25001", "NaN"])('rejects invalid attempt timeout %s', async value => {
    vi.stubEnv("OPENROUTER_ATTEMPT_TIMEOUT_MS", value);
    await expect(getAiConfig()).rejects.toThrow("OPENROUTER_ATTEMPT_TIMEOUT_MS");
  });
  it("accepts the model selection declared by the environment template", async () => {
    const template = readFileSync(".env.example", "utf8");
    const values = [...template.matchAll(/^AI_MODEL_SOURCE=(.*)$/gm)];
    vi.stubEnv("AI_MODEL_SOURCE", values.at(-1)?.[1] ?? "");
    await expect(getAiConfig()).resolves.toMatchObject({ modelSelection: "settings" });
  });
  it("uses default URL without an implicit model or key", async () => {
    expect(await getAiConfig()).toMatchObject({ baseUrl: "https://openrouter.ai/api/v1", chatModel: undefined, apiKey: undefined, modelSelection: "settings", openRouterRouting: { allow_fallbacks: false, require_parameters: true } });
  });
  it("prefers specific values and ignores the database in env mode", async () => {
    vi.stubEnv("AI_MODEL_SOURCE", "env");
    vi.stubEnv("AI_API_KEY", "generic"); vi.stubEnv("OPENROUTER_API_KEY", "or-secret");
    vi.stubEnv("AI_BASE_URL", "https://generic"); vi.stubEnv("OPENROUTER_BASE_URL", "https://specific");
    vi.stubEnv("AI_CHAT_MODEL", "generic-model"); vi.stubEnv("OPENROUTER_AI_MODEL", "specific-model");
    override.mockResolvedValue({ chatModel: "saved" });
    expect(await getAiConfig()).toMatchObject({ apiKey: "or-secret", baseUrl: "https://specific", chatModel: "specific-model", modelSource: "env" });
    expect(override).not.toHaveBeenCalled();
    expect(JSON.stringify(await getAiStatus())).not.toContain("or-secret");
  });
  it("preserves generic fallback and settings override", async () => {
    vi.stubEnv("AI_API_KEY", "generic"); vi.stubEnv("AI_BASE_URL", "https://generic"); vi.stubEnv("AI_CHAT_MODEL", "generic-model");
    expect(await getAiConfig()).toMatchObject({ apiKey: "generic", baseUrl: "https://generic", chatModel: "generic-model" });
    override.mockResolvedValue({ chatModel: "saved" });
    expect(await getAiConfig()).toMatchObject({ chatModel: "saved", modelSource: "teable" });
  });
  it("restricts deduplicated providers including endpoint variants", async () => {
    vi.stubEnv("OPENROUTER_PROVIDERS", " deepinfra, other/endpoint, deepinfra ");
    expect((await getAiConfig()).openRouterRouting).toEqual({ only: ["deepinfra", "other/endpoint"], order: ["deepinfra", "other/endpoint"], allow_fallbacks: false, require_parameters: true });
    vi.stubEnv("OPENROUTER_ALLOW_FALLBACKS", "true");
    expect((await getAiConfig()).openRouterRouting).toEqual({ order: ["deepinfra", "other/endpoint"], allow_fallbacks: true, require_parameters: true });
  });
  it("allows fallback within an explicit allowlist in preference order", async () => {
    vi.stubEnv("OPENROUTER_PROVIDERS", "relace/fp4,baidu/fp8");
    vi.stubEnv("OPENROUTER_ONLY_PROVIDERS", " relace/fp4, baidu/fp8,relace/fp4 ");
    vi.stubEnv("OPENROUTER_ALLOW_FALLBACKS", "true");
    expect((await getAiConfig()).openRouterRouting).toMatchObject({ order: ["relace/fp4", "baidu/fp8"], only: ["relace/fp4", "baidu/fp8"], allow_fallbacks: true });
  });
  it("allows sorting within an allowlist without an explicit order", async () => {
    vi.stubEnv("OPENROUTER_ONLY_PROVIDERS", "relace,baidu");
    vi.stubEnv("OPENROUTER_PROVIDER_SORT", "latency");
    expect((await getAiConfig()).openRouterRouting).toMatchObject({ only: ["relace", "baidu"], sort: "latency" });
  });
  it("accepts an endpoint variant under an allowed base provider", async () => {
    vi.stubEnv("OPENROUTER_ONLY_PROVIDERS", "relace,baidu");
    vi.stubEnv("OPENROUTER_PROVIDERS", "relace/fp4,baidu/fp8");
    await expect(getAiConfig()).resolves.toMatchObject({ openRouterRouting: { only: ["relace", "baidu"] } });
  });
  it("rejects preferences outside the explicit allowlist", async () => {
    vi.stubEnv("OPENROUTER_ONLY_PROVIDERS", "relace/fp4,baidu/fp8");
    vi.stubEnv("OPENROUTER_PROVIDERS", "deepinfra");
    await expect(getAiConfig()).rejects.toThrow("OPENROUTER_ONLY_PROVIDERS");
  });
  it("supports automatic sorting", async () => {
    vi.stubEnv("OPENROUTER_PROVIDER_SORT", "latency"); vi.stubEnv("OPENROUTER_REQUIRE_PARAMETERS", "false");
    expect((await getAiConfig()).openRouterRouting).toEqual({ sort: "latency", allow_fallbacks: false, require_parameters: false });
  });
  it.each([["OPENROUTER_ONLY_PROVIDERS", "relace,,baidu"], ["OPENROUTER_PROVIDERS", "deepinfra,,other"], ["OPENROUTER_ALLOW_FALLBACKS", "maybe"], ["OPENROUTER_REQUIRE_PARAMETERS", "yes"], ["OPENROUTER_PROVIDER_SORT", "speed"], ["AI_MODEL_SOURCE", "unknown"]])("rejects invalid %s", async (name, value) => {
    vi.stubEnv(name, value); await expect(getAiConfig()).rejects.toThrow(name);
  });
  it("rejects conflicting sort and provider list", async () => {
    vi.stubEnv("OPENROUTER_PROVIDER_SORT", "price"); vi.stubEnv("OPENROUTER_PROVIDERS", "deepinfra");
    await expect(getAiConfig()).rejects.toThrow("OPENROUTER_PROVIDER_SORT");
  });
  it("isolates inactive configuration from direct DeepInfra", async () => {
    vi.stubEnv("AI_PROVIDER", "deepinfra"); vi.stubEnv("DEEPINFRA_API_KEY", "di-secret");
    vi.stubEnv("OPENROUTER_API_KEY", "or-secret"); vi.stubEnv("OPENROUTER_ALLOW_FALLBACKS", "invalid");
    expect(await getAiConfig()).toMatchObject({ apiKey: "di-secret", openRouterRouting: undefined });
  });
});

import { createChatCompletion, testAiConnection } from "@/lib/ai/client";
import { GET as getModels } from "@/app/api/settings/ai/models/route";
function response(content = "ok", metadata: Record<string, unknown> = {}) {
  return new Response(JSON.stringify({ choices: [{ message: { content } }], ...metadata }), { headers: { "content-type": "application/json" } });
}
describe("OpenRouter transport", () => {
  beforeEach(() => {
    vi.stubEnv("OPENROUTER_API_KEY", "or-test-secret"); vi.stubEnv("OPENROUTER_AI_MODEL", "model/test");
    vi.stubEnv("OPENROUTER_PROVIDERS", "deepinfra"); vi.stubEnv("DEEPINFRA_AI_SERVICE_TIER", "priority");
    vi.spyOn(console, "info").mockImplementation(() => {});
  });
  function enableChain() {
    vi.stubEnv("OPENROUTER_PROVIDERS", "baidu/fp8");
    vi.stubEnv("OPENROUTER_ONLY_PROVIDERS", "baidu/fp8");
    vi.stubEnv("OPENROUTER_AI_FALLBACKS", JSON.stringify([{ model: "deepseek/deepseek-v4.1-flash", provider: "inference-net/fp8" }, { model: "xiaomi/mimo-v2.6-flash", provider: "makora/fp8" }]));
    vi.spyOn(console, "warn").mockImplementation(() => {});
  }
  it("uses only the primary when successful", async () => {
    enableChain(); const fetcher = vi.fn().mockResolvedValue(response("ok", {provider: "Baidu"})); vi.stubGlobal("fetch", fetcher);
    expect(await createChatCompletion([{role:"user",content:"private"}], {disableThinking:true})).toMatchObject({model:"model/test",inferenceProvider:"Baidu"});
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it("falls back in order with exclusive per-model providers and preserves JSON", async () => {
    enableChain(); const timeout = vi.spyOn(AbortSignal, "timeout");
    const fetcher = vi.fn().mockResolvedValueOnce(new Response("busy",{status:429})).mockResolvedValueOnce(new Response("unavailable",{status:503})).mockResolvedValueOnce(response('{"assistant_reply":"Hello"}',{provider:"Makora",id:"gen-last",usage:{total_tokens:15}})); vi.stubGlobal("fetch",fetcher);
    expect(await createChatCompletion([{role:"user",content:"private"}],{responseFormat:"json",disableThinking:true,timeoutMs:25000})).toMatchObject({model:"xiaomi/mimo-v2.6-flash",inferenceProvider:"Makora",requestId:"gen-last",tokensUsed:15});
    expect(fetcher.mock.calls.map(([,init])=>JSON.parse(init.body).model)).toEqual(["model/test","deepseek/deepseek-v4.1-flash","xiaomi/mimo-v2.6-flash"]);
    for(const [i,[,init]] of fetcher.mock.calls.entries()){
      const p=JSON.parse(init.body);const slug=["baidu/fp8","inference-net/fp8","makora/fp8"][i];
      expect(p.provider).toMatchObject({only:[slug],order:[slug],allow_fallbacks:false});
      expect(p.response_format).toEqual({type:"json_object"});expect(p.reasoning).toEqual({enabled:false});
    }
    expect(timeout.mock.calls.every(([ms])=>ms<=8000)).toBe(true);
    expect(JSON.stringify(vi.mocked(console.info).mock.calls)).not.toMatch(/private|or-test-secret/);
  });
  it.each([401,402,403,422])("does not switch models on auth/billing/safety HTTP %s", async status => {
    enableChain();const fetcher=vi.fn().mockResolvedValue(new Response("blocked",{status}));vi.stubGlobal("fetch",fetcher);
    await expect(createChatCompletion([{role:"user",content:"private"}])).rejects.toMatchObject({status});expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it("switches on an empty response and counts tokens spent on it", async () => {
    enableChain();const fetcher=vi.fn().mockResolvedValueOnce(response("",{usage:{total_tokens:5}})).mockResolvedValueOnce(response("ok",{usage:{total_tokens:10}}));vi.stubGlobal("fetch",fetcher);
    expect(await createChatCompletion([{role:"user",content:"test"}])).toMatchObject({model:"deepseek/deepseek-v4.1-flash",tokensUsed:15});expect(fetcher).toHaveBeenCalledTimes(2);
  });
  it("switches after timeout while keeping the total request deadline", async () => {
    enableChain();vi.stubEnv("OPENROUTER_ATTEMPT_TIMEOUT_MS","1000");
    const fetcher=vi.fn().mockImplementationOnce((_url,init:RequestInit)=>new Promise((_resolve,reject)=>init.signal?.addEventListener("abort",()=>reject(init.signal?.reason),{once:true}))).mockResolvedValueOnce(response("ok"));vi.stubGlobal("fetch",fetcher);
    expect(await createChatCompletion([{role:"user",content:"test"}],{timeoutMs:2000})).toMatchObject({model:"deepseek/deepseek-v4.1-flash"});expect(fetcher).toHaveBeenCalledTimes(2);
  });
  it("does not switch on output moderation rejection", async () => {
    enableChain();vi.stubEnv("AI_CONTENT_SAFETY_ENABLED","true");const {assertContentSafe}=await import("@/lib/ai/content-safety");vi.mocked(assertContentSafe).mockRejectedValueOnce(new Error("Safety rejected"));
    const fetcher=vi.fn().mockResolvedValue(response());vi.stubGlobal("fetch",fetcher);
    await expect(createChatCompletion([{role:"user",content:"test"}])).rejects.toThrow("Safety rejected");expect(fetcher).toHaveBeenCalledTimes(1);vi.mocked(assertContentSafe).mockReset();
  });
  it("does not start another attempt after the operation deadline expires", async () => {
    enableChain();
    const fetcher=vi.fn((_url,init:RequestInit)=>new Promise((_resolve,reject)=>init.signal?.addEventListener("abort",()=>reject(init.signal?.reason),{once:true})));
    vi.stubGlobal("fetch",fetcher);
    await expect(createChatCompletion([{role:"user",content:"test"}],{timeoutMs:20})).rejects.toMatchObject({name:"TimeoutError"});
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it("uses the next pair after a network failure", async () => {
    enableChain();const fetcher=vi.fn().mockRejectedValueOnce(new TypeError("fetch failed")).mockResolvedValueOnce(response("ok"));vi.stubGlobal("fetch",fetcher);
    expect(await createChatCompletion([{role:"user",content:"test"}])).toMatchObject({model:"deepseek/deepseek-v4.1-flash"});
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
  it("surfaces the last error after exhausting the chain", async () => {
    enableChain();const fetcher=vi.fn().mockImplementation(() => Promise.resolve(new Response("offline",{status:503})));vi.stubGlobal("fetch",fetcher);
    await expect(createChatCompletion([{role:"user",content:"test"}])).rejects.toMatchObject({status:503});expect(fetcher).toHaveBeenCalledTimes(3);
  });
  it("uses routing and reasoning through retry while preserving JSON and metadata", async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(response("")).mockResolvedValueOnce(response("{\"ok\":true}", { provider: "AnotherProvider", id: "gen-123", usage: { total_tokens: 10 } }));
    vi.stubGlobal("fetch", fetcher);
    const result = await createChatCompletion([{ role: "user", content: "private" }], { disableThinking: true, responseFormat: "json", operation: "test" });
    expect(result).toMatchObject({ content: '{"ok":true}', provider: "openrouter", inferenceProvider: "AnotherProvider", requestId: "gen-123", tokensUsed: 10 });
    expect(fetcher.mock.calls[0][0]).toBe("https://openrouter.ai/api/v1/chat/completions");
    for (const [, init] of fetcher.mock.calls) {
      expect(init.headers.Authorization).toBe("Bearer or-test-secret");
      const body = JSON.parse(init.body);
      expect(body).toMatchObject({ model: "model/test", provider: { only: ["deepinfra"], order: ["deepinfra"], allow_fallbacks: false, require_parameters: true }, reasoning: { enabled: false }, response_format: { type: "json_object" } });
      for (const key of ["service_tier", "thinking", "reasoning_effort"]) expect(body[key]).toBeUndefined();
    }
    expect(console.info).toHaveBeenCalledWith("[ai-request-result]", expect.objectContaining({ inferenceProvider: "AnotherProvider", requestId: "gen-123", durationMs: expect.any(Number) }));
    expect(JSON.stringify(vi.mocked(console.info).mock.calls)).not.toMatch(/private|or-test-secret/);
  });
  it("preserves the exclusive allowlist through retry and healthcheck", async () => {
    vi.stubEnv("OPENROUTER_PROVIDERS", "relace/fp4,baidu/fp8");
    vi.stubEnv("OPENROUTER_ONLY_PROVIDERS", "relace/fp4,baidu/fp8");
    vi.stubEnv("OPENROUTER_ALLOW_FALLBACKS", "true");
    const fetcher = vi.fn().mockResolvedValueOnce(response("")).mockResolvedValueOnce(response("ok")).mockResolvedValueOnce(response());
    vi.stubGlobal("fetch", fetcher);
    await createChatCompletion([{ role: "user", content: "Hello." }]);
    await testAiConnection();
    expect(fetcher).toHaveBeenCalledTimes(3);
    for (const [, init] of fetcher.mock.calls) expect(JSON.parse(init.body).provider).toMatchObject({
      order: ["relace/fp4", "baidu/fp8"], only: ["relace/fp4", "baidu/fp8"], allow_fallbacks: true
    });
  });
  it("does not infer the effective provider when absent", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response()));
    expect(await createChatCompletion([{ role: "user", content: "test" }])).toMatchObject({ inferenceProvider: null, requestId: null });
  });
  it("healthcheck uses same routing, disabled reasoning and 25s timeout", async () => {
    vi.stubEnv("OPENROUTER_ALLOW_FALLBACKS", "true");
    const timeout = vi.spyOn(AbortSignal, "timeout");
    const fetcher = vi.fn().mockResolvedValue(response("ok", { provider: "DeepInfra", id: "gen-check" }));
    vi.stubGlobal("fetch", fetcher);
    expect(await testAiConnection()).toMatchObject({ ok: true, inferenceProvider: "DeepInfra", requestId: "gen-check" });
    expect(timeout).toHaveBeenCalledWith(25000);
    const payload = JSON.parse(fetcher.mock.calls[0][1].body);
    expect(payload.provider).toEqual({ order: ["deepinfra"], allow_fallbacks: true, require_parameters: true });
    expect(payload.reasoning).toEqual({ enabled: false });
    expect(payload.service_tier).toBeUndefined();
  });
  it.each([400, 429, 503])("preserves HTTP %s with safe routing logs", async (status) => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("error", { status })));
    await expect(createChatCompletion([{ role: "user", content: "private" }], { operation: "test", timeoutMs: 100 })).rejects.toMatchObject({ status });
    expect(warn).toHaveBeenCalledWith("[ai-request-failure]", expect.objectContaining({ operation: "test", status, reason: "http", openRouterRouting: { only: ["deepinfra"], order: ["deepinfra"], allow_fallbacks: false, require_parameters: true } }));
    expect(JSON.stringify(warn.mock.calls)).not.toMatch(/private|or-test-secret/);
  });
  it("preserves timeout with routing context", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubGlobal("fetch", vi.fn((_url, init: RequestInit) => new Promise((_resolve, reject) => { init.signal?.addEventListener("abort", () => reject(init.signal?.reason), { once: true }); })));
    await expect(createChatCompletion([{ role: "user", content: "private" }], { timeoutMs: 10 })).rejects.toMatchObject({ name: "TimeoutError" });
    expect(warn).toHaveBeenCalledWith("[ai-request-failure]", expect.objectContaining({ reason: "timeout", openRouterRouting: expect.any(Object) }));
  });
  it("uses OpenRouter model catalog and preserves fallback contract", async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify({ data: [{ id: "model/test" }] }), { headers: { "content-type": "application/json" } }));
    vi.stubGlobal("fetch", fetcher);
    expect(await (await getModels()).json()).toMatchObject({ source: "provider", models: ["model/test"] });
    expect(fetcher.mock.calls[0][0]).toBe("https://openrouter.ai/api/v1/models");
    fetcher.mockRejectedValue(new Error("offline"));
    expect(await (await getModels()).json()).toMatchObject({ source: "fallback", models: expect.any(Array) });
  });
});

describe("healthcheck compatibility", () => {
  it("preserves generic API healthcheck without OpenRouter or thinking fields", async () => {
    vi.stubEnv("AI_PROVIDER", "openai"); vi.stubEnv("AI_BASE_URL", "https://api.openai.com/v1");
    vi.stubEnv("AI_API_KEY", "test-key"); vi.stubEnv("AI_CHAT_MODEL", "test-model");
    const fetcher = vi.fn().mockResolvedValue(response()); vi.stubGlobal("fetch", fetcher);
    await testAiConnection();
    const body = JSON.parse(fetcher.mock.calls[0][1].body);
    for (const key of ["thinking", "reasoning", "reasoning_effort", "provider", "service_tier"]) expect(body[key]).toBeUndefined();
  });
});
