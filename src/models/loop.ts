/**
 * A small tool-calling loop: ask the model, run the tools it asks for through the
 * MCP server, give it the results, repeat until it writes a reply or hits a limit.
 * Gemini and the mock model both use it.
 */
import { join } from "node:path";
import type { Content, FunctionDeclaration, Part } from "@google/genai";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { getDefaultEnvironment, StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { config, redact, ROOT } from "../config.ts";
import { conversationPrompt } from "../prompt.ts";
import type { Conversation, Store } from "../store.ts";
import { mcpServerEnv, remainingLimits, type ModelRun } from "./index.ts";

export interface Generation {
  content: Content;
  /** True when the model finished normally, not cut off or filtered. */
  finished: boolean;
  finishReason: string;
  usd: number;
}
export type Generate = (contents: Content[], tools: FunctionDeclaration[], signal: AbortSignal) => Promise<Generation>;

const maxIdenticalCalls = 3;

export async function runLoop(generate: Generate, conversation: Conversation, store: Store, now?: string): Promise<ModelRun> {
  const limits = remainingLimits(conversation);
  const signal = AbortSignal.timeout(config.timeoutMs);
  const client = new Client({ name: "nobet-agent", version: "1.0.0" });
  let steps = 0;
  let usd = 0;
  const stop = (error: string): ModelRun => ({ text: "", steps, usd, error });

  try {
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: ["--import", "tsx", join(ROOT, "src", "mcp-server.ts")],
        cwd: ROOT,
        env: { ...getDefaultEnvironment(), ...mcpServerEnv(conversation, store, now) },
      }),
    );
    const tools = (await client.listTools()).tools.map((t) => ({
      name: t.name,
      description: t.description,
      parametersJsonSchema: t.inputSchema,
    }));

    const contents: Content[] = [{ role: "user", parts: [{ text: conversationPrompt(conversation, store) }] }];
    const seen = new Map<string, number>();

    while (steps < limits.steps) {
      if (usd >= limits.usd) return stop("spend limit reached");
      const reply = await generate(contents, tools, signal);
      steps++;
      usd += reply.usd;
      if (!reply.finished) return stop(`model stopped: ${reply.finishReason}`);

      const parts = reply.content.parts ?? [];
      const calls = parts.flatMap((p) => (p.functionCall ? [p.functionCall] : []));
      if (calls.length === 0) {
        const text = parts.filter((p) => p.text && !p.thought).map((p) => p.text).join("").trim();
        return { text, steps, usd };
      }

      // Sent back unchanged: Gemini 3 needs the thought signatures in these parts.
      contents.push(reply.content);
      const results: Part[] = [];
      for (const call of calls) {
        const key = JSON.stringify([call.name, call.args]);
        seen.set(key, (seen.get(key) ?? 0) + 1);
        if (seen.get(key)! >= maxIdenticalCalls) return stop(`loop: ${call.name} called ${maxIdenticalCalls} times with the same input`);

        const result = await client.callTool({ name: call.name ?? "", arguments: call.args ?? {} }, undefined, { signal });
        const [block] = result.content as { text: string }[];
        results.push({
          functionResponse: {
            id: call.id,
            name: call.name,
            response: { [result.isError ? "error" : "output"]: JSON.parse(block!.text) },
          },
        });
      }
      contents.push({ role: "user", parts: results });
    }
    return stop("step limit reached");
  } catch (e) {
    return stop(redact(e instanceof Error ? e.message : String(e)));
  } finally {
    await client.close().catch(() => {});
  }
}
