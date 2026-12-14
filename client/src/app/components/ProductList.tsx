"use client";

import { useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import gsap from "gsap";
import { useGSAP } from "@gsap/react";
import Categories from "./Categories";
import { IconPackage } from "./icons";
import { DUR, EASE, useReducedMotion } from "./navigation/nav-motion";
import ProductCard from "./products/ProductCard";
import ProductRow from "./products/ProductRow";
import ProductToolbar, { type ViewMode } from "./products/ProductToolbar";
import { EMPTY_CATALOGUE, useCatalogue } from "./products/catalogue-context";
import CatalogueUnavailable from "./products/CatalogueUnavailable";
import { NAVIGATION_CATEGORIES } from "./navigation/nav-config";
import {
  departmentLabel,
  sortProducts,
  type DepartmentSlug,
  type SortId,
} from "./products/product-catalog";

/** Only accept a department the catalogue actually has. */
function parseDepartment(value: string | null): DepartmentSlug | "all" {
  return NAVIGATION_CATEGORIES.find(({ id }) => id === value)?.id ?? "all";
}

/**
 * Owns the browse state for the homepage catalogue: department, sort order and
 * layout. The search palette, basket and category ribbon use the same snapshot.
 */
const ProductList = () => {
  const catalogue = useCatalogue();
  const products = catalogue ?? EMPTY_CATALOGUE;
  const router = useRouter();
  const searchParams = useSearchParams();
  const department = parseDepartment(searchParams.get("department"));
  const setDepartment = (id: DepartmentSlug | "all") => {
    const query = new URLSearchParams(searchParams.toString());
    if (id === "all") query.delete("department");
    else query.set("department", id);
    router.replace(query.size ? `/?${query.toString()}` : "/", { scroll: false });
  };
  const [sort, setSort] = useState<SortId>("featured");
  const [view, setView] = useState<ViewMode>("grid");

  const resultsRef = useRef<HTMLDivElement>(null);
  const reduced = useReducedMotion();

  const visibleProducts = useMemo(() => {
    const filtered =
      department === "all"
        ? products
        : products.filter((product) => product.department === department);
    return sortProducts(filtered, sort);
  }, [products, department, sort]);

  // Results rise in whenever the set changes. `fromTo` writes the from-state in
  // a layout effect, so there is no flash — and if the script never runs, the
  // cards are simply visible.
  useGSAP(
    () => {
      const container = resultsRef.current;
      if (!container) return;

      const items = container.querySelectorAll("[data-product-item]");
      if (items.length === 0) return;

      if (reduced) {
        gsap.set(items, { autoAlpha: 1, y: 0 });
        return;
      }

      gsap.fromTo(
        items,
        { autoAlpha: 0, y: 20 },
        {
          autoAlpha: 1,
          y: 0,
          duration: DUR.slow,
          ease: EASE.out,
          stagger: 0.04,
          overwrite: "auto",
        }
      );
    },
    { dependencies: [visibleProducts, view, reduced] }
  );

  if (!catalogue) return <CatalogueUnavailable />;

  return (
    <div className="w-full">
      <Categories activeId={department} onSelect={setDepartment} />

      <section aria-labelledby="catalogue-heading" className="scroll-mt-32" id="catalogue">
        {/* Mirrored against the ribbon above it, so the two headers alternate
            rather than stacking the same shape twice. */}
        <div className="section-header" data-align="end">
          <div className="section-title-block">
            <p className="section-eyebrow">
              <span className="section-eyebrow-rule" aria-hidden="true" />
              Catalogue
            </p>
            <h2 id="catalogue-heading" className="section-title">
              {department === "all"
                ? "Everything in stock"
                : departmentLabel(department)}
            </h2>
          </div>
          <p className="section-lede">
            Prices are in Kenyan shillings. See delivery and collection options at checkout.
          </p>
        </div>

        <ProductToolbar
          resultCount={visibleProducts.length}
          totalCount={products.length}
          department={department}
          onClearDepartment={() => setDepartment("all")}
          sort={sort}
          onSortChange={setSort}
          view={view}
          onViewChange={setView}
        />

        {visibleProducts.length === 0 ? (
          <div className="product-empty">
            <span className="product-empty-mark">
              <IconPackage className="size-7" stroke={1.3} aria-hidden="true" />
            </span>
            <p className="font-title text-lg text-neutral-900">
              Nothing in this department yet
            </p>
            <p className="mx-auto mt-1 max-w-sm font-sans text-sm leading-relaxed text-neutral-500">
              We are still building this shelf. Browse the full catalogue in the
              meantime.
            </p>
            <button
              type="button"
              onClick={() => setDepartment("all")}
              className="mega-cta mt-5 inline-flex px-5"
            >
              Show all departments
            </button>
          </div>
        ) : (
          <div
            ref={resultsRef}
            className={view === "grid" ? "product-grid" : "product-list"}
          >
            {visibleProducts.map((product) =>
              view === "grid" ? (
                <div key={product.id} data-product-item>
                  <ProductCard product={product} />
                </div>
              ) : (
                <div key={product.id} data-product-item>
                  <ProductRow product={product} />
                </div>
              )
            )}
          </div>
        )}
      </section>
    </div>
  );
};

export default ProductList;
