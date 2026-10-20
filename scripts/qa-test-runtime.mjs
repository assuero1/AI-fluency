import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import { parseEnv } from "node:util";
import net from "node:net";
import path from "node:path";
import { createChunks, stringToBase64URL } from "@supabase/ssr";
import { readEnv, required } from "./qa-env.mjs";

export function createFixture(envPath = ".env.qa.local") {
  const output = execFileSync(process.execPath, ["scripts/qa-fixture.mjs", "--env", envPath], { encoding: "utf8" });
  const match = output.match(/QA fixture created: (qa-\d+)/);
  if (!match) throw new Error("QA fixture run id was not returned.");
  return match[1];
}

export function recoverFixture(runId, envPath = ".env.qa.local") {
  return execFileSync(process.execPath, ["scripts/qa-recover-fixture.mjs", "--env", envPath, "--run", runId], { encoding: "utf8" });
}

export function readFixture(runId) {
  const manifestPath = path.join(".qa-fixtures", `${runId}.json`);
  if (!fs.existsSync(manifestPath)) throw new Error(`QA fixture manifest not found: ${manifestPath}`);
  return JSON.parse(fs.readFileSync(manifestPath, "utf8"));
}

// Signs in as the persistent QA auth user and returns the Cookie header that
// @supabase/ssr expects (base64url session JSON, chunked like a browser).
export async function qaAuthCookieHeader(env) {
  const url = required(env, "SUPABASE_URL").replace(/\/+$/, "");
  const anonKey = required(env, "SUPABASE_ANON_KEY");
  const email = required(env, "QA_USER_EMAIL");
  const password = required(env, "QA_USER_PASSWORD");
  const response = await fetch(`${url}/auth/v1/token?grant_type=password`, {
    method: "POST",
    headers: { apikey: anonKey, "Content-Type": "application/json" },
    body: JSON.stringify({ email, password })
  });
  const session = await response.json().catch(() => null);
  if (!response.ok || !session?.access_token) {
    throw new Error("QA auth login failed. Run: node scripts/qa-create-auth-user.mjs --env .env.qa.local");
  }
  const projectRef = new URL(url).hostname.split(".")[0];
  const key = `sb-${projectRef}-auth-token`;
  const value = `base64-${stringToBase64URL(JSON.stringify(session))}`;
  return createChunks(key, value)
    .map((chunk) => `${chunk.name}=${encodeURIComponent(chunk.value)}`)
    .join("; ");
}

export async function startQaServer(port, envPath = ".env.qa.local", options = {}) {
  await assertPortIsAvailable(port);
  const env = {
    ...process.env,
    ...readEnv(envPath),
    ...(options.envOverrides ?? {}),
    PORT: String(port)
  };
  const nextBin = path.join(process.cwd(), "node_modules", "next", "dist", "bin", "next");
  const logFd = options.logPath ? fs.openSync(options.logPath, "a", 0o600) : null;
  const child = spawn(process.execPath, [nextBin, "start", "-p", String(port)], {
    env,
    stdio: logFd === null ? "ignore" : ["ignore", logFd, logFd],
    detached: false
  });
  if (logFd !== null) fs.closeSync(logFd);
  const baseUrl = `http://localhost:${port}`;
  const headers = options.headers ?? {};
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`QA server exited early with code ${child.exitCode}.`);
    try {
      const response = await fetch(`${baseUrl}${options.healthPath ?? "/api/settings/connections"}`, { headers });
      if (response.ok) return { child, baseUrl };
    } catch {
      // Keep polling until Next starts.
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  child.kill("SIGINT");
  throw new Error("Timed out while starting the QA server.");
}

async function assertPortIsAvailable(port) {
  await new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once("error", (error) => {
      const reason = error instanceof Error ? error.message : String(error);
      reject(new Error(`QA port ${port} is already in use. Stop the previous QA server before retrying. (${reason})`));
    });
    probe.listen(port, "127.0.0.1", () => {
      probe.close((error) => error ? reject(error) : resolve());
    });
  });
}

export async function stopQaServer(child) {
  if (process.env.QA_KEEP_SERVER === "1") return;
  if (child.exitCode !== null) return;
  child.kill("SIGINT");
  const exited = await Promise.race([
    new Promise((resolve) => child.once("exit", () => resolve(true))),
    new Promise((resolve) => setTimeout(() => resolve(false), 5_000))
  ]);
  if (!exited && child.exitCode === null) child.kill("SIGKILL");
}

// Real-provider checks inherit the established project routing, never stale QA endpoints.
export function establishedQaProviderOverrides(env) {
  const established = parseEnv(fs.readFileSync('.env.local', 'utf8'));
  return Object.fromEntries([...new Set([...Object.keys(env), ...Object.keys(established)])]
    .filter(key => /^(AI_|OPENROUTER_|DEEPINFRA_)/.test(key))
    .map(key => [key, established[key] ?? '']));
}
