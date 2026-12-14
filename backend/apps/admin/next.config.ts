import type { NextConfig } from "next";
import { loadEnvConfig } from "@next/env";
import { resolve } from "node:path";

// The shared Neon environment lives at the repository root so the product API
// and admin Next app read the same branch-scoped settings.
loadEnvConfig(resolve(process.cwd(), "../../.."));

const nextConfig: NextConfig = {
  env: {
    NEXT_PUBLIC_ADMIN_AUTH_REQUIRED: process.env.ADMIN_AUTH_REQUIRED === "true" ? "true" : "false",
  },
};

export default nextConfig;
