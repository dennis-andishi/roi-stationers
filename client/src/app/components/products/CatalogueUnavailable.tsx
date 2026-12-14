"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";

export default function CatalogueUnavailable() {
  const router = useRouter();
  const [isRefreshing, startTransition] = useTransition();

  return (
    <section className="page-bounded py-12" aria-labelledby="catalogue-unavailable">
      <h1 id="catalogue-unavailable" className="section-title">Catalogue temporarily unavailable</h1>
      <p>Try again in a moment. Saved items will still be here.</p>
      <button
        type="button"
        onClick={() => startTransition(() => router.refresh())}
        disabled={isRefreshing}
        className="mt-4 inline-flex min-h-10 items-center rounded-full bg-neutral-950 px-5 py-2.5 text-sm font-medium text-white transition hover:bg-neutral-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-neutral-900 disabled:cursor-wait disabled:opacity-60"
      >
        {isRefreshing ? "Checking again…" : "Try again"}
      </button>
    </section>
  );
}
