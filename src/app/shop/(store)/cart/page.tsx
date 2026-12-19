import { CartPage } from "@/shop/components/CartPage";
import { noIndex } from "@/shop/seo";
import { onlinePaymentsAvailable } from "@/shop/server/env";
import { getSettings } from "@/shop/server/settings";

export const metadata = noIndex("Your cart");
// Rendered per request so the payment line follows Store settings straight away.
export const dynamic = "force-dynamic";

export default async function Cart() {
  const onlinePay = onlinePaymentsAvailable(await getSettings());
  return (
    <div className="container-x py-10">
      <h1 className="h-section mb-8">Your cart</h1>
      <CartPage onlinePay={onlinePay} />
    </div>
  );
}
