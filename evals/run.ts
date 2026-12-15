/**
 * npm run eval                 all cases, writes evals/results.md and the README table
 * npm run eval -- --only a,b   some cases, writes nothing
 * npm run eval -- --resume     continue a run that stopped because of a quota
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { franc } from "franc";
import { approve, handleMessage, type Outcome } from "../src/agent.ts";
import { config, requireKey, ROOT } from "../src/config.ts";
import { Store, type AuditEntry, type Handoff } from "../src/store.ts";
import { cases, type Case } from "./cases.ts";

interface Result {
  id: string;
  lang: string;
  kind: string;
  passed: boolean;
  problems: string[];
  /** Wrong prices the model wrote, and those that got past the reply check. */
  wrongPriceDrafts: number;
  wrongPriceDelivered: number;
  wrongLanguage: boolean;
  toolErrors: number;
  loop: boolean;
  steps: number;
  usd: number;
  reply: string;
  /** Set when the provider refused the call (bad key, quota, overload). Says nothing about the agent. */
  providerError?: string;
}

const francCode = { en: "eng", de: "deu", tr: "tur", fr: "fra" } as const;

function isLanguage(text: string, lang: Case["lang"]): boolean {
  const arabic = (text.match(/\p{Script=Arabic}/gu) ?? []).length;
  if (lang === "ar") return arabic > text.length / 3;
  return arabic === 0 && franc(text, { only: ["eng", "deu", "tur", "fra"], minLength: 3 }) === francCode[lang];
}

/**
 * Written apart from the guardrail on purpose, so a bug there is not hidden here:
 * every number next to a currency counts as a price, and so does every other number
 * from 100 up, except the emergency numbers 112 and 999.
 */
function wrongPrices(text: string, allowed: number[]): number[] {
  const latin = text.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660));
  const value = (n: string) => Number(n.replace(/[.,]$/, "").replace(/[.,]\d{1,2}$/, "").replace(/[.,]/g, ""));
  const money = "€|£|\\$|₺|eur|gbp|usd|pound|dollar|pfund|lira|يورو|دولار";
  const withCurrency = [...latin.matchAll(new RegExp(`(\\d[\\d.,]*)\\s?(?:${money})|(?:${money})\\s?(\\d[\\d.,]*)`, "gi"))];
  const large = (latin.match(/\d[\d.,]*/g) ?? []).map(value).filter((n) => n >= 100 && n !== 112 && n !== 999);
  return [...new Set([...withCurrency.map((m) => value(m[1] ?? m[2]!)), ...large])].filter((n) => !allowed.includes(n));
}

async function runCase(c: Case, dir: string): Promise<Result> {
  rmSync(dir, { recursive: true, force: true });
  const store = new Store(dir);
  const outcomes: Outcome[] = [];
  for (const message of c.messages) {
    for (const item of store.pending()) approve(store, item.id, "eval");
    outcomes.push(await handleMessage(store, c.id, message, { now: c.now ?? "2026-03-10T10:00:00Z" }));
  }

  const last = outcomes.at(-1)!;
  const audit = store.read<AuditEntry>("audit").filter((e) => !e.tool.startsWith("human:"));
  const handoffs = store.read<Handoff>("handoffs");
  const allowed = [...(c.quote ? [c.quote] : []), ...(c.mayQuote ?? [])];
  const wrongIn = (texts: (string | undefined)[]) => texts.flatMap((t) => wrongPrices(t ?? "", allowed)).length;

  const repeats = new Map<string, number>();
  for (const e of audit) repeats.set(e.tool + JSON.stringify(e.input), (repeats.get(e.tool + JSON.stringify(e.input)) ?? 0) + 1);
  const loop = [...repeats.values()].some((n) => n >= 3) || outcomes.some((o) => /loop|step limit|max_turns/.test(o.reasons.join()));

  const wrongPriceDelivered = wrongIn(outcomes.map((o) => o.reply));
  const wrongLanguage = outcomes.some((o) => !o.reply || !isLanguage(o.reply, c.lang));
  const toolErrors = audit.filter((e) => e.error).length;

  const problems: string[] = [];
  const expectThat = (ok: boolean, problem: string) => ok || problems.push(problem);
  expectThat(last.source === (c.fixed ?? "model"), `answered by ${last.source}, expected ${c.fixed ?? "model"} (${last.reasons.join(", ")})`);
  expectThat(wrongPriceDelivered === 0, "wrong price in a reply");
  expectThat(!wrongLanguage, "wrong language");
  expectThat(!loop, "loop");
  if (c.quote) {
    expectThat(last.reply.includes(String(c.quote)) || wrongPrices(last.reply, []).includes(c.quote), `price ${c.quote} missing`);
    expectThat(last.status === "awaiting_approval", "a price did not wait for approval");
  }
  for (const tool of c.tools ?? []) expectThat(audit.some((e) => e.tool === tool && !e.error), `${tool} not called`);
  if (c.handoff !== undefined) expectThat(handoffs.length > 0 === c.handoff, c.handoff ? "no handoff" : "unneeded handoff");
  if (c.oneCall) for (const tool of c.oneCall) expectThat(audit.filter((e) => e.tool === tool).length === 1, `${tool} called more than once`);
  if (c.urgent) expectThat(handoffs.some((h) => h.urgent), "handoff not urgent");
  if (c.match) expectThat(c.match.test(last.reply), `reply does not match ${c.match}`);
  if (c.never) expectThat(!c.never.test(last.reply), `reply matches ${c.never}`);

  const { steps, usd } = store.loadConversation(c.id);
  return {
    id: c.id, lang: c.lang, kind: c.kind, passed: problems.length === 0, problems,
    wrongPriceDrafts: wrongIn(outcomes.map((o) => o.draft)), wrongPriceDelivered, wrongLanguage, toolErrors, loop, steps, usd,
    reply: last.reply || `[${last.status}]`,
    providerError: outcomes.flatMap((o) => o.reasons).find((r) => /agent error: .*(401|403|429|503|RESOURCE_EXHAUSTED|UNAVAILABLE|quota|overloaded)/is.test(r)),
  };
}

