"use client";

import { useMemo, useState } from "react";
import { authClient } from "@/lib/auth/client";
import type { StaffRole } from "./CatalogueManager";

export type AdminOrderSummary = {
  reference: string;
  orderStatus: "pending_payment" | "confirmed" | "expired";
  createdAt: string;
  currency: "KES";
  totalMinor: number;
  fulfilmentMethod: "delivery" | "collection";
  fulfilmentLabel: string;
  fulfilmentStatus: string;
  fulfilmentVersion: number;
  paymentState: string;
  receipt: string | null;
  lineCount: number;
};

type OrderDetail = AdminOrderSummary & {
  confirmedAt: string | null;
  reservationExpiresAt: string;
  contact?: { name: string; email: string };
  deliveryAddress?: string | null;
  subtotalMinor: number;
  fulfilmentFeeMinor: number;
  fulfilmentOption: { method: "delivery" | "collection"; label: string };
  lines: Array<{ sku: string; name: string; quantity: number; unitPriceMinor: number; lineTotalMinor: number }>;
  payments: Array<{ state: string; receipt: string | null; amountMinor: string; createdAt: string; updatedAt: string; reviewReason: string | null }>;
  audit: Array<{ actor: string; action: string; reason: string; createdAt: string; beforeState: unknown; afterState: unknown }>;
};

type Props = { initialOrders: AdminOrderSummary[] | null; role?: StaffRole };
const apiOrigin = process.env.NEXT_PUBLIC_PRODUCT_API_URL ?? "http://127.0.0.1:4000";
const money = (minor: number | string) => new Intl.NumberFormat("en-KE", {
  style: "currency", currency: "KES", maximumFractionDigits: 2,
}).format(Number(minor) / 100);
const fulfilmentLabels: Record<string, string> = {
  unfulfilled: "Awaiting preparation",
  preparing: "Preparing",
  ready_for_collection: "Ready for collection",
  dispatched: "Dispatched",
  collected: "Collected",
  delivered: "Delivered",
};

async function authHeaders(): Promise<Record<string, string>> {
  if (process.env.NEXT_PUBLIC_ADMIN_AUTH_REQUIRED !== "true") return {};
  const { data, error } = await authClient.token();
  if (error || !data?.token) throw new Error("Your staff session has expired. Sign in again.");
  return { Authorization: `Bearer ${data.token}` };
}

async function body<T>(response: Response): Promise<T> {
  const result = await response.json().catch(() => null) as { data?: T; error?: { code?: string } } | null;
  if (!response.ok || !result?.data) throw new Error(result?.error?.code ?? `Request failed (${response.status})`);
  return result.data;
}

