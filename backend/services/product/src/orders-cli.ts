import { createPool, env } from "./database.js";
import { releaseExpiredOrders } from "./orders.js";

if (!env.PRODUCT_DATABASE_URL) throw new Error("Set PRODUCT_DATABASE_URL");
const pool = createPool(env.PRODUCT_DATABASE_URL);
try {
  let total = 0;
  let released: number;
  do {
    released = await releaseExpiredOrders(pool);
    total += released;
  } while (released > 0);
  console.log(`Expired reservations released: ${total}`);
} finally {
  await pool.end();
}
