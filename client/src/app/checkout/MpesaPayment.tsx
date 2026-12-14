"use client";

import { useRef, useState, useTransition, type FormEvent } from "react";
import { checkMpesa, startMpesa } from "./actions";
import type { MpesaMode } from "./checkout-api";
import type { OrderLookup, OrderReceipt, PaymentErrorCode } from "./checkout-contract";

const messages: Record<PaymentErrorCode, string> = {
  INVALID_PAYMENT: "Enter a valid Kenyan M-Pesa number.",
  ORDER_NOT_FOUND: "Reopen this order with your private tracking code.",
  ORDER_NOT_PAYABLE: "This order can no longer accept payment. Check the current order status.",
  MPESA_AMOUNT_UNSUPPORTED: "M-Pesa sandbox payments use whole shillings. Contact the store about this order.",
  PAYMENT_UNAVAILABLE: "M-Pesa is temporarily unavailable. Check the existing payment before sending another prompt.",
};

export default function MpesaPayment({ mode, order, lookup, onOrder }: {
  mode: MpesaMode | null;
  order: OrderReceipt;
  lookup: OrderLookup;
  onOrder: (order: OrderReceipt) => void;
}) {
  const [phone, setPhone] = useState("");
  const [error, setError] = useState<PaymentErrorCode>();
  const [busy, transition] = useTransition();
  const running = useRef(false);
  const state = order.payment?.state;
  const canStart = order.status === "pending_payment" && (!state || state === "failed");
  const canCheck = state === "starting" || state === "pending" || state === "unknown" || state === "review";

  function submit(event: FormEvent) {
    event.preventDefault();
    if (running.current) return;
    running.current = true;
    setError(undefined);
    transition(async () => {
      try {
        const result = await startMpesa({ ...lookup, phone });
        if ("data" in result) onOrder({ ...order, payment: result.data });
        else setError(result.error.code);
      } catch {
        setError("PAYMENT_UNAVAILABLE");
      } finally { running.current = false; }
    });
  }

  function check() {
    if (running.current) return;
    running.current = true;
    setError(undefined);
    transition(async () => {
      try {
        const result = await checkMpesa(lookup);
        if ("data" in result) onOrder(result.data);
        else setError(result.error.code);
      } catch {
        setError("PAYMENT_UNAVAILABLE");
      } finally { running.current = false; }
    });
  }

  if (!mode || (!canStart && !canCheck)) return null;
  return (
    <section className="space-y-3 rounded-xl border border-stone-300 p-5" aria-label="M-Pesa payment">
      <h3 className="font-title text-lg">{mode === "simulator" ? "M-Pesa simulator" : "M-Pesa sandbox"}</h3>
      {state === "failed" && <p role="status">The last payment failed. Your order is still unpaid.</p>}
      {state === "pending" && <p role="status">Payment requested. {mode === "simulator" ? "Complete it in the local simulator." : "Check the M-Pesa prompt on your phone."}</p>}
      {(state === "unknown" || state === "starting") && <p role="status">The payment request is being checked. Refresh its status before sending another prompt.</p>}
      {state === "review" && <p role="status">This payment needs reconciliation. Keep your M-Pesa receipt and check for an update.</p>}
      {canStart && (
        <form className="flex flex-wrap items-end gap-3" onSubmit={submit}>
          <label className="text-sm font-medium">
            M-Pesa phone number
            <input className="mt-1 block w-52 rounded-lg border border-stone-300 px-3 py-2" type="tel" autoComplete="tel"
              placeholder="0712 345 678" maxLength={24} required disabled={busy} value={phone} onChange={(e) => setPhone(e.target.value)} />
          </label>
          <button type="submit" disabled={busy} className="rounded-full bg-neutral-950 px-4 py-2.5 text-sm text-white disabled:opacity-60">
            {busy ? "Sending…" : state === "failed" ? "Retry M-Pesa payment" : "Send M-Pesa prompt"}
          </button>
        </form>
      )}
      {(canCheck || error === "PAYMENT_UNAVAILABLE") && (
        <button type="button" disabled={busy} className="text-sm underline" onClick={check}>{busy ? "Checking…" : "Check M-Pesa status"}</button>
      )}
      {error && <p role="alert" className="text-sm">{messages[error]}</p>}
    </section>
  );
}
