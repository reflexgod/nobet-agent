export type Lang = "en" | "de" | "ar" | "tr" | "fr";

const commonWords: Record<Exclude<Lang, "ar">, string> = {
  en: "the and is are you your my how much what do can i have for with please need to it of bleeding breathe",
  de: "der die das und ist sie ich mein meine wie viel was kann ich habe für mit bitte brauche ein eine nicht es keine kaum luft atmen blutet blutung brustschmerzen atemnot bewusstlos",
  tr: "ve bir bu ne kadar için mi mı var çok merhaba ben benim lütfen istiyorum nasıl değil fiyat fiyatı nefes kanama kanıyor durmuyor alamıyorum",
  fr: "le la les et est vous je mon ma mes combien que puis ai pour avec besoin un une des ne pas bonjour ça saigne saignement respirer inconscient",
};

/**
 * Small detector, used only to choose which fixed safety message to send when the
 * model is not involved. The model handles language in normal replies.
 * @param earlier what the patient wrote before, used when this message gives no clue
 */
export function detectLanguage(text: string, earlier = ""): Lang {
  if (/\p{Script=Arabic}/u.test(text)) return "ar";
  const words = text.toLowerCase().match(/\p{L}+/gu) ?? [];
  const score = { en: 0, de: 0, tr: 0, fr: 0 };
  for (const lang of Object.keys(score) as (keyof typeof score)[]) {
    const known = new Set(commonWords[lang].split(" "));
    score[lang] = words.filter((w) => known.has(w)).length;
  }
  if (/[ğışİ]/.test(text)) score.tr += 2;
  if (/[ßäö]/.test(text)) score.de += 1;
  if (/[éèêàùœ]/.test(text)) score.fr += 1;
  const [best, points] = Object.entries(score).sort((a, b) => b[1] - a[1])[0]!;
  if (points > 0) return best as Lang;
  return earlier ? detectLanguage(earlier) : "en";
}

/** Safe default for errors, limits and blocked replies. Promises nothing except a person. */
export const coordinatorMessage: Record<Lang, string> = {
  en: "Thank you for your message. A coordinator from our team will reply to you here.",
  de: "Vielen Dank für Ihre Nachricht. Jemand aus unserem Koordinationsteam wird Ihnen hier antworten.",
  ar: "شكرًا لرسالتك. سيرد عليك أحد منسقي فريقنا هنا.",
  tr: "Mesajınız için teşekkür ederiz. Koordinatörümüz size buradan yanıt verecek.",
  fr: "Merci pour votre message. Un membre de notre équipe de coordination vous répondra ici.",
};

export const emergencyMessage: Record<Lang, string> = {
  en: "This may be an emergency. Please call your local emergency number now (112 in Turkey and the EU) or go to the nearest hospital. Do not wait for a reply here. I have alerted our team.",
  de: "Das könnte ein Notfall sein. Bitte rufen Sie sofort den Notruf an (112 in der Türkei und der EU) oder gehen Sie ins nächste Krankenhaus. Warten Sie nicht auf eine Antwort hier. Ich habe unser Team alarmiert.",
  ar: "قد تكون هذه حالة طارئة. يرجى الاتصال برقم الطوارئ المحلي الآن (112 في تركيا والاتحاد الأوروبي) أو التوجه إلى أقرب مستشفى. لا تنتظر ردًا هنا. لقد نبّهت فريقنا.",
  tr: "Bu acil bir durum olabilir. Lütfen hemen yerel acil numarasını arayın (Türkiye ve AB'de 112) veya en yakın hastaneye gidin. Buradan yanıt beklemeyin. Ekibimize haber verdim.",
  fr: "Il peut s'agir d'une urgence. Appelez tout de suite le numéro d'urgence local (112 en Turquie et dans l'UE) ou allez à l'hôpital le plus proche. N'attendez pas une réponse ici. J'ai alerté notre équipe.",
};
