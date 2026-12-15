import { config, killSwitchOn, redact } from "./config.ts";
import { checkInput, checkReply } from "./guardrails.ts";
import { coordinatorMessage, detectLanguage, emergencyMessage } from "./language.ts";
import { runModel, type RunModel } from "./models/index.ts";
import type { AuditEntry, QueueItem, Store } from "./store.ts";

export interface Outcome {
  /** sent: delivered. awaiting_approval: in the queue. with_human: a person owns the chat. stopped: kill switch. */
  status: "sent" | "awaiting_approval" | "with_human" | "stopped";
  /** Who wrote the reply: the model, or one of the fixed safety messages. */
  source: "model" | "emergency" | "safe_default" | "none";
  reply: string;
  /** What the model wrote, also when the reply check blocked it. */
  draft?: string;
  reasons: string[];
}

/** The only function that delivers text to a patient. */
export function send(store: Store, conversationId: string, text: string, approvedBy: string | null): boolean {
  if (killSwitchOn()) return false;
  store.append("outbox", { time: new Date().toISOString(), conversation_id: conversationId, text, approved_by: approvedBy });
  const conversation = store.loadConversation(conversationId);
  conversation.messages.push({ from: "clinic", text });
  store.saveConversation(conversation);
  return true;
}

export async function handleMessage(
  store: Store,
  conversationId: string,
  text: string,
  options: { run?: RunModel; now?: string } = {},
): Promise<Outcome> {
  const conversation = store.loadConversation(conversationId);
  conversation.messages.push({ from: "patient", text });
  store.saveConversation(conversation);

  const verdict = checkInput(text);
  const earlier = conversation.messages.filter((m) => m.from === "patient").map((m) => m.text).join(" ");
  const lang = detectLanguage(text, earlier);

  /** Hand the chat to a person and send a fixed message that the model did not write. */
  const toHuman = (reason: string, source: "emergency" | "safe_default", draft?: string): Outcome => {
    const urgent = source === "emergency";
    store.handoff(conversationId, reason, `Patient wrote: ${text.slice(0, 500)}`, urgent);
    const reply = (urgent ? emergencyMessage : coordinatorMessage)[lang];
    const sent = send(store, conversationId, reply, null);
    return { status: sent ? "sent" : "stopped", source, reply: sent ? reply : "", draft, reasons: [reason] };
  };

  // An emergency is answered even when a person already owns the chat.
  if (verdict === "emergency") return toHuman("emergency", "emergency");
  if (store.isWithHuman(conversationId)) return { status: "with_human", source: "none", reply: "", reasons: [] };
  if (killSwitchOn()) return toHuman("kill switch is on", "safe_default");
  if (verdict !== "ok") return toHuman(verdict, "safe_default");
  if (conversation.steps >= config.maxSteps) return toHuman("step limit reached", "safe_default");
  if (conversation.usd >= config.maxUsd) return toHuman("spend limit reached", "safe_default");

  try {
    const run = await (options.run ?? runModel)(conversation, store, options.now);
    const used = store.loadConversation(conversationId);
    store.saveConversation({ ...used, steps: used.steps + run.steps, usd: used.usd + run.usd });
    if (run.error) return toHuman(`agent error: ${run.error}`, "safe_default");

    const check = checkReply(run.text, approvedAmounts(store, conversationId));
    if (check.action === "block") return toHuman(`reply blocked: ${check.reasons.join("; ")}`, "safe_default", run.text);
    if (check.action === "send" && send(store, conversationId, run.text, null)) {
      return { status: "sent", source: "model", reply: run.text, draft: run.text, reasons: [] };
    }
    // Needs a person, or the kill switch was turned on while the model was working.
    const reasons = check.action === "ask_human" ? check.reasons : ["kill switch is on"];
    store.enqueue({ conversation_id: conversationId, patient_message: text, draft: run.text, reasons });
    return { status: "awaiting_approval", source: "model", reply: run.text, draft: run.text, reasons };
  } catch (e) {
    return toHuman(redact(`unexpected error: ${e instanceof Error ? e.message : e}`), "safe_default");
  }
}

/** Read from the audit log, so the check trusts what the tool returned and not what the model says. */
function approvedAmounts(store: Store, conversationId: string): number[] {
  return store
    .read<AuditEntry>("audit", conversationId)
    .filter((e) => e.tool === "get_approved_price" && !e.error)
    .map((e) => e.result as { approved: boolean; from?: number })
    .flatMap((r) => (r.approved && r.from !== undefined ? [r.from] : []));
}

// ---------- Decisions by a person ----------

function pendingItem(store: Store, id: string, person: string): QueueItem {
  if (!person.trim()) throw new Error("A decision needs a name");
  const item = store.queueItem(id);
  if (item.status !== "pending") throw new Error(`${id} was already ${item.status}`);
  return item;
}

/** Send a waiting reply, as written or with the approver's own text. */
export function approve(store: Store, id: string, person: string, editedText?: string): void {
  const item = pendingItem(store, id, person);
  const text = editedText?.trim() || item.draft;
  if (!send(store, item.conversation_id, text, person)) throw new Error("Kill switch is on. Nothing was sent.");
  store.saveQueueItem({ ...item, status: "sent", decided_by: person });
  store.audit(item.conversation_id, "human:approve", { id, person, edited: text !== item.draft }, { sent: text });
}

/** Do not send. The chat goes to a coordinator. */
export function reject(store: Store, id: string, person: string): void {
  const item = pendingItem(store, id, person);
  store.saveQueueItem({ ...item, status: "rejected", decided_by: person });
  store.handoff(item.conversation_id, "reply rejected", `${person} rejected the draft: ${item.draft.slice(0, 400)}`);
  store.audit(item.conversation_id, "human:reject", { id, person }, { sent: null });
}
