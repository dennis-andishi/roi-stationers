"use client";

import { createContext, useContext, type ReactNode } from "react";
import type { CatalogueProduct } from "./product-catalog";

const CatalogueContext = createContext<CatalogueProduct[] | null>(null);

export function CatalogueProvider({ products, children }: {
  products: CatalogueProduct[] | null;
  children: ReactNode;
}) {
  return <CatalogueContext.Provider value={products}>{children}</CatalogueContext.Provider>;
}

export const useCatalogue = () => useContext(CatalogueContext);
export const EMPTY_CATALOGUE: CatalogueProduct[] = [];
