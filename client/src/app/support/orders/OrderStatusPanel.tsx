import type { OrderReceipt } from "../../checkout/checkout-contract";
import { formatKsh } from "../../components/products/product-catalog";

const dateTime = new Intl.DateTimeFormat("en-KE", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Africa/Nairobi",
});

const states = {
  pending_payment: { title: "Payment pending", tone: "bg-amber-100 text-amber-950" },
  confirmed: { title: "Payment confirmed", tone: "bg-emerald-100 text-emerald-950" },
  expired: { title: "Reservation expired", tone: "bg-stone-200 text-neutral-900" },
} as const;

export default function OrderStatusPanel({ order, title = "Order status" }: {
  order: OrderReceipt;
  title?: string;
}) {
  const state = states[order.status];
  return (
    <section aria-label={title} className="space-y-5 rounded-2xl border border-stone-300 bg-stone-50/70 p-5 sm:p-7">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-title text-2xl">{title}</h2>
        <p role="status" className={`rounded-full px-3 py-1 text-sm font-medium ${state.tone}`}>{state.title}</p>
      </div>
      <p className="text-sm text-neutral-700">
        {order.status === "expired" ? "The stock hold ended. Place a new order to reserve these items again."
          : order.confirmedAt ? `Confirmed on ${dateTime.format(new Date(order.confirmedAt))} Nairobi time.`
            : `Reservation deadline: ${dateTime.format(new Date(order.reservationExpiresAt))} Nairobi time.`}
      </p>
      <dl className="space-y-3 border-y border-stone-200 py-4 text-sm">
        <div><dt className="text-neutral-600">Order reference</dt><dd className="break-all font-mono">{order.reference}</dd></div>
        <div className="flex justify-between gap-4"><dt>Fulfilment</dt><dd>{order.fulfilmentLabel}</dd></div>
        <div className="flex justify-between gap-4 font-semibold"><dt>Order total</dt><dd>{formatKsh(order.totalMinor / 100)}</dd></div>
        {order.payment?.receipt && <div><dt className="text-neutral-600">M-Pesa receipt</dt><dd className="font-mono">{order.payment.receipt}</dd></div>}
      </dl>
      <ul aria-label="Order items" className="divide-y divide-stone-200 text-sm">
        {order.lines.map((line) => (
          <li className="flex justify-between gap-4 py-2" key={line.productId}>
            <div>
              <p>{line.name}</p>
              <p className="text-neutral-600">{line.quantity} × {line.sku}</p>
            </div>
            <span className="shrink-0 font-mono tabular-nums">{formatKsh(line.lineTotalMinor / 100)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
