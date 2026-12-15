import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { checkHours } from "../src/clinic.ts";
import { Store, type AuditEntry } from "../src/store.ts";
import { callTool, tools } from "../src/tools.ts";

const store = new Store(mkdtempSync(join(tmpdir(), "nobet-")));
const ctx = { store, conversationId: "c1", now: () => new Date("2026-03-10T10:00:00Z") };

it("offers exactly the six scoped tools", () => {
  expect(Object.keys(tools).sort()).toEqual(
    ["check_hours", "create_handoff", "get_approved_price", "get_clinic_info", "log_lead", "request_photos"],
  );
});

it("returns approved prices only", () => {
  expect(callTool("get_approved_price", { service_id: "single_implant" }, ctx).result).toMatchObject({ approved: true, from: 520 });
  for (const service_id of ["full_arch_implants", "made_up", "__proto__"]) {
    expect(callTool("get_approved_price", { service_id }, ctx).result).toMatchObject({
      approved: false,
      message: "not approved, ask coordinator",
    });
  }
});

it("clinic info contains no prices", () => {
  expect(JSON.stringify(callTool("get_clinic_info", {}, ctx).result)).not.toMatch(/EUR|520|190|240|160/);
});

it("audits good, invalid and unknown calls", () => {
  const before = store.read("audit").length;
  callTool("log_lead", { name: null, country: "UK", language: "English", treatment: "crown", travel_window: null }, ctx);
  callTool("create_handoff", { reason: "because", summary: "x", urgent: false }, ctx);
  callTool("book_appointment", { date: "2026-04-14" }, ctx);
  const rows = store.read<AuditEntry>("audit").slice(before);
  expect(rows.map((r) => [r.tool, r.error])).toEqual([["log_lead", false], ["create_handoff", true], ["book_appointment", true]]);
  expect(Object.keys(rows[0]!).sort()).toEqual(["conversation_id", "error", "input", "result", "time", "tool"]);
  expect(store.isWithHuman("c1")).toBe(false);
});

it("keeps one lead per conversation and never erases a known detail", () => {
  const lead = { name: "Sam", country: "UK", language: "English", treatment: "crown", travel_window: null };
  callTool("log_lead", lead, { ...ctx, conversationId: "c2" });
  callTool("log_lead", { ...lead, name: null, country: null, travel_window: "April" }, { ...ctx, conversationId: "c2" });
  expect(store.lead("c2")).toEqual({ ...lead, travel_window: "April" });
});

it("records one photo request per conversation", () => {
  const ask = () => callTool("request_photos", { treatment: "crown" }, { ...ctx, conversationId: "c2" }).result;
  expect(ask()).toMatchObject({ already_requested: false });
  expect(ask()).toMatchObject({ already_requested: true });
  expect(store.read("photo_requests", "c2")).toHaveLength(1);
});

it("compares clinic time and patient time", () => {
  expect(checkHours(new Date("2026-03-10T10:00:00Z"), "Europe/London")).toEqual({
    clinic_open_now: true,
    clinic_time: "tuesday 13:00",
    patient_time: "tuesday 10:00",
    next_opening: null,
  });
  // Saturday evening: closed on Sunday, so the next opening is Monday.
  expect(checkHours(new Date("2026-03-14T18:10:00Z"), "America/New_York").next_opening).toEqual({
    clinic_time: "monday 09:00",
    patient_time: "monday 02:00",
  });
});
