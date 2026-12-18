/**
 * Message templates (Phase 6): the team can reword customer emails and the WhatsApp / SMS
 * messages, using placeholders like {{order_number}}. Everything is escaped when sent, and the
 * built-in wording is used whenever no custom text is saved, it's switched off, or it's broken.
 *
 * Emails: the custom subject and text replace the opening paragraphs; order details, buttons and
 * links (tracking, unsubscribe…) are always added below, so nothing important can be lost.
 * WhatsApp / SMS: the provider sends a pre-approved template, so the text here must match the
 * template approved with Meta / DLT. The placeholders, in the order they appear, become the
 * template's variables {{1}}, {{2}}… — reorder them freely as long as the approved template matches.
 */

export type Channel = "email" | "whatsapp" | "sms";

export type TemplateDef = {
  key: string;
  label: string;
  group: "Orders" | "Payments" | "Delivery" | "After purchase" | "Marketing";
  placeholders: string[];
  email?: { subject: string; body: string };
  /** WhatsApp / SMS: built-in variable order (what is sent without a custom template). */
  whatsapp?: { body: string };
  sms?: { body: string };
};

const ORDER = ["name", "order_number", "order_link"];

export const TEMPLATE_DEFS: TemplateDef[] = [
  {
    key: "order_confirmed", label: "Order confirmed", group: "Orders", placeholders: [...ORDER, "total", "payment_note", "delivery_estimate"],
    email: { subject: "Order confirmed — {{order_number}}", body: "Hi {{name}}, we've received your order {{order_number}} and our print farm is on it.\n\n{{payment_note}}\n\nEstimated delivery: {{delivery_estimate}}" },
    whatsapp: { body: "Hi {{name}}, thanks for your order {{order_number}}! We'll keep you posted here. Track it: {{order_link}}" },
  },
  {
    key: "payment_received", label: "Payment received", group: "Payments", placeholders: [...ORDER, "amount", "invoice_number"],
    email: { subject: "Payment received — {{order_number}}", body: "We've received your payment of {{amount}} for order {{order_number}}." },
  },
  {
    key: "payment_failed", label: "Payment not completed", group: "Payments", placeholders: [...ORDER, "amount"],
    email: { subject: "Payment not completed — {{order_number}}", body: "The payment for order {{order_number}} ({{amount}}) was not completed. No money has been taken — if any amount was debited, your bank will reverse it automatically within 5–7 working days.\n\nYour items are reserved for a short while. You can try again with UPI, card, net banking or another method." },
  },
  {
    key: "cod_confirm", label: "Confirm cash-on-delivery order", group: "Payments", placeholders: ["name", "order_number", "amount", "confirm_link"],
    email: { subject: "Please confirm your cash-on-delivery order {{order_number}}", body: "Hi {{name}},\n\nThanks for your cash-on-delivery order {{order_number}}. Please confirm it so we can start printing — you'll pay {{amount}} when it arrives." },
    whatsapp: { body: "Hi {{name}}, please confirm your cash-on-delivery order {{order_number}} for {{amount}}. Reply YES to confirm or NO to cancel, or tap {{confirm_link}}" },
    sms: { body: "Hi {{name}}, confirm your COD order {{order_number}} of {{amount}}: {{confirm_link}} - 3D PRINTMONK" },
  },
  {
    key: "order_printing", label: "Now printing", group: "Orders", placeholders: ORDER,
    email: { subject: "Now printing — {{order_number}}", body: "Hi {{name}},\n\nWe've started printing order {{order_number}}. We'll let you know as soon as it ships." },
    whatsapp: { body: "Hi {{name}}, your order {{order_number}} is on the printer now. Details: {{order_link}}" },
  },
  {
    key: "order_photo", label: "Photo of the finished item", group: "Orders", placeholders: ORDER,
    email: { subject: "Your item is ready — {{order_number}}", body: "Hi {{name}},\n\nYour order {{order_number}} is printed and checked. Here's a photo before we pack it:" },
    whatsapp: { body: "Hi {{name}}, here's your order {{order_number}} fresh off the printer! Details: {{order_link}}" },
  },
  {
    key: "order_shipped", label: "Shipped", group: "Delivery", placeholders: [...ORDER, "courier", "tracking_number", "tracking_link"],
    email: { subject: "Your order {{order_number}} has shipped", body: "Good news, {{name}} — order {{order_number}} has been dispatched." },
    whatsapp: { body: "Hi {{name}}, your order {{order_number}} has shipped with {{courier}}. Track it: {{tracking_link}}" },
  },
  {
    key: "order_out_for_delivery", label: "Out for delivery", group: "Delivery", placeholders: ORDER,
    email: { subject: "Out for delivery — {{order_number}}", body: "Hi {{name}},\n\nOrder {{order_number}} is out for delivery and should reach you today." },
    whatsapp: { body: "Hi {{name}}, your order {{order_number}} is out for delivery today. {{order_link}}" },
  },
  {
    key: "order_delivered", label: "Delivered", group: "Delivery", placeholders: ORDER,
    email: { subject: "Delivered — {{order_number}}", body: "Order {{order_number}} has been delivered. We hope you love it!\n\nIf anything isn't right, reply to this email within 7 days and we'll sort it out. Reviews help other customers — we'd love to hear what you think." },
    whatsapp: { body: "Hi {{name}}, your order {{order_number}} has been delivered. We hope you love it! {{order_link}}" },
  },
  {
    key: "order_cancelled", label: "Order cancelled", group: "Orders", placeholders: [...ORDER, "reason", "refund_note"],
    email: { subject: "Order cancelled — {{order_number}}", body: "Order {{order_number}} has been cancelled. {{reason}}\n\n{{refund_note}}" },
  },
  {
    key: "refund_processed", label: "Refund processed", group: "Payments", placeholders: ["name", "order_number", "amount"],
    email: { subject: "Refund of {{amount}} processed — {{order_number}}", body: "We've refunded {{amount}} for order {{order_number}} to your original payment method.\n\nRefunds usually reach your account within 5–7 working days, depending on your bank." },
  },
  {
    key: "cart_reminder", label: "Cart reminder", group: "Marketing", placeholders: ["name", "cart_link", "coupon_code", "coupon_percent"],
    email: { subject: "You left something in your cart", body: "Hi {{name}},\n\nYou left these in your cart — they're still there when you're ready:" },
    whatsapp: { body: "Hi {{name}}, you left something in your cart at 3D PRINTMONK. Pick up where you left off: {{cart_link}}" },
  },
  {
    key: "review_request", label: "Review request", group: "After purchase", placeholders: ["name", "order_number", "review_link", "reward_percent"],
    email: { subject: "How did we do? Review your order {{order_number}}", body: "Hi {{name}},\n\nWe hope you're enjoying order {{order_number}}. A quick review helps other customers and helps us print better." },
    whatsapp: { body: "Hi {{name}}, how was your order {{order_number}}? Leave a quick review: {{review_link}}" },
  },
  {
    key: "review_reward", label: "Photo review reward", group: "After purchase", placeholders: ["name", "code", "percent", "valid_until"],
    email: { subject: "Thanks for your photo review — {{percent}}% off inside", body: "Hi {{name}},\n\nYour photo review is now live. As a thank-you, here's a code for your next order:" },
  },
  {
    key: "referral_reward", label: "Referral reward", group: "Marketing", placeholders: ["name", "code", "amount", "valid_until"],
    email: { subject: "Your friend's order arrived — here's {{amount}} for you", body: "Hi {{name}},\n\nA friend you invited has received their order. As a thank-you, here's credit for your next order:" },
  },
  {
    key: "return_update", label: "Return / replacement updates", group: "After purchase", placeholders: ["name", "request_type", "return_number", "order_number", "status"],
    email: { subject: "Update on your {{request_type}} request {{return_number}}", body: "Hi {{name}},\n\nYour {{request_type}} request {{return_number}} for order {{order_number}} is now: {{status}}." },
  },
];

