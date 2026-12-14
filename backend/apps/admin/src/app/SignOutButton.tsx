"use client";

import { useState } from "react";
import { authClient } from "@/lib/auth/client";

export default function SignOutButton() {
  const [busy, setBusy] = useState(false);

  async function signOut() {
    setBusy(true);
    try {
      await authClient.signOut();
    } finally {
      window.location.assign("/sign-in");
    }
  }

  return <button type="button" className="text-button" onClick={signOut} disabled={busy}>{busy ? "Signing out…" : "Sign out"}</button>;
}
