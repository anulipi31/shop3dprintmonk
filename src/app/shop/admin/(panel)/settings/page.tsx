import { PageTitle } from "@/shop/components/admin/kit";
import { socialConfigured } from "@/shop/server/social";
import { monitoringEnabled } from "@/lib/monitoring-server";
import { SettingsSectionForm, ShippingMethodsForm } from "@/shop/components/admin/ContentSettings";
import { SETTINGS_SECTIONS } from "@/shop/lib/settings-fields";
import { Notice } from "@/shop/components/ui";
import { requireAdminPage } from "@/shop/server/auth/admin";
import { shopIntegrations } from "@/shop/server/env";
import { channelsFor, messagingIntegrations } from "@/shop/server/messaging";
import { pinLookupUrl } from "@/shop/server/pin-lookup";
import { getSettings } from "@/shop/server/settings";
import { integrations } from "@/lib/env";

export const metadata = { title: "Store settings" };

export default async function SettingsAdmin() {
  await requireAdminPage("settings");
  const s = await getSettings();
  const checks = [
    ["Database (Supabase)", true],
    ["Email (Resend)", integrations.email],
    ["Razorpay keys", shopIntegrations.razorpay],
    ["Razorpay webhook secret", shopIntegrations.razorpayWebhook],
    ["Delhivery tracking", shopIntegrations.delhivery],
    ["Shiprocket (optional) — rates, shipments, labels, pickups", shopIntegrations.shiprocket],
    ["Delhivery shipments, labels and pickups (token + DELHIVERY_PICKUP_LOCATION)", shopIntegrations.delhiveryShipments],
    ["Private model storage (custom print)", integrations.database],
    ["WhatsApp messages (Cloud API)", messagingIntegrations.whatsapp],
    ["WhatsApp replies webhook", messagingIntegrations.whatsappInbound],
    ["SMS (MSG91)", messagingIntegrations.sms],
    ["PIN code → city lookup", Boolean(pinLookupUrl())],
    ["Push notifications (VAPID keys)", shopIntegrations.push],
    ["Error monitoring (Sentry)", monitoringEnabled()],
    ["Sign in with Google", socialConfigured("google")],
    ["Sign in with Facebook", socialConfigured("facebook")],
    ["Sign in with Microsoft", socialConfigured("microsoft")],
  ] as const;
  const templates = (["cod_confirm", "otp", "cart_reminder", "order_confirmed", "order_printing", "order_photo", "order_shipped", "order_out_for_delivery", "order_delivered", "review_request"] as const).map((k) => [k, channelsFor(k)] as const);
  const anyMessaging = messagingIntegrations.whatsapp || messagingIntegrations.sms;
  return (
    <>
      <PageTitle title="Store settings" subtitle="Currency is Indian Rupees (INR). Secrets such as API keys are set as environment variables, never here." />
      <div className="mb-6 card p-5">
        <h2 className="font-bold">Integrations</h2>
        <ul className="mt-3 grid gap-2 text-sm sm:grid-cols-2">
          {checks.map(([label, ok]) => <li key={label} className="flex items-center gap-2"><span className={`h-2.5 w-2.5 rounded-full ${ok ? "bg-success" : "bg-amber-500"}`} />{label}: {ok ? "configured" : "not configured"}</li>)}
        </ul>
        {anyMessaging && (
          <p className="mt-3 text-xs text-muted">
            Message templates: {templates.map(([k, ch]) => `${k.replaceAll("_", " ")} — ${ch.length ? ch.join(" + ") : "not configured"}`).join(" · ")}
          </p>
        )}
        {s.afterSales.whatsappOrderUpdates && !messagingIntegrations.whatsapp && <p className="mt-3 text-xs text-muted">WhatsApp order updates are on, but WhatsApp isn&apos;t configured: printing, photo and out-for-delivery updates go by email instead.</p>}
        {!shopIntegrations.razorpay && <div className="mt-3"><Notice tone="warning">Set RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET and RAZORPAY_WEBHOOK_SECRET to accept online payments.</Notice></div>}
      </div>
      <div className="grid max-w-4xl grid-cols-1 gap-6">
        {SETTINGS_SECTIONS.map((sec) => <SettingsSectionForm key={sec.section} section={sec.section} title={sec.title} fields={sec.fields} value={s[sec.section] as unknown as Record<string, unknown>} />)}
        <ShippingMethodsForm value={s.shipping} />
      </div>
    </>
  );
}
