"use client";

import { useMemo, useRef, useState } from "react";
import { resetTemplateAction, saveTemplateAction } from "@/shop/server/admin/template-actions";
import {
  BUILTIN_VARIABLES, fillPlain, numberedTemplate, placeholdersIn, SAMPLE_VARS, TEMPLATE_DEFS, validateTemplate, type Channel, type TemplateDef,
} from "@/shop/lib/templates";
import { Badge } from "../ui";
import { Btn, F, inputCls, ResultNote, Toggle, useAdminAction } from "./kit";

export type SavedTemplate = { key: string; channel: Channel; subject: string | null; body: string; template_name: string | null; is_enabled: boolean; updated_by: string | null; updated_at: string };
const CH_LABEL: Record<Channel, string> = { email: "Email", whatsapp: "WhatsApp", sms: "SMS" };

export function MessageTemplates({ saved, configured }: { saved: SavedTemplate[]; configured: { whatsapp: boolean; sms: boolean } }) {
  const [sel, setSel] = useState<{ key: string; channel: Channel }>({ key: TEMPLATE_DEFS[0].key, channel: "email" });
  const groups = [...new Set(TEMPLATE_DEFS.map((d) => d.group))];
  const savedFor = (key: string, ch: Channel) => saved.find((t) => t.key === key && t.channel === ch);
  const def = TEMPLATE_DEFS.find((d) => d.key === sel.key)!;
  return (
    <div className="grid items-start gap-6 lg:grid-cols-[280px_1fr]">
      <nav aria-label="Messages" className="card max-h-[70vh] overflow-y-auto p-2 text-sm">
        {groups.map((g) => (
          <div key={g} className="mb-2">
            <p className="px-2 py-1 text-xs font-bold uppercase text-muted">{g}</p>
            <ul>
              {TEMPLATE_DEFS.filter((d) => d.group === g).map((d) => (
                <li key={d.key}>
                  <div className={`rounded-xl px-2 py-1.5 ${sel.key === d.key ? "bg-paper" : ""}`}>
                    <p className="font-semibold">{d.label}</p>
                    <div className="mt-1 flex flex-wrap gap-1">
                      {(["email", "whatsapp", "sms"] as const).filter((c) => d[c]).map((c) => (
                        <button key={c} type="button" onClick={() => setSel({ key: d.key, channel: c })} aria-pressed={sel.key === d.key && sel.channel === c} aria-label={`${d.label} — ${CH_LABEL[c]}${savedFor(d.key, c) ? " (custom)" : ""}`}
                          className={`rounded-full border px-2 py-0.5 text-xs ${sel.key === d.key && sel.channel === c ? "border-ink-900 bg-ink-900 text-white" : "border-line"}`}>
                          {CH_LABEL[c]}{savedFor(d.key, c) ? " ✎" : ""}
                        </button>
                      ))}
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </nav>
      <Editor key={`${sel.key}:${sel.channel}`} def={def} channel={sel.channel} saved={savedFor(sel.key, sel.channel) ?? null} configured={sel.channel === "email" ? true : configured[sel.channel]} />
    </div>
  );
}

function Editor({ def, channel, saved, configured }: { def: TemplateDef; channel: Channel; saved: SavedTemplate | null; configured: boolean }) {
  const a = useAdminAction();
  const builtin = def[channel]!;
  const allowed = useMemo(() => (channel === "email" ? def.placeholders : BUILTIN_VARIABLES[def.key] ?? []), [channel, def]);
  const [subject, setSubject] = useState(saved?.subject ?? (channel === "email" ? def.email!.subject : ""));
  const [body, setBody] = useState(saved?.body ?? builtin.body);
  const [templateName, setTemplateName] = useState(saved?.template_name ?? "");
  const [enabled, setEnabled] = useState(saved?.is_enabled ?? true);
  const ref = useRef<HTMLTextAreaElement>(null);
  const errors = useMemo(() => [...validateTemplate(body, allowed, { max: channel === "email" ? 4000 : 1000 }), ...(channel === "email" ? validateTemplate(subject, allowed, { max: 200, required: false }) : [])], [body, subject, allowed, channel]);
  const preview = useMemo(() => {
    if (errors.length) return null;
    try {
      return { subject: channel === "email" ? fillPlain(subject || def.email!.subject, SAMPLE_VARS, allowed) : "", body: fillPlain(body, SAMPLE_VARS, allowed) };
    } catch {
      return null;
    }
  }, [errors, subject, body, allowed, channel, def]);
  const insert = (ph: string) => {
    const el = ref.current;
    const tag = `{{${ph}}}`;
    if (!el) return setBody((b) => b + tag);
    const [s, e] = [el.selectionStart, el.selectionEnd];
    setBody(body.slice(0, s) + tag + body.slice(e));
    requestAnimationFrame(() => { el.focus(); el.setSelectionRange(s + tag.length, s + tag.length); });
  };
  return (
    <section className="card space-y-4 p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-bold">{def.label} · {CH_LABEL[channel]}</h2>
        {saved ? <Badge tone={saved.is_enabled ? "success" : "neutral"}>{saved.is_enabled ? "Custom wording" : "Custom (off)"}</Badge> : <Badge tone="neutral">Built-in wording</Badge>}
      </div>
      {channel !== "email" && (
        <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-950">
          {channel === "whatsapp" ? "WhatsApp" : "SMS (DLT)"} messages are sent as a template approved by {channel === "whatsapp" ? "Meta" : "MSG91 / your DLT operator"}. Write the same text here; the placeholders, in order, become its variables. Submit the numbered version below for approval, then put the approved template&apos;s name here.
          {!configured && <strong> {channel === "whatsapp" ? "WhatsApp" : "SMS"} isn&apos;t configured, so nothing is sent yet.</strong>}
        </p>
      )}
      {channel === "email" && <F label="Subject" error={a.fields.subject}><input className={inputCls} maxLength={200} value={subject} onChange={(e) => setSubject(e.target.value)} /></F>}
      <F label={channel === "email" ? "Opening text (blank line = new paragraph)" : "Message text"} hint={channel === "email" ? "Order details, buttons and links are always added below your text." : undefined} error={a.fields.body}>
        <textarea ref={ref} className={`${inputCls} font-mono`} rows={channel === "email" ? 8 : 5} value={body} onChange={(e) => setBody(e.target.value)} />
      </F>
      <div className="flex flex-wrap items-center gap-1.5 text-xs">
        <span className="text-muted">Insert:</span>
        {allowed.map((ph) => <button key={ph} type="button" onClick={() => insert(ph)} className="rounded-full border border-line px-2 py-0.5 font-mono hover:bg-paper">{`{{${ph}}}`}</button>)}
      </div>
      {channel !== "email" && (
        <F label={channel === "whatsapp" ? "Approved WhatsApp template name (empty = the one in the environment variables)" : "MSG91 template ID (empty = the one in the environment variables)"}>
          <input className={inputCls} maxLength={100} value={templateName} onChange={(e) => setTemplateName(e.target.value)} placeholder={channel === "whatsapp" ? "order_shipped_v2" : ""} />
        </F>
      )}
      <Toggle label="Use this wording" checked={enabled} onChange={setEnabled} />
      {errors.length > 0 && <ul role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-900">{errors.map((e) => <li key={e}>{e}</li>)}</ul>}
      <div className="rounded-2xl border border-line bg-paper p-4 text-sm">
        <p className="text-xs font-bold uppercase text-muted">Preview with sample details</p>
        {preview ? (
          <>
            {channel === "email" && <p className="mt-2 font-bold">{preview.subject}</p>}
            {preview.body.split(/\n{2,}/).filter((x) => x.trim()).map((para, i) => <p key={i} className="mt-2 whitespace-pre-line break-words">{para}</p>)}
            {channel === "email" && <p className="mt-2 text-xs text-muted">[order details, buttons and links follow here]</p>}
          </>
        ) : <p className="mt-2 text-muted">Fix the problems above to see a preview. Until then the built-in wording is used.</p>}
      </div>
      {channel !== "email" && !errors.length && (
        <div className="text-sm">
          <p className="text-xs font-bold uppercase text-muted">Text to submit for approval</p>
          <pre className="mt-1 whitespace-pre-wrap break-words rounded-xl bg-white p-3 font-mono text-xs">{numberedTemplate(body)}</pre>
          <p className="mt-1 text-xs text-muted">{placeholdersIn(body).map((ph, i) => `{{${i + 1}}} = ${ph}`).join(" · ")}</p>
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        <Btn variant="accent" pending={a.pending} disabled={errors.length > 0} onClick={() => a.run(() => saveTemplateAction({ key: def.key, channel, subject, body, templateName, isEnabled: enabled }))}>Save</Btn>
        {saved && <Btn variant="outline" pending={a.pending} onClick={() => a.run(() => resetTemplateAction(def.key, channel), { confirm: "Go back to the built-in wording?" })}>Reset to built-in</Btn>}
      </div>
      {saved?.updated_by && <p className="text-xs text-muted">Last saved {new Date(saved.updated_at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })} by {saved.updated_by.replace(/^admin:/, "")}</p>}
      <ResultNote result={a.result} />
    </section>
  );
}
