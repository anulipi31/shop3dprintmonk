"use client";

import { useState } from "react";
import { deleteFaqAction, saveFaqAction } from "@/shop/server/admin/faq-actions";
import { FAQ_TOPICS, type FaqTopic } from "@/shop/lib/support";
import type { FaqRow } from "@/shop/server/faqs";
import { Badge } from "../ui";
import { Btn, F, inputCls, ResultNote, Toggle, useAdminAction } from "./kit";

type Opt = { id: string; name: string };
type Edit = { id?: string; scope: "product" | "category"; productId: string; categoryId: string; topic: FaqTopic; question: string; answer: string; sortOrder: number; isActive: boolean };

export function FaqManager({ rows, products, categories, initial }: { rows: FaqRow[]; products: Opt[]; categories: Opt[]; initial: { productId?: string; categoryId?: string } }) {
  const a = useAdminAction();
  const blank = (): Edit => ({ scope: initial.categoryId ? "category" : "product", productId: initial.productId ?? "", categoryId: initial.categoryId ?? "", topic: "print_time", question: FAQ_TOPICS.print_time.question, answer: "", sortOrder: 100, isActive: true });
  const [edit, setEdit] = useState<Edit | null>(null);
  const name = (r: FaqRow) => (r.product_id ? products.find((p) => p.id === r.product_id)?.name ?? "Product" : `${categories.find((c) => c.id === r.category_id)?.name ?? "Category"} (category)`);
  const f = a.fields;
  return (
    <div className="space-y-4">
      {edit ? (
        <section className="card space-y-3 p-5">
          <h2 className="font-bold">{edit.id ? "Edit question" : "New question"}</h2>
          <fieldset className="flex flex-wrap gap-4 text-sm">
            <legend className="field-label">Applies to</legend>
            <label className="inline-flex items-center gap-2"><input type="radio" name="scope" checked={edit.scope === "product"} onChange={() => setEdit({ ...edit, scope: "product" })} /> One product</label>
            <label className="inline-flex items-center gap-2"><input type="radio" name="scope" checked={edit.scope === "category"} onChange={() => setEdit({ ...edit, scope: "category" })} /> Every product in a category</label>
          </fieldset>
          {edit.scope === "product" ? (
            <F label="Product" error={f.productId}>
              <select className={inputCls} value={edit.productId} onChange={(e) => setEdit({ ...edit, productId: e.target.value })}>
                <option value="">Choose…</option>
                {products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </F>
          ) : (
            <F label="Category" hint="Also shown on products in its sub-categories." error={f.categoryId}>
              <select className={inputCls} value={edit.categoryId} onChange={(e) => setEdit({ ...edit, categoryId: e.target.value })}>
                <option value="">Choose…</option>
                {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </F>
          )}
          <F label="Topic">
            <select className={inputCls} value={edit.topic} onChange={(e) => {
              const t = e.target.value as FaqTopic;
              const keepQuestion = edit.question && !Object.values(FAQ_TOPICS).some((x) => x.question === edit.question);
              setEdit({ ...edit, topic: t, question: keepQuestion ? edit.question : FAQ_TOPICS[t].question });
            }}>
              {(Object.keys(FAQ_TOPICS) as FaqTopic[]).map((k) => <option key={k} value={k}>{FAQ_TOPICS[k].label}</option>)}
            </select>
          </F>
          <F label="Question" error={f.question}><input className={inputCls} maxLength={200} value={edit.question} onChange={(e) => setEdit({ ...edit, question: e.target.value })} /></F>
          <F label="Answer" hint="Plain text. Blank lines start a new paragraph." error={f.answer}><textarea className={inputCls} rows={5} maxLength={2000} value={edit.answer} onChange={(e) => setEdit({ ...edit, answer: e.target.value })} /></F>
          <div className="grid gap-3 sm:grid-cols-2">
            <F label="Order" hint="Lower numbers show first."><input type="number" min={0} max={10000} className={inputCls} value={edit.sortOrder} onChange={(e) => setEdit({ ...edit, sortOrder: Number(e.target.value) })} /></F>
            <div className="pt-6"><Toggle label="Shown on the product page" checked={edit.isActive} onChange={(v) => setEdit({ ...edit, isActive: v })} /></div>
          </div>
          <div className="flex flex-wrap gap-2">
            <Btn variant="accent" pending={a.pending} onClick={() => a.run(() => saveFaqAction({ ...edit, productId: edit.productId || null, categoryId: edit.categoryId || null }), { onOk: () => setEdit(null) })}>Save question</Btn>
            <Btn variant="outline" onClick={() => { setEdit(null); a.clear(); }}>Cancel</Btn>
          </div>
          <ResultNote result={a.result} />
        </section>
      ) : (
        <div className="flex flex-wrap items-center gap-3"><Btn variant="accent" onClick={() => { a.clear(); setEdit(blank()); }}>Add a question</Btn><ResultNote result={a.result} /></div>
      )}
      <ul className="space-y-3">
        {rows.map((r) => (
          <li key={r.id} className={`card p-4 text-sm ${r.is_active ? "" : "opacity-60"}`}>
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone={r.product_id ? "info" : "accent"}>{name(r)}</Badge>
              {r.topic && r.topic !== "other" && <Badge tone="neutral">{FAQ_TOPICS[r.topic as FaqTopic]?.label}</Badge>}
              {!r.is_active && <Badge tone="neutral">Hidden</Badge>}
            </div>
            <p className="mt-2 font-semibold">{r.question}</p>
            <p className="mt-1 line-clamp-3 whitespace-pre-line text-muted">{r.answer}</p>
            <div className="mt-3 flex flex-wrap gap-2">
              <Btn variant="outline" className="h-8 px-3 text-xs" onClick={() => { a.clear(); setEdit({ id: r.id, scope: r.product_id ? "product" : "category", productId: r.product_id ?? "", categoryId: r.category_id ?? "", topic: (r.topic as FaqTopic) ?? "other", question: r.question, answer: r.answer, sortOrder: r.sort_order, isActive: r.is_active }); }}>Edit</Btn>
              <Btn variant="danger" className="h-8 px-3 text-xs" pending={a.pending} onClick={() => a.run(() => deleteFaqAction(r.id), { confirm: "Delete this question?" })}>Delete</Btn>
            </div>
          </li>
        ))}
        {!rows.length && <li className="card p-6 text-center text-muted">No questions yet.</li>}
      </ul>
    </div>
  );
}
