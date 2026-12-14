import { catalogueProduct } from "@repo/common";
import type { PoolClient } from "pg";
import { z } from "zod";

const evidence = z.string().trim().min(1).max(500);
const postgresCount = z.int().min(0).max(2_147_483_647);
const approvedProduct = catalogueProduct.omit({
  id: true, stock: true, currency: true, rating: true, reviewCount: true, badges: true, compareAtMinor: true,
}).extend({
  sku: z.string().trim().min(1).max(80).regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/),
  priceMinor: postgresCount.min(1),
  openingStock: postgresCount,
  approval: z.strictObject({
    approvedBy: evidence,
    approvedOn: z.iso.date(),
    supplier: evidence,
    specificationReference: evidence,
    priceReference: evidence,
    stockReference: evidence,
    mediaRightsReference: evidence,
    warrantyReference: evidence,
  }),
}).strict();

const manifest = z.strictObject({ products: z.array(approvedProduct).min(1).max(100) });

export async function importApprovedCatalogue(
  db: PoolClient,
  input: unknown,
  actor = "local-development-operator",
) {
  const { products } = manifest.parse(input);
  const normalizedSkus = products.map(({ sku }) => sku.toLowerCase());
  const slugs = products.map(({ slug }) => slug);
  if (new Set(normalizedSkus).size !== products.length || new Set(slugs).size !== products.length) {
    throw new Error("The approval manifest contains duplicate SKU or slug values");
  }

  const existing = await db.query<{
    id: number; sku: string; slug: string; approved: boolean; name: string; brand: string;
    department: string; shortDescription: string; priceMinor: number; packQuantity: number | null;
    packUnit: string | null; presentation: unknown; detail: unknown; published: boolean;
    onHand: number | null; reserved: number | null;
  }>(
    `SELECT p.id, lower(p.sku) AS sku, p.slug, p.merchandising_approval IS NOT NULL AS approved,
            p.name, p.brand, p.department_slug AS department,
            p.short_description AS "shortDescription", p.price_minor AS "priceMinor",
            p.pack_quantity AS "packQuantity", p.pack_unit AS "packUnit", p.presentation, p.detail,
            p.published, i.on_hand AS "onHand", i.reserved
       FROM catalogue_products p LEFT JOIN catalogue_inventory i ON i.product_id = p.id
      WHERE lower(p.sku) = ANY($1::text[]) OR p.slug = ANY($2::text[])
      ORDER BY p.id FOR UPDATE OF p`,
    [normalizedSkus, slugs],
  );
  for (const product of products) {
    const sku = product.sku.toLowerCase();
    const row = existing.rows.find((entry) => entry.sku === sku && entry.slug === product.slug);
    if (!row && existing.rows.some((entry) => entry.sku === sku || entry.slug === product.slug)) {
      throw new Error(`SKU ${product.sku} and slug must both match the existing product`);
    }
    const presentation = {
      specs: product.specs, glyph: product.glyph, accent: product.accent, badges: [], rating: 0, reviewCount: 0,
    };
    const fields = [product.name, product.brand, product.department, product.shortDescription, product.priceMinor,
      product.pack?.quantity, product.pack?.unit, presentation, product.detail, product.approval];

    if (!row) {
      const { rows } = await db.query<{ id: number }>(
        `INSERT INTO catalogue_products
           (name, brand, department_slug, short_description, price_minor, pack_quantity, pack_unit,
            presentation, detail, merchandising_approval, sku, slug, published)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,true) RETURNING id`,
        [...fields, product.sku, product.slug],
      );
      await db.query("INSERT INTO catalogue_inventory (product_id, on_hand) VALUES ($1, $2)", [rows[0].id, product.openingStock]);
      await db.query(
        `INSERT INTO catalogue_admin_audit (actor, action, product_id, reason, before_state, after_state)
         VALUES ($1, 'catalogue.imported', $2, $3, '{}'::jsonb, $4)`,
        [actor, rows[0].id, `Approved catalogue import by ${product.approval.approvedBy}`, {
          sku: product.sku, name: product.name, priceMinor: product.priceMinor,
          openingStock: product.openingStock, approval: product.approval,
        }],
      );
      continue;
    }
    if (!row.approved) {
      const stock = await db.query(
        `INSERT INTO catalogue_inventory (product_id, on_hand) VALUES ($1, $2)
         ON CONFLICT (product_id) DO UPDATE SET on_hand = EXCLUDED.on_hand WHERE catalogue_inventory.reserved = 0
         RETURNING product_id`, [row.id, product.openingStock],
      );
      if (!stock.rowCount) throw new Error(`SKU ${product.sku} has active reservations. Resolve them before setting opening stock.`);
    }
    await db.query(
      `UPDATE catalogue_products SET name=$1, brand=$2, department_slug=$3, short_description=$4,
         price_minor=$5, compare_at_minor=NULL, pack_quantity=$6, pack_unit=$7, presentation=$8, detail=$9,
         merchandising_approval=$10, published=CASE WHEN merchandising_approval IS NULL THEN true ELSE published END,
         admin_version=admin_version + 1
       WHERE id=$11`, [...fields, row.id],
    );
    const { rows: inventoryRows } = await db.query<{ onHand: number | null; reserved: number | null }>(
      `SELECT on_hand AS "onHand", reserved FROM catalogue_inventory WHERE product_id = $1`, [row.id],
    );
    await db.query(
      `INSERT INTO catalogue_admin_audit (actor, action, product_id, reason, before_state, after_state)
       VALUES ($1, 'catalogue.imported', $2, $3, $4, $5)`,
      [actor, row.id, `Approved catalogue import by ${product.approval.approvedBy}`,
        { product: row, inventory: { onHand: row.onHand, reserved: row.reserved } },
        { product: { sku: product.sku, name: product.name, priceMinor: product.priceMinor, approval: product.approval },
          inventory: { onHand: inventoryRows[0]?.onHand ?? null, reserved: inventoryRows[0]?.reserved ?? null } }],
    );
  }

  return products.length;
}
