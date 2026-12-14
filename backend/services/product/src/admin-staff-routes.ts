import { json, Router } from "express";
import type { Pool } from "pg";
import { z } from "zod";
import { inTransaction } from "./database.js";
import { requireStaffRoles, staffActor } from "./admin-auth.js";

const role = z.enum(["admin", "merchandiser", "stock_manager", "order_operator", "finance_operator"]);
const grantRequest = z.strictObject({
  subject: z.string().trim().min(1).max(255),
  email: z.string().trim().toLowerCase().email().max(254),
  role,
  reason: z.string().trim().min(4).max(300),
});
const changeRequest = z.strictObject({
  role: role.optional(),
  active: z.boolean().optional(),
  reason: z.string().trim().min(4).max(300),
}).refine(({ role: nextRole, active }) => nextRole !== undefined || active !== undefined);

export function adminStaffRoutes(pool: Pool | undefined): Router {
  const router = Router();
  router.use((_req, res, next) => {
    if (process.env.ADMIN_AUTH_REQUIRED !== "true") {
      res.status(404).json({ error: { code: "STAFF_MANAGEMENT_REQUIRES_AUTH" } });
      return;
    }
    next();
  });
  router.use(requireStaffRoles("admin"));
  router.use(json({ limit: "8kb" }));

  router.get("/", async (_req, res) => {
    if (!pool) return res.status(503).json({ error: { code: "STAFF_ACCESS_UNAVAILABLE" } });
    const { rows } = await pool.query(
      `SELECT identity_subject AS subject, email, role, active,
              provisioned_by AS "provisionedBy", created_at AS "createdAt", updated_at AS "updatedAt"
         FROM catalogue_admin_staff ORDER BY active DESC, role, email`,
    );
    res.set("Cache-Control", "no-store").json({ data: rows });
  });

  router.post("/", async (req, res) => {
    if (!pool) return res.status(503).json({ error: { code: "STAFF_ACCESS_UNAVAILABLE" } });
    const input = grantRequest.safeParse(req.body);
    if (!input.success) return res.status(400).json({ error: { code: "INVALID_STAFF_GRANT" } });
    const actor = staffActor(res);
    const result = await inTransaction(pool, async (db) => {
      await db.query("SELECT pg_advisory_xact_lock(420035::bigint)");
      const identity = await db.query<{ id: string; email: string }>(
        "SELECT id, lower(email) AS email FROM neon_auth.user WHERE id = $1 AND lower(email) = $2 FOR SHARE",
        [input.data.subject, input.data.email],
      );
      if (!identity.rowCount) return { kind: "identity_missing" as const };
      const emailOwner = await db.query(
        "SELECT 1 FROM catalogue_admin_staff WHERE email = $1 AND identity_subject <> $2",
        [input.data.email, input.data.subject],
      );
      if (emailOwner.rowCount) return { kind: "email_in_use" as const };
      const previous = await db.query<{ subject: string; email: string; role: string; active: boolean }>(
        "SELECT identity_subject AS subject, email, role, active FROM catalogue_admin_staff WHERE identity_subject = $1 FOR UPDATE",
        [input.data.subject],
      );
      const old = previous.rows[0];
      if (old?.email === input.data.email && old.role === input.data.role && old.active) {
        return { kind: "unchanged" as const, staff: old };
      }
      const counts = await db.query<{ count: number }>(
        "SELECT count(*)::int AS count FROM catalogue_admin_staff WHERE active AND role = 'admin'",
      );
      if (old?.active && old.role === "admin" && (input.data.role !== "admin" || !old.active) && counts.rows[0].count <= 1) {
        return { kind: "last_admin" as const };
      }
      const action = old ? (old.active ? "staff.role_changed" : "staff.granted") : "staff.granted";
      const updated = await db.query(
        `INSERT INTO catalogue_admin_staff (identity_subject, email, role, active, provisioned_by)
         VALUES ($1,$2,$3,true,$4)
         ON CONFLICT (identity_subject) DO UPDATE
           SET email = EXCLUDED.email, role = EXCLUDED.role, active = true,
               provisioned_by = EXCLUDED.provisioned_by, updated_at = clock_timestamp()
         RETURNING identity_subject AS subject, email, role, active`,
        [input.data.subject, identity.rows[0].email, input.data.role, actor],
      );
      await db.query(
        `INSERT INTO catalogue_admin_staff_audit
          (identity_subject, actor_subject, action, reason, before_state, after_state)
         VALUES ($1,$2,$3,$4,$5,$6)`,
        [input.data.subject, actor, action, input.data.reason, old ?? {}, updated.rows[0]],
      );
      return { kind: "updated" as const, staff: updated.rows[0] };
    });
    if (result.kind === "identity_missing") return res.status(404).json({ error: { code: "NEON_IDENTITY_NOT_FOUND" } });
    if (result.kind === "email_in_use") return res.status(409).json({ error: { code: "STAFF_EMAIL_ALREADY_ASSIGNED" } });
    if (result.kind === "last_admin") return res.status(409).json({ error: { code: "LAST_ACTIVE_ADMIN_REQUIRED" } });
    res.status(result.kind === "unchanged" ? 200 : 201).json({ data: result.staff, unchanged: result.kind === "unchanged" });
  });

  router.patch("/:subject", async (req, res) => {
    if (!pool) return res.status(503).json({ error: { code: "STAFF_ACCESS_UNAVAILABLE" } });
    const subject = z.string().trim().min(1).max(255).safeParse(req.params.subject);
    const input = changeRequest.safeParse(req.body);
    if (!subject.success || !input.success) return res.status(400).json({ error: { code: "INVALID_STAFF_CHANGE" } });
    const actor = staffActor(res);
    const result = await inTransaction(pool, async (db) => {
      await db.query("SELECT pg_advisory_xact_lock(420035::bigint)");
      await db.query("SELECT pg_advisory_xact_lock(hashtextextended($1::text, 420034))", [subject.data]);
      const currentResult = await db.query<{ subject: string; email: string; role: string; active: boolean }>(
        `SELECT identity_subject AS subject, email, role, active FROM catalogue_admin_staff
          WHERE identity_subject = $1 FOR UPDATE`, [subject.data],
      );
      const current = currentResult.rows[0];
      if (!current) return { kind: "missing" as const };
      const nextRole = input.data.role ?? current.role;
      const nextActive = input.data.active ?? current.active;
      if (nextRole === current.role && nextActive === current.active) return { kind: "unchanged" as const, staff: current };
      if (current.active && current.role === "admin" && (!nextActive || nextRole !== "admin")) {
        const admins = await db.query<{ count: number }>(
          "SELECT count(*)::int AS count FROM catalogue_admin_staff WHERE active AND role = 'admin'",
        );
        if (admins.rows[0].count <= 1) return { kind: "last_admin" as const };
      }
      const updated = await db.query(
        `UPDATE catalogue_admin_staff SET role = $2, active = $3, updated_at = clock_timestamp()
          WHERE identity_subject = $1 RETURNING identity_subject AS subject, email, role, active`,
        [subject.data, nextRole, nextActive],
      );
      const action = !nextActive ? "staff.revoked" : current.role === nextRole ? "staff.granted" : "staff.role_changed";
      await db.query(
        `INSERT INTO catalogue_admin_staff_audit
          (identity_subject, actor_subject, action, reason, before_state, after_state)
         VALUES ($1,$2,$3,$4,$5,$6)`,
        [subject.data, actor, action, input.data.reason, current, updated.rows[0]],
      );
      return { kind: "updated" as const, staff: updated.rows[0] };
    });
    if (result.kind === "missing") return res.status(404).json({ error: { code: "STAFF_IDENTITY_NOT_FOUND" } });
    if (result.kind === "last_admin") return res.status(409).json({ error: { code: "LAST_ACTIVE_ADMIN_REQUIRED" } });
    res.json({ data: result.staff, unchanged: result.kind === "unchanged" });
  });

  return router;
}
