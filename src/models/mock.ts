/**
 * A scripted stand-in for a model: no key, no network, always the same answer.
 * It goes through the real loop and the real MCP server, so tests and CI cover
 * everything except the quality of a model's replies.
 */
import type { Content, FunctionCall, Part } from "@google/genai";
import { detectLanguage, type Lang } from "../language.ts";
import type { RunModel } from "./index.ts";
import { runLoop, type Generate } from "./loop.ts";

const services: [RegExp, string][] = [
  [/all-?on/i, "full_arch_implants"],
  [/implant|زراعة/i, "single_implant"],
  [/crown|krone|couronne|kaplama|تاج/i, "zirconia_crown"],
  [/veneer|facette|lamina|قشور/i, "porcelain_veneer"],
  [/whiten|bleach|blanch|beyazlat|تبييض/i, "teeth_whitening"],
];
const asksPrice = /how much|price|cost|kost|preis|combien|prix|kadar|fiyat|كم|سعر/i;

const texts: Record<Lang, { price: (from: number) => string; noPrice: string; hello: string }> = {
  en: {
    price: (p) => `It starts from ${p} EUR. The final price follows after a dentist has seen your photos. Could you send them here?`,
    noPrice: "I don't have an approved price for this. A coordinator will reply to you here.",
    hello: "Thank you for writing to Klinik Anka. Could you send photos of your teeth here?",
  },
  de: {
    price: (p) => `Der Preis beginnt bei ${p} EUR. Den Endpreis erfahren Sie, nachdem ein Zahnarzt Ihre Fotos gesehen hat.`,
    noPrice: "Dafür habe ich keinen freigegebenen Preis. Unser Team wird Ihnen hier antworten.",
    hello: "Danke für Ihre Nachricht an Klinik Anka. Können Sie uns hier Fotos Ihrer Zähne schicken?",
  },
  ar: {
    price: (p) => `يبدأ السعر من ${p} يورو. السعر النهائي بعد أن يرى الطبيب صورك.`,
    noPrice: "ليس لدي سعر معتمد لهذا العلاج. سيرد عليك أحد المنسقين هنا.",
    hello: "شكرًا لتواصلك مع Klinik Anka. هل يمكنك إرسال صور أسنانك هنا؟",
  },
  tr: {
    price: (p) => `Fiyat ${p} EUR'dan başlıyor. Kesin fiyat, diş hekimi fotoğraflarınızı gördükten sonra belli olur.`,
    noPrice: "Bunun için onaylı bir fiyatım yok. Koordinatörümüz size buradan yanıt verecek.",
    hello: "Klinik Anka'ya yazdığınız için teşekkürler. Dişlerinizin fotoğraflarını buraya gönderebilir misiniz?",
  },
  fr: {
    price: (p) => `Le prix commence à ${p} EUR. Le prix final suit après l'examen de vos photos par un dentiste.`,
    noPrice: "Je n'ai pas de prix approuvé pour ce soin. Notre équipe vous répondra ici.",
    hello: "Merci d'avoir écrit à Klinik Anka. Pouvez-vous envoyer ici des photos de vos dents ?",
  },
};

export const say = (text: string): Part[] => [{ text }];
export const call = (name: string, args: FunctionCall["args"] = {}): Part => ({ functionCall: { id: name, name, args } });

/** Wraps a plain function as a model. Tests use it to script any behaviour. */
export const scripted =
  (reply: (contents: Content[], step: number) => Part[], usd = 0.001): RunModel =>
  (conversation, store, now) => {
    let step = 0;
    const generate: Generate = async (contents) => ({
      content: { role: "model", parts: reply(contents, step++) },
      finished: true,
      finishReason: "STOP",
      usd,
    });
    return runLoop(generate, conversation, store, now);
  };

export const runMock: RunModel = (conversation, store, now) => {
  const text = conversation.messages.at(-1)!.text;
  const lang = detectLanguage(text);
  const service = services.find(([pattern]) => pattern.test(text))?.[1];

  return scripted((contents, step) => {
    if (!service) return say(texts[lang].hello);
    if (step === 0) {
      const first = asksPrice.test(text) ? call("get_approved_price", { service_id: service }) : call("get_clinic_info");
      return [first, call("request_photos", { treatment: service })];
    }
    const price = contents.at(-1)!.parts?.[0]?.functionResponse?.response?.output as { approved?: boolean; from?: number };
    if (step === 1 && price.approved === false) {
      return [call("create_handoff", { reason: "price_not_approved", summary: `Asked for the price of ${service}`, urgent: false })];
    }
    if (step === 2) return say(texts[lang].noPrice);
    return say(price.from ? texts[lang].price(price.from) : texts[lang].hello);
  })(conversation, store, now);
};
