/** Play the patient: npm run chat [-- conversation-id] */
import { join } from "node:path";
import { createInterface } from "node:readline";
import { handleMessage } from "./agent.ts";
import { config, requireKey, ROOT } from "./config.ts";
import { Store, type AuditEntry, type SentMessage } from "./store.ts";

requireKey();
const store = new Store(join(ROOT, "var"));
const id = process.argv[2] ?? `demo-${Date.now().toString(36)}`;
const rl = createInterface({ input: process.stdin, output: process.stdout, prompt: "\nPatient > " });

let shown = store.read("outbox", id).length;
/** Prints only what was really delivered, including replies approved in another terminal. */
function showDelivered(): boolean {
  const messages = store.read<SentMessage>("outbox", id).slice(shown);
  for (const m of messages) {
    console.log(`\nKlinik Anka > ${m.text}${m.approved_by ? `\n  [approved by ${m.approved_by}]` : ""}`);
  }
  shown += messages.length;
  return messages.length > 0;
}

console.log(`Klinik Anka demo (${config.model}), conversation ${id}. Write as a patient in any language. Ctrl+C to leave.`);
let busy = false;
let open = true;
rl.on("close", () => (open = false));
setInterval(() => {
  if (!busy && showDelivered()) rl.prompt();
}, 500).unref();

rl.prompt();
for await (const line of rl) {
  if (line.trim()) {
    busy = true;
    const before = store.read("audit", id).length;
    const outcome = await handleMessage(store, id, line.trim());
    for (const call of store.read<AuditEntry>("audit", id).slice(before)) {
      console.log(`  [tool] ${call.tool} ${JSON.stringify(call.input)}${call.error ? " FAILED" : ""}`);
    }
    showDelivered();
    if (outcome.status === "awaiting_approval") {
      console.log(`  [waiting for a person: ${outcome.reasons.join(", ")}. Run "npm run approve" in another terminal]`);
    }
    if (outcome.status === "with_human") console.log("  [a coordinator has this chat, the agent stays silent]");
    if (outcome.status === "stopped") console.log("  [kill switch is on, nothing was sent]");
    if (outcome.source === "safe_default") console.log(`  [safe default: ${outcome.reasons.join(", ")}]`);
    const { steps, usd } = store.loadConversation(id);
    console.log(`  [conversation so far: ${steps} steps, $${usd.toFixed(3)} at paid prices]`);
    busy = false;
  }
  if (open) rl.prompt();
}
