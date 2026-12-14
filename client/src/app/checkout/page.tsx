import type { Metadata } from "next";
import { getCheckoutOptions, getMpesaMode } from "./checkout-api";
import CheckoutQuote from "./CheckoutQuote";

export const metadata: Metadata = {
  title: "Checkout | Roi Stationer & Electronics",
  robots: { index: false, follow: false },
};

export default async function CheckoutPage() {
  const [options, mpesaMode] = await Promise.all([getCheckoutOptions(), getMpesaMode()]);
  return (
    <section className="page-bounded pb-16 pt-[calc(var(--nav-h)+2rem)]" aria-labelledby="checkout-heading">
      <h1 id="checkout-heading" className="section-title mb-6">Guest checkout</h1>
      {options?.length ? (
        <CheckoutQuote options={options} mpesaMode={mpesaMode} />
      ) : (
        <p role="status">Checkout is temporarily unavailable. Refresh to try again. Your bag is saved.</p>
      )}
    </section>
  );
}
