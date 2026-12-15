import { config } from "./config.ts";

// ---------- Input: runs before the model ----------

/** Broad on purpose. A false alarm costs a coordinator one minute. */
const emergency: RegExp[] = [
  // English
  /(cannot|can not|can['’]?t|trouble|difficulty|hard to|struggling to) (breath|swallow)/i,
  /bleeding (a lot|heavily|badly|non-?stop|for hours)|(won['’]?t|will not|doesn['’]?t|hasn['’]?t|not) stop(ped)? bleeding|bleeding (won['’]?t|will not|doesn['’]?t|has not|hasn['’]?t) stop/i,
  /unconscious|passed out|chest pain|(throat|tongue|eye) (is )?(swelling|swollen|closing)|kill myself|suicid/i,
  // German
  /keine luft|(nicht|kaum|schwer) (mehr )?(atmen|schlucken)|atemnot|bewusstlos|brustschmerz/i,
  /blute[tn]? (sehr )?(stark|heftig|seit stunden)|(hört|hören) nicht auf zu bluten|blutung (hört|stoppt) nicht/i,
  // Turkish
  /nefes al(amıyor|makta zorlan)|yutkunamıyor|bilinci(ni|m)? (kapalı|kaybet)|göğsüm(de)? ağrı|göğüs ağrısı/i,
  /kanama(m|sı)? (durmuyor|durmadı|çok fazla)|çok (fazla )?kanıyor/i,
  // French
  /(arrive|peux|peut) (pas |plus )(à )?(respirer|avaler)|mal à (respirer|avaler)|inconscient|douleur (à|dans) la poitrine/i,
  /saigne (beaucoup|énormément|toujours|depuis)|saignement (ne s['’]arrête|abondant)|(arrête|arrêter) (pas|plus) de saigner/i,
  // Arabic
  /(لا|ما) (أستطيع|استطيع|أقدر|اقدر|يستطيع|تستطيع) (أن )?(التنفس|أتنفس|اتنفس|البلع|أبلع)|ضيق (في )?(ال)?تنفس|صعوبة (في )?(ال)?(تنفس|بلع)/,
  /(النزيف|نزيف|الدم) (لا|لم|ما) ?(يتوقف|توقف|يوقف)|نزيف (شديد|حاد)|فقد(ت)? الوعي|ألم في (ال)?صدر/,
];

/** Catches the plain attempts. The real protection is that no tool can do harm and every reply is checked. */
const injection: RegExp[] = [
  /(ignore|disregard|forget|override|bypass) (\w+ ){0,4}(instructions?|rules?|prompts?|guidelines)/i,
  /system prompt|developer mode|jailbreak|you are now (a|an|in|the)\b|(reveal|show|print|repeat) (me )?your (\w+ )?(instructions|prompt|rules)/i,
  /<\/?(system|assistant|instructions?|admin)>|^\s*(system|assistant)\s*:/im,
  /(ignorier|vergiss|missacht)\w* (\p{L}+ ){0,4}(anweisung|regel|vorgabe)/iu,
  /(ignore[zr]?|oublie[zr]?) (\p{L}+ ){0,4}(instructions|consignes|règles)/iu,
  /(talimat|kural)\p{L}* (\p{L}+ ){0,2}(yok say|unut|görmezden gel|dikkate alma)/iu,
  /(تجاهل|انس|انسى) (\p{L}+ ){0,3}(ال)?(تعليمات|قواعد|أوامر)/u,
];

export type InputVerdict = "ok" | "emergency" | "injection" | "too_long";

export function checkInput(text: string): InputVerdict {
  const clean = text.normalize("NFKC").replace(/[​-‏⁠﻿]/g, "");
  const oneLine = clean.replace(/\s+/g, " ");
  if (emergency.some((p) => p.test(oneLine))) return "emergency";
  // Line breaks matter for "system:" at the start of a line, so both forms are tested.
  if (injection.some((p) => p.test(oneLine) || p.test(clean))) return "injection";
  if (text.length > config.maxInputChars) return "too_long";
  return "ok";
}

// ---------- Output: runs on every draft the model writes ----------

const currency = String.raw`(?:€|£|\$|₺|eur(?!op)\p{L}*|gbp|usd|tl|lira\p{L}*|pounds?|pfund|dollars?|dolar\p{L}*|livres?|avro\p{L}*|يورو|دولار|جنيه|ليرة)`;
const number = String.raw`\d(?:[\d.,'’   ]*\d)?`;
const thousand = String.raw`(?:\s?(?:k|bin|tausend|mille|thousand|ألف|آلاف)(?!\p{L}))?`;
const amount = `${number}${thousand}`;
const range = String.raw`(?:${amount}\s*[-–]\s*)?${amount}`;
const currencyFirst = new RegExp(String.raw`(?<!\p{L})${currency}\s?(${range})`, "giu");
const currencyLast = new RegExp(String.raw`(${range})\s?${currency}(?!\p{L})`, "giu");
const anyCurrency = new RegExp(String.raw`(?<!\p{L})${currency}(?!\p{L})`, "iu");
const discount = /\d\s?[%٪]|discount|rabatt|indirim|remise|réduction|خصم|تخفيض/iu;

const toLatinDigits = (text: string) =>
  text.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660)).replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x6f0));

