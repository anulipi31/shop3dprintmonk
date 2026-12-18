/**
 * Product editor data shapes and defaults, shared by the admin server pages and the client
 * ProductEditor. Keep this module free of "use client": server components import from it.
 */
import type { CustomizationOption, Swatch } from "@/shop/lib/types";

export type EditorVariant = { id?: string | null; sku: string; title: string; options: Record<string, string>; price: string; salePrice: string; stock: string; trackInventory: boolean; lowStockThreshold: string; weightG: string; isActive: boolean; lengthMm: string; widthMm: string; heightMm: string; sizeReferenceUrl: string; bulkTiers: string };
export type EditorMedia = { id?: string | null; kind: "video" | "timelapse"; url: string; storagePath?: string | null; posterUrl: string; posterPath?: string | null; title: string };
export type EditorImage = { id?: string | null; url: string; storagePath?: string | null; alt: string };
export type EditorProduct = {
  id?: string | null; name: string; slug: string; shortDescription: string; description: string; categoryId: string; status: "draft" | "active" | "archived"; publishAt: string;
  printTechnology: string; material: string; finish: string; colors: string; lengthMm: string; widthMm: string; heightMm: string; weightG: string; hsnCode: string; gstRate: string;
  specifications: { label: string; value: string }[]; customization: CustomizationOption[]; leadTimeDays: string; isFeatured: boolean; isBestseller: boolean; isNew: boolean; tags: string;
  modelUrl: string; seoTitle: string; seoDescription: string; images: EditorImage[]; variants: EditorVariant[]; collectionIds: string[]; optionNames: string[];
  media: EditorMedia[]; swatches: Record<string, Swatch>; giftRecipients: string[]; giftOccasions: string[];
  /** Bulk tiers as "10:5, 50:12"; quantity from which to offer a bulk quote (empty = store default). */
  bulkTiers: string; bulkQuoteMinQty: string;
};

/** A new, empty variant row. */
export const blankVariant = (): EditorVariant => ({ sku: "", title: "Default", options: {}, price: "", salePrice: "", stock: "0", trackInventory: true, lowStockThreshold: "5", weightG: "", isActive: true, lengthMm: "", widthMm: "", heightMm: "", sizeReferenceUrl: "", bulkTiers: "" });
