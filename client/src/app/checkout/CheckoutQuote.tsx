"use client";

import Link from "next/link";
import { useEffect, useState, useTransition, type FormEvent, type ReactNode } from "react";
import { useCart } from "../components/products/cart-store";
import { formatKsh } from "../components/products/product-catalog";
import { recoverOrder, requestQuote } from "./actions";
import { orderAttempt, type FulfilmentOption, type OrderAttempt, type OrderPlacement, type Quote } from "./checkout-contract";
import PlaceOrderForm from "./PlaceOrderForm";
import OrderTrackingDetails from "./OrderTrackingDetails";
import OrderStatusPanel from "../support/orders/OrderStatusPanel";
import { rememberTrackingCode, trackingCode } from "../support/orders/tracking-code";
import MpesaPayment from "./MpesaPayment";
import type { MpesaMode } from "./checkout-api";

const money = (minor: number) => formatKsh(minor / 100);
const quoteTime = new Intl.DateTimeFormat("en-KE", { timeStyle: "short", timeZone: "Africa/Nairobi" });
const attemptKey = "roi.checkout-attempt.v1";

function QuoteSummary({ quote, pricesChanged, children }: {
  quote: Quote;
  pricesChanged: boolean;
  children: (expired: boolean) => ReactNode;
}) {
  const [expired, setExpired] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setExpired(true), Math.max(0, Date.parse(quote.expiresAt) - Date.now()));
    return () => clearTimeout(timer);
  }, [quote.expiresAt]);

  return (
    <section className="space-y-4" aria-label="Quote summary">
      <p role="status">
        {expired
          ? "This quote expired. Get a new quote for current prices and stock."
          : `Quote expires at ${quoteTime.format(new Date(quote.expiresAt))} Nairobi time.`}
      </p>
      {pricesChanged && <p>Some prices changed since you opened your bag. Review the current prices below.</p>}
      <ul className="divide-y divide-stone-200">
        {quote.lines.map((line) => (
          <li className="flex justify-between gap-4 py-3" key={line.productId}>
            <div>
              <p>{line.name}</p>
              <p className="text-sm text-neutral-600">{line.quantity} × {money(line.unitPriceMinor)}</p>
            </div>
            <span className="font-mono tabular-nums">{money(line.lineTotalMinor)}</span>
          </li>
        ))}
      </ul>
      <dl className="space-y-2">
        <div className="flex justify-between gap-4"><dt>Subtotal</dt><dd>{money(quote.subtotalMinor)}</dd></div>
        <div className="flex justify-between gap-4"><dt>{quote.fulfilment.label}</dt><dd>{money(quote.fulfilmentFeeMinor)}</dd></div>
        <div className="flex justify-between gap-4 border-t border-stone-200 pt-3 text-lg font-semibold">
          <dt>{expired ? "Expired quote total" : "Quote total"}</dt><dd>{money(quote.totalMinor)}</dd>
        </div>
      </dl>
      {children(expired)}
    </section>
  );
}

