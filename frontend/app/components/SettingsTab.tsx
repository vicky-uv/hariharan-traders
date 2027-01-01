"use client";

import { FormEvent, useState } from "react";
import { API, BusinessProfile, readError } from "../types";
import {
  buttonStyle,
  descriptionStyle,
  headingStyle,
  inputStyle,
  labelStyle,
  panelStyle,
} from "../styles";

type Props = {
  business: BusinessProfile;
  onSaved: (business: BusinessProfile) => void;
  onNotice: (message: string) => void;
  onError: (message: string) => void;
};

const textAreaStyle: React.CSSProperties = {
  ...inputStyle,
  minHeight: 64,
  resize: "vertical",
  fontFamily: "inherit",
};

export function SettingsTab({ business, onSaved, onNotice, onError }: Props) {
  const [name, setName] = useState(business.name);
  const [phone, setPhone] = useState(business.phone ?? "");
  const [gstin, setGstin] = useState(business.gstin ?? "");
  const [upiId, setUpiId] = useState(business.upi_id ?? "");
  const [address, setAddress] = useState(business.address ?? "");
  const [footer, setFooter] = useState(business.invoice_footer ?? "");
  const [saving, setSaving] = useState(false);

  async function handleSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    onError("");
    onNotice("");
    setSaving(true);
    try {
      const response = await fetch(`${API}/businesses/${business.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          phone: phone.trim() || null,
          gstin: gstin.trim() || null,
          upi_id: upiId.trim() || null,
          address: address.trim() || null,
          invoice_footer: footer.trim() || null,
        }),
      });
      if (!response.ok) throw new Error(await readError(response));
      const updated: BusinessProfile = await response.json();
      onSaved(updated);
      onNotice("Business profile saved. It now appears on bills and statements.");
    } catch (err) {
      onError(err instanceof Error ? err.message : "Could not save business profile");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div style={{ display: "grid", gap: 20, gridTemplateColumns: "repeat(auto-fit, minmax(340px, 1fr))", alignItems: "start" }}>
      <form onSubmit={handleSave} style={panelStyle}>
        <h2 style={headingStyle}>Business & Invoice Profile</h2>
        <p style={descriptionStyle}>
          These details are printed on customer bills and khata statements, and shown in
          the app header. They also let the same system be re-branded for another shop.
        </p>

        <label style={{ display: "block", marginBottom: 14 }}>
          <span style={labelStyle}>Shop / business name</span>
          <input required maxLength={150} value={name} onChange={(e) => setName(e.target.value)} style={inputStyle} />
        </label>

        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12, marginBottom: 14 }}>
          <label style={{ display: "block" }}>
            <span style={labelStyle}>Phone</span>
            <input maxLength={25} placeholder="e.g. 98765 43210" value={phone} onChange={(e) => setPhone(e.target.value)} style={inputStyle} />
          </label>
          <label style={{ display: "block" }}>
            <span style={labelStyle}>GSTIN (optional)</span>
            <input maxLength={20} placeholder="22AAAAA0000A1Z5" value={gstin} onChange={(e) => setGstin(e.target.value.toUpperCase())} style={inputStyle} />
          </label>
        </div>

        <label style={{ display: "block", marginBottom: 14 }}>
          <span style={labelStyle}>UPI ID for QR payments (optional)</span>
          <input maxLength={100} placeholder="e.g. shopname@okhdfcbank" value={upiId} onChange={(e) => setUpiId(e.target.value.trim())} style={inputStyle} />
          <span style={{ fontSize: 12, color: "#667085", display: "block", marginTop: 4 }}>
            A scannable UPI QR is added to unpaid bills when this is set.
          </span>
        </label>

        <label style={{ display: "block", marginBottom: 14 }}>
          <span style={labelStyle}>Address (optional)</span>
          <textarea maxLength={300} value={address} onChange={(e) => setAddress(e.target.value)} style={textAreaStyle} placeholder="Street, town, district, state – pincode" />
        </label>

        <label style={{ display: "block", marginBottom: 16 }}>
          <span style={labelStyle}>Invoice footer note (optional)</span>
          <textarea maxLength={300} value={footer} onChange={(e) => setFooter(e.target.value)} style={textAreaStyle} placeholder="e.g. Goods once sold will not be taken back. Thank you!" />
        </label>

        <button type="submit" disabled={saving} style={{ ...buttonStyle, opacity: saving ? 0.6 : 1 }}>
          {saving ? "Saving…" : "Save profile"}
        </button>
      </form>

      <section style={panelStyle}>
        <h2 style={headingStyle}>Data, Backup & Safety</h2>
        <p style={descriptionStyle}>
          All bills, stock and credit data live in the local PostgreSQL database in
          Docker. Automated backups are configured on this PC.
        </p>
        <ul style={{ margin: 0, paddingLeft: 18, color: "#475467", fontSize: 13, lineHeight: 1.8 }}>
          <li>Daily backup runs at 21:00 via Windows Task Scheduler.</li>
          <li>Dumps are stored in the project&apos;s <code>backups/</code> folder (kept: 14).</li>
          <li>
            Copy <code>scripts/backup-db.ps1</code> output to OneDrive / a USB disk for an
            offsite copy.
          </li>
          <li>
            Verify restores with <code>scripts/restore-db.ps1 -DumpFile &lt;file&gt;</code>{" "}
            (safe drill into a scratch database).
          </li>
          <li>Use Inventory → Stocktake and Customers → Set Opening before go-live.</li>
        </ul>
        <div
          style={{
            marginTop: 16,
            background: "#ecfdf3",
            border: "1px solid #a6f4c5",
            color: "#027a48",
            borderRadius: 8,
            padding: "10px 12px",
            fontSize: 12.5,
            lineHeight: 1.6,
          }}
        >
          Staff logins, roles and the audit trail are managed in the{" "}
          <strong>Staff &amp; Roles</strong> and <strong>Audit Trail</strong> panels below.
          Cashier logins can bill and collect payments but cannot cancel bills, change
          prices/stock, merge customers or view profit reports.
        </div>
      </section>
    </div>
  );
}
