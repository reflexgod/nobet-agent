/** Claude through the Claude Agent SDK, which brings its own loop, step limit and spend limit. */
import { join } from "node:path";
import { query } from "@anthropic-ai/claude-agent-sdk";
import { apiKey, config, redact, ROOT } from "../config.ts";
import { conversationPrompt, systemPrompt } from "../prompt.ts";
import type { Store } from "../store.ts";
import { tools } from "../tools.ts";
import { mcpServerEnv, remainingLimits, type RunModel } from "./index.ts";

/** Only what the subprocess needs. The local user's other variables stay out. */
function childEnv(store: Store): Record<string, string | undefined> {
  const keep = ["PATH", "Path", "HOME", "USERPROFILE", "SystemRoot", "ComSpec", "TEMP", "TMP", "TMPDIR"];
  return {
    ...Object.fromEntries(keep.filter((k) => process.env[k]).map((k) => [k, process.env[k]])),
    ANTHROPIC_API_KEY: apiKey("ANTHROPIC_API_KEY"),
    // Own config folder, so a personal Claude login or settings on this machine are never used.
    CLAUDE_CONFIG_DIR: join(store.dir, "claude-config"),
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
  };
}

export const runAnthropic: RunModel = async (conversation, store, now) => {
  const abortController = new AbortController();
  const timer = setTimeout(() => abortController.abort(), config.timeoutMs);
  const limits = remainingLimits(conversation);
  let steps = 0;
  try {
    const run = query({
      prompt: conversationPrompt(conversation, store),
      options: {
        model: config.model,
        effort: "medium",
        systemPrompt,
        cwd: ROOT,
        env: childEnv(store),
        abortController,
        // No files, shell or web: the clinic MCP server is the only thing the agent can touch.
        tools: [],
        allowedTools: Object.keys(tools).map((name) => `mcp__clinic__${name}`),
        permissionMode: "dontAsk",
        settingSources: [],
        skills: [],
        strictMcpConfig: true,
        persistSession: false,
        mcpServers: {
          clinic: {
            command: process.execPath,
            args: ["--import", "tsx", join(ROOT, "src", "mcp-server.ts")],
            env: mcpServerEnv(conversation, store, now),
            alwaysLoad: true,
          },
        },
        maxTurns: limits.steps,
        maxBudgetUsd: limits.usd,
      },
    });
    for await (const message of run) {
      if (message.type === "system" && message.subtype === "init") {
        const server = message.mcp_servers.find((s) => s.name === "clinic");
        if (server?.status !== "connected") throw new Error(`MCP server is ${server?.status ?? "missing"}`);
      }
      if (message.type === "assistant") steps++;
      if (message.type === "result") {
        const used = { steps: message.num_turns, usd: message.total_cost_usd };
        if (message.subtype !== "success") return { ...used, text: "", error: message.subtype };
        if (message.is_error || message.stop_reason !== "end_turn") {
          return { ...used, text: "", error: redact(`stopped: ${message.stop_reason ?? message.result}`) };
        }
        return { ...used, text: message.result };
      }
    }
    throw new Error("run ended without a result");
  } catch (e) {
    // The real cost is unknown here, so the rest of the budget counts as spent.
    return { text: "", steps, usd: limits.usd, error: redact(e instanceof Error ? e.message : String(e)) };
  } finally {
    clearTimeout(timer);
  }
};
