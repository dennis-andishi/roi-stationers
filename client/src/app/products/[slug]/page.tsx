import type { Metadata } from "next";
import { notFound } from "next/navigation";
import ProductBreadcrumbs from "../../components/products/pdp/ProductBreadcrumbs";
import ProductBuyBox from "../../components/products/pdp/ProductBuyBox";
import ProductShowcase from "../../components/products/pdp/ProductShowcase";
import ProductTabs from "../../components/products/pdp/ProductTabs";
import RelatedRail from "../../components/products/pdp/RelatedRail";
import { STORE_IDENTITY } from "../../components/navigation/nav-config";
import {
  departmentLabel,
  getRelatedProducts,
  stockLevel,
} from "../../components/products/product-catalog";
import { getCatalogue } from "../../components/products/catalogue-data";
import CatalogueUnavailable from "../../components/products/CatalogueUnavailable";
import { getStorefrontOrigin } from "../../storefront-origin";

type PageProps = {
  params: Promise<{ slug: string }>;
};

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { slug } = await params;
  const catalogue = await getCatalogue();
  if (!catalogue) return { title: "Catalogue temporarily unavailable" };
  const products = catalogue.products;
  const product = products.find((item) => item.slug === slug);

  if (!product) {
    return { title: "Product not found" };
  }

  const title = `${product.name} | ${STORE_IDENTITY.name}`;
  const origin = getStorefrontOrigin();
  const url = origin ? new URL(`/products/${product.slug}`, origin) : undefined;

  return {
    title,
    description: product.shortDescription,
    ...(url && { alternates: { canonical: url } }),
    openGraph: {
      type: "website",
      title,
      description: product.shortDescription,
      siteName: STORE_IDENTITY.name,
      locale: "en_KE",
      url,
    },
  };
}

export default async function ProductPage({ params }: PageProps) {
  const { slug } = await params;
  const catalogue = await getCatalogue();
  if (!catalogue) return <CatalogueUnavailable />;
  const products = catalogue.products;
  const product = products.find((item) => item.slug === slug);

  if (!product) notFound();

  const detail = product.detail;
  const origin = getStorefrontOrigin();

  const availability =
    stockLevel(product.stock) === "out"
      ? "https://schema.org/OutOfStock"
      : "https://schema.org/InStock";

  // Structured data, so a search result can carry the price, availability and
  // rating instead of just a blue link.
  const productSchema = {
    "@context": "https://schema.org",
    "@type": "Product",
    name: product.name,
    description: product.shortDescription,
    sku: product.sku,
    ...(origin && { url: new URL(`/products/${product.slug}`, origin).href }),
    brand: { "@type": "Brand", name: product.brand },
    category: departmentLabel(product.department),
    ...(product.reviewCount > 0 && { aggregateRating: {
      "@type": "AggregateRating",
      ratingValue: product.rating,
      reviewCount: product.reviewCount,
    } }),
    offers: {
      "@type": "Offer",
      priceCurrency: "KES",
      price: product.price,
      availability,
      seller: { "@type": "Organization", name: STORE_IDENTITY.name },
    },
  };

  const breadcrumbSchema = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: "Home", item: origin ? new URL("/", origin).href : "/" },
      {
        "@type": "ListItem",
        position: 2,
        name: departmentLabel(product.department),
        item: origin ? new URL(`/?department=${product.department}`, origin).href : `/?department=${product.department}`,
      },
      {
        "@type": "ListItem",
        position: 3,
        name: product.name,
        item: origin ? new URL(`/products/${product.slug}`, origin).href : `/products/${product.slug}`,
      },
    ],
  };

  return (
    <div className="page-bounded pdp" style={{ paddingTop: "calc(var(--nav-h) + 1.5rem)" }}>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify([productSchema, breadcrumbSchema]).replace(/</g, "\\u003c"),
        }}
      />

      <ProductBreadcrumbs product={product} />

      <div className="pdp-layout">
        <ProductShowcase product={product} />
        <ProductBuyBox product={product} warranty={detail.warranty} />
      </div>

      <ProductTabs product={product} detail={detail} />

      <RelatedRail related={getRelatedProducts(products, product)} />
    </div>
  );
}
