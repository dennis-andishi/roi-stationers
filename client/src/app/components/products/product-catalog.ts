import { IconLayoutGrid } from "../icons";
import { NAVIGATION_CATEGORIES } from "../navigation/nav-config";
import type { DepartmentId, NavIcon } from "../navigation/nav-config";
import type { CatalogueRecord } from "./catalogue-contract";

/**
 * Departments are the same five the header navigates. Before this, the nav used
 * `office-paper`/`computers-tech`/… while the product list used
 * `office`/`computers`/`accessories`, so a header department could never filter
 * the grid and the category ribbon's counts were hand-maintained fiction.
 */
export type DepartmentSlug = DepartmentId;

/** The line marks a product can be drawn with. */
export type ProductGlyph =
  | "printer"
  | "scanner"
  | "package"
  | "laptop"
  | "keyboard"
  | "notebook"
  | "paperclip"
  | "pencil"
  | "highlight"
  | "grid"
  | "calculator";

export type ProductSpec = {
  label: string;
  value: string;
};

export type CatalogueProduct = {
  id: number;
  slug: string;
  name: string;
  brand: string;
  sku: string;
  department: DepartmentSlug;
  shortDescription: string;
  price: number;
  priceMinor: number;
  /** Was-price. Only set when there is a genuine reduction to show. */
  compareAtPrice?: number;
  /** Per-unit breakdown for anything sold in bulk, e.g. paper by the ream. */
  unitPrice?: { amount: number; unit: string };
  /** Three at-a-glance specs. The card is a datasheet, not a poster. */
  specs: [ProductSpec, ProductSpec, ProductSpec];
  rating: number;
  reviewCount: number;
  /** Units on hand; drives the stock pill and the low-stock nudge. */
  stock: number;
  badges: string[];
  /**
   * Key for the line-art mark on the specimen plate, resolved to a component
   * by ProductMedia. It is a string, not the component itself: a product
   * object crosses the server → client boundary on the detail page, and React
   * cannot serialise a function.
   */
  glyph: ProductGlyph;
  accent: "graphite" | "brass" | "sage" | "clay";
  detail: CatalogueRecord["detail"];
};

/* ── Formatting ──────────────────────────────────────────────────────────── */

const kshPrice = new Intl.NumberFormat("en-KE", { maximumFractionDigits: 2 });
const kshFine = new Intl.NumberFormat("en-KE", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export const formatKsh = (amount: number) => `KSh ${kshPrice.format(amount)}`;

/** Unit prices need decimals — "KSh 2 / sheet" would be a rounded lie. */
export const formatUnitPrice = ({
  amount,
  unit,
}: NonNullable<CatalogueProduct["unitPrice"]>) =>
  `KSh ${amount < 10 ? kshFine.format(amount) : kshPrice.format(amount)} / ${unit}`;

export const discountPercent = (product: CatalogueProduct) =>
  product.compareAtPrice
    ? Math.round(
        ((product.compareAtPrice - product.price) / product.compareAtPrice) * 100
      )
    : 0;

/* ── Stock ───────────────────────────────────────────────────────────────── */

export type StockLevel = "out" | "low" | "in";

export const LOW_STOCK_AT = 5;

export const stockLevel = (stock: number): StockLevel =>
  stock <= 0 ? "out" : stock <= LOW_STOCK_AT ? "low" : "in";

export const stockLabel = (stock: number) => {
  switch (stockLevel(stock)) {
    case "out":
      return "Out of stock";
    case "low":
      return `Only ${stock} left`;
    default:
      return "In stock";
  }
};

/* ── Departments (derived, never hand-counted) ───────────────────────────── */

export type DepartmentFacet = {
  id: DepartmentSlug | "all";
  label: string;
  shortLabel: string;
  description: string;
  count: number;
  icon: NavIcon;
};

export function departmentFacets(products: CatalogueProduct[]): DepartmentFacet[] {
  return [
  {
    id: "all",
    label: "All departments",
    shortLabel: "All",
    description: "Everything in the Nairobi catalogue",
    count: products.length,
    icon: IconLayoutGrid,
  },
  ...NAVIGATION_CATEGORIES.map((category) => ({
    id: category.id,
    label: category.label,
    shortLabel: category.shortLabel,
    description: category.featuredDesc,
    count: products.filter((product) => product.department === category.id).length,
    icon: category.icon,
  })),
  ];
}

export const departmentLabel = (id: DepartmentSlug | "all") =>
  NAVIGATION_CATEGORIES.find((category) => category.id === id)?.label ?? "All departments";

/* ── Sorting ─────────────────────────────────────────────────────────────── */

export const SORT_OPTIONS = [
  { id: "featured", label: "Featured" },
  { id: "price-asc", label: "Price: low to high" },
  { id: "price-desc", label: "Price: high to low" },
  { id: "rating", label: "Best rated" },
  { id: "name", label: "Name: A–Z" },
] as const;

export type SortId = (typeof SORT_OPTIONS)[number]["id"];

/** Featured order is the curated catalogue order, so it needs no comparator. */
export function sortProducts(
  products: CatalogueProduct[],
  sort: SortId
): CatalogueProduct[] {
  if (sort === "featured") return products;

  const sorted = [...products];
  switch (sort) {
    case "price-asc":
      return sorted.sort((a, b) => a.price - b.price);
    case "price-desc":
      return sorted.sort((a, b) => b.price - a.price);
    case "rating":
      return sorted.sort(
        (a, b) => b.rating - a.rating || b.reviewCount - a.reviewCount
      );
    case "name":
      return sorted.sort((a, b) => a.name.localeCompare(b.name));
    default:
      return sorted;
  }
}

/* ── Lookups ─────────────────────────────────────────────────────────────── */

/**
 * Same department first, then the rest of the catalogue, so a thin department
 * still fills the related rail instead of rendering one lonely card.
 */
export function getRelatedProducts(
  products: CatalogueProduct[],
  product: CatalogueProduct,
  limit = 4
): CatalogueProduct[] {
  const others = products.filter((candidate) => candidate.id !== product.id);
  const sameDepartment = others.filter(
    (candidate) => candidate.department === product.department
  );
  const rest = others.filter(
    (candidate) => candidate.department !== product.department
  );
  return [...sameDepartment, ...rest].slice(0, limit);
}
