import { createNeonAuth } from "@neon/auth/next/server";
import { loadEnvConfig } from "@next/env";
import { resolve } from "node:path";

// Load the shared root .env.local in the Next server worker as well as in the
// config process; secrets stay server-only and are never in Next's env bundle.
loadEnvConfig(resolve(process.cwd(), "../../.."));

export function getNeonAuth() {
  const baseUrl = process.env.NEON_AUTH_BASE_URL;
  const secret = process.env.NEON_AUTH_COOKIE_SECRET;
  if (!baseUrl || !secret || secret.length < 32) {
    throw new Error("Neon Auth requires NEON_AUTH_BASE_URL and a 32-character NEON_AUTH_COOKIE_SECRET.");
  }
  return createNeonAuth({ baseUrl, cookies: { secret } });
}