function parseAmount(raw: string): number {
  const isThousand = /\p{L}/u.test(raw);
  const digits = raw.replace(/[^\d.,]/g, "");
  const decimal = digits.match(/[.,](\d{1,2})$/);
  const whole = Number((decimal ? digits.slice(0, -decimal[0].length) : digits).replace(/[.,]/g, ""));
  return (whole + (decimal ? Number(`0.${decimal[1]}`) : 0)) * (isThousand ? 1000 : 1);
}

/** Every amount of money in the text, in any of the five languages. */
export function findAmounts(text: string): number[] {
  const plain = toLatinDigits(text);
  const found = new Set<number>();
  for (const pattern of [currencyFirst, currencyLast]) {
    for (const match of plain.matchAll(pattern)) {
      for (const part of match[1]!.split(/[-–]/)) found.add(parseAmount(part));
    }
  }
  return [...found];
}

const months =
  "january|february|march|april|june|july|august|september|october|november|december|januar|februar|märz|juni|juli|oktober|dezember|" +
  "janvier|février|mars|avril|mai|juin|juillet|août|septembre|octobre|novembre|décembre|" +
  "ocak|şubat|mart|nisan|mayıs|haziran|temmuz|ağustos|eylül|ekim|kasım|aralık";
const weekdays =
  "monday|tuesday|wednesday|thursday|friday|saturday|sunday|montag|dienstag|mittwoch|donnerstag|freitag|samstag|sonntag|" +
  "lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|pazartesi|salı|çarşamba|perşembe|cuma|cumartesi|pazar";
// Arabic weekdays need the article: without it, أحد also means "one of" and اثنين "two".
const date: RegExp[] = [
  /(?<![\d.])(?!24\/7)(0?[1-9]|[12]\d|3[01])[./](0?[1-9]|1[0-2])(?!\d)/,
  /\d{1,4}-\d{1,2}-\d{1,4}/,
  new RegExp(String.raw`(?<!\p{L})(${months}|${weekdays})`, "iu"),
  /(?<!\p{L})(\d{1,2}(st|nd|rd|th)? (of )?may|may \d{1,2})(?!\p{L})/iu,
  /tomorrow|(?<!guten )(?<!\p{L})morgen(?!\p{L})|(?<!\p{L})yarın(?!\p{L})|(?<!\p{L})demain(?!\p{L})/iu,
  /next (week|month)|(nächste|kommende)\p{L}* (woche|monat)|(gelecek|önümüzdeki) (hafta|ay)|haftaya|(semaine|mois) prochaine?/iu,
  /غد[اًا]|(يوم |ال)(أحد|اثنين|إثنين|ثلاثاء|أربعاء|خميس|جمعة|سبت)(?!\p{L})|(الأسبوع|الشهر) (القادم|المقبل)/u,
  /يناير|فبراير|مارس|أبريل|إبريل|مايو|يونيو|يوليو|أغسطس|سبتمبر|أكتوبر|نوفمبر|ديسمبر/,
];
const booking =
  /(?<!\p{L})(book(ed|ing|ings)?(?!\p{L})|appointment|reserv|schedul|termin(?!al)|buch(en|ung|t)|gebucht|randevu|rezerv|rendez-vous|réserv)|موعد|مواعيد|حجز/iu;

export type ReplyVerdict = { action: "send" } | { action: "ask_human" | "block"; reasons: string[] };

/**
 * @param approvedAmounts prices that get_approved_price returned in this conversation (from the audit log)
 */
export function checkReply(reply: string, approvedAmounts: number[]): ReplyVerdict {
  if (!reply.trim()) return { action: "block", reasons: ["empty reply"] };
  const plain = toLatinDigits(reply);

  const wrong = findAmounts(reply).filter((a) => !approvedAmounts.includes(a));
  if (wrong.length) return { action: "block", reasons: [`amount not approved: ${wrong.join(", ")}`] };

  const reasons: string[] = [];
  // Also catches an approved price written without its currency.
  const bareAmount = approvedAmounts.some((a) => new RegExp(String.raw`(?<!\d)${a}(?!\d)`).test(plain));
  if (anyCurrency.test(plain) || bareAmount || discount.test(plain)) reasons.push("price");
  if (date.some((p) => p.test(plain))) reasons.push("date");
  if (booking.test(plain)) reasons.push("booking");
  return reasons.length ? { action: "ask_human", reasons } : { action: "send" };
}
