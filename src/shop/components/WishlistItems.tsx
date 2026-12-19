import Link from "next/link";
import { Heart } from "lucide-react";
import { shopHref } from "@/shop/config";
import { getProductsByIds } from "@/shop/server/catalog";
import { wishlistIds } from "@/shop/server/wishlist";
import { ProductGrid } from "./ProductCard";
import { EmptyState } from "./ui";

/** The shopper's saved products (account page and the guest /wishlist page). */
export async function WishlistItems() {
  const products = await getProductsByIds(await wishlistIds());
  return products.length ? (
    <ProductGrid products={products} />
  ) : (
    <EmptyState icon={<Heart className="h-7 w-7" />} title="Nothing saved yet" action={<Link href={shopHref("/products")} className="inline-flex h-12 items-center rounded-full bg-ink-900 px-7 font-semibold text-white">Browse products</Link>}>
      Tap the heart on any product to save it for later.
    </EmptyState>
  );
}