/** WhatsApp / SMS: the built-in variable order for each message kind (what the code sends). */
export const BUILTIN_VARIABLES: Record<string, string[]> = {
  cod_confirm: ["name", "order_number", "amount", "confirm_link"],
  cart_reminder: ["name", "cart_link"],
  order_confirmed: ORDER,
  order_printing: ORDER,
  order_photo: ORDER,
  order_shipped: ["name", "order_number", "courier", "tracking_link"],
  order_out_for_delivery: ORDER,
  order_delivered: ORDER,
  review_request: ["name", "order_number", "review_link"],
};

export const templateDef = (key: string) => TEMPLATE_DEFS.find((d) => d.key === key) ?? null;

const PH = /\{\{\s*([a-z_][a-z0-9_]*)\s*\}\}/g;

export const placeholdersIn = (text: string) => [...text.matchAll(PH)].map((m) => m[1]);

/** Problems with a template text (empty list = fine). */
export function validateTemplate(text: string, allowed: string[], opts: { max?: number; required?: boolean } = {}): string[] {
  const errors: string[] = [];
  const t = text ?? "";
  if (opts.required !== false && !t.trim()) errors.push("Write the message text.");
  if (t.length > (opts.max ?? 4000)) errors.push(`Keep it under ${opts.max ?? 4000} characters.`);
  const stripped = t.replace(PH, "");
  if (/\{\{|\}\}/.test(stripped)) errors.push("Placeholders look like {{order_number}} — check the curly brackets.");
  const unknown = [...new Set(placeholdersIn(t).filter((p) => !allowed.includes(p)))];
  if (unknown.length) errors.push(`Unknown placeholder${unknown.length > 1 ? "s" : ""}: ${unknown.map((u) => `{{${u}}}`).join(", ")}.`);
  return errors;
}

