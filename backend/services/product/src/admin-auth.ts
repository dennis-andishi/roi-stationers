import type { RequestHandler } from "express";
import type { Pool } from "pg";
import { createRemoteJWKSet, jwtVerify } from "jose";

type StaffRole = "admin" | "merchandiser" | "stock_manager" | "order_operator" | "finance_operator";
type StaffIdentity = { subject: string; email: string; role: StaffRole };

const jwksByUrl = new Map<string, ReturnType<typeof createRemoteJWKSet>>();

function getJwks(url: string) {
  let jwks = jwksByUrl.get(url);
  if (!jwks) {
    jwks = createRemoteJWKSet(new URL(url));
    jwksByUrl.set(url, jwks);
  }
  return jwks;
}

export function requireStaffIdentity(pool: Pool | undefined): RequestHandler {
  return async (req, res, next) => {
    if (process.env.ADMIN_AUTH_REQUIRED !== "true") {
      next();
      return;
    }
    if (!pool) {
      res.status(503).json({ error: { code: "STAFF_ACCESS_UNAVAILABLE" } });
      return;
    }

    const authorization = req.get("authorization");
    const token = authorization?.match(/^Bearer\s+([^\s]+)$/i)?.[1];
    const jwksUrl = process.env.NEON_AUTH_JWKS_URL;
    const issuer = process.env.NEON_AUTH_BASE_URL;
    if (!token) {
      res.status(401).json({ error: { code: "STAFF_SESSION_REQUIRED" } });
      return;
    }
    if (!jwksUrl || !issuer) {
      res.status(503).json({ error: { code: "STAFF_AUTH_NOT_CONFIGURED" } });
      return;
    }

    let subject: string;
    try {
      const { payload } = await jwtVerify(token, getJwks(jwksUrl), { issuer });
      if (typeof payload.sub !== "string" || !payload.sub.trim()) throw new Error("Missing subject");
      subject = payload.sub;
    } catch {
      res.status(401).json({ error: { code: "INVALID_STAFF_SESSION" } });
      return;
    }

    try {
      const { rows } = await pool.query<StaffIdentity>(
        `SELECT identity_subject AS subject, email, role
           FROM catalogue_admin_staff
          WHERE identity_subject = $1 AND active = true`,
        [subject],
      );
      const staff = rows[0];
      if (!staff) {
        res.status(403).json({ error: { code: "STAFF_ACCESS_NOT_PROVISIONED" } });
        return;
      }
      res.locals.staffIdentity = { ...staff, subject } satisfies StaffIdentity;
      next();
    } catch (error) {
      next(error);
    }
  };
}

export function requireStaffRoles(...allowedRoles: StaffRole[]): RequestHandler {
  return (_req, res, next) => {
    if (process.env.ADMIN_AUTH_REQUIRED !== "true") {
      next();
      return;
    }
    const staff = res.locals.staffIdentity as StaffIdentity | undefined;
    if (!staff) {
      res.status(401).json({ error: { code: "STAFF_SESSION_REQUIRED" } });
      return;
    }
    if (staff.role !== "admin" && !allowedRoles.includes(staff.role)) {
      res.status(403).json({ error: { code: "STAFF_ROLE_FORBIDDEN" } });
      return;
    }
    next();
  };
}

export function staffActor(res: Parameters<RequestHandler>[1]) {
  const staff = res.locals.staffIdentity as StaffIdentity | undefined;
  return staff?.subject ?? "local-development-operator";
}
