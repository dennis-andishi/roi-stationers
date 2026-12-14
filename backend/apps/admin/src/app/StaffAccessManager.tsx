"use client";

import { useState, type FormEvent } from "react";
import { authClient } from "@/lib/auth/client";
import type { StaffRole } from "./CatalogueManager";

export type AdminStaffEntry = {
  subject: string;
  email: string;
  role: StaffRole;
  active: boolean;
  provisionedBy: string | null;
  createdAt: string;
  updatedAt: string;
};

type Props = { initialStaff: AdminStaffEntry[] | null };
const apiOrigin = process.env.NEXT_PUBLIC_PRODUCT_API_URL ?? "http://127.0.0.1:4000";
const roles: StaffRole[] = ["admin", "merchandiser", "stock_manager", "order_operator", "finance_operator"];

async function authHeaders(): Promise<Record<string, string>> {
  const { data, error } = await authClient.token();
  if (error || !data?.token) throw new Error("Your staff session has expired. Sign in again.");
  return { Authorization: `Bearer ${data.token}` };
}

async function readData<T>(response: Response): Promise<T> {
  const result = await response.json().catch(() => null) as { data?: T; error?: { code?: string } } | null;
  if (!response.ok || !result?.data) throw new Error(result?.error?.code ?? `Request failed (${response.status})`);
  return result.data;
}

export default function StaffAccessManager({ initialStaff }: Props) {
  const [staff, setStaff] = useState(initialStaff);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  async function reload() {
    const response = await fetch(`${apiOrigin}/v1/admin/staff`, { headers: await authHeaders(), cache: "no-store" });
    setStaff(await readData<AdminStaffEntry[]>(response));
  }

  async function grant(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    setBusy(true); setError(""); setNotice("");
    try {
      const response = await fetch(`${apiOrigin}/v1/admin/staff`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...await authHeaders() },
        body: JSON.stringify({
          subject: String(form.get("subject") ?? "").trim(),
          email: String(form.get("email") ?? "").trim().toLowerCase(),
          role: String(form.get("role") ?? ""),
          reason: String(form.get("reason") ?? "").trim(),
        }),
      });
      const result = await readData<AdminStaffEntry>(response);
      setNotice(`${result.email} now has the ${result.role.replaceAll("_", " ")} role.`);
      formElement.reset();
      await reload();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Staff access could not be saved.");
    } finally { setBusy(false); }
  }

  async function change(entry: AdminStaffEntry, form: HTMLFormElement) {
    const values = new FormData(form);
    setBusy(true); setError(""); setNotice("");
    try {
      const response = await fetch(`${apiOrigin}/v1/admin/staff/${encodeURIComponent(entry.subject)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", ...await authHeaders() },
        body: JSON.stringify({
          role: String(values.get("role") ?? entry.role),
          active: values.get("active") === "true",
          reason: String(values.get("reason") ?? "").trim(),
        }),
      });
      const result = await readData<AdminStaffEntry>(response);
      setNotice(`Access updated for ${result.email}.`);
      await reload();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Staff access could not be updated.");
    } finally { setBusy(false); }
  }

  return (
    <section className="staff-workspace" id="staff" aria-labelledby="staff-title">
      <div className="panel-heading"><div><h2 id="staff-title">Staff access</h2><p>Only existing Neon identities can be granted a store role. Every change is audited.</p></div><span className="record-count">{staff?.length ?? 0} identities</span></div>
      {notice && <p className="action-message" role="status">{notice}</p>}
      {error && <p className="action-message is-error" role="alert">{error}</p>}
      {staff === null ? <div className="empty-state"><strong>Staff access service unavailable</strong><p>Refresh after the identity service and product API are available.</p></div> : (
        <>
          <form className="staff-grant-form" onSubmit={grant}>
            <label>Neon Auth subject<input name="subject" required maxLength={255} /></label>
            <label>Verified identity email<input name="email" type="email" required maxLength={254} /></label>
            <label>Role<select name="role" defaultValue="order_operator">{roles.map((item) => <option key={item} value={item}>{item.replaceAll("_", " ")}</option>)}</select></label>
            <label>Reason<input name="reason" required minLength={4} maxLength={300} placeholder="Approved staff access request" /></label>
            <button className="button-primary" type="submit" disabled={busy}>Grant or restore access</button>
          </form>
          {staff.length ? <div className="staff-list">{staff.map((entry) => (
            <form className="staff-entry" key={entry.subject} onSubmit={(event) => { event.preventDefault(); void change(entry, event.currentTarget); }}>
              <div className="staff-entry-identity"><strong>{entry.email}</strong><code>{entry.subject}</code><small>{entry.active ? "Active" : "Revoked"}</small></div>
              <label>Role<select name="role" defaultValue={entry.role}>{roles.map((item) => <option key={item} value={item}>{item.replaceAll("_", " ")}</option>)}</select></label>
              <label>Access<select name="active" defaultValue={String(entry.active)}><option value="true">Active</option><option value="false">Revoked</option></select></label>
              <label className="staff-reason">Reason<input name="reason" required minLength={4} maxLength={300} placeholder="Why is this change needed?" /></label>
              <button className="text-button" type="submit" disabled={busy}>Save access</button>
            </form>
          ))}</div> : <p className="staff-empty">No staff identities are provisioned yet. Create the first administrator through the documented Neon bootstrap, then manage subsequent access here.</p>}
        </>
      )}
    </section>
  );
}
