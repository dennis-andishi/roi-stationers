import type { MetadataRoute } from "next";
import { getCatalogue } from "./components/products/catalogue-data";
import { getStorefrontOrigin } from "./storefront-origin";

export const dynamic = "force-dynamic";

/** Publish only URLs that have a configured public origin and are present in
 * the API's current, publishable catalogue snapshot. */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const origin = getStorefrontOrigin();
  if (!origin) return [];

  const catalogue = await getCatalogue();
  if (!catalogue) return [];

  return [
    { url: new URL("/", origin).href },
    ...catalogue.products.map((product) => ({
      url: new URL(`/products/${encodeURIComponent(product.slug)}`, origin).href,
    })),
  ];
}
