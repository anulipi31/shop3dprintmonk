import { notFound } from "next/navigation";
import { CustomPrintForm } from "@/shop/components/CustomPrintForm";
import { Notice } from "@/shop/components/ui";
import { mainSiteHref } from "@/shop/config";
import { shopMetadata } from "@/shop/seo";
import { customPrintPageData } from "@/shop/server/custom-print";
import { getSettings } from "@/shop/server/settings";

export const dynamic = "force-dynamic";

export const metadata = shopMetadata({
  title: "Custom 3D print — upload your model and order online",
  description: "Upload an STL, OBJ or 3MF file, pick material, colour and quality, and see the price instantly. Printed in Delhi and delivered across India.",
  path: "/custom-print",
});

export default async function CustomPrintPage() {
  const settings = await getSettings();
  if (!settings.storefront.customPrintEnabled) notFound();
  const data = await customPrintPageData();
  return (
    <div className="mx-auto max-w-6xl px-4 py-8 sm:py-12">
      <h1 className="text-2xl font-bold sm:text-3xl">Custom 3D print</h1>
      <p className="mt-2 max-w-2xl text-ink-600">
        Upload your model, choose how it&apos;s printed and see the price straight away. Big, complex or STEP files?{" "}
        <a className="font-semibold text-accent-ink underline" href={mainSiteHref("/get-a-quote")}>Request a quote</a> instead.
      </p>
      <div className="mt-6">
        {!data.payments ? (
          <Notice tone="warning">Custom prints are prepaid and online payment is unavailable right now. Please request a quote instead.</Notice>
        ) : !data.materials.length ? (
          <Notice tone="warning">No materials are available for instant pricing right now. Please request a quote.</Notice>
        ) : (
          <CustomPrintForm materials={data.materials} colours={data.colours} qualities={data.qualities} maxMb={data.maxMb} maxQty={data.maxQty} />
        )}
      </div>
    </div>
  );
}
