/**
 * MCP server over stdio. One process serves one conversation: the host passes the
 * conversation id in the environment, so the model cannot act on another patient's chat.
 *
 * The low-level Server class is used (not McpServer) so that calls which fail
 * validation also pass through callTool() and land in the audit log.
 */
import { join } from "node:path";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { CallToolRequestSchema, ListToolsRequestSchema, type Tool } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { ROOT } from "./config.ts";
import { Store } from "./store.ts";
import { callTool, tools, type ToolContext } from "./tools.ts";

const fixedNow = process.env.NOBET_NOW; // set by the evals to test opening hours
const ctx: ToolContext = {
  store: new Store(process.env.NOBET_STATE_DIR || join(ROOT, "var")),
  conversationId: process.env.NOBET_CONVERSATION_ID || "manual",
  now: () => (fixedNow ? new Date(fixedNow) : new Date()),
};

const server = new Server({ name: "nobet-clinic", version: "1.0.0" }, { capabilities: { tools: {} } });

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: Object.entries(tools).map(([name, t]) => {
    const { $schema: _, ...inputSchema } = z.toJSONSchema(t.input);
    return { name, description: t.description, inputSchema: inputSchema as Tool["inputSchema"] };
  }),
}));

server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
  const { result, error } = callTool(params.name, params.arguments, ctx);
  return { content: [{ type: "text", text: JSON.stringify(result) }], isError: error };
});

await server.connect(new StdioServerTransport());
