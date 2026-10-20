import fs from "node:fs";
import path from "node:path";

const envPath = process.argv[2] ?? ".env.local";
if (!fs.existsSync(envPath)) throw new Error(`Environment file not found: ${envPath}`);
const staticDirectory = path.join(process.env.TALKITO_QA_DIST_DIR || ".next", "static");
if (!fs.existsSync(staticDirectory)) throw new Error("Build output not found. Run npm run build first.");

const env = Object.fromEntries(
  fs.readFileSync(envPath, "utf8")
    .split(/\r?\n/)
    .map((line) => line.match(/^([^#=\s]+)=(.*)$/))
    .filter(Boolean)
    .map((match) => [match[1], match[2]])
);
const secretKeys = ["SUPABASE_SERVICE_ROLE_KEY", "AI_API_KEY", "OPENROUTER_API_KEY", "OPENROUTER_TTS_API_KEY", "DEEPINFRA_API_KEY", "DEEPINFRA_TOKEN", "KOKORO_API_KEY", "ENCRYPTION_SECRET"];
const clientBundle = readFiles(staticDirectory).map((file) => fs.readFileSync(file, "utf8")).join("\n");
const leaked = secretKeys.filter((key) => {
  const value = env[key]?.trim();
  return value && !value.startsWith("replace-with") && clientBundle.includes(value);
});

if (leaked.length) throw new Error(`Server secret values found in client bundle: ${leaked.join(", ")}.`);
console.log("Client bundle contains no configured server secret values.");

function readFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const child = path.join(dir, entry.name);
    return entry.isDirectory() ? readFiles(child) : [child];
  });
}
