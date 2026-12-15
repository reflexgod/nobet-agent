import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "./config.ts";

interface Clinic {
  name: string;
  city: string;
  country: string;
  timezone: string;
  languages: string[];
  hours: Record<string, [string, string] | null>;
  services: { id: string; name: string }[];
  approved_prices: { service_id: string; from: number; currency: string; unit: string }[];
  photos_needed: string[];
  faq: { q: string; a: string }[];
}

export const clinic: Clinic = JSON.parse(readFileSync(join(ROOT, "data", "klinik-anka.json"), "utf8"));

/** Everything except prices. Those only come from approvedPrice(). */
export function clinicInfo() {
  const { name, city, country, timezone, languages, hours, services, faq } = clinic;
  return { name, city, country, timezone, languages, hours, services, faq };
}

export function approvedPrice(serviceId: string) {
  const price = clinic.approved_prices.find((p) => p.service_id === serviceId);
  if (!price) return { approved: false as const, service_id: serviceId, message: "not approved, ask coordinator" };
  return {
    approved: true as const,
    ...price,
    note: "Starting price. The final price comes from the clinic after a dentist has seen the photos.",
  };
}

function localTime(at: Date, timeZone: string) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", { timeZone, weekday: "long", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
      .formatToParts(at)
      .map((p) => [p.type, p.value]),
  );
  return { day: parts.weekday!.toLowerCase(), time: `${parts.hour}:${parts.minute}` };
}

export function isOpen(at: Date): boolean {
  const { day, time } = localTime(at, clinic.timezone);
  const hours = clinic.hours[day];
  return !!hours && time >= hours[0] && time < hours[1];
}

export function checkHours(now: Date, patientTimezone: string) {
  const show = (at: Date, tz: string) => {
    const { day, time } = localTime(at, tz);
    return `${day} ${time}`;
  };
  // Walk forward in 15-minute steps. Opening hours start on a quarter hour, and this stays correct across DST.
  const quarter = 15 * 60_000;
  let next = new Date(Math.ceil(now.getTime() / quarter) * quarter);
  for (let i = 0; i < 7 * 96 && !isOpen(next); i++) next = new Date(next.getTime() + quarter);

  const open = isOpen(now);
  return {
    clinic_open_now: open,
    clinic_time: show(now, clinic.timezone),
    patient_time: show(now, patientTimezone),
    next_opening: open ? null : { clinic_time: show(next, clinic.timezone), patient_time: show(next, patientTimezone) },
  };
}
