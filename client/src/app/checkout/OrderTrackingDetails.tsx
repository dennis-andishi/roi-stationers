"use client";

import Link from "next/link";
import { useState } from "react";

export default function OrderTrackingDetails({ code, onLeave }: { code: string; onLeave: () => void }) {
  const [copyState, setCopyState] = useState<"copied" | "manual">();

  async function copy() {
    try {
      await navigator.clipboard.writeText(code);
      setCopyState("copied");
    } catch {
      setCopyState("manual");
    }
  }

  return (
    <aside className="space-y-3 rounded-xl border border-stone-300 p-5" aria-label="Private order tracking">
      <div className="flex flex-wrap items-center gap-4">
        <Link href="/support/orders" className="rounded-full bg-neutral-950 px-5 py-2.5 text-sm font-medium text-white" onClick={onLeave}>
          Track this order
        </Link>
        <button className="text-sm underline" type="button" onClick={copy}>Copy tracking code</button>
      </div>
      <p className="text-sm text-neutral-600">Keep the code private. It lets you view this order on another device.</p>
      {copyState && <p className="text-sm" role="status">{copyState === "copied" ? "Tracking code copied." : "Open the code below to copy it manually."}</p>}
      <details open={copyState === "manual"}>
        <summary className="cursor-pointer text-sm">Show tracking code</summary>
        <code className="mt-2 block break-all rounded-lg bg-stone-100 p-3 text-xs" aria-label="Tracking code">{code}</code>
      </details>
    </aside>
  );
}
