import { z } from "zod";

export const departments = [
  "office-paper",
  "writing-supplies",
  "print-scan",
  "computers-tech",
  "workspace-school",
] as const;

const spec = z.object({ label: z.string(), value: z.string() });

export const productPresentation = z.object({
  specs: z.tuple([spec, spec, spec]),
  rating: z.number().min(0).max(5),
  reviewCount: z.int().nonnegative(),
  badges: z.array(z.string()),
  glyph: z.enum([
    "printer", "scanner", "package", "laptop", "keyboard", "notebook",
    "paperclip", "pencil", "highlight", "grid", "calculator",
  ]),
  accent: z.enum(["graphite", "brass", "sage", "clay"]),
});

export const productDetail = z.object({
  overview: z.tuple([z.string(), z.string()]),
  highlights: z.array(z.string()),
  inTheBox: z.array(z.string()),
  warranty: z.string().optional(),
});

export const productSlug = z.string().max(150).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);

export const catalogueProduct = productPresentation.extend({
  id: z.int().positive(),
  slug: productSlug,
  name: z.string().min(1),
  brand: z.string().min(1),
  sku: z.string().min(1),
  department: z.enum(departments),
  shortDescription: z.string().min(1),
  currency: z.literal("KES"),
  priceMinor: z.int().nonnegative(),
  compareAtMinor: z.int().nonnegative().optional(),
  pack: z.object({ quantity: z.int().positive(), unit: z.string().min(1) }).optional(),
  stock: z.int().nonnegative(),
  detail: productDetail,
});

export const catalogueResponse = z.object({ data: z.array(catalogueProduct) });
export type CatalogueRecord = z.infer<typeof catalogueProduct>;
