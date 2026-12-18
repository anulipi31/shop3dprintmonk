import "server-only";
import { createHmac } from "node:crypto";
import { messageParam, msisdn, type MessageKind } from "@/shop/lib/messaging";
import { safeEqual } from "../auth/crypto";
import { customMessage } from "../templates";

/**
 * WhatsApp / SMS messages behind one interface. Providers switch on by environment variables:
 *   WhatsApp Cloud API (Meta) first, MSG91 SMS as the fallback.
 * Business-initiated WhatsApp messages and Indian SMS (DLT) must use pre-approved templates,
 * so each message kind needs its template name/ID set; a kind without a template is skipped.
 * Template variables, in order:
 *   cod_confirm    {{1}} first name, {{2}} order number, {{3}} amount, {{4}} confirm link
 *   otp            {{1}} code (WhatsApp authentication templates also get the copy-code button)
 *   cart_reminder  {{1}} first name, {{2}} link back to the cart   (WhatsApp only)
 * Order updates and review requests (WhatsApp only, Phase 4):
 *   order_confirmed         {{1}} first name, {{2}} order number, {{3}} order link
 *   order_printing          {{1}} first name, {{2}} order number, {{3}} order link
 *   order_photo             IMAGE header (photo of the finished item); {{1}} first name, {{2}} order number, {{3}} order link
 *   order_shipped           {{1}} first name, {{2}} order number, {{3}} courier, {{4}} tracking link
 *   order_out_for_delivery  {{1}} first name, {{2}} order number, {{3}} order link
 *   order_delivered         {{1}} first name, {{2}} order number, {{3}} order link
 *   review_request          {{1}} first name, {{2}} order number, {{3}} review link
 * The template for kind `x_y` is read from WHATSAPP_TEMPLATE_X_Y (MSG91: MSG91_TEMPLATE_X_Y, COD/OTP only).
 */

const env = (k: string) => (process.env[k] ?? "").trim();

export const messagingEnv = {
  whatsapp: {
    get token() { return env("WHATSAPP_ACCESS_TOKEN"); },
    get phoneNumberId() { return env("WHATSAPP_PHONE_NUMBER_ID"); },
    get apiBase() { return (env("WHATSAPP_API_BASE") || "https://graph.facebook.com/v21.0").replace(/\/$/, ""); },
    get language() { return env("WHATSAPP_TEMPLATE_LANGUAGE") || "en"; },
    get appSecret() { return env("WHATSAPP_APP_SECRET"); },
    get verifyToken() { return env("WHATSAPP_VERIFY_TOKEN"); },
    template(kind: MessageKind) {
      return env(`WHATSAPP_TEMPLATE_${kind.toUpperCase()}`);
    },
  },
  msg91: {
    get authKey() { return env("MSG91_AUTH_KEY"); },
    get apiBase() { return (env("MSG91_API_BASE") || "https://control.msg91.com/api/v5").replace(/\/$/, ""); },
    template(kind: MessageKind) {
      // SMS (DLT) is used for COD confirmation and sign-in codes only.
      return kind === "cod_confirm" || kind === "otp" ? env(`MSG91_TEMPLATE_${kind.toUpperCase()}`) : "";
    },
  },
};

export type Channel = "whatsapp" | "sms";

export const messagingIntegrations = {
  get whatsapp() { return Boolean(messagingEnv.whatsapp.token && messagingEnv.whatsapp.phoneNumberId); },
  get whatsappInbound() { return Boolean(messagingEnv.whatsapp.appSecret && messagingEnv.whatsapp.verifyToken); },
  get sms() { return Boolean(messagingEnv.msg91.authKey); },
};

/** Channels that can send this kind of message right now (configured + template set), in order of preference. */
export function channelsFor(kind: MessageKind): Channel[] {
  const out: Channel[] = [];
  if (messagingIntegrations.whatsapp && messagingEnv.whatsapp.template(kind)) out.push("whatsapp");
  if (messagingIntegrations.sms && messagingEnv.msg91.template(kind)) out.push("sms");
  return out;
}
export const canMessage = (kind: MessageKind) => channelsFor(kind).length > 0;

export type SendOutcome = { ok: true; channel: Channel } | { ok: false; error: string };

