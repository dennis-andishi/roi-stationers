import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Keep `next dev` state separate so running a production build cannot replace
  // its manifests while the storefront is serving requests.
  distDir: process.env.NODE_ENV === "development" ? ".next-dev" : ".next",
};

export default nextConfig;
