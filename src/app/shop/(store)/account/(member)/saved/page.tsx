import { SavedForLater } from "@/shop/components/CartPage";
import { noIndex } from "@/shop/seo";

export const metadata = noIndex("Saved for later");

/** Items the customer moved out of their cart with "Save for later" (the member layout requires sign-in). */
export default function SavedPage() {
  return (
    <div>
      <h1 className="h-section">Saved for later</h1>
      <p className="mt-2 text-muted">Items you set aside from your cart. Move one back to the cart when you&apos;re ready to buy.</p>
      <div className="mt-6"><SavedForLater /></div>
    </div>
  );
}
