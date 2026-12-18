import { PageTitle } from "@/shop/components/admin/kit";
import { MessageTemplates, type SavedTemplate } from "@/shop/components/admin/MessageTemplates";
import { requireAdminPage } from "@/shop/server/auth/admin";
import { messagingIntegrations } from "@/shop/server/messaging";
import { listTemplates } from "@/shop/server/templates";

export const metadata = { title: "Message templates" };
export const dynamic = "force-dynamic";

export default async function MessagesAdmin() {
  await requireAdminPage("templates");
  const saved = (await listTemplates()) as SavedTemplate[];
  return (
    <>
      <PageTitle title="Message templates" subtitle="Reword customer emails and WhatsApp / SMS messages. Placeholders like {{order_number}} are filled in for each customer; everything is escaped. Sign-in, verification and password emails always use the built-in text." />
      <MessageTemplates saved={saved} configured={{ whatsapp: messagingIntegrations.whatsapp, sms: messagingIntegrations.sms }} />
    </>
  );
}
