import { WishlistItems } from "@/shop/components/WishlistItems";
import { noIndex } from "@/shop/seo";

export const metadata = noIndex("Wishlist");
export const dynamic = "force-dynamic";

/** Account → Wishlist, with the account menu (the member layout requires sign-in). */
export default function AccountWishlistPage() {
  return (
    <div>
      <h1 className="h-section">Wishlist</h1>
      <p className="mt-2 text-muted">Products you&apos;ve saved to your account, on every device where you sign in.</p>
      <div className="mt-6"><WishlistItems /></div>
    </div>
  );
}
