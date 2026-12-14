import { readFile, readdir } from "node:fs/promises";
import { catalogueResponse } from "@repo/common";
import { createPool, env } from "./database.js";
import { importApprovedCatalogue } from "./approved-catalogue.js";

const command = process.argv[2];
if (command !== "migrate" && command !== "seed-demo" && command !== "import-approved") {
  throw new Error("Expected migrate, seed-demo or import-approved <manifest>");
}
if (command === "seed-demo" && process.env.CATALOGUE_ALLOW_DEMO_SEED !== "true") {
  throw new Error("Demo seed is disabled. Set CATALOGUE_ALLOW_DEMO_SEED=true only for an isolated development database.");
}
if (!env.PRODUCT_DATABASE_URL) throw new Error("Set PRODUCT_DATABASE_URL");

const pool = createPool(env.PRODUCT_MIGRATION_DATABASE_URL ?? env.PRODUCT_DATABASE_URL);
try {
  const db = await pool.connect();
  try {
    await db.query("BEGIN");
    await db.query("SELECT pg_advisory_xact_lock(8830120)");

    if (command === "migrate") {
      await db.query(`CREATE TABLE IF NOT EXISTS catalogue_migrations (
        version text PRIMARY KEY,
        applied_at timestamptz NOT NULL DEFAULT now()
      )`);
      const directory = new URL("../db/migrations/", import.meta.url);
      const files = (await readdir(directory)).filter((name) => /^\d+_.+\.sql$/.test(name)).sort();
      for (const name of files) {
        const applied = await db.query("SELECT 1 FROM catalogue_migrations WHERE version = $1", [name]);
        if (applied.rowCount) continue;
        await db.query(await readFile(new URL(name, directory), "utf8"));
        await db.query("INSERT INTO catalogue_migrations (version) VALUES ($1)", [name]);
        console.log(`Applied ${name}`);
      }
    } else if (command === "import-approved") {
      const file = process.argv[3];
      if (!file) throw new Error("Pass the path to the merchant-approved manifest");
      const count = await importApprovedCatalogue(db, JSON.parse(await readFile(file, "utf8")));
      console.log(`Approved catalogue records written: ${count}`);
    } else {
      const content = await readFile(new URL("../db/demo-catalogue.json", import.meta.url), "utf8");
      const { data } = catalogueResponse.parse(JSON.parse(content));
      for (const [position, product] of data.entries()) {
        const { id, slug, sku, department, name, brand, shortDescription, priceMinor,
          compareAtMinor, pack, specs, rating, reviewCount, badges, glyph, accent, detail, stock } = product;
        const inserted = await db.query(
          `INSERT INTO catalogue_products
            (id, slug, sku, department_slug, name, brand, short_description, price_minor,
             compare_at_minor, pack_quantity, pack_unit, presentation, detail, featured_position, published)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,true)
           ON CONFLICT (id) DO NOTHING
           RETURNING id`,
          [id, slug, sku, department, name, brand, shortDescription, priceMinor, compareAtMinor,
            pack?.quantity, pack?.unit, { specs, rating, reviewCount, badges, glyph, accent }, detail, position],
        );
        if (inserted.rowCount) {
          await db.query("INSERT INTO catalogue_inventory (product_id, on_hand) VALUES ($1, $2)", [id, stock]);
        } else {
          const existing = await db.query("SELECT 1 FROM catalogue_products WHERE id = $1 AND slug = $2 AND sku = $3", [id, slug, sku]);
          if (!existing.rowCount) throw new Error(`Demo ID ${id} belongs to another product`);
        }
      }
      console.log(`Demo catalogue checked (${data.length} products)`);
    }

    await db.query("COMMIT");
  } catch (error) {
    await db.query("ROLLBACK");
    throw error;
  } finally {
    db.release();
  }
} finally {
  await pool.end();
}
