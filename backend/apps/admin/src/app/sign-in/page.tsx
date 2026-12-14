import Link from "next/link";
import SignInForm from "./SignInForm";
import "../dashboard.css";

export const dynamic = "force-dynamic";

export default function SignInPage() {
  return (
    <main className="auth-shell">
      <section className="auth-card" aria-labelledby="sign-in-title">
        <Link href="/" className="admin-brand auth-brand" aria-label="Roi Stationer store operations">
          <span className="admin-mark" aria-hidden="true">R</span>
          <span><strong>ROI</strong><small>STATIONER & ELECTRONICS</small></span>
        </Link>
        <p className="eyebrow">STORE OPERATIONS</p>
        <h1 id="sign-in-title">Welcome back</h1>
        <p className="heading-copy">Sign in with your provisioned staff account to continue.</p>
        <SignInForm />
      </section>
    </main>
  );
}
