import type { Pool } from "pg";

export async function databaseIsReady(pool: Pick<Pool, "query"> | undefined): Promise<boolean> {
  if (!pool) return false;
  try {
    await pool.query("SELECT 1");
    return true;
  } catch {
    return false;
  }
}
