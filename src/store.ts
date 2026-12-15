import { randomUUID } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export interface AuditEntry {
  time: string;
  conversation_id: string;
  tool: string;
  input: unknown;
  result: unknown;
  error: boolean;
}
export interface Handoff {
  time: string;
  conversation_id: string;
  reason: string;
  summary: string;
  urgent: boolean;
}
export interface SentMessage {
  time: string;
  conversation_id: string;
  text: string;
  approved_by: string | null;
}
export interface Lead {
  name: string | null;
  country: string | null;
  language: string;
  treatment: string;
  travel_window: string | null;
}
export interface Conversation {
  id: string;
  messages: { from: "patient" | "clinic"; text: string }[];
  steps: number;
  usd: number;
}
export interface QueueItem {
  id: string;
  time: string;
  conversation_id: string;
  patient_message: string;
  draft: string;
  reasons: string[];
  status: "pending" | "sent" | "rejected";
  decided_by?: string;
}

/** Plain files, so a reviewer can open every record. A real deployment would use a database. */
export class Store {
  readonly dir: string;

  constructor(dir: string) {
    this.dir = dir;
    mkdirSync(join(dir, "conversations"), { recursive: true });
    mkdirSync(join(dir, "queue"), { recursive: true });
    mkdirSync(join(dir, "leads"), { recursive: true });
  }

  append(log: string, entry: object): void {
    appendFileSync(join(this.dir, `${log}.jsonl`), JSON.stringify(entry) + "\n");
  }

  read<T>(log: string, conversationId?: string): T[] {
    const file = join(this.dir, `${log}.jsonl`);
    if (!existsSync(file)) return [];
    const rows = readFileSync(file, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line));
    return conversationId ? rows.filter((r) => r.conversation_id === conversationId) : rows;
  }

  audit(conversationId: string, tool: string, input: unknown, result: unknown, error = false): void {
    const entry: AuditEntry = { time: new Date().toISOString(), conversation_id: conversationId, tool, input, result, error };
    this.append("audit", entry);
  }

  handoff(conversationId: string, reason: string, summary: string, urgent = false): void {
    const entry: Handoff = { time: new Date().toISOString(), conversation_id: conversationId, reason, summary, urgent };
    this.append("handoffs", entry);
  }

  isWithHuman(conversationId: string): boolean {
    return this.read("handoffs", conversationId).length > 0;
  }

  lead(conversationId: string): Lead | undefined {
    const file = this.path("leads", conversationId);
    return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : undefined;
  }

  /** One lead per conversation. New details are added, and null never erases a known one. */
  saveLead(conversationId: string, lead: Lead): void {
    const known = Object.fromEntries(Object.entries(lead).filter(([, value]) => value !== null));
    writeFileSync(this.path("leads", conversationId), JSON.stringify({ ...lead, ...this.lead(conversationId), ...known }, null, 2));
  }

  loadConversation(id: string): Conversation {
    const file = this.path("conversations", id);
    return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : { id, messages: [], steps: 0, usd: 0 };
  }

  saveConversation(conversation: Conversation): void {
    writeFileSync(this.path("conversations", conversation.id), JSON.stringify(conversation, null, 2));
  }

  enqueue(item: Pick<QueueItem, "conversation_id" | "patient_message" | "draft" | "reasons">): QueueItem {
    const full: QueueItem = { id: randomUUID().slice(0, 8), time: new Date().toISOString(), status: "pending", ...item };
    this.saveQueueItem(full);
    return full;
  }

  saveQueueItem(item: QueueItem): void {
    writeFileSync(this.path("queue", item.id), JSON.stringify(item, null, 2));
  }

  queueItem(id: string): QueueItem {
    return JSON.parse(readFileSync(this.path("queue", id), "utf8"));
  }

  pending(conversationId?: string): QueueItem[] {
    return readdirSync(join(this.dir, "queue"))
      .map((f) => this.queueItem(f.replace(/\.json$/, "")))
      .filter((i) => i.status === "pending" && (!conversationId || i.conversation_id === conversationId))
      .sort((a, b) => a.time.localeCompare(b.time));
  }

  private path(folder: string, id: string): string {
    if (!/^[\w-]{1,64}$/.test(id)) throw new Error(`Invalid id: ${id}`);
    return join(this.dir, folder, `${id}.json`);
  }
}
