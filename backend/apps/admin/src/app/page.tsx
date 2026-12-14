import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import SignOutButton from "./SignOutButton";
import { getNeonAuth } from "@/lib/auth/server";
import CatalogueManager, { type AdminAuditEntry, type AdminProduct, type StaffRole } from "./CatalogueManager";
import OrdersManager, { type AdminOrderSummary } from "./OrdersManager";
import StaffAccessManager, { type AdminStaffEntry } from "./StaffAccessManager";
import "./dashboard.css";

const storefrontUrl = process.env.STOREFRONT_URL ?? "http://localhost:3001";

async function loadCatalogue(token?: string) {
  try {
    const origin = process.env.PRODUCT_API_URL ?? "http://127.0.0.1:4000";
    const response = await fetch(new URL("/v1/admin/catalogue", origin), {
      headers: {
        Origin: "http://localhost:3000",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      cache: "no-store",
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) return null;
    const result = await response.json() as { data?: AdminProduct[] };
    return Array.isArray(result.data) ? result.data : null;
  } catch {
    return null;
  }
}

async function loadAudit(token?: string): Promise<AdminAuditEntry[]> {
  try {
    const origin = process.env.PRODUCT_API_URL ?? "http://127.0.0.1:4000";
    const response = await fetch(new URL("/v1/admin/audit?limit=20", origin), {
      headers: {
        Origin: "http://localhost:3000",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      cache: "no-store",
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) return [];
    const result = await response.json() as { data?: AdminAuditEntry[] };
    return Array.isArray(result.data) ? result.data : [];
  } catch {
    return [];
  }
}

async function loadOrders(token?: string): Promise<AdminOrderSummary[] | null> {
  try {
    const origin = process.env.PRODUCT_API_URL ?? "http://127.0.0.1:4000";
    const response = await fetch(new URL("/v1/admin/orders?limit=50", origin), {
      headers: { Origin: "http://localhost:3000", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      cache: "no-store",
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) return null;
    const result = await response.json() as { data?: AdminOrderSummary[] };
    return Array.isArray(result.data) ? result.data : null;
  } catch {
    return null;
  }
}

async function loadStaff(token?: string): Promise<AdminStaffEntry[] | null> {
  try {
    const origin = process.env.PRODUCT_API_URL ?? "http://127.0.0.1:4000";
    const response = await fetch(new URL("/v1/admin/staff", origin), {
      headers: { Origin: "http://localhost:3000", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      cache: "no-store",
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) return null;
    const result = await response.json() as { data?: AdminStaffEntry[] };
    return Array.isArray(result.data) ? result.data : null;
  } catch {
    return null;
  }
}

export default async function Home() {
  if (process.env.NODE_ENV === "production") notFound();
  const authRequired = process.env.ADMIN_AUTH_REQUIRED === "true";
  let token: string | undefined;
  let role: StaffRole | undefined;
  if (authRequired) {
    const auth = getNeonAuth();
    const { data: session } = await auth.getSession();
    if (!session?.user) redirect("/sign-in");
    const getToken = auth.token as unknown as () => Promise<{ data?: { token?: string } | null }>;
    const { data: tokenData } = await getToken.call(auth);
    if (!tokenData?.token) redirect("/sign-in");
    token = tokenData.token;

    const origin = process.env.PRODUCT_API_URL ?? "http://127.0.0.1:4000";
    const accessResponse = await fetch(new URL("/v1/admin/access", origin), {
      headers: { Origin: "http://localhost:3000", Authorization: `Bearer ${token}` },
      cache: "no-store",
      signal: AbortSignal.timeout(5000),
    });
    if (accessResponse.status === 403) {
      return (
        <main className="auth-shell">
          <section className="auth-card" aria-labelledby="access-title">
            <p className="eyebrow">STAFF ACCESS</p>
            <h1 id="access-title">Access not provisioned</h1>
            <p className="heading-copy">This identity is not active in the store staff access list. Ask a store administrator to provision your staff role.</p>
            <SignOutButton />
          </section>
        </main>
      );
    }
    if (!accessResponse.ok) {
      return (
        <main className="auth-shell">
          <section className="auth-card" aria-labelledby="auth-error-title">
            <p className="eyebrow">STAFF ACCESS</p>
            <h1 id="auth-error-title">Access check unavailable</h1>
            <p className="heading-copy">The staff access service could not confirm your permissions. No catalogue data or actions are available until it responds.</p>
            <SignOutButton />
          </section>
        </main>
      );
    }
    const access = await accessResponse.json() as { data?: { role?: StaffRole } };
    role = access.data?.role;
  }
  const canViewOrders = !role || role === "admin" || role === "order_operator" || role === "finance_operator";
  const canManageStaff = authRequired && role === "admin";
  const [products, audit, orders, staff] = await Promise.all([
    loadCatalogue(token), loadAudit(token), canViewOrders ? loadOrders(token) : Promise.resolve(null),
    canManageStaff ? loadStaff(token) : Promise.resolve(null),
  ]);
  const lowStock = products?.filter(({ available }) => available <= 5).length ?? 0;
  const units = products?.reduce((total, { available }) => total + available, 0) ?? 0;
  const departments = products ? new Set(products.map(({ department }) => department)).size : 0;

  return (
    <main className="admin-shell">
      <aside className="admin-rail" aria-label="Administration">
        <Link href="/" className="admin-brand" aria-label="Roi Stationer admin home">
          <span className="admin-mark" aria-hidden="true">R</span>
          <span><strong>ROI</strong><small>STATIONER & ELECTRONICS</small></span>
        </Link>
        <nav aria-label="Store operations">
          <p className="rail-label">STORE OPERATIONS</p>
          <a className="rail-link is-current" href="#catalogue" aria-current="location">
            <span aria-hidden="true">▦</span> Catalogue
          </a>
          {canViewOrders && <a className="rail-link" href="#orders"><span aria-hidden="true">◷</span> Orders &amp; fulfilment</a>}
          {canManageStaff && <a className="rail-link" href="#staff"><span aria-hidden="true">♙</span> Staff access</a>}
          <a className="rail-link" href="#stock">
            <span aria-hidden="true">▤</span> Stock
          </a>
          <a className="rail-link" href="#approvals">
            <span aria-hidden="true">✓</span> Product approvals
          </a>
          <a className="rail-link" href="#audit">
            <span aria-hidden="true">◷</span> Activity history
          </a>
          <a className="rail-link" href={`${storefrontUrl}/support/orders`} target="_blank" rel="noreferrer">
            <span aria-hidden="true">↗</span> Guest order lookup
          </a>
        </nav>
        <div className="rail-bottom">
          <span className="live-dot" aria-hidden="true" />
          <span>Product service</span>
          <span className={products ? "service-state is-online" : "service-state"}>
            {products ? "Connected" : "Unavailable"}
          </span>
        </div>
      </aside>

      <section className="admin-main">
        <header className="admin-topbar">
          <p>Store operations <span aria-hidden="true">/</span> Catalogue</p>
          <a href={storefrontUrl} target="_blank" rel="noreferrer" className="store-link">
            View storefront <span aria-hidden="true">↗</span>
          </a>
          {authRequired && (
            <div className="staff-session">
              {role && <span className="record-count">{role.replaceAll("_", " ")}</span>}
              <SignOutButton />
            </div>
          )}
        </header>

        <div className="admin-content">
          {canViewOrders && <OrdersManager initialOrders={orders} role={role} />}
          {canManageStaff && <StaffAccessManager initialStaff={staff} />}
          <div className="page-heading">
            <div>
              <p className="eyebrow">MERCHANDISING</p>
              <h1>Catalogue</h1>
              <p className="heading-copy">Products, pricing and availability in one place.</p>
            </div>
            <span className={products ? "read-state is-connected" : "read-state is-unavailable"}>
              <span aria-hidden="true" /> {products ? "Catalogue connected" : "Catalogue unavailable"}
            </span>
          </div>

          <section className="metric-grid" id="overview" aria-label="Catalogue summary">
            <article className="metric-card">
              <p>Listed products</p>
              <strong>{products?.length ?? "—"}</strong>
              <span>Across {products ? departments : "—"} departments</span>
            </article>
            <article className="metric-card">
              <p>Available units</p>
              <strong>{products ? units.toLocaleString("en-KE") : "—"}</strong>
              <span>On hand after reservations</span>
            </article>
            <article className="metric-card metric-warn">
              <p>Low availability</p>
              <strong>{products ? lowStock : "—"}</strong>
              <span>Five or fewer units available</span>
            </article>
          </section>

          <section className="catalogue-panel" id="catalogue" aria-labelledby="catalogue-title">
            <div className="panel-heading">
              <div><h2 id="catalogue-title">Products</h2><p>Search and maintain catalogue and inventory.</p></div>
              <span className="record-count">{products?.length ?? 0} records</span>
            </div>
            <CatalogueManager initialProducts={products} initialAudit={audit} role={role} />
          </section>
          <p className="admin-footnote">Each product and stock change is version-checked and recorded with its reason. Approved product facts can only be revised through a reviewed import.</p>
        </div>
      </section>
    </main>
  );
}
