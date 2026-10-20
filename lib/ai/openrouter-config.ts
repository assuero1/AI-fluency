import { getEnv } from "@/lib/env";

export type OpenRouterRouting = {
  only?: string[];
  order?: string[];
  allow_fallbacks: boolean;
  require_parameters: boolean;
  sort?: "price" | "latency" | "throughput";
};

export type OpenRouterFallback = { model: string; provider: string };

export function getOpenRouterFallbacks(): OpenRouterFallback[] {
  const raw = getEnv("OPENROUTER_AI_FALLBACKS");
  if (!raw) return [];
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { throw new Error("OPENROUTER_AI_FALLBACKS must be a JSON array of model/provider pairs."); }
  if (!Array.isArray(parsed) || parsed.length > 4 || parsed.some(item =>
    !item || typeof item !== "object" || Array.isArray(item) ||
    Object.keys(item).some(key => key !== "model" && key !== "provider") ||
    typeof item.model !== "string" || !item.model.trim() ||
    typeof item.provider !== "string" || !item.provider.trim()
  )) throw new Error("OPENROUTER_AI_FALLBACKS must contain at most four model/provider pairs.");
  return parsed.map(item => ({ model: item.model.trim(), provider: item.provider.trim() }));
}

export function getOpenRouterAttemptTimeout() {
  const raw = getEnv("OPENROUTER_ATTEMPT_TIMEOUT_MS");
  const timeout = raw ? Number(raw) : 8000;
  if (!Number.isInteger(timeout) || timeout < 1000 || timeout > 25000) {
    throw new Error("OPENROUTER_ATTEMPT_TIMEOUT_MS must be an integer between 1000 and 25000.");
  }
  return timeout;
}

function booleanEnv(name: string, fallback: boolean) {
  const value = getEnv(name);
  if (!value) return fallback;
  if (value === "true") return true;
  if (value === "false") return false;
  throw new Error(`${name} must be true or false.`);
}

function providerList(name: string) {
  const raw = getEnv(name);
  const values = raw ? [...new Set(raw.split(",").map(part => part.trim()))] : [];
  if (values.some(value => !value)) throw new Error(`${name} must not contain empty segments.`);
  return values;
}

export function getOpenRouterRouting(): OpenRouterRouting {
  const providers = providerList("OPENROUTER_PROVIDERS");
  const permitted = providerList("OPENROUTER_ONLY_PROVIDERS");
  if (permitted.length && providers.some(provider => !permitted.some(allowed => provider === allowed || provider.startsWith(`${allowed}/`)))) {
    throw new Error("OPENROUTER_PROVIDERS must be included in OPENROUTER_ONLY_PROVIDERS.");
  }
  const sort = getEnv("OPENROUTER_PROVIDER_SORT");
  if (sort && !["price", "latency", "throughput"].includes(sort)) {
    throw new Error("OPENROUTER_PROVIDER_SORT must be price, latency or throughput.");
  }
  if (sort && providers.length) throw new Error("OPENROUTER_PROVIDER_SORT cannot be combined with OPENROUTER_PROVIDERS.");
  const allowFallbacks = booleanEnv("OPENROUTER_ALLOW_FALLBACKS", false);
  return {
    ...(providers.length ? { order: providers } : {}),
    ...(permitted.length ? { only: permitted } : !allowFallbacks && providers.length ? { only: providers } : {}),
    ...(sort ? { sort: sort as OpenRouterRouting["sort"] } : {}),
    allow_fallbacks: allowFallbacks,
    require_parameters: booleanEnv("OPENROUTER_REQUIRE_PARAMETERS", true)
  };
}
