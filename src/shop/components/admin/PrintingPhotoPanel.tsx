"use client";

import { useRef, useState } from "react";
import { removePrintingPhotoAction, uploadPrintingPhotoAction } from "@/shop/server/admin/after-sales-actions";
import { Btn, ResultNote, useAdminAction } from "./kit";

/** Admin: attach a photo of the finished item before dispatch (the customer sees it and is notified). */
export function PrintingPhotoPanel({ orderId, photoUrl, takenAt, canEdit }: { orderId: string; photoUrl: string | null; takenAt: string | null; canEdit: boolean }) {
  const a = useAdminAction();
  const file = useRef<HTMLInputElement>(null);
  const [notify, setNotify] = useState(true);
  const upload = () => {
    const f = file.current?.files?.[0];
    if (!f) return;
    const form = new FormData();
    form.set("photo", f);
    form.set("notify", notify ? "1" : "0");
    a.run(() => uploadPrintingPhotoAction(orderId, form), { onOk: () => { if (file.current) file.current.value = ""; } });
  };
  return (
    <section className="card space-y-3 p-5 text-sm" aria-label="Photo before dispatch">
      <h2 className="font-bold">Photo before dispatch</h2>
      {photoUrl ? (
        <figure>
          {/* Signed private link: not optimised by next/image on purpose. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={photoUrl} alt="Finished item" className="max-h-72 rounded-xl border border-line object-contain" />
          {takenAt && <figcaption className="mt-1 text-xs text-muted">Added {new Date(takenAt).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" })} · shown to the customer</figcaption>}
        </figure>
      ) : (
        <p className="text-muted">Optional: add a photo of the finished item. The customer sees it on their order page and gets it in their update.</p>
      )}
      {canEdit && (
        <div className="space-y-2">
          <input ref={file} type="file" accept="image/jpeg,image/png,image/webp" aria-label="Photo of the finished item" className="block w-full text-sm" />
          <label className="flex items-center gap-2"><input type="checkbox" checked={notify} onChange={(e) => setNotify(e.target.checked)} className="h-4 w-4" /> Send it to the customer (WhatsApp or email)</label>
          <div className="flex flex-wrap gap-2">
            <Btn variant="accent" pending={a.pending} onClick={upload}>{photoUrl ? "Replace photo" : "Upload photo"}</Btn>
            {photoUrl && <Btn variant="outline" pending={a.pending} onClick={() => a.run(() => removePrintingPhotoAction(orderId), { confirm: "Remove this photo?" })}>Remove</Btn>}
          </div>
        </div>
      )}
      <ResultNote result={a.result} />
    </section>
  );
}
