import "server-only";
import { z } from "zod";
import {
  BUILTIN_VARIABLES, fillEmailHtml, fillPlain, messageParams, placeholdersIn, templateDef, validateTemplate, type Channel, type Vars,
} from "@/shop/lib/templates";
import { db, ShopError, shopConfigured } from "./db";

/**
 * Custom message wording (Phase 6). Read with a 60-second cache (cleared on save in this
 * process). Any problem — no row, switched off, unknown placeholder, empty result, database
 * error — returns null and the caller sends the built-in text.
 */

type Row = { key: string; channel: Channel; subject: string | null; body: string; template_name: string | null; is_enabled: boolean; updated_by: string | null; updated_at: string };
let cache: { at: number; rows: Map<string, Row> } | null = null;

export function clearTemplateCache() {
  cache = null;
}

async function rows(): Promise<Map<string, Row>> {
  if (cache && Date.now() - cache.at < 60_000) return cache.rows;
  if (!shopConfigured()) return new Map();
  const { data, error } = await db().from("shop_message_templates").select("*");
  if (error) throw new Error(error.message);
  const map = new Map(((data ?? []) as Row[]).map((r) => [`${r.key}:${r.channel}`, r]));
  cache = { at: Date.now(), rows: map };
  return map;
}

export async function listTemplates() {
  return [...(await rows()).values()];
}

/** Custom email subject + paragraphs, or null for the built-in wording. */
export async function customEmail(key: string, vars: Vars): Promise<{ subject: string; paragraphs: string[]; text: string } | null> {
  try {
    const def = templateDef(key);
    const r = (await rows()).get(`${key}:email`);
    if (!def?.email || !r?.is_enabled) return null;
    const subject = fillPlain(r.subject || def.email.subject, vars, def.placeholders).replace(/\s+/g, " ").trim().slice(0, 200);
    const paragraphs = fillEmailHtml(r.body, vars, def.placeholders);
    if (!subject || !paragraphs.length) throw new Error("empty result");
    return { subject, paragraphs, text: fillPlain(r.body, vars, def.placeholders).replace(/\n{3,}/g, "\n\n").trim() };
  } catch (e) {
    console.error(`[shop] custom email template "${key}" not used:`, e instanceof Error ? e.message : e);
    return null;
  }
}

/**
 * Custom WhatsApp / SMS message: the values in the order of the placeholders in the saved text,
 * and the approved template name if one was set. Null → built-in variables and template name.
 */
export async function customMessage(kind: string, channel: "whatsapp" | "sms", builtinValues: string[]): Promise<{ params: string[]; names: string[]; templateName: string | null } | null> {
  try {
    const names = BUILTIN_VARIABLES[kind];
    const def = templateDef(kind);
    const r = (await rows()).get(`${kind}:${channel}`);
    if (!names || !def || !r?.is_enabled) return null;
    const vars: Vars = Object.fromEntries(names.map((n, i) => [n, builtinValues[i]]));
    // Only values the code actually has for this kind can be used.
    const params = messageParams(r.body, vars, names);
    if (!params.length) throw new Error("no placeholders");
    return { params, names: placeholdersIn(r.body), templateName: r.template_name };
  } catch (e) {
    console.error(`[shop] custom ${channel} template "${kind}" not used:`, e instanceof Error ? e.message : e);
    return null;
  }
}

export const templateInput = z.object({
  key: z.string().regex(/^[a-z][a-z0-9_]{1,60}$/),
  channel: z.enum(["email", "whatsapp", "sms"]),
  subject: z.string().max(200).default(""),
  body: z.string().max(4000),
  templateName: z.string().trim().max(100).regex(/^[A-Za-z0-9_.-]*$/, "Letters, numbers, dots, dashes and underscores only").default(""),
  isEnabled: z.boolean().default(true),
});

export async function saveTemplate(input: z.input<typeof templateInput>, actor: string) {
  const t = templateInput.parse(input);
  const def = templateDef(t.key);
  if (!def || !def[t.channel]) throw new ShopError("This message can't be customised on that channel.", 422);
  // WhatsApp / SMS can only use what the code sends for that message.
  const allowed = t.channel === "email" ? def.placeholders : BUILTIN_VARIABLES[t.key] ?? [];
  const errors = [
    ...validateTemplate(t.body, allowed, { max: t.channel === "email" ? 4000 : 1000 }),
    ...(t.channel === "email" ? validateTemplate(t.subject, allowed, { max: 200, required: false }) : []),
  ];
  if (t.channel !== "email" && !/\{\{/.test(t.body)) errors.push("Use at least one placeholder — the approved template needs its variables.");
  if (errors.length) throw new ShopError(errors[0], 422, "template", { body: errors.join(" ") });
  const { error } = await db().from("shop_message_templates").upsert({
    key: t.key, channel: t.channel, subject: t.channel === "email" ? t.subject.trim() || null : null, body: t.body.trim(),
    template_name: t.channel === "email" ? null : t.templateName || null, is_enabled: t.isEnabled, updated_by: actor, updated_at: new Date().toISOString(),
  });
  if (error) throw new ShopError("Couldn't save the template.", 500);
  clearTemplateCache();
}

export async function resetTemplate(key: string, channel: Channel) {
  const { error } = await db().from("shop_message_templates").delete().eq("key", key).eq("channel", channel);
  if (error) throw new ShopError("Couldn't reset the template.", 500);
  clearTemplateCache();
}
