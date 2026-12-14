"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { lookupOrderStatus } from "../../checkout/actions";
import type { OrderReceipt } from "../../checkout/checkout-contract";
import OrderStatusPanel from "./OrderStatusPanel";
import MpesaPayment from "../../checkout/MpesaPayment";
import type { MpesaMode } from "../../checkout/checkout-api";
import { lastTrackingCode, parseTrackingCode, rememberTrackingCode, trackingCode } from "./tracking-code";

const errors = {
  invalid: "Paste the full private tracking code from your checkout receipt.",
  missing: "We could not find an order for that code. Check the code and try again.",
  unavailable: "Order status is temporarily unavailable. Try again in a moment.",
};

export default function TrackOrder({ mpesaMode }: { mpesaMode: MpesaMode | null }) {
  const [code, setCode] = useState("");
  const [order, setOrder] = useState<OrderReceipt>();
  const [error, setError] = useState<keyof typeof errors>();
  const [busy, setBusy] = useState(false);
  const active = useRef(false);
  const lookupCode = parseTrackingCode(code);

  const lookup = useCallback(async (entered: string) => {
    if (active.current) return;
    const parsed = parseTrackingCode(entered);
    if (!parsed) {
      setError("invalid");
      return;
    }
    active.current = true;
    setBusy(true);
    setError(undefined);
    try {
      const result = await lookupOrderStatus(parsed);
      if ("data" in result) {
        setOrder(result.data);
        rememberTrackingCode(trackingCode(parsed));
      } else {
        if (result.error.code === "ORDER_NOT_FOUND") setOrder(undefined);
        setError(result.error.code === "ORDER_NOT_FOUND" ? "missing" : "unavailable");
      }
    } catch {
      setError("unavailable");
    } finally {
      active.current = false;
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    const saved = lastTrackingCode();
    if (saved) {
      setCode(saved);
      void lookup(saved);
    }
  }, [lookup]);

  function submit(event: FormEvent) {
    event.preventDefault();
    void lookup(code);
  }

  function forget() {
    rememberTrackingCode("");
    setCode("");
    setOrder(undefined);
    setError(undefined);
  }

  return (
    <div className="grid items-start gap-8 lg:grid-cols-[minmax(0,23rem)_minmax(0,40rem)]">
      <form className="space-y-4" onSubmit={submit}>
        <div>
          <label className="block font-medium" htmlFor="tracking-code">Private tracking code</label>
          <p className="mt-1 text-sm text-neutral-600" id="tracking-help">Use the code saved from your checkout receipt.</p>
        </div>
        <input
          className="w-full rounded-lg border border-stone-300 px-3 py-2 font-mono"
          id="tracking-code"
          type="password"
          autoComplete="off"
          spellCheck={false}
          aria-describedby={error ? "tracking-help tracking-error" : "tracking-help"}
          aria-invalid={error === "invalid" || error === "missing"}
          maxLength={110}
          value={code}
          required
          disabled={busy}
          onChange={(event) => { setCode(event.target.value); setOrder(undefined); setError(undefined); }}
        />
        <div className="flex flex-wrap items-center gap-4">
          <button type="submit" disabled={busy} className="rounded-full bg-neutral-950 px-5 py-2.5 text-sm font-medium text-white disabled:opacity-60">
            {busy ? "Checking…" : order ? "Refresh status" : "View status"}
          </button>
          {code && <button className="text-sm underline" type="button" disabled={busy} onClick={forget}>Clear code</button>}
        </div>
        {error && <p id="tracking-error" role="alert" className="text-sm">{errors[error]}</p>}
      </form>
      {order && lookupCode && (
        <div className="space-y-4">
          <OrderStatusPanel order={order} />
          <MpesaPayment mode={mpesaMode} order={order} lookup={lookupCode}
            onOrder={(updated) => setOrder((current) => current?.reference === updated.reference ? updated : current)} />
        </div>
      )}
    </div>
  );
}