const LIMITS: Record<MessageKind, number[]> = {
  cod_confirm: [30, 30, 20, 200], otp: [8], cart_reminder: [30, 200],
  order_confirmed: [30, 30, 200], order_printing: [30, 30, 200], order_photo: [30, 30, 200], order_shipped: [30, 30, 40, 200],
  order_out_for_delivery: [30, 30, 200], order_delivered: [30, 30, 200], review_request: [30, 30, 200],
};

/** Sends with the first channel that works (WhatsApp, then SMS). `only` restricts the channels. Never throws. */
export async function sendMessage(phone: string | null | undefined, kind: MessageKind, values: string[], only?: Channel[], opts: { imageUrl?: string } = {}): Promise<SendOutcome> {
  const to = msisdn(phone);
  if (!to) return { ok: false, error: "no valid mobile number" };
  const builtin = values.map((v, i) => messageParam(v, LIMITS[kind][i] ?? 60));
  const channels = channelsFor(kind).filter((c) => !only || only.includes(c));
  if (!channels.length) return { ok: false, error: "messaging not configured" };
  let last = "";
  for (const ch of channels) {
    try {
      // Phase 6: custom wording (variable order / approved template name) from Admin → Message templates.
      const custom = kind === "otp" ? null : await customMessage(kind, ch, values);
      const params = custom ? custom.params.map((v, i) => messageParam(v, /_link$/.test(custom.names[i]) ? 200 : 60)) : builtin;
      if (ch === "whatsapp") await sendWhatsApp(to, kind, params, opts.imageUrl, custom?.templateName);
      else await sendMsg91(to, kind, params, custom?.templateName);
      return { ok: true, channel: ch };
    } catch (e) {
      last = e instanceof Error ? e.message : String(e);
      console.error(`[shop] ${ch} ${kind} message failed:`, last);
    }
  }
  return { ok: false, error: last || "send failed" };
}

async function post(url: string, headers: Record<string, string>, body: unknown) {
  const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body), signal: AbortSignal.timeout(10_000) });
  const text = await res.text();
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${text.slice(0, 200)}`);
  return text;
}

async function sendWhatsApp(to: string, kind: MessageKind, params: string[], imageUrl?: string, templateName?: string | null) {
  const w = messagingEnv.whatsapp;
  const components: unknown[] = [{ type: "body", parameters: params.map((text) => ({ type: "text", text })) }];
  // Templates with an image header (order_photo) get the picture as a short-lived HTTPS link.
  if (imageUrl) components.unshift({ type: "header", parameters: [{ type: "image", image: { link: imageUrl } }] });
  // Authentication (OTP) templates carry the code on their copy-code button too.
  if (kind === "otp") components.push({ type: "button", sub_type: "url", index: "0", parameters: [{ type: "text", text: params[0] }] });
  await post(`${w.apiBase}/${encodeURIComponent(w.phoneNumberId)}/messages`, { Authorization: `Bearer ${w.token}` }, {
    messaging_product: "whatsapp",
    to,
    type: "template",
    template: { name: templateName || w.template(kind), language: { code: w.language }, components },
  });
}

async function sendMsg91(to: string, kind: MessageKind, params: string[], templateId?: string | null) {
  const m = messagingEnv.msg91;
  const vars = Object.fromEntries(params.map((v, i) => [`var${i + 1}`, v]));
  const text = await post(`${m.apiBase}/flow`, { authkey: m.authKey }, { template_id: templateId || m.template(kind), short_url: "0", recipients: [{ mobiles: to, ...vars }] });
  // MSG91 answers 200 with {"type":"error"} for some failures.
  if (/"type"\s*:\s*"error"/.test(text)) throw new Error(text.slice(0, 200));
}

/** Meta signs webhook bodies with the app secret: X-Hub-Signature-256: sha256=<hex HMAC>. */
export function verifyWhatsAppSignature(rawBody: string, header: string | null): boolean {
  const secret = messagingEnv.whatsapp.appSecret;
  if (!secret || !header?.startsWith("sha256=")) return false;
  const expected = createHmac("sha256", secret).update(rawBody, "utf8").digest("hex");
  return safeEqual(header.slice(7), expected);
}
