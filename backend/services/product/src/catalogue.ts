import { readFileSync } from "node:fs";
import { catalogueProduct, catalogueResponse, productDetail, productPresentation } from "@repo/common";
import type { Pool } from "pg";
import { fileURLToPath } from "node:url";

export const cataloguePublicationClause = "p.published AND ($2::boolean IS FALSE OR p.merchandising_approval IS NOT NULL)";
export const requireCatalogueApproval = () => process.env.NODE_ENV === "production";

type CatalogueRow = {
  id: number;
  slug: string;
  sku: string;
  department_slug: string;
  name: string;
  brand: string;
  short_description: string;
  currency: string;
  price_minor: number;
  compare_at_minor: number | null;
  pack_quantity: number | null;
  pack_unit: string | null;
  presentation: unknown;
  detail: unknown;
  available: number;
};

export function getDemoCataloguePreview() {
  if (process.env.NODE_ENV === "production" || process.env.CATALOGUE_PREVIEW_DEMO !== "true") return null;
  const file = fileURLToPath(new URL("../db/demo-catalogue.json", import.meta.url));
  const { data } = catalogueResponse.parse(JSON.parse(readFileSync(file, "utf8")));
  return data.map((product) => ({
    ...product,
    compareAtMinor: undefined,
    rating: 0,
    reviewCount: 0,
    badges: [],
    detail: { ...product.detail, warranty: undefined },
  }));
}

export async function getPublishedProducts(pool?: Pool, slug?: string) {
  if (!pool) {
    const preview = getDemoCataloguePreview();
    if (!preview) throw new Error("Catalogue database is not configured");
    return slug ? preview.filter((product) => product.slug === slug) : preview;
  }

  const { rows } = await pool.query<CatalogueRow>(
    `SELECT p.*, COALESCE(i.on_hand - i.reserved, 0) AS available
       FROM catalogue_products p
       LEFT JOIN catalogue_inventory i ON i.product_id = p.id
       WHERE ${cataloguePublicationClause} AND ($1::text IS NULL OR p.slug = $1)
       ORDER BY p.featured_position, p.id`,
    [slug ?? null, requireCatalogueApproval()],
  );

  return rows.map((row) => catalogueProduct.parse({
    ...productPresentation.parse(row.presentation),
    id: row.id,
    slug: row.slug,
    sku: row.sku,
    department: row.department_slug,
    name: row.name,
    brand: row.brand,
    shortDescription: row.short_description,
    currency: row.currency,
    priceMinor: row.price_minor,
    compareAtMinor: row.compare_at_minor ?? undefined,
    pack: row.pack_quantity === null ? undefined : {
      quantity: row.pack_quantity,
      unit: row.pack_unit,
    },
    stock: row.available,
    detail: productDetail.parse(row.detail),
  }));
}
