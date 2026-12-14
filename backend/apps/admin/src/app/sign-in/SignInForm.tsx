"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { authClient } from "@/lib/auth/client";

export default function SignInForm() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    const form = new FormData(event.currentTarget);
    try {
      const result = await authClient.signIn.email({
        email: String(form.get("email") ?? "").trim().toLowerCase(),
        password: String(form.get("password") ?? ""),
        callbackURL: "/",
      });
      if (result.error) {
        setError("We couldn’t verify those credentials. Staff access must be provisioned by a store administrator.");
        return;
      }
      router.replace("/");
      router.refresh();
    } catch {
      setError("Sign-in is temporarily unavailable. Try again shortly.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="sign-in-form" onSubmit={submit}>
      <label>Email address<input name="email" type="email" autoComplete="username" required maxLength={254} /></label>
      <label>Password<input name="password" type="password" autoComplete="current-password" required minLength={8} /></label>
      {error && <p className="action-message is-error" role="alert">{error}</p>}
      <button className="button-primary" type="submit" disabled={busy}>{busy ? "Signing in…" : "Sign in to store operations"}</button>
      <p className="sign-in-note">Staff access is invitation-only. There is no public sign-up.</p>
    </form>
  );
}
