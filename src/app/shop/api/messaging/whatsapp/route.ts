import { isNoReply, isYesReply } from "@/shop/lib/messaging";
import { safeEqual } from "@/shop/server/auth/crypto";
import { confirmByPhone } from "@/shop/server/cod-confirm";
import { db } from "@/shop/server/db";
import { json } from "@/shop/server/http";
import { messagingEnv, messagingIntegrations, verifyWhatsAppSignature } from "@/shop/server/messaging";

export const dynamic = "force-dynamic";

/**
 * WhatsApp Cloud API webhook (Meta App → WhatsApp → Configuration):
 *   Callback URL:  <NEXT_PUBLIC_SHOP_URL>/api/messaging/whatsapp
 *   Verify token:  WHATSAPP_VERIFY_TOKEN        Subscribe to: messages
 * Bodies are signed with WHATSAPP_APP_SECRET (X-Hub-Signature-256). A customer replying YES (or tapping
 * a "Yes" quick-reply button) confirms their latest cash-on-delivery order waiting for confirmation.
 * Without both variables the webhook answers 404 and does nothing.
 */
export async function GET(req: Request) {
  if (!messagingIntegrations.whatsappInbound) return json({ error: "not configured" }, 404);
  const u = new URL(req.url);
  const token = u.searchParams.get("hub.verify_token") ?? "";
  if (u.searchParams.get("hub.mode") === "subscribe" && safeEqual(token, messagingEnv.whatsapp.verifyToken)) {
    return new Response((u.searchParams.get("hub.challenge") ?? "").replace(/[^\w-]/g, "").slice(0, 100), { status: 200, headers: { "Content-Type": "text/plain" } });
  }
  return json({ error: "forbidden" }, 403);
}

type Inbound = { id?: string; from?: string; type?: string; text?: { body?: string }; button?: { text?: string; payload?: string }; interactive?: { button_reply?: { title?: string; id?: string } } };

export async function POST(req: Request) {
  if (!messagingIntegrations.whatsappInbound) return json({ error: "not configured" }, 404);
  const raw = await req.text();
  if (raw.length > 256 * 1024) return json({ error: "too large" }, 413);
  if (!verifyWhatsAppSignature(raw, req.headers.get("x-hub-signature-256"))) return json({ error: "invalid signature" }, 401);

  let body: { entry?: { changes?: { value?: { messages?: Inbound[] } }[] }[] };
  try {
    body = JSON.parse(raw);
  } catch {
    return json({ error: "bad json" }, 400);
  }
  const messages = (body.entry ?? []).flatMap((e) => (e.changes ?? []).flatMap((c) => c.value?.messages ?? []));
  let confirmed = 0;
  for (const m of messages.slice(0, 20)) {
    if (!m.id || !m.from) continue;
    // Meta retries deliveries: handle each message id once.
    const { error: dup } = await db().from("shop_webhook_events").insert({ id: `wa:${m.id}`.slice(0, 200), provider: "whatsapp", event: m.type ?? "message", payload: null });
    if (dup) continue;
    const text = m.text?.body ?? m.button?.text ?? m.button?.payload ?? m.interactive?.button_reply?.title ?? m.interactive?.button_reply?.id ?? "";
    if (isYesReply(text)) {
      if (await confirmByPhone(m.from, "yes")) confirmed++;
    } else if (isNoReply(text)) await confirmByPhone(m.from, "no");
  }
  // Always 200 for a verified delivery, or Meta keeps retrying.
  return json({ ok: true, confirmed });
}
