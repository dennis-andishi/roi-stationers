import type { Metadata } from "next";
import TrackOrder from "./TrackOrder";
import { getMpesaMode } from "../../checkout/checkout-api";

export const metadata: Metadata = {
  title: "Track an order | Roi Stationer & Electronics",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default async function TrackOrderPage() {
  const mpesaMode = await getMpesaMode();
  return (
    <section className="page-bounded pb-16 pt-[calc(var(--nav-h)+2rem)]" aria-labelledby="tracking-heading">
      <h1 id="tracking-heading" className="section-title mb-6">Track an order</h1>
      <TrackOrder mpesaMode={mpesaMode} />
    </section>
  );
}