export default function CheckoutQuote({ options, mpesaMode }: { options: FulfilmentOption[]; mpesaMode: MpesaMode | null }) {
  const { requestedLines, items, subtotal, isHydrated, removeItem, setQuantity, clearOrderedBag } = useCart();
  const [selectedOption, setSelectedOption] = useState(options[0].id);
  const [response, setResponse] = useState<{
    key: string;
    result: Awaited<ReturnType<typeof requestQuote>>;
  }>();
  const [pending, startTransition] = useTransition();
  const [attempt, setAttempt] = useState<OrderAttempt>();
  const [order, setOrder] = useState<OrderPlacement>();
  const [placingOrder, setPlacingOrder] = useState(false);
  const [recovering, startRecovery] = useTransition();
  const [recoveryError, setRecoveryError] = useState<"missing" | "unavailable">();
  const requestKey = JSON.stringify([requestedLines, selectedOption]);
  const result = response?.key === requestKey ? response.result : undefined;
  const currentQuote = result && "data" in result ? result.data : undefined;

  useEffect(() => {
    try {
      const saved = orderAttempt.safeParse(JSON.parse(sessionStorage.getItem(attemptKey) ?? "null"));
      if (saved.success) setAttempt(saved.data);
    } catch {
      // A blocked or corrupt session store does not prevent an in-page retry.
    }
  }, []);

  function saveAttempt(next?: OrderAttempt) {
    setAttempt(next);
    setRecoveryError(undefined);
    try {
      if (next) sessionStorage.setItem(attemptKey, JSON.stringify(next));
      else sessionStorage.removeItem(attemptKey);
    } catch {
      // The active tab still holds the attempt in memory.
    }
  }

  function complete(receipt: OrderPlacement) {
    setOrder(receipt);
    rememberTrackingCode(trackingCode(receipt));
    if (receipt.status !== "expired") clearOrderedBag(receipt.lines);
  }

  function recover() {
    if (!attempt || placingOrder || recovering) return;
    setRecoveryError(undefined);
    startRecovery(async () => {
      try {
        const response = await recoverOrder(attempt);
        if ("data" in response) complete(response.data);
        else setRecoveryError(response.error.code === "ORDER_NOT_FOUND" ? "missing" : "unavailable");
      } catch {
        setRecoveryError("unavailable");
      }
    });
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || placingOrder || attempt) return;
    setResponse(undefined);
    startTransition(async () => {
      try {
        const result = await requestQuote({ lines: requestedLines, fulfilmentOptionId: selectedOption });
        setResponse({ key: requestKey, result });
      } catch {
        setResponse({ key: requestKey, result: { error: { code: "QUOTE_UNAVAILABLE" } } });
      }
    });
  }

  if (!isHydrated) return <p role="status">Loading your bag…</p>;
  if (order) {
    return (
      <div className="max-w-2xl space-y-4">
        <OrderStatusPanel order={order} title="Order received" />
        <MpesaPayment mode={mpesaMode} order={order} lookup={{ reference: order.reference, accessKey: order.accessKey }}
          onOrder={(updated) => setOrder({ ...updated, accessKey: order.accessKey })} />
        <OrderTrackingDetails code={trackingCode(order)} onLeave={() => saveAttempt()} />
        <Link className="underline" href="/#catalogue" onClick={() => saveAttempt()}>Back to the catalogue</Link>
      </div>
    );
  }
  const recovery = attempt && (
    <section className="my-4 space-y-2 rounded-xl border border-stone-300 p-4" aria-label="Order attempt">
      <button className="underline" type="button" disabled={placingOrder || recovering} onClick={recover}>
        {recovering ? "Checking your order…" : "Check saved order attempt"}
      </button>
      {recoveryError === "missing" && (
        <div role="status">
          <p>No order appears for this attempt yet.</p>
          {!currentQuote && <button className="underline" type="button" onClick={() => saveAttempt()}>Start a new checkout</button>}
        </div>
      )}
      {recoveryError === "unavailable" && <p role="alert">We could not check the saved attempt. Try again in a moment.</p>}
    </section>
  );
  if (!requestedLines.length || (attempt && attempt.quoteReference !== currentQuote?.reference)) {
    if (recovery) return recovery;
    return <p>Your bag is empty. <Link className="underline" href="/#catalogue">Browse the catalogue</Link></p>;
  }

  return (
    <div className="grid gap-8 lg:grid-cols-[1fr_1fr]">
      <form onSubmit={submit} className="space-y-5 self-start">
        <fieldset disabled={pending || Boolean(attempt)} className="space-y-2">
          <legend className="mb-3 font-title text-xl">Delivery or collection</legend>
          {options.map((option) => (
            <label key={option.id} className="flex cursor-pointer items-start gap-3 rounded-xl border border-stone-300 p-4">
              <input
                className="mt-1 accent-neutral-950"
                name="fulfilment"
                type="radio"
                value={option.id}
                checked={selectedOption === option.id}
                onChange={() => setSelectedOption(option.id)}
              />
              <span className="space-y-1">
                <span className="block font-medium">{option.label}</span>
                <span className="block text-sm text-neutral-600">
                  {option.feeMinor === 0 ? "Free" : money(option.feeMinor)}
                  {option.feeMinor > 0 && option.freeFromMinor !== undefined
                    ? ` · Free from ${money(option.freeFromMinor)}`
                    : ""}
                </span>
              </span>
            </label>
          ))}
        </fieldset>
        <button
          type="submit"
          disabled={pending || Boolean(attempt)}
          className="rounded-full bg-neutral-950 px-6 py-3 text-sm font-semibold text-white disabled:opacity-60"
        >
          {pending ? "Checking your bag…" : "Get quote"}
        </button>
      </form>

      <div className="rounded-xl border border-stone-300 p-5 sm:p-6">
        <h2 className="mb-4 font-title text-xl">Order estimate</h2>
        {currentQuote ? (
          <QuoteSummary
            key={currentQuote.reference}
            quote={currentQuote}
            pricesChanged={currentQuote.lines.some((line) => items.some(({ product }) =>
              product.id === line.productId && product.priceMinor !== line.unitPriceMinor))}
          >
            {(expired) => (
              <PlaceOrderForm
                quote={currentQuote}
                expired={expired}
                attempt={attempt}
                onAttempt={saveAttempt}
                onFailure={() => saveAttempt()}
                onPlaced={complete}
                onBusy={setPlacingOrder}
              />
            )}
          </QuoteSummary>
        ) : (
          <div className="space-y-4">
            {items.length > 0 && (
              <p className="flex justify-between gap-4"><span>Bag subtotal</span><span>{formatKsh(subtotal)}</span></p>
            )}
            {(pending || !result) && <p role="status">{pending
              ? "Checking current prices and stock."
              : "Get a quote to see current prices and the delivery or collection fee."}</p>}
            {result && "error" in result && (
              <div role="alert">
                {result.error.code === "ITEMS_UNAVAILABLE" ? (
                  <>
                    <p>Some items need updating before we can quote this bag.</p>
                    <ul className="mt-3 space-y-3">
                      {result.error.issues.map((issue) => {
                        const item = items.find(({ product }) => product.id === issue.productId);
                        const name = issue.name ?? item?.product.name ?? `Item #${issue.productId}`;
                        return (
                          <li key={issue.productId}>
                            <p>{name} · {issue.available > 0 ? `Only ${issue.available} available` : "Unavailable"}</p>
                            {item && issue.available > 0 && (
                              <button className="mr-4 underline" type="button" onClick={() => setQuantity(item.product, issue.available)}>
                                Use {issue.available} instead
                              </button>
                            )}
                            <button className="underline" type="button" onClick={() => removeItem(issue.productId)}>
                              Remove {name} from bag
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  </>
                ) : result.error.code === "OPTION_UNAVAILABLE" ? (
                  <p>That delivery or collection option is unavailable. Refresh for current options.</p>
                ) : result.error.code === "INVALID_QUOTE" ? (
                  <p>Check your bag quantities and try again.</p>
                ) : (
                  <p>We could not calculate a quote. Your bag is saved. Try again in a moment.</p>
                )}
              </div>
            )}
          </div>
        )}
        {recovery}
      </div>
    </div>
  );
}
