import { config } from "dotenv";
import { fileURLToPath } from "node:url";
import { Pool } from "pg";
import type { PoolClient } from "pg";
import { z } from "zod";

config({
  path: [
    fileURLToPath(new URL("../../../.env", import.meta.url)),
    fileURLToPath(new URL("../../../../.env.local", import.meta.url)),
  ],
  quiet: true,
});

const parsedEnv = z.object({
  PRODUCT_SERVICE_PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  PRODUCT_DATABASE_URL: z.url({ protocol: /^postgres(?:ql)?$/ }).optional(),
  PRODUCT_MIGRATION_DATABASE_URL: z.url({ protocol: /^postgres(?:ql)?$/ }).optional(),
  DATABASE_URL: z.url({ protocol: /^postgres(?:ql)?$/ }).optional(),
  DATABASE_URL_UNPOOLED: z.url({ protocol: /^postgres(?:ql)?$/ }).optional(),
  CHECKOUT_DELIVERY_POLICY: z.string().optional(),
  ORDER_HOLD_MINUTES: z.coerce.number().int().min(1).max(1440).default(30),
  ORDER_EXPIRY_SWEEP_INTERVAL_MS: z.coerce.number().int().min(1000).max(3600000).default(60000),
  PAYMENT_RECONCILE_INTERVAL_MS: z.coerce.number().int().min(5000).max(3600000).default(60000),
}).parse(process.env);

export const env = {
  ...parsedEnv,
  PRODUCT_DATABASE_URL: parsedEnv.PRODUCT_DATABASE_URL ?? parsedEnv.DATABASE_URL,
  PRODUCT_MIGRATION_DATABASE_URL: parsedEnv.PRODUCT_MIGRATION_DATABASE_URL ?? parsedEnv.DATABASE_URL_UNPOOLED,
};

export function createPool(connectionString: string) {
  const pool = new Pool({ connectionString, connectionTimeoutMillis: 3000, statement_timeout: 5000 });
  pool.on("error", (error) => console.error("Idle catalogue database connection failed", error.name));
  return pool;
}

export async function inTransaction<T>(pool: Pool, action: (db: PoolClient) => Promise<T>): Promise<T> {
  const db = await pool.connect();
  try {
    await db.query("BEGIN");
    const result = await action(db);
    await db.query("COMMIT");
    return result;
  } catch (error) {
    await db.query("ROLLBACK");
    throw error;
  } finally {
    db.release();
  }
}
