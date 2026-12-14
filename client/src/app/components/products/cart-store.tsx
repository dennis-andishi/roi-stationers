"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useReducer,
  useState,
} from "react";
import type { ReactNode } from "react";
import {
  type CatalogueProduct,
} from "./product-catalog";
import { useCatalogue } from "./catalogue-context";
import { MAX_QUOTE_LINE_QUANTITY, type QuoteLineRequest } from "../../checkout/checkout-contract";

const STORAGE_KEY = "roi.cart.v1";
const MAX_LINE_QUANTITY = MAX_QUOTE_LINE_QUANTITY;

/**
 * Lines store an id and a quantity, never a snapshot of the product. Prices,
 * names and stock then come from one place — the catalogue — so a price change
 * can never leave a stale copy sitting in someone's saved basket.
 */
type CartLine = QuoteLineRequest;

type CartState = { lines: CartLine[] };

type CartAction =
  | { type: "hydrate"; lines: CartLine[] }
  | { type: "add"; productId: number; quantity: number; stock: number }
  | { type: "setQuantity"; productId: number; quantity: number; stock: number }
  | { type: "remove"; productId: number }
  | { type: "clearOrderedBag"; lines: readonly CartLine[] }
  | { type: "clear" };

/** Never let a line exceed what is on the shelf, or a sane hard ceiling. */
const clampQuantity = (value: number, stock: number) =>
  Math.max(0, Math.min(Math.floor(value), Math.min(stock, MAX_LINE_QUANTITY)));

function reducer(state: CartState, action: CartAction): CartState {
  switch (action.type) {
    case "hydrate":
      return { lines: action.lines };

    case "add":
    case "setQuantity": {
      const existing = state.lines.find((l) => l.productId === action.productId);
      const target =
        action.type === "add"
          ? (existing?.quantity ?? 0) + action.quantity
          : action.quantity;
      const quantity = clampQuantity(target, action.stock);

      if (quantity === 0) {
        return {
          lines: state.lines.filter((l) => l.productId !== action.productId),
        };
      }
      if (!existing) {
        return {
          lines: [...state.lines, { productId: action.productId, quantity }],
        };
      }
      if (existing.quantity === quantity) return state;
      return {
        lines: state.lines.map((l) =>
          l.productId === action.productId ? { ...l, quantity } : l
        ),
      };
    }

    case "remove": {
      if (!state.lines.some((l) => l.productId === action.productId)) return state;
      return { lines: state.lines.filter((l) => l.productId !== action.productId) };
    }

    case "clearOrderedBag":
      return state.lines.length === action.lines.length && action.lines.every((line) =>
        state.lines.some(({ productId, quantity }) => productId === line.productId && quantity === line.quantity)
      ) ? { lines: [] } : state;

    case "clear":
      return state.lines.length === 0 ? state : { lines: [] };

    default:
      return state;
  }
}

export type CartItem = {
  product: CatalogueProduct;
  quantity: number;
  lineTotal: number;
};

type CartContextValue = {
  requestedLines: readonly CartLine[];
  items: CartItem[];
  /** Total units, which is what the header badge counts. */
  count: number;
  subtotal: number;
  /** False until localStorage has been read, so the UI can hold its nerve. */
  isHydrated: boolean;
  quantityOf: (productId: number) => number;
  addItem: (product: CatalogueProduct, quantity?: number) => void;
  setQuantity: (product: CatalogueProduct, quantity: number) => void;
  removeItem: (productId: number) => void;
  clear: () => void;
  clearOrderedBag: (lines: readonly CartLine[]) => void;
  /** Drawer visibility lives here so any page can open the bag, not just the
      header that happens to render it. */
  isDrawerOpen: boolean;
  openDrawer: () => void;
  closeDrawer: () => void;
};

const CartContext = createContext<CartContextValue | null>(null);

