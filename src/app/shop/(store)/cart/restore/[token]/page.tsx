import type { Metadata } from "next";
import { RestoreCart } from "@/shop/components/cart/CartLinkActions";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Your cart", robots: { index: false, follow: false }, referrer: "no-referrer" };

/** Cart reminder link. The page's script restores the cart (POST), then goes to /cart. */
export default async function RestoreCartPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return (
    <div className="mx-auto max-w-lg px-4 py-16">
      <div className="card p-6 sm:p-8">
        <RestoreCart token={token} />
      </div>
    </div>
  );
}