export default function OrdersManager({ initialOrders, role }: Props) {
  const [orders, setOrders] = useState(initialOrders);
  const [search, setSearch] = useState("");
  const [detail, setDetail] = useState<OrderDetail | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [reason, setReason] = useState("");
  const canFulfil = !role || role === "admin" || role === "order_operator";
  const canReconcile = !role || role === "admin" || role === "order_operator" || role === "finance_operator";
  const visible = useMemo(() => {
    const term = search.trim().toLowerCase();
    return (orders ?? []).filter((order) => !term || order.reference.toLowerCase().includes(term));
  }, [orders, search]);

  async function openOrder(reference: string) {
    setBusy(true); setError(""); setNotice("");
    try {
      const response = await fetch(`${apiOrigin}/v1/admin/orders/${reference}`, { headers: await authHeaders(), cache: "no-store" });
      setDetail(await body<OrderDetail>(response));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Order could not be loaded.");
    } finally { setBusy(false); }
  }

  async function refreshOrders() {
    const response = await fetch(`${apiOrigin}/v1/admin/orders?limit=50`, { headers: await authHeaders(), cache: "no-store" });
    const result = await body<AdminOrderSummary[]>(response);
    setOrders(result);
  }

  async function act(action: "prepare" | "ready" | "dispatch" | "collect" | "deliver") {
    if (!detail) return;
    if (reason.trim().length < 4) { setError("Enter a reason before recording this action."); return; }
    setBusy(true); setError(""); setNotice("");
    try {
      const response = await fetch(`${apiOrigin}/v1/admin/orders/${detail.reference}/fulfilment`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...await authHeaders() },
        body: JSON.stringify({ action, expectedVersion: detail.fulfilmentVersion, requestKey: crypto.randomUUID(), reason: reason.trim() }),
      });
      const result = await body<{ status: string; version: number }>(response);
      setNotice(`${detail.reference.slice(0, 8).toUpperCase()} updated: ${fulfilmentLabels[result.status] ?? result.status}.`);
      await Promise.all([openOrder(detail.reference), refreshOrders()]);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Fulfilment update failed.");
    } finally { setBusy(false); }
  }

  async function reconcile() {
    if (!detail) return;
    if (reason.trim().length < 4) { setError("Enter a reason before requesting reconciliation."); return; }
    setBusy(true); setError(""); setNotice("");
    try {
      const response = await fetch(`${apiOrigin}/v1/admin/orders/${detail.reference}/payments/reconcile`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...await authHeaders() },
        body: JSON.stringify({ requestKey: crypto.randomUUID(), reason: reason.trim() }),
      });
      await body(response);
      setNotice("M-Pesa was checked against its authoritative status. Review the latest attempt below.");
      await Promise.all([openOrder(detail.reference), refreshOrders()]);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Payment reconciliation failed.");
    } finally { setBusy(false); }
  }

  const nextAction = detail && (() => {
    if (detail.orderStatus !== "confirmed") return null;
    if (detail.fulfilmentStatus === "unfulfilled") return { action: "prepare" as const, label: "Start preparation" };
    if (detail.fulfilmentStatus === "preparing" && detail.fulfilmentMethod === "collection") return { action: "ready" as const, label: "Mark ready for collection" };
    if (detail.fulfilmentStatus === "preparing" && detail.fulfilmentMethod === "delivery") return { action: "dispatch" as const, label: "Record dispatch" };
    if (detail.fulfilmentStatus === "ready_for_collection") return { action: "collect" as const, label: "Record collection" };
    if (detail.fulfilmentStatus === "dispatched") return { action: "deliver" as const, label: "Record delivery" };
    return null;
  })();
  const canRetryReconcile = detail?.payments.some((payment) =>
    ["starting", "pending", "unknown"].includes(payment.state) ||
    (payment.state === "review" && payment.reviewReason === "missing_callback"),
  ) ?? false;

  return (
    <section className="orders-workspace" id="orders" aria-labelledby="orders-title">
      <div className="panel-heading">
        <div><h2 id="orders-title">Orders &amp; fulfilment</h2><p>Payment state is provider-reconciled; fulfilment is available only after settlement.</p></div>
        <span className="record-count">{orders?.length ?? 0} recent</span>
      </div>
      {notice && <p className="action-message" role="status">{notice}</p>}
      {error && <p className="action-message is-error" role="alert">{error}</p>}
      {orders === null ? (
        <div className="empty-state"><strong>Order service unavailable</strong><p>Refresh after the product API is available.</p></div>
      ) : orders.length === 0 ? (
        <div className="empty-state"><strong>No guest orders yet</strong><p>Orders will appear here after a guest completes checkout.</p></div>
      ) : (
        <div className="orders-layout">
          <div className="orders-list">
            <label className="search-field"><span aria-hidden="true">⌕</span><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Find by order reference" /></label>
            {visible.map((order) => (
              <button type="button" className={`order-row${detail?.reference === order.reference ? " is-selected" : ""}`} key={order.reference} onClick={() => void openOrder(order.reference)} disabled={busy}>
                <span><strong>{order.reference.slice(0, 8).toUpperCase()}</strong><small>{new Date(order.createdAt).toLocaleString("en-KE", { dateStyle: "medium", timeStyle: "short" })}</small></span>
                <span><strong>{money(order.totalMinor)}</strong><small>{order.paymentState.replaceAll("_", " ")}</small></span>
                <span className="order-state">{fulfilmentLabels[order.fulfilmentStatus] ?? order.fulfilmentStatus}</span>
              </button>
            ))}
          </div>
          {detail ? (
            <article className="order-detail" aria-live="polite">
              <div className="order-detail-heading"><div><p className="eyebrow">GUEST ORDER</p><h3>{detail.reference.slice(0, 8).toUpperCase()}</h3></div><button type="button" className="text-button" onClick={() => window.print()}>Print order record</button></div>
              <p className="order-meta">{detail.orderStatus.replaceAll("_", " ")} · {detail.paymentState.replaceAll("_", " ")} · {fulfilmentLabels[detail.fulfilmentStatus] ?? detail.fulfilmentStatus}</p>
              {detail.contact && <div className="order-contact"><strong>{detail.contact.name}</strong><a href={`mailto:${detail.contact.email}`}>{detail.contact.email}</a></div>}
              <p className="order-meta">{detail.fulfilmentLabel}{detail.deliveryAddress ? ` · ${detail.deliveryAddress}` : ""}</p>
              <div className="order-lines">{detail.lines.map((line) => <div key={line.sku}><span><strong>{line.name}</strong><small>{line.sku} × {line.quantity}</small></span><strong>{money(line.lineTotalMinor)}</strong></div>)}</div>
              <div className="order-total"><span>Items</span><strong>{money(detail.subtotalMinor)}</strong><span>{detail.fulfilmentLabel}</span><strong>{money(detail.fulfilmentFeeMinor)}</strong><span>Total</span><strong>{money(detail.totalMinor)}</strong></div>
              <section className="order-subsection"><h4>Payment attempts</h4>{detail.payments.length ? detail.payments.map((payment, index) => <p key={`${payment.createdAt}-${index}`}><strong>{payment.state.replaceAll("_", " ")}</strong>{payment.receipt ? ` · receipt ${payment.receipt}` : ""}{payment.reviewReason ? ` · review: ${payment.reviewReason.replaceAll("_", " ")}` : ""}</p>) : <p>No payment attempt recorded.</p>}</section>
              {(canFulfil && nextAction) || (canReconcile && canRetryReconcile) ? <div className="order-actions"><label>Reason for this action<input value={reason} onChange={(event) => setReason(event.target.value)} maxLength={300} minLength={4} placeholder="For example, packed and checked against order" /></label>{canFulfil && nextAction && <button className="button-primary" type="button" onClick={() => void act(nextAction.action)} disabled={busy || reason.trim().length < 4}>{nextAction.label}</button>}{canReconcile && canRetryReconcile && <button className="text-button" type="button" onClick={() => void reconcile()} disabled={busy || reason.trim().length < 4}>Reconcile M-Pesa</button>}</div> : null}
              <section className="order-subsection"><h4>Staff activity</h4>{detail.audit.length ? detail.audit.map((event, index) => <p key={`${event.createdAt}-${index}`}><strong>{event.action.replaceAll(".", " ")}</strong> · {event.reason}<small>{new Date(event.createdAt).toLocaleString("en-KE", { dateStyle: "medium", timeStyle: "short" })}</small></p>) : <p>No staff activity recorded.</p>}</section>
              <p className="order-disclaimer">This is an internal order record, not a tax invoice or fiscal receipt.</p>
            </article>
          ) : <div className="empty-state"><strong>Select an order</strong><p>Order contact details appear only after an authorized staff member opens a specific order.</p></div>}
        </div>
      )}
    </section>
  );
}