function readStoredLines(): CartLine[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];

    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];

    // Stored data is untrusted: it may come from an older schema, or name a
    // product that has since left the catalogue.
    return parsed.flatMap((entry): CartLine[] => {
      if (typeof entry !== "object" || entry === null) return [];
      const { productId, quantity } = entry as Partial<CartLine>;
      if (typeof productId !== "number" || typeof quantity !== "number") return [];

      if (!Number.isSafeInteger(productId) || productId <= 0 || !Number.isFinite(quantity)) return [];
      const safeQuantity = clampQuantity(quantity, MAX_LINE_QUANTITY);
      return safeQuantity > 0 ? [{ productId, quantity: safeQuantity }] : [];
    });
  } catch {
    // Private mode, blocked site data, corrupt JSON — an empty basket is fine.
    return [];
  }
}

export function CartProvider({ children }: { children: ReactNode }) {
  const products = useCatalogue();
  const [state, dispatch] = useReducer(reducer, { lines: [] });
  const [isHydrated, setIsHydrated] = useState(false);
  const [isDrawerOpen, setIsDrawerOpen] = useState(false);

  // The server has no basket, so restoring happens after mount. Rendering an
  // empty cart first and filling it in is deliberate: it keeps the server and
  // client markup identical instead of guessing at hydration time.
  useEffect(() => {
    const lines = readStoredLines();
    if (lines.length > 0) dispatch({ type: "hydrate", lines });
    setIsHydrated(true);
  }, []);

  useEffect(() => {
    if (!isHydrated) return;
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state.lines));
    } catch {
      // Storage is a convenience here, never a requirement.
    }
  }, [state.lines, isHydrated]);

  const addItem = useCallback((product: CatalogueProduct, quantity = 1) => {
    dispatch({ type: "add", productId: product.id, quantity, stock: product.stock });
  }, []);

  const setQuantity = useCallback((product: CatalogueProduct, quantity: number) => {
    dispatch({
      type: "setQuantity",
      productId: product.id,
      quantity,
      stock: product.stock,
    });
  }, []);

  const removeItem = useCallback((productId: number) => {
    dispatch({ type: "remove", productId });
  }, []);

  const clear = useCallback(() => dispatch({ type: "clear" }), []);
  const clearOrderedBag = useCallback((lines: readonly CartLine[]) => dispatch({ type: "clearOrderedBag", lines }), []);
  const openDrawer = useCallback(() => setIsDrawerOpen(true), []);
  const closeDrawer = useCallback(() => setIsDrawerOpen(false), []);

  const value = useMemo<CartContextValue>(() => {
    const items = state.lines.flatMap((line): CartItem[] => {
      const product = products?.find((p) => p.id === line.productId);
      if (!product) return [];
      const quantity = clampQuantity(line.quantity, product.stock);
      if (quantity === 0) return [];
      return [
        {
          product,
          quantity,
          lineTotal: (product.priceMinor * quantity) / 100,
        },
      ];
    });

    const subtotal = items.reduce((total, item) => total + item.product.priceMinor * item.quantity, 0) / 100;

    return {
      requestedLines: state.lines,
      items,
      count: items.reduce((total, item) => total + item.quantity, 0),
      subtotal,
      isHydrated,
      quantityOf: (productId: number) =>
        items.find((item) => item.product.id === productId)?.quantity ?? 0,
      addItem,
      setQuantity,
      removeItem,
      clear,
      clearOrderedBag,
      isDrawerOpen,
      openDrawer,
      closeDrawer,
    };
  }, [
    state.lines,
    products,
    isHydrated,
    addItem,
    setQuantity,
    removeItem,
    clear,
    clearOrderedBag,
    isDrawerOpen,
    openDrawer,
    closeDrawer,
  ]);

  return <CartContext.Provider value={value}>{children}</CartContext.Provider>;
}

export function useCart(): CartContextValue {
  const context = useContext(CartContext);
  if (!context) {
    throw new Error("useCart must be used inside <CartProvider>");
  }
  return context;
}
