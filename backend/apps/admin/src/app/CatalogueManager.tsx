"use client";

import { useMemo, useState, type FormEvent } from "react";
import { authClient } from "@/lib/auth/client";

export type AdminProduct = {
  id: number;
  slug: string;
  sku: string;
  name: string;
  brand: string;
  department: string;
  shortDescription: string;
  priceMinor: number;
  version: number;
  approved: boolean;
  onHand: number;
  reserved: number;
  available: number;
  stockVersion: number;
};

export type AdminAuditEntry = {
  id: number;
  actor: string;
  action: string;
  productId: number;
  sku: string;
  reason: string;
  createdAt: string;
};

export type StaffRole = "admin" | "merchandiser" | "stock_manager" | "order_operator" | "finance_operator";
type Props = { initialProducts: AdminProduct[] | null; initialAudit: AdminAuditEntry[]; role?: StaffRole };
type ActionMode = "edit" | "stock";

const apiOrigin = process.env.NEXT_PUBLIC_PRODUCT_API_URL ?? "http://127.0.0.1:4000";

async function authHeaders(): Promise<Record<string, string>> {
  if (process.env.NEXT_PUBLIC_ADMIN_AUTH_REQUIRED !== "true") return {};
  const { data, error } = await authClient.token();
  if (error || !data?.token) throw new Error("Your staff session has expired. Sign in again.");
  return { Authorization: `Bearer ${data.token}` };
}

async function readResponse<T>(response: Response): Promise<T> {
  const body = await response.json().catch(() => null) as {
    error?: { message?: string; code?: string };
  } | null;
  if (!response.ok) {
    const error = body?.error;
    throw new Error(error?.message ?? error?.code ?? `Request failed (${response.status})`);
  }
  return body as T;
}

