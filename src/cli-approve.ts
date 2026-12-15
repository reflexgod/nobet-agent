/** Review waiting replies: npm run approve */
import { join } from "node:path";
import { createInterface } from "node:readline/promises";
import { approve, reject } from "./agent.ts";
import { killSwitchOn, ROOT } from "./config.ts";
import { Store, type Handoff } from "./store.ts";

const store = new Store(join(ROOT, "var"));
const rl = createInterface({ input: process.stdin, output: process.stdout });

rl.on("close", () => process.exit());

const items = store.pending();
const handoffs = store.read<Handoff>("handoffs");
if (killSwitchOn()) console.log("KILL SWITCH IS ON: approved replies will not be sent.");
console.log(`${items.length} waiting for approval, ${handoffs.length} handoffs to a coordinator.`);
for (const h of handoffs.slice(-5)) console.log(`  ${h.urgent ? "URGENT " : ""}${h.conversation_id}: ${h.reason} - ${h.summary}`);

if (items.length) {
  let name = "";
  while (!name) name = (await rl.question("\nYour name: ")).trim();
  for (const item of items) {
    console.log(`\n--- ${item.id} (${item.conversation_id}) needs approval: ${item.reasons.join(", ")}`);
    const handoff = store.read<Handoff>("handoffs", item.conversation_id).at(-1);
    if (handoff) console.log(`NOTE: this chat was handed to a coordinator (${handoff.reason}). Check it before you send.`);
    console.log(`Patient: ${item.patient_message}\n\nDraft:   ${item.draft}\n`);
    const choice = (await rl.question("[a]pprove, [e]dit, [r]eject, anything else skips: ")).trim().toLowerCase();
    try {
      if (choice === "a") {
        approve(store, item.id, name);
        console.log("Sent.");
      } else if (choice === "e") {
        const text = (await rl.question("New text: ")).trim();
        if (text) approve(store, item.id, name, text);
        console.log(text ? "Sent your version." : "Empty text, skipped.");
      } else if (choice === "r") {
        reject(store, item.id, name);
        console.log("Rejected, handed to a coordinator.");
      }
    } catch (e) {
      console.log(e instanceof Error ? e.message : e);
    }
  }
}
rl.close();
