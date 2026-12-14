"use client";

import { useRef, useState, useTransition, type FormEvent } from "react";
import { submitOrder } from "./actions";
import type { OrderAttempt, OrderError, OrderPlacement, Quote } from "./checkout-contract";

const inputClass = "mt-1 w-full rounded-lg border border-stone-300 px-3 py-2";

export default function PlaceOrderForm({
  quote, expired, attempt, onAttempt, onFailure, onPlaced, onBusy,
}: {
  quote: Quote;
  expired: boolean;
  attempt?: OrderAttempt;
  onAttempt: (attempt: OrderAttempt) => void;
  onFailure: (attempt: OrderAttempt) => void;
  onPlaced: (order: OrderPlacement) => void;
  onBusy: (busy: boolean) => void;
}) {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<OrderError>();
  const sending = useRef(false);
  const delivery = quote.fulfilment.method === "delivery";
  const needsQuote = error?.code === "QUOTE_EXPIRED" || error?.code === "QUOTE_CHANGED"
    || error?.code === "ITEMS_UNAVAILABLE" || error?.code === "QUOTE_NOT_FOUND";
  const needsRecovery = error?.code === "REQUEST_KEY_REUSED" || error?.code === "QUOTE_ALREADY_USED";

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (expired || sending.current || needsQuote || needsRecovery) return;
    const form = new FormData(event.currentTarget);
    const submission = attempt ?? { quoteReference: quote.reference, requestKey: crypto.randomUUID() };
    const input = {
      ...submission,
      contact: { name: form.get("name"), email: form.get("email") },
      ...(delivery ? { deliveryAddress: form.get("deliveryAddress") } : {}),
    };
    sending.current = true;
    setError(undefined);
    onAttempt(submission);
    onBusy(true);
    startTransition(async () => {
      try {
        const result = await submitOrder(input);
        if ("data" in result) {
          onPlaced(result.data);
        } else {
          setError(result.error);
          if (result.error.code !== "ORDER_UNAVAILABLE" && result.error.code !== "REQUEST_KEY_REUSED"
            && result.error.code !== "QUOTE_ALREADY_USED") onFailure(submission);
        }
      } catch {
        setError({ code: "ORDER_UNAVAILABLE" });
      } finally {
        sending.current = false;
        onBusy(false);
      }
    });
  }

  return (
    <form onSubmit={submit} className="space-y-3 border-t border-stone-200 pt-4">
      <fieldset disabled={pending || expired || needsQuote || needsRecovery} className="space-y-3">
        <legend className="font-title text-lg">Guest details</legend>
        <label className="block text-sm font-medium">
          Name
          <input className={inputClass} name="name" autoComplete="name" maxLength={100} required />
        </label>
        <label className="block text-sm font-medium">
          Email
          <input className={inputClass} name="email" type="email" autoComplete="email" maxLength={254} required />
        </label>
        {delivery && (
          <label className="block text-sm font-medium">
            Delivery address
            <textarea className={inputClass} name="deliveryAddress" autoComplete="street-address" maxLength={500} required />
          </label>
        )}
        <button type="submit" className="rounded-full bg-neutral-950 px-6 py-3 text-sm font-semibold text-white disabled:opacity-60">
          {pending ? "Placing order…" : error?.code === "ORDER_UNAVAILABLE" ? "Retry order" : "Place order"}
        </button>
      </fieldset>
      {error && (
        <div role="alert" className="text-sm">
          {error.code === "ITEMS_UNAVAILABLE" ? (
            <>
              <p>Stock changed before the order was placed. Review your bag and get a new quote.</p>
              <ul className="list-disc pl-5">
                {error.issues.map(({ productId, name, available }) => (
                  <li key={productId}>{name ?? `Item #${productId}`} · {available} available</li>
                ))}
              </ul>
            </>
          ) : needsQuote ? (
            <p>This quote is out of date. Get a new quote to continue.</p>
          ) : needsRecovery ? (
            <p>This submission may already have an order. Check the saved attempt before submitting again.</p>
          ) : error.code === "INVALID_ORDER" ? (
            <p>Review your contact and delivery details, then submit again.</p>
          ) : (
            <p>We could not confirm the order. Retry with the same details or check the saved attempt.</p>
          )}
        </div>
      )}
    </form>
  );
}
