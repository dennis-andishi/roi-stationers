"use client";

import Link from "next/link";
import ProductCard from "../components/products/ProductCard";
import CatalogueUnavailable from "../components/products/CatalogueUnavailable";
import { useCatalogue } from "../components/products/catalogue-context";
import { useWishlist } from "../components/products/wishlist-store";

export default function WishlistPage() {
  const catalogue = useCatalogue();
  const { has, isHydrated } = useWishlist();
  if (!catalogue) return <CatalogueUnavailable />;
  const products = catalogue.filter((product) => has(product.id));

  return (
    <section className="page-bounded pb-16 pt-[calc(var(--nav-h)+2rem)]" aria-labelledby="wishlist-heading">
      <h1 id="wishlist-heading" className="section-title mb-6">Saved items</h1>
      {!isHydrated ? (
        <p role="status">Loading saved items…</p>
      ) : products.length ? (
        <div className="product-grid">
          {products.map((product) => <ProductCard key={product.id} product={product} />)}
        </div>
      ) : (
        <p>
          Your wishlist is empty. <Link className="underline" href="/#catalogue">Browse the catalogue</Link>
        </p>
      )}
    </section>
  );
}
