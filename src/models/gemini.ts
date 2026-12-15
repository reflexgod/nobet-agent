import { setTimeout as sleep } from "node:timers/promises";
import { FinishReason, GoogleGenAI, type GenerateContentResponseUsageMetadata } from "@google/genai";
import { apiKey, config } from "../config.ts";
import { systemPrompt } from "../prompt.ts";
import type { RunModel } from "./index.ts";
import { runLoop, type Generate } from "./loop.ts";

/**
 * USD per million tokens on the paid tier, for the spend limit. On the free tier
 * nothing is billed, and the limit counts what the calls would have cost.
 * The 3.8 and 3.6 rows use the higher prices that start on 2027-01-01, so the limit is never too loose.
 */
const prices: Record<string, { input: number; output: number }> = {
  "gemini-3.8-flash": { input: 1.5, output: 7.5 },
  "gemini-3.6-flash": { input: 1.5, output: 7.5 },
  "gemini-3.5-flash-lite": { input: 0.3, output: 2.5 },
};

export function cost(model: string, usage: GenerateContentResponseUsageMetadata | undefined): number {
  const price = prices[model];
  if (!price) throw new Error(`No price known for ${model}. Add it to src/models/gemini.ts, or the spend limit cannot work.`);
  if (!usage) throw new Error("Gemini returned no token usage, so the spend limit cannot work.");
  const output = (usage.candidatesTokenCount ?? 0) + (usage.thoughtsTokenCount ?? 0);
  return ((usage.promptTokenCount ?? 0) * price.input + output * price.output) / 1_000_000;
}

let nextCallAt = 0;
async function waitForTurn(signal: AbortSignal): Promise<void> {
  const wait = nextCallAt - Date.now();
  nextCallAt = Math.max(Date.now(), nextCallAt) + config.callGapMs;
  if (wait > 0) await sleep(wait, undefined, { signal });
}

export const runGemini: RunModel = (conversation, store, now) => {
  // Both passed explicitly, so a key or a Vertex setting in the system environment is never used.
  const ai = new GoogleGenAI({ apiKey: apiKey("GEMINI_API_KEY"), vertexai: false });

  const generate: Generate = async (contents, tools, signal) => {
    cost(config.model, {}); // fail before spending anything if the model has no price
    await waitForTurn(signal);
    const response = await ai.models.generateContent({
      model: config.model,
      contents,
      config: {
        systemInstruction: systemPrompt,
        tools: [{ functionDeclarations: tools }],
        automaticFunctionCalling: { disable: true },
        maxOutputTokens: 4000,
        abortSignal: signal,
        httpOptions: { retryOptions: { attempts: 4, initialDelay: 5, maxDelay: 40 } },
      },
    });
    const candidate = response.candidates?.[0];
    const finishReason = candidate?.finishReason ?? response.promptFeedback?.blockReason ?? "no candidate";
    return {
      content: candidate?.content ?? { role: "model", parts: [] },
      finished: finishReason === FinishReason.STOP,
      finishReason,
      usd: cost(config.model, response.usageMetadata),
    };
  };
  return runLoop(generate, conversation, store, now);
};
