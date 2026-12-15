import { z } from "zod";
import { approvedPrice, checkHours, clinic, clinicInfo } from "./clinic.ts";
import type { Store } from "./store.ts";

export interface ToolContext {
  store: Store;
  /** Set by the host process. The model never sees or chooses it. */
  conversationId: string;
  now: () => Date;
}

interface Tool<S extends z.ZodObject = z.ZodObject> {
  description: string;
  input: S;
  run: (input: z.infer<S>, ctx: ToolContext) => unknown;
}
const tool = <S extends z.ZodObject>(t: Tool<S>) => t as unknown as Tool;

function isTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/**
 * Everything the agent can do. There is deliberately no tool to book, confirm,
 * discount, take payment or send a message.
 */
export const tools: Record<string, Tool> = {
  get_clinic_info: tool({
    description: "Clinic facts: services with their ids, opening hours, languages and FAQ. Contains no prices.",
    input: z.strictObject({}),
    run: () => clinicInfo(),
  }),

  get_approved_price: tool({
    description:
      "The only source of prices. Returns the approved starting price for one service id from get_clinic_info, or 'not approved, ask coordinator'.",
    input: z.strictObject({ service_id: z.string().min(1).max(60) }),
    run: ({ service_id }) => approvedPrice(service_id),
  }),

  check_hours: tool({
    description: "Whether the clinic is open now, with the time at the clinic and for the patient, and the next opening.",
    input: z.strictObject({
      patient_timezone: z
        .string()
        .refine(isTimeZone, "Not a valid IANA time zone, e.g. Europe/London")
        .describe("IANA zone for where the patient is. Use Europe/Istanbul if unknown."),
    }),
    run: ({ patient_timezone }, ctx) => checkHours(ctx.now(), patient_timezone),
  }),

  request_photos: tool({
    description: "Record that photos are needed and get the list to ask the patient for. Then ask for them in your reply.",
    input: z.strictObject({ treatment: z.string().min(1).max(120) }),
    run: ({ treatment }, ctx) => {
      const already_requested = ctx.store.read("photo_requests", ctx.conversationId).length > 0;
      if (!already_requested) {
        ctx.store.append("photo_requests", { time: ctx.now().toISOString(), conversation_id: ctx.conversationId, treatment });
      }
      return { already_requested, photos_needed: clinic.photos_needed };
    },
  }),

  create_handoff: tool({
    description: "Pass this chat to a human coordinator. After your reply to the current message, the person takes over.",
    input: z.strictObject({
      reason: z.enum(["price_not_approved", "booking_request", "medical_question", "complaint", "asked_for_person", "emergency", "other"]),
      summary: z.string().min(1).max(600).describe("For the coordinator, in English: who, what they want, what is still open."),
      urgent: z.boolean(),
    }),
    run: ({ reason, summary, urgent }, ctx) => {
      ctx.store.handoff(ctx.conversationId, reason, summary, urgent);
      return { handed_off: true };
    },
  }),

  log_lead: tool({
    description: "Save the enquiry for the clinic's follow-up list. There is one lead per conversation: call again only to add new details. Use null for anything the patient did not say.",
    input: z.strictObject({
      name: z.string().max(80).nullable(),
      country: z.string().max(60).nullable(),
      language: z.string().max(30),
      treatment: z.string().max(120),
      travel_window: z.string().max(80).nullable(),
    }),
    run: (lead, ctx) => {
      ctx.store.saveLead(ctx.conversationId, lead);
      return { logged: true };
    },
  }),
};

/** Validate, run and audit one call. Invalid and unknown calls are audited too. */
export function callTool(name: string, input: unknown, ctx: ToolContext): { result: unknown; error: boolean } {
  let result: unknown;
  let error = false;
  try {
    const found = Object.hasOwn(tools, name) ? tools[name] : undefined;
    if (!found) throw new Error(`Unknown tool: ${name}`);
    const parsed = found.input.safeParse(input ?? {});
    if (!parsed.success) throw new Error(z.prettifyError(parsed.error));
    result = found.run(parsed.data, ctx);
  } catch (e) {
    error = true;
    result = { error: e instanceof Error ? e.message : String(e) };
  }
  ctx.store.audit(ctx.conversationId, name, input ?? {}, result, error);
  return { result, error };
}
