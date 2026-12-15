import type { MetadataRoute } from "next";
import { getStorefrontOrigin } from "./storefront-origin";

export const dynamic = "force-dynamic";

export default function robots(): MetadataRoute.Robots {
  const origin = getStorefrontOrigin();
  return {
    rules: {
      userAgent: "*",
      allow: "/",
      disallow: ["/checkout", "/support/orders", "/wishlist"],
    },
    ...(origin ? { sitemap: new URL("/sitemap.xml", origin).href } : {}),
  };
}
