import { notFound } from "next/navigation";
import { TrackForm } from "@/shop/components/TrackForm";
import { shopMetadata } from "@/shop/seo";
import { getSettings } from "@/shop/server/settings";

export const metadata = { ...shopMetadata({ title: "Track your order", description: "Check where your 3D PRINTMONK order is with your order number and mobile number.", path: "/track" }), robots: { index: false, follow: true } };

/** Phase 7: track an order without signing in. */
export default async function TrackPage() {
  if (!(await getSettings()).support.trackEnabled) notFound();
  return (
    <div className="container-x max-w-2xl py-10">
      <h1 className="h-section">Track your order</h1>
      <p className="mt-2 text-muted">Enter your order number and the mobile number you used at checkout.</p>
      <div className="mt-6"><TrackForm /></div>
    </div>
  );
}
