import { loadDaraja } from "./daraja.js";
import { createPool, env } from "./database.js";
import { reconcilePayment } from "./mpesa.js";

if (!env.PRODUCT_DATABASE_URL) throw new Error("Set PRODUCT_DATABASE_URL");
const daraja = loadDaraja(process.env, env.PRODUCT_SERVICE_PORT);
if (!daraja) throw new Error("Set MPESA_MODE");
const pool = createPool(env.PRODUCT_DATABASE_URL);
try {
  const { rows } = await pool.query<{ id: string }>(
    `SELECT a.id FROM mpesa_payment_attempts a
     WHERE (a.state IN ('starting','pending','unknown') OR a.review_reason = 'missing_callback')
       AND (a.checkout_request_id IS NOT NULL OR EXISTS (SELECT 1 FROM mpesa_callback_events e WHERE e.attempt_id = a.id))
     ORDER BY a.last_checked_at NULLS FIRST, a.created_at LIMIT 50`,
  );
  for (const { id } of rows) await reconcilePayment(pool, daraja, id);
  const review = await pool.query(
    `SELECT order_reference, id, state, review_reason, receipt FROM mpesa_payment_attempts
     WHERE state = 'review' OR (state IN ('starting','unknown') AND created_at < clock_timestamp() - interval '3 minutes')
     ORDER BY created_at LIMIT 100`,
  );
  if (review.rowCount) console.table(review.rows);
} finally { await pool.end(); }