export type Vars = Record<string, string | number | null | undefined>;

/** Fills placeholders with plain text (missing values become empty). Throws on an unknown placeholder. */
export function fillPlain(text: string, vars: Vars, allowed: string[]): string {
  return text.replace(PH, (_m, k: string) => {
    if (!allowed.includes(k)) throw new Error(`unknown placeholder {{${k}}}`);
    const v = vars[k];
    return v == null ? "" : String(v);
  });
}

const escHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/**
 * Email body: the admin's text and every value are escaped; blank lines start a paragraph;
 * https values of *_link placeholders become links. Returns the paragraphs' inner HTML.
 */
export function fillEmailHtml(text: string, vars: Vars, allowed: string[]): string[] {
  const paras = text.replace(/\r\n?/g, "\n").split(/\n{2,}/);
  const out: string[] = [];
  for (const para of paras) {
    let html = "";
    let last = 0;
    let hadValue = false;
    for (const m of para.matchAll(PH)) {
      html += escHtml(para.slice(last, m.index));
      const k = m[1];
      if (!allowed.includes(k)) throw new Error(`unknown placeholder {{${k}}}`);
      const v = vars[k] == null ? "" : String(vars[k]);
      if (v) hadValue = true;
      html += k.endsWith("_link") && /^https:\/\/[^\s"'<>]+$/.test(v) ? `<a href="${escHtml(v)}">${escHtml(v)}</a>` : escHtml(v);
      last = m.index! + m[0].length;
    }
    html += escHtml(para.slice(last));
    // A paragraph whose placeholders are all empty ("Estimated delivery: {{delivery_estimate}}" with no estimate) is left out.
    if (!html.trim() || (placeholdersIn(para).length > 0 && !hadValue)) continue;
    out.push(html.replace(/\n/g, "<br>"));
  }
  return out;
}

/** WhatsApp / SMS: the values to send, in the order the placeholders appear in the text. */
export function messageParams(text: string, vars: Vars, allowed: string[]): string[] {
  return placeholdersIn(text).map((k) => {
    if (!allowed.includes(k)) throw new Error(`unknown placeholder {{${k}}}`);
    const v = vars[k];
    return v == null || v === "" ? "-" : String(v);
  });
}

/** The approved-template text to submit to Meta / MSG91: placeholders numbered {{1}}, {{2}}… */
export const numberedTemplate = (text: string) => {
  let n = 0;
  return text.replace(PH, () => `{{${++n}}}`);
};

export const SAMPLE_VARS: Vars = {
  name: "Asha", order_number: "SO-261218-AB12C", order_link: "https://shop.3dprintmonk.com/order/SO-261218-AB12C?key=…", total: "₹1,249.00",
  payment_note: "You chose Cash on Delivery — please keep ₹1,249.00 ready when it arrives.", delivery_estimate: "24 – 27 December", amount: "₹1,249.00",
  invoice_number: "PM/2026-27/00042", confirm_link: "https://shop.3dprintmonk.com/confirm/abc123", courier: "Delhivery", tracking_number: "1234567890123",
  tracking_link: "https://www.delhivery.com/track-v2/package/1234567890123", reason: "Reason: out of stock in that colour.", refund_note: "We've refunded ₹1,249.00 to your original payment method.",
  cart_link: "https://shop.3dprintmonk.com/cart/restore/xyz", coupon_code: "COMEBACK-7Q2K", coupon_percent: 10, review_link: "https://shop.3dprintmonk.com/review/tok",
  reward_percent: 10, code: "THANKS-8K2Q", percent: 10, valid_until: "17 Jan 2027", request_type: "return", return_number: "RT-261218-0042", status: "approved",
};
