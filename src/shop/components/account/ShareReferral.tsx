"use client";

import { Check, Copy, Share2 } from "lucide-react";
import { useState } from "react";

/** Copy / share the referral link (WhatsApp first: most customers share there). */
export function ShareReferral({ link, code, message }: { link: string; code: string; message: string }) {
  const [copied, setCopied] = useState<"link" | "code" | null>(null);
  const copy = async (what: "link" | "code") => {
    try {
      await navigator.clipboard.writeText(what === "link" ? link : code);
      setCopied(what);
      setTimeout(() => setCopied(null), 2000);
    } catch {
      /* clipboard blocked: the text stays selectable */
    }
  };
  const share = async () => {
    if (navigator.share) await navigator.share({ title: "3D PRINTMONK", text: message, url: link }).catch(() => undefined);
    else await copy("link");
  };
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <code className="min-w-0 flex-1 truncate rounded-xl border border-line bg-paper px-3 py-2.5 text-sm" title={link}>{link}</code>
        <button type="button" onClick={() => copy("link")} className="inline-flex h-11 items-center gap-2 rounded-full border border-line px-4 text-sm font-semibold hover:bg-paper">
          {copied === "link" ? <Check className="h-4 w-4 text-success" aria-hidden="true" /> : <Copy className="h-4 w-4" aria-hidden="true" />} {copied === "link" ? "Copied" : "Copy link"}
        </button>
      </div>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="text-muted">Your code</span>
        <button type="button" onClick={() => copy("code")} className="rounded-lg border border-dashed border-accent px-3 py-1 font-mono font-bold tracking-widest" aria-label={`Copy code ${code}`}>{code}</button>
        {copied === "code" && <span className="text-success">Copied</span>}
      </div>
      <div className="flex flex-wrap gap-2">
        <a href={`https://wa.me/?text=${encodeURIComponent(`${message} ${link}`)}`} target="_blank" rel="noopener noreferrer" className="inline-flex h-11 items-center gap-2 rounded-full bg-[#25D366] px-5 text-sm font-semibold text-ink-950">Share on WhatsApp</a>
        <button type="button" onClick={share} className="inline-flex h-11 items-center gap-2 rounded-full border border-line px-5 text-sm font-semibold hover:bg-paper"><Share2 className="h-4 w-4" aria-hidden="true" /> More ways to share</button>
      </div>
    </div>
  );
}