export default function CatalogueManager({ initialProducts, initialAudit, role }: Props) {
  const [products, setProducts] = useState(initialProducts);
  const [audit, setAudit] = useState(initialAudit);
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<{ id: number; mode: ActionMode } | null>(null);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [manifest, setManifest] = useState<File | null>(null);

  const visibleProducts = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!products || !query) return products ?? [];
    return products.filter((product) =>
      [product.name, product.brand, product.sku, product.department].some((value) =>
        value.toLowerCase().includes(query),
      ),
    );
  }, [products, search]);

  function setResult(message: string) {
    setNotice(message);
    setError("");
  }

  function setFailure(reason: unknown) {
    setError(reason instanceof Error ? reason.message : "The operation could not be completed.");
    setNotice("");
  }

  async function refreshAudit() {
    try {
      const response = await fetch(`${apiOrigin}/v1/admin/audit?limit=20`, {
        headers: await authHeaders(),
        cache: "no-store",
      });
      const result = await readResponse<{ data: AdminAuditEntry[] }>(response);
      if (Array.isArray(result.data)) setAudit(result.data);
    } catch {
      // The operation result remains authoritative; the next page refresh retries the history read.
    }
  }

  async function editProduct(event: FormEvent<HTMLFormElement>, product: AdminProduct) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const price = Number(form.get("price"));
    const reason = String(form.get("reason") ?? "").trim();
    if (!Number.isFinite(price) || price <= 0 || !reason) {
      setFailure(new Error("Enter a valid KSh price and a reason for the change."));
      return;
    }
    setBusy(true);
    setNotice("");
    setError("");
    try {
      const response = await fetch(`${apiOrigin}/v1/admin/products/${product.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", ...await authHeaders() },
        body: JSON.stringify({
          name: String(form.get("name") ?? "").trim(),
          priceMinor: Math.round(price * 100),
          shortDescription: String(form.get("description") ?? "").trim(),
          expectedVersion: product.version,
          reason,
        }),
      });
      const result = await readResponse<{ data: Partial<AdminProduct> }>(response);
      setProducts((current) => current?.map((item) => item.id === product.id
        ? { ...item, ...result.data }
        : item) ?? null);
      setSelected(null);
      setResult(`${product.sku} updated. The change is recorded in the audit history.`);
      void refreshAudit();
    } catch (reason) {
      setFailure(reason);
    } finally {
      setBusy(false);
    }
  }

  async function adjustStock(event: FormEvent<HTMLFormElement>, product: AdminProduct) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const delta = Number(form.get("delta"));
    const reason = String(form.get("reason") ?? "").trim();
    if (!Number.isInteger(delta) || delta === 0 || !reason) {
      setFailure(new Error("Enter a non-zero whole-unit adjustment and a reason."));
      return;
    }
    setBusy(true);
    setNotice("");
    setError("");
    try {
      const response = await fetch(`${apiOrigin}/v1/admin/stock-adjustments`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...await authHeaders() },
        body: JSON.stringify({
          productId: product.id,
          delta,
          expectedVersion: product.stockVersion,
          reason,
        }),
      });
      const result = await readResponse<{ data: { onHand: number; reserved: number; available: number; version: number } }>(response);
      setProducts((current) => current?.map((item) => item.id === product.id
        ? {
            ...item,
            onHand: result.data.onHand,
            reserved: result.data.reserved,
            available: result.data.available,
            stockVersion: result.data.version,
          }
        : item) ?? null);
      setSelected(null);
      setResult(`${product.sku} stock adjustment saved. ${result.data.available} units are available.`);
      void refreshAudit();
    } catch (reason) {
      setFailure(reason);
    } finally {
      setBusy(false);
    }
  }

  async function importCatalogue(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!manifest) {
      setFailure(new Error("Choose a JSON approval manifest first."));
      return;
    }
    setBusy(true);
    setNotice("");
    setError("");
    try {
      const payload = JSON.parse(await manifest.text());
      const response = await fetch(`${apiOrigin}/v1/admin/catalogue/import-approved`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...await authHeaders() },
        body: JSON.stringify(payload),
      });
      const result = await readResponse<{ data: { imported: number } }>(response);
      setManifest(null);
      setResult(`${result.data.imported} approved product record(s) imported. Refreshing catalogue…`);
      window.location.reload();
    } catch (reason) {
      setFailure(reason);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      {notice && <p className="action-message" role="status">{notice}</p>}
      {error && <p className="action-message is-error" role="alert">{error}</p>}

      {!products ? (
        <div className="empty-state" role="status">
          <strong>Catalogue service unavailable</strong>
          <p>Check that the product API is running on port 4000, then refresh this page.</p>
        </div>
      ) : products.length === 0 ? (
        <div className="empty-state" role="status">
          <strong>No products are available to manage</strong>
          <p>Import an approved catalogue manifest below when product evidence is ready.</p>
        </div>
      ) : (
        <>
          <div className="table-tools" id="stock">
            <label className="search-field">
              <span className="sr-only">Search products</span>
              <span aria-hidden="true">⌕</span>
              <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search name, brand or SKU" />
            </label>
            <span className="record-count">{visibleProducts.length} of {products.length} products</span>
          </div>
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th scope="col">Product</th>
                  <th scope="col">Department</th>
                  <th scope="col">Price</th>
                  <th scope="col">Available</th>
                  <th scope="col">SKU</th>
                  <th scope="col"><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                {visibleProducts.map((product) => (
                  <FragmentRows
                    key={product.id}
                    product={product}
                    role={role}
                    selected={selected}
                    setSelected={setSelected}
                    busy={busy}
                    onEdit={editProduct}
                    onAdjust={adjustStock}
                  />
                ))}
                {visibleProducts.length === 0 && (
                  <tr><td colSpan={6} className="no-results">No products match “{search}”.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </>
      )}

      <div className="operations-bottom">
        {(!role || role === "admin" || role === "merchandiser") && <form className="import-panel" id="approvals" onSubmit={importCatalogue}>
          <div>
            <p className="eyebrow">ADD MERCHANT PRODUCTS</p>
            <h3>Import an approved catalogue</h3>
            <p>Use the evidence-backed JSON manifest to add new products. Imported items need a named approver, supplier, price, stock, specification, media-rights and warranty references.</p>
          </div>
          <div className="import-controls">
            <input type="file" accept="application/json,.json" aria-label="Approved catalogue JSON manifest" onChange={(event) => setManifest(event.target.files?.[0] ?? null)} />
            <button className="button-primary" type="submit" disabled={busy || !manifest}>{busy ? "Working…" : "Import manifest"}</button>
          </div>
        </form>}

        <section className="audit-panel" id="audit" aria-labelledby="audit-title">
          <div className="panel-heading">
            <div><h2 id="audit-title">Recent changes</h2><p>Product edits and inventory adjustments with reason.</p></div>
            <span className="record-count">{audit.length} events</span>
          </div>
          {audit.length ? (
            <div className="audit-list">
              {audit.map((entry) => (
                <article className="audit-entry" key={entry.id}>
                  <span className={entry.action === "stock.adjusted" ? "audit-icon is-stock" : "audit-icon"} aria-hidden="true">{entry.action === "stock.adjusted" ? "±" : "↗"}</span>
                  <div><strong>{entry.sku} · {entry.action === "stock.adjusted" ? "Stock adjusted" : entry.action === "catalogue.imported" ? "Catalogue imported" : "Product updated"}</strong><p>{entry.reason}</p></div>
                  <time dateTime={entry.createdAt}>{new Date(entry.createdAt).toLocaleString("en-KE", { dateStyle: "medium", timeStyle: "short" })}</time>
                </article>
              ))}
            </div>
          ) : <p className="audit-empty">No product or stock changes recorded yet.</p>}
        </section>
      </div>
    </>
  );
}

function FragmentRows({
  product,
  role,
  selected,
  setSelected,
  busy,
  onEdit,
  onAdjust,
}: {
  product: AdminProduct;
  role?: StaffRole;
  selected: { id: number; mode: ActionMode } | null;
  setSelected: (value: { id: number; mode: ActionMode } | null) => void;
  busy: boolean;
  onEdit: (event: FormEvent<HTMLFormElement>, product: AdminProduct) => Promise<void>;
  onAdjust: (event: FormEvent<HTMLFormElement>, product: AdminProduct) => Promise<void>;
}) {
  const mode = selected?.id === product.id ? selected.mode : null;
  const canEdit = !role || role === "admin" || role === "merchandiser";
  const canAdjustStock = !role || role === "admin" || role === "stock_manager";
  return (
    <>
      <tr>
        <td>
          <div className="product-cell">
            <span className={`product-swatch swatch-${product.id % 4}`} aria-hidden="true" />
            <span><strong>{product.name}</strong><small>{product.brand}</small></span>
          </div>
        </td>
        <td>{product.department.replaceAll("-", " ")}</td>
        <td className="price-cell">{new Intl.NumberFormat("en-KE", { style: "currency", currency: "KES", maximumFractionDigits: 2 }).format(product.priceMinor / 100)}</td>
        <td>
          <span className={product.available <= 5 ? "stock-pill is-low" : "stock-pill"}>{product.available} units</span>
          {product.reserved > 0 && <small className="reserved-note">{product.reserved} reserved</small>}
        </td>
        <td><code>{product.sku}</code></td>
        <td className="row-actions">
          {canEdit && <button type="button" className="text-button" onClick={() => setSelected(mode === "edit" ? null : { id: product.id, mode: "edit" })} aria-expanded={mode === "edit"}>Edit</button>}
          {canAdjustStock && <button type="button" className="text-button" onClick={() => setSelected(mode === "stock" ? null : { id: product.id, mode: "stock" })} aria-expanded={mode === "stock"}>Stock</button>}
        </td>
      </tr>
      {mode && (
        <tr className="editor-row">
          <td colSpan={6}>
            {mode === "edit" ? (
              product.approved ? (
                <p className="edit-locked">Approved catalogue records must be changed through a reviewed import.</p>
              ) : (
                <form className="inline-editor" onSubmit={(event) => onEdit(event, product)}>
                  <label>Product name<input name="name" required maxLength={180} defaultValue={product.name} /></label>
                  <label>Price (KSh)<input name="price" type="number" min="0.01" step="0.01" required defaultValue={(product.priceMinor / 100).toFixed(2)} /></label>
                  <label className="wide-field">Short description<input name="description" required maxLength={600} defaultValue={product.shortDescription} /></label>
                  <label className="wide-field">Reason for change<input name="reason" required minLength={4} maxLength={300} placeholder="For example, correct seeded price" /></label>
                  <div className="form-actions"><button className="button-primary" disabled={busy}>{busy ? "Saving…" : "Save product"}</button></div>
                </form>
              )
            ) : (
              <form className="inline-editor stock-editor" onSubmit={(event) => onAdjust(event, product)}>
                <div className="stock-context"><strong>{product.sku}</strong><span>{product.onHand} on hand · {product.reserved} reserved · {product.available} available</span></div>
                <label>Unit adjustment<input name="delta" type="number" step="1" required placeholder="+5 or −2" /></label>
                <label className="wide-field">Reason for adjustment<input name="reason" required minLength={4} maxLength={300} placeholder="Count correction, receipt or damage" /></label>
                <div className="form-actions"><button className="button-primary" disabled={busy}>{busy ? "Saving…" : "Record adjustment"}</button></div>
              </form>
            )}
          </td>
        </tr>
      )}
    </>
  );
}
