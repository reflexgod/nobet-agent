import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

const envFile = join(ROOT, ".env");
const fromFile: Record<string, string | undefined> = existsSync(envFile) ? parseEnv(readFileSync(envFile, "utf8")) : {};

/** Ordinary settings: the system environment wins over .env, so CI can set PROVIDER=mock. */
const setting = (name: string) => process.env[name] || fromFile[name] || "";

function positiveNumber(name: string, fallback: number): number {
  const raw = setting(name);
  if (!raw) return fallback;
  const value = Number(raw);
  // A typo in a limit must stop the program, not silently remove the limit.
  if (!Number.isFinite(value) || value <= 0) throw new Error(`${name} must be a positive number, got "${raw}"`);
  return value;
}

export type Provider = "gemini" | "anthropic" | "mock";
const provider = (setting("PROVIDER") || "gemini") as Provider;
if (!["gemini", "anthropic", "mock"].includes(provider)) throw new Error(`PROVIDER must be gemini, anthropic or mock, got "${provider}"`);

const models: Record<Provider, string> = {
  gemini: setting("GEMINI_MODEL") || "gemini-3.8-flash",
  anthropic: setting("ANTHROPIC_MODEL") || "claude-opus-5-5",
  mock: "mock",
};

export const config = {
  provider,
  model: models[provider],
  /** Limits are per conversation, added up over all its messages. */
  maxSteps: positiveNumber("NOBET_MAX_STEPS", 20),
  maxUsd: positiveNumber("NOBET_MAX_USD", 0.5),
  maxStepsPerMessage: 8,
  maxInputChars: 2000,
  timeoutMs: 180_000,
  /** Minimum time between two Gemini calls. The evals raise it to stay inside the free tier. */
  callGapMs: 0,
};

/** API keys come from .env only, never from the system environment. */
export function apiKey(name: "GEMINI_API_KEY" | "ANTHROPIC_API_KEY"): string {
  const key = fromFile[name];
  if (!key) throw new Error(`${name} is missing. Copy .env.example to .env and add your key there.`);
  return key;
}

/** Last line of defence for logs: error text never carries a key. */
export function redact(text: string): string {
  for (const key of [fromFile.GEMINI_API_KEY, fromFile.ANTHROPIC_API_KEY]) {
    if (key) text = text.replaceAll(key, "[key]");
  }
  return text;
}

/** For the command-line programs: stop early with a clear message when the key is missing. */
export function requireKey(): void {
  if (provider === "mock") return;
  try {
    apiKey(provider === "gemini" ? "GEMINI_API_KEY" : "ANTHROPIC_API_KEY");
  } catch (e) {
    console.error((e as Error).message);
    process.exit(1);
  }
}

/** Checked again before every send. The KILL_SWITCH file works on a running process. */
export function killSwitchOn(): boolean {
  const flag = setting("NOBET_KILL_SWITCH").trim().toLowerCase();
  return !["", "0", "false", "off", "no"].includes(flag) || existsSync(join(ROOT, "KILL_SWITCH"));
}
