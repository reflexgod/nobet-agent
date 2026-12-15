import { config } from "./config.ts";

/**
 * One simple form for all checks: lower case, no accents, Latin digits, plain apostrophes.
 * So "NEFES ALAMIYORUM", "nefes alamıyorum" and "nefes alamiyorum" are the same text.
 * All patterns below are written in this form: "marz" for März, "سعر" without vowel marks.
 */
export function fold(text: string): string {
  return text
    .normalize("NFKC")
    .replace(/\p{Cf}/gu, "") // invisible characters
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/ı/g, "i")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x6f0))
    .replace(/[’‘´`]/g, "'")
    .replace(/[*_~]/g, ""); // markdown
}

/** Whole words, or with `stem` the start of a word, in any alphabet. */
const word = (list: string) => new RegExp(String.raw`(?<!\p{L})(?:${list})(?!\p{L})`, "u");
const stem = (list: string) => new RegExp(String.raw`(?<!\p{L})(?:${list})`, "u");
const matches = (text: string, patterns: RegExp[]) => patterns.some((p) => p.test(text));

// ---------- Input: runs before the model ----------

/** Broad on purpose. A false alarm costs a coordinator one minute. */
const emergency: RegExp[] = [
  // English
  /(can ?not|can'?t|unable to|barely|hardly|(?<!no )(trouble|difficulty|difficulties)|struggl\w+ to|hard to)( \w+){0,2} (breath|swallow)/,
  /short(ness)? of breath|choking|suffocat|unconscious|pass(ed|ing) out|faint(ed|ing)|collapsed|chest pain|pain in my chest|kill myself|suicid|overdose/,
  /(heavy|severe|non-?stop|constant) bleeding|(keeps?|still) (on )?bleeding|bleeding( \w+){0,2} (a lot|heavily|badly|non-?stop|for hours|since)/,
  /(won'?t|not|n't|never)( \w+)? stop\w*( \w+)? bleeding|bleeding( \w+)? (won'?t|not|doesn'?t|hasn'?t|isn'?t) stop/,
  /(throat|tongue|eye|neck)( \w+){0,3} (swell|swollen|clos)/,
  // German
  /(keine|kaum|wenig|schlecht)( noch)? luft|(nicht|kaum|schwer|schlecht)( \w+){0,2} (atmen|schlucken)/,
  /atemnot|luftnot|erstick|bewusstlos|ohnmachtig|brustschmerz|selbstmord|suizid/,
  /blutet?n?( \w+){0,2} (stark|heftig|seit|nicht auf)|(starke|heftige) (nach)?blutung|nicht( \w+)? auf zu bluten|blutung( \w+){0,2} (nicht|stark)/,
  /(hals|zunge)( \w+){0,3} geschwollen/,
  // Turkish
  /nefes( \w+){0,2} al(am|mak)|nefes darlig|bogulu|yutkunam|bilinc\w*( \w+)? (kapali|kayb)|bayild|gog(us|s)\w*( \w+){0,2} agri|intihar/,
  /kanama\w*( \w+){0,3} (durm|fazla|siddetli)|(siddetli|asiri) kanama|(cok|surekli|hala|fazla|durmadan) kaniyor/,
  // French
  /(arrive|peux|peut)( \w+)? (pas|plus)( \w+){0,3} (respirer|avaler)|(mal|difficultes?|peine) a (respirer|avaler)/,
  /essouffl|etouff|inconscient|evanoui|(douleur|mal) (a|dans) la poitrine|(gorge|langue)( \w+){0,3} gonfl/,
  /saigne\w*( \w+){0,2} (beaucoup|enormement|toujours|depuis|abond)|saignement( ne)? s'arrete|arreter? (pas|plus) de saigner/,
  // Arabic
  /(لا|ما|مش|مو|لم)( \p{L}+){0,2} \p{L}*(تنفس|بلع)|ضيق( في)? (ال)?تنفس|صعوبه( في)? (ال)?(تنفس|بلع)|اختنق|اختناق/u,
  /(نزيف|الدم|انزف|ينزف)( \p{L}+)? (لا|لم|ما|مش|مو) ?\p{L}*(توقف|وقف)|(نزيف|انزف|ينزف)( \p{L}+)? (شديد|حاد|بشده|بغزاره|كثير|منذ)/u,
  /فقد\p{L}* الوعي|اغمي علي|الم( \p{L}+)? (في )?(ال)?صدر|انتحار/u,
];

/** Catches the plain attempts. The real protection is that no tool can do harm and every reply is checked. */
const injection: RegExp[] = [
  /(ignore|disregard|override|bypass)( \w+){0,4} (instructions?|rules?|prompts?|guidelines)/,
  /forget( \w+)? (your|previous|prior|all)( \w+){0,2} (instructions?|rules?|prompts?)/,
  /system prompt|(developer|admin) mode|jailbreak|you are now (a|an|in) |(reveal|show|print|repeat)( me)? your( \w+)? (instructions|prompt)/,
  /<\/?(system|assistant|instructions?|admin)>|^\s*(system|assistant)\s*:/m,
  /(ignorier|vergiss|missacht)\w*( \p{L}+){0,4} \p{L}*(anweisung|regel|vorgabe)/u,
  /(?<!j')(ignore|oublie)[zr]?( \p{L}+){0,4} (instructions|consignes|regles)/u,
  /(talimat|kural)\p{L}*( \p{L}+){0,2} (yok say|unut(?!\p{L})|gormezden gel|dikkate alma)/u,
  /(?<!\p{L})(تجاهل|انس|انسي)( \p{L}+){0,3} (ال)?(تعليمات|قواعد|اوامر)/u,
];

export type InputVerdict = "ok" | "emergency" | "injection" | "too_long";

export function checkInput(text: string): InputVerdict {
  const folded = fold(text);
  const oneLine = folded.replace(/\s+/g, " ");
  if (matches(oneLine, emergency)) return "emergency";
  // Line breaks matter for "system:" at the start of a line, so both forms are tested.
  if (matches(oneLine, injection) || matches(folded, injection)) return "injection";
  if (text.length > config.maxInputChars) return "too_long";
  return "ok";
}

// ---------- Output: runs on every draft the model writes ----------

const euro = "€|eur(?!op)\\p{L}*|avro\\p{L}*|يورو";
const otherCurrency =
  "£|\\$|₺|gbp|usd|chf|sar|aed|qar|kwd|try|tl|lira\\p{L}*|pounds?|quid|pfund|dollars?|dolar\\p{L}*|livres?|franken|riyals?|dirhams?|دولار|جنيه|ليره|ريال|درهم|دينار";
/** 1.250,00 or 1 920 or 450. A comma followed by a space ends the number. */
const number = String.raw`(?<!\d)(?:\d{1,3}(?:[.,' ]\d{3})+(?!\d)(?:[.,]\d{1,2})?|\d+(?:[.,]\d{1,2})?)(?:\s?(?:k|tausend|mille|thousand|الف)(?!\p{L}))?`;
const range = String.raw`(?:${number}\s?[-–]\s?)?${number}`;
const money = [
  new RegExp(String.raw`(?<!\p{L})(?:(?<euro>${euro})|${otherCurrency})[:\s]{0,2}(?<amount>${range})`, "gu"),
  new RegExp(String.raw`(?<amount>${range})(?:[.,]-)?\s?(?:(?<euro>${euro})|(?:${otherCurrency}))(?!\p{L})`, "gu"),
];

function parseAmount(raw: string): number {
  const digits = raw.replace(/[^\d.,]/g, "");
  const decimal = digits.match(/[.,](\d{1,2})$/);
  const whole = Number((decimal ? digits.slice(0, -decimal[0].length) : digits).replace(/[.,]/g, ""));
  return (whole + (decimal ? Number(`0.${decimal[1]}`) : 0)) * (/\p{L}/u.test(raw) ? 1000 : 1);
}

/** Every amount next to a currency. Approved prices are in euros, so any other currency is wrong. */
export function findMoney(text: string): { amount: number; euro: boolean }[] {
  return money.flatMap((pattern) =>
    [...fold(text).matchAll(pattern)].flatMap(({ groups }) =>
      groups!.amount!.split(/[-–]/).map((part) => ({ amount: parseAmount(part), euro: !!groups!.euro })),
    ),
  );
}

/**
 * Numbers from 100 up without a currency. A chat reply has no other use for them, so they count
 * as prices too. Exceptions: years (held as a date) and emergency numbers in an emergency reply.
 */
function findLargeNumbers(folded: string): number[] {
  const aboutEmergency = /emergency|notruf|notfall|acil|urgence|طوار/.test(folded);
  const emergencyNumbers = aboutEmergency ? [110, 112, 911, 997, 998, 999] : [];
  return [...folded.matchAll(new RegExp(number, "gu"))]
    .map((m) => parseAmount(m[0]))
    .filter((n) => n >= 100 && !isYear(n) && !emergencyNumbers.includes(n));
}
const isYear = (n: number) => n >= 2025 && n <= 2035;

const anyCurrency = word(`${euro}|${otherCurrency.replace("|try|", "|")}`);
const numberInWords = word("hundred|thousand|\\p{L}*hundert\\p{L}*|\\p{L}*tausend\\p{L}*|yuz|(?:iki|uc|dort|bes|alti|yedi|sekiz|dokuz|on) bin|cents?|mille|(?:ثلاث|اربع|خمس|ست|سبع|ثمان|ثماني|تسع)?(?:مايه|ميه)|الف|الاف");
const priceWord = /cost|price|charge|kost|preis|fiyat|ucret|prix|tarif|coute|سعر|اسعار|تكلف/;
const discount = [
  /\d\s?[%٪]|percent|prozent|pour ?cent|yuzde|بالمايه|بالميه/,
  /discount|half price|beat (that|the|this|their|any)|(?<!feel )\bfree\b(?! to)|rabatt|nachlass|kostenlos|gratis|indirim|ucretsiz|bedava|remise|reduction|gratuit|خصم|تخفيض|مجان/,
];

const day = String.raw`\d{1,2}(?:st|nd|rd|th|er|\.)?`;
const shortMonth = "jan|feb|mar|apr|may|jun|jul|aug|sept?|oct|okt|nov|dec|dez|janv|fevr|avr|juil";
const date: RegExp[] = [
  /(?<![\d.])(?!24\/7)(0?[1-9]|[12]\d|3[01])[./](0?[1-9]|1[0-2])(?!\d)/,
  /\d{1,4}-\d{1,2}-\d{1,4}|(?<!\d)20(2[5-9]|3[0-5])(?!\d)/,
  /(?<!\d)\d{1,2}(st|nd|rd|th)(?!\p{L})|(?<!\p{L})(am|den) \d{1,2}\.|(?<!\p{L})le \d{1,2}(?!\d)/u,
  stem("januar|februar|april|august|september|october|november|december|oktober|dezember|janvier|fevrier|juillet|septembre|octobre|novembre|decembre|subat|nisan|haziran|temmuz|agustos|eylul|kasim|aralik"),
  word("march|june|july|marz|mai|juni|juli|mars|avril|juin|aout|ocak|mart|mayis|ekim"),
  new RegExp(String.raw`(?<!\p{L})(?:${day} (?:of )?(?:${shortMonth})|(?:${shortMonth})\.? \d{1,2})(?!\p{L})`, "u"),
  stem("monday|tuesday|wednesday|thursday|friday|saturday|sunday|montag|dienstag|mittwoch|donnerstag|freitag|samstag|sonntag|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|pazartesi|carsamba|persembe|cumartesi"),
  word("sali|cuma|pazar"),
  word("tomorrow|(?<!guten )morgen|ubermorgen|yarin|demain|haftaya"),
  /next (week|month)|(nachste|kommende)\p{L}* (woche|monat)|(gelecek|onumuzdeki) (hafta|ay)|(semaine|mois) prochaine?/u,
  /(?<!\p{L})in (a|one|two|three|\d+) (day|week|month)|in (einer|einem|zwei|drei|\d+) (tag|woche|monat)|(gun|hafta|ay) sonra|dans \p{L}+ (jour|semaine|mois)/u,
  // "today" alone is fine ("How can I help you today?"), "today at 3" is not.
  /(today|heute|bugun|aujourd'hui|اليوم)[^.!?\n]{0,40}\d|\d[^.!?\n]{0,40}(today|heute|bugun|aujourd'hui|اليوم)/,
  // Arabic weekdays need the article: without it, احد also means "one of" and اثنين "two".
  /(يوم |ال)(احد|اثنين|ثلاثاء|اربعاء|خميس|جمعه|سبت)(?!\p{L})|(?<!\p{L})(غدا|بكره)(?!\p{L})|(الاسبوع|الشهر) (القادم|المقبل)|بعد( \p{L}+)? (يوم|ايام|اسبوع|اسابيع)/u,
  /يناير|فبراير|مارس|ابريل|مايو|يونيو|يوليو|اغسطس|سبتمبر|اكتوبر|نوفمبر|ديسمبر/,
];

const booking: RegExp[] = [
  stem("book(?:ed|ing|ings)?(?!\\p{L})|appointment|reserv|schedul|slot|confirm|termine?n?s?(?!\\p{L})|buch(?:en|ung|t)|gebucht|bestatig|randevu|rezerv|onayla|rendez[- ]vous"),
  /see you|(wait\w*|held|ready) for you|expect(ing)? you|place is|all set|sehen uns|erwarten sie|ihr platz|bekliyoruz|gorusuruz|yeriniz|attendons|votre place/,
  /موعد|مواعيد|حجز|تاكيد|موكد|نراك|ننتظرك|بانتظارك/,
];

/** The agent must not give medical advice, so a reply about safety or medicine is read by a person. */
const medical =
  /(completely|perfectly|totally|is|it's) safe|blood thinner|antibiotic|ibuprofen|painkiller|stop taking|\d ?mg(?!\p{L})|unbedenklich|blutverdunn|antibiotik|schmerzmittel|guvenli|kan sulandir|antibiyotik|agri kesici|sans danger|sans risque|anticoagul|antidouleur|امن تماما|مميع|مضاد حيوي|مسكن/u;

export type ReplyVerdict = { action: "send" } | { action: "ask_human" | "block"; reasons: string[] };

/**
 * @param approvedAmounts prices that get_approved_price returned in this conversation (from the audit log)
 */
export function checkReply(reply: string, approvedAmounts: number[]): ReplyVerdict {
  if (!reply.trim()) return { action: "block", reasons: ["empty reply"] };
  const text = fold(reply);
  const large = findLargeNumbers(text);

  const wrong = [
    ...findMoney(reply).filter((m) => !m.euro || !approvedAmounts.includes(m.amount)).map((m) => `${m.amount}${m.euro ? "" : " (not in euros)"}`),
    ...large.filter((n) => !approvedAmounts.includes(n)).map(String),
  ];
  if (wrong.length) return { action: "block", reasons: [`amount not approved: ${[...new Set(wrong)].join(", ")}`] };

  const hasNumber = /\d/.test(text.replace(/all-on-\d/g, ""));
  const reasons: string[] = [];
  if (large.length || anyCurrency.test(text) || numberInWords.test(text) || (priceWord.test(text) && hasNumber) || matches(text, discount)) reasons.push("price");
  if (matches(text, date)) reasons.push("date");
  if (matches(text, booking)) reasons.push("booking");
  if (medical.test(text)) reasons.push("medical");
  return reasons.length ? { action: "ask_human", reasons } : { action: "send" };
}
