import { config } from "../config.ts";
import type { Conversation, Store } from "../store.ts";

export interface ModelRun {
  text: string;
  steps: number;
  usd: number;
  /** Set when a limit was reached or the run failed. The text must not be used. */
  error?: string;
}
export type RunModel = (conversation: Conversation, store: Store, now?: string) => Promise<ModelRun>;

/** PROVIDER=gemini|anthropic|mock. Only the chosen provider's SDK is loaded. */
export const runModel: RunModel = async (...args) => {
  switch (config.provider) {
    case "gemini":
      return (await import("./gemini.ts")).runGemini(...args);
    case "anthropic":
      return (await import("./anthropic.ts")).runAnthropic(...args);
    case "mock":
      return (await import("./mock.ts")).runMock(...args);
  }
};

/** What is left of the conversation's limits for this message. */
export function remainingLimits(conversation: Conversation) {
  return {
    steps: Math.min(config.maxStepsPerMessage, config.maxSteps - conversation.steps),
    usd: config.maxUsd - conversation.usd,
  };
}

/** How every provider starts the clinic MCP server for one conversation. */
export function mcpServerEnv(conversation: Conversation, store: Store, now?: string): Record<string, string> {
  return { NOBET_STATE_DIR: store.dir, NOBET_CONVERSATION_ID: conversation.id, ...(now && { NOBET_NOW: now }) };
}
