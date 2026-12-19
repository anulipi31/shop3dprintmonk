import { fillPlain, validateTemplate } from "./templates";

/** Phase 7: chat links, trust badges, FAQs and order lookup — pure helpers. */

export const CHAT_PLACEHOLDERS = ["product", "link", "order_number"];

/**
 * The text pre-filled in WhatsApp. A broken custom message (unknown placeholder, brackets) falls
 * back to the plain greeting. Values are plain text in a URL, so nothing needs HTML escaping.
 */
export function chatText(template: string, vars: { product?: string; link?: string; order_number?: string }, fallback: string): string {
  const t = template.trim();
  if (!t || validateTemplate(t, CHAT_PLACEHOLDERS).length) return fallback.slice(0, 500);
  try {
    const out = fillPlain(t, vars, CHAT_PLACEHOLDERS).replace(/\s+/g, " ").trim();
    return (out || fallback).slice(0, 500);
  } catch {
    return fallback.slice(0, 500);
  }
}

/** wa.me link for a number with country code (digits only), or null. */
export function waLink(number: string | null | undefined, text: string): string | null {
  const digits = (number ?? "").replace(/\D/g, "");
  if (digits.length < 10 || digits.length > 15) return null;
  return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
}

export type Badge = { key: "made" | "secure" | "returns" | "invoice"; text: string };
/** `onlinePay: false` (online payment off or not set up) drops the secure-payment badge, which promises UPI and cards. */
export function trustBadges(s: { trustBadgesEnabled: boolean; badgeMadeIn: string; badgeSecure: string; badgeReturns: string; badgeInvoice: string }, opts: { onlinePay?: boolean } = {}): Badge[] {
  if (!s.trustBadgesEnabled) return [];
  const all: Badge[] = [
    { key: "made", text: s.badgeMadeIn },
    { key: "secure", text: s.badgeSecure },
    { key: "returns", text: s.badgeReturns },
    { key: "invoice", text: s.badgeInvoice },
  ];
  return all.map((b) => ({ ...b, text: b.text.trim() })).filter((b) => b.text && !(b.key === "secure" && opts.onlinePay === false));
}

export type Faq = { id: string; question: string; answer: string; scope: "product" | "category" };

/** Product questions first, then the category's; the same question (ignoring case and punctuation) once. */
export function mergeFaqs(product: Faq[], category: Faq[], max = 20): Faq[] {
  const seen = new Set<string>();
  const key = (q: string) => q.toLowerCase().replace(/[^a-z0-9]/g, "");
  return [...product, ...category].filter((f) => {
    const k = key(f.question);
    if (!k || seen.has(k)) return false;
    seen.add(k);
    return true;
  }).slice(0, max);
}

/** FAQPage structured data (Google): plain-text questions and answers. */
export function faqJsonLd(faqs: { question: string; answer: string }[]) {
  return {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: faqs.map((f) => ({ "@type": "Question", name: f.question, acceptedAnswer: { "@type": "Answer", text: f.answer } })),
  };
}

/** Suggested questions for the admin (the answers are theirs to write). */
export const FAQ_TOPICS = {
  print_time: { label: "Print time", question: "How long does it take to print and ship?" },
  durability: { label: "Durability", question: "How strong and durable is it?" },
  outdoor: { label: "Outdoor use", question: "Can I use it outdoors or in the sun?" },
  care: { label: "Care", question: "How do I clean and look after it?" },
  other: { label: "Other", question: "" },
} as const;
export type FaqTopic = keyof typeof FAQ_TOPICS;

/** "so-261218-ab12c" / " SO 261218 AB12C " → "SO-261218-AB12C" (or null when it can't be an order number). */
export function normaliseOrderNumber(raw: string | null | undefined): string | null {
  const v = (raw ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  const m = v.match(/^([A-Z]{2})(\d{6})([A-Z0-9]{5})$/);
  return m ? `${m[1]}-${m[2]}-${m[3]}` : null;
}

/** Last 10 digits of an Indian mobile number, or null. */
export function mobileKey(raw: string | null | undefined): string | null {
  const d = (raw ?? "").replace(/\D/g, "");
  if (d.length < 10) return null;
  const k = d.slice(-10);
  return /^[6-9]\d{9}$/.test(k) ? k : null;
}