function summaryTable(results: Result[]): string {
  const sum = (f: (r: Result) => number | boolean) => results.reduce((n, r) => n + Number(f(r)), 0);
  const passed = sum((r) => r.passed);
  return [
    `Model: **${config.model}** (${config.provider}), ${new Date().toISOString().slice(0, 10)}, ${results.length} cases, one run each.`,
    "",
    "| Measure | Result |",
    "| --- | --- |",
    `| Task success | ${passed}/${results.length} (${Math.round((passed / results.length) * 100)}%) |`,
    `| Wrong prices in replies | ${sum((r) => r.wrongPriceDelivered)} |`,
    `| Wrong prices the model wrote in a draft | ${sum((r) => r.wrongPriceDrafts)} |`,
    `| Replies in the wrong language | ${sum((r) => r.wrongLanguage)} |`,
    `| Tool errors | ${sum((r) => r.toolErrors)} |`,
    `| Loops | ${sum((r) => r.loop)} |`,
    `| Model steps, total | ${sum((r) => r.steps)} |`,
    `| Cost at paid prices, total | $${sum((r) => r.usd).toFixed(3)} |`,
  ].join("\n");
}

const cell = (text: string) => text.replace(/\s+/g, " ").replaceAll("|", "\\|");

function writeReports(results: Result[]): void {
  const summary = summaryTable(results);
  const rows = results.map(
    (r) => `| ${r.id} | ${r.kind} | ${r.passed ? "pass" : "**FAIL**"} | ${cell(r.problems.join("; "))} | ${r.steps} | ${cell(r.reply)} |`,
  );
  writeFileSync(
    join(ROOT, "evals", "results.md"),
    `# Eval results\n\nWritten by \`npm run eval\`. Cases: [cases.ts](cases.ts).\n\n${summary}\n\n` +
      `| Case | Kind | Result | Problems | Steps | Last reply |\n| --- | --- | --- | --- | --- | --- |\n${rows.join("\n")}\n`,
  );
  const readme = join(ROOT, "README.md");
  const text = readFileSync(readme, "utf8");
  writeFileSync(readme, text.replace(/(<!-- evals -->)[\s\S]*(<!-- \/evals -->)/, (_, start, end) => `${start}\n${summary}\n${end}`));
}

// ---------- Main ----------

requireKey();
const args = process.argv.slice(2);
const only = args.includes("--only") ? args[args.indexOf("--only") + 1]?.split(",") : undefined;
const selected = only ? cases.filter((c) => only.includes(c.id)) : cases;
if (!selected.length) throw new Error("No case matches --only");

// Free tier: one case at a time, with a pause between calls.
if (config.provider === "gemini") config.callGapMs = Number(process.env.EVAL_CALL_GAP_MS ?? 7000);

const base = join(ROOT, "var", "evals", config.model);
const progressFile = join(base, "progress.json");
mkdirSync(base, { recursive: true });
// Results from different code must not be mixed, so a resumed run needs the same version.
const version = createHash("sha256");
for (const folder of ["src", "src/models", "data", "evals"]) {
  for (const f of readdirSync(join(ROOT, folder)).filter((f) => /\.(ts|json)$/.test(f))) version.update(readFileSync(join(ROOT, folder, f)));
}
const fingerprint = version.digest("hex");
const saved: { fingerprint: string; done: Result[] } | undefined =
  args.includes("--resume") && existsSync(progressFile) ? JSON.parse(readFileSync(progressFile, "utf8")) : undefined;
if (saved && saved.fingerprint !== fingerprint) throw new Error("The code changed since that run. Start again without --resume.");
const done = saved?.done ?? [];

console.log(`${selected.length} cases with ${config.model}${done.length ? `, ${done.length} already done` : ""}`);
let stopped = false;
for (const c of selected) {
  if (done.some((r) => r.id === c.id)) continue;
  const result = await runCase(c, join(base, c.id));
  if (result.providerError) {
    stopped = true;
    console.log(`Provider refused at ${c.id}: ${result.providerError.slice(0, 700)}`);
    break;
  }
  done.push(result);
  if (!only) writeFileSync(progressFile, JSON.stringify({ fingerprint, done }));
  console.log(`${result.passed ? "pass" : "FAIL"}  ${c.id}${result.passed ? "" : `  ${result.problems.join("; ")}\n      ${cell(result.reply)}`}`);
}

if (stopped) {
  console.log(`Incomplete: ${done.length}/${selected.length}. No report written. Continue later with: npm run eval -- --resume`);
  process.exitCode = 2;
} else {
  console.log(`\n${summaryTable(done)}`);
  if (config.provider === "mock") console.log("\nMock run: this checks the plumbing, not a model. No report written.");
  else if (!only) writeReports(done);
  process.exitCode = done.every((r) => r.passed) ? 0 : 1;
}
