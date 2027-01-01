"use client";

import { FormEvent, Fragment, useCallback, useEffect, useState } from "react";
import {
  API,
  Role,
  ROLE_LABELS,
  StaffUser,
  formatDateTime,
  readError,
} from "../types";
import {
  buttonStyle,
  descriptionStyle,
  headingStyle,
  inputStyle,
  labelStyle,
  panelStyle,
  secondaryButtonStyle,
  tableStyle,
  tdStyle,
  thStyle,
} from "../styles";

type Props = {
  businessId: number;
  onNotice: (msg: string) => void;
  onError: (msg: string) => void;
};

const ROLE_OPTIONS: Role[] = ["owner", "manager", "cashier"];

const roleBadge: Record<Role, { bg: string; color: string }> = {
  owner: { bg: "#eff8ff", color: "#175cd3" },
  manager: { bg: "#f4f3ff", color: "#5925dc" },
  cashier: { bg: "#ecfdf3", color: "#027a48" },
};

export function StaffAdmin({ businessId, onNotice, onError }: Props) {
  const [staff, setStaff] = useState<StaffUser[]>([]);
  const [loading, setLoading] = useState(true);

  const [fullName, setFullName] = useState("");
  const [username, setUsername] = useState("");
  const [role, setRole] = useState<Role>("cashier");
  const [password, setPassword] = useState("");
  const [pin, setPin] = useState("");
  const [saving, setSaving] = useState(false);

  const [resetId, setResetId] = useState<number | null>(null);
  const [resetPassword, setResetPassword] = useState("");
  const [resetPin, setResetPin] = useState("");
  const [savingReset, setSavingReset] = useState(false);

  const load = useCallback(async () => {
    try {
      const response = await fetch(`${API}/businesses/${businessId}/staff`);
      if (!response.ok) throw new Error(await readError(response));
      setStaff(await response.json());
    } catch (err) {
      onError(err instanceof Error ? err.message : "Could not load staff");
    } finally {
      setLoading(false);
    }
  }, [businessId, onError]);

  useEffect(() => {
    load();
  }, [load]);

  async function handleCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    onError("");
    onNotice("");
    if (!password && !pin) {
      onError("Set a temporary password or a numeric PIN for the new staff member.");
      return;
    }
    setSaving(true);
    try {
      const response = await fetch(`${API}/businesses/${businessId}/staff`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          full_name: fullName.trim(),
          username: username.trim(),
          role,
          password: password || null,
          pin: pin || null,
        }),
      });
      if (!response.ok) throw new Error(await readError(response));
      setFullName("");
      setUsername("");
      setPassword("");
      setPin("");
      setRole("cashier");
      onNotice("Staff account created. Share the login details securely.");
      await load();
    } catch (err) {
      onError(err instanceof Error ? err.message : "Could not create staff");
    } finally {
      setSaving(false);
    }
  }

  async function patchStaff(id: number, patch: Partial<StaffUser> & { password?: string; pin?: string }) {
    onError("");
    onNotice("");
    try {
      const response = await fetch(`${API}/businesses/${businessId}/staff/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      if (!response.ok) throw new Error(await readError(response));
      await load();
    } catch (err) {
      onError(err instanceof Error ? err.message : "Could not update staff");
    }
  }

  async function handleReset(id: number) {
    onError("");
    if (!resetPassword && !resetPin) {
      onError("Enter a new password or PIN to reset.");
      return;
    }
    setSavingReset(true);
    try {
      await patchStaff(id, {
        password: resetPassword || undefined,
        pin: resetPin || undefined,
      });
      setResetId(null);
      setResetPassword("");
      setResetPin("");
      onNotice("Credentials updated.");
    } finally {
      setSavingReset(false);
    }
  }

  return (
    <section style={panelStyle}>
      <h2 style={headingStyle}>Staff &amp; Roles</h2>
      <p style={descriptionStyle}>
        Owner has full access. Manager runs stock, prices, reports and refunds but cannot
        change settings or staff. Cashier can bill, collect payments and process returns.
      </p>

      <form
        onSubmit={handleCreate}
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))",
          gap: 10,
          alignItems: "end",
          padding: 14,
          background: "#f9fafb",
          border: "1px solid #eaecf0",
          borderRadius: 10,
          marginBottom: 16,
        }}
      >
        <label style={{ display: "block" }}>
          <span style={labelStyle}>Full name</span>
          <input required value={fullName} onChange={(e) => setFullName(e.target.value)} style={inputStyle} placeholder="e.g. Lakshmi" />
        </label>
        <label style={{ display: "block" }}>
          <span style={labelStyle}>Username</span>
          <input required value={username} onChange={(e) => setUsername(e.target.value)} style={inputStyle} placeholder="e.g. lakshmi" autoComplete="off" />
        </label>
        <label style={{ display: "block" }}>
          <span style={labelStyle}>Role</span>
          <select value={role} onChange={(e) => setRole(e.target.value as Role)} style={inputStyle}>
            {ROLE_OPTIONS.map((r) => (
              <option key={r} value={r}>{ROLE_LABELS[r]}</option>
            ))}
          </select>
        </label>
        <label style={{ display: "block" }}>
          <span style={labelStyle}>Temp password</span>
          <input type="text" value={password} onChange={(e) => setPassword(e.target.value)} style={inputStyle} placeholder="Optional" autoComplete="new-password" />
        </label>
        <label style={{ display: "block" }}>
          <span style={labelStyle}>Cashier PIN</span>
          <input inputMode="numeric" value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))} style={inputStyle} placeholder="4–12 digits" maxLength={12} />
        </label>
        <button type="submit" disabled={saving} style={{ ...buttonStyle, opacity: saving ? 0.6 : 1 }}>
          {saving ? "Adding…" : "+ Add staff"}
        </button>
      </form>

      <div style={{ overflowX: "auto" }}>
        <table style={tableStyle}>
          <thead>
            <tr>
              <th style={thStyle}>Staff</th>
              <th style={thStyle}>Username</th>
              <th style={thStyle}>Role</th>
              <th style={thStyle}>Status</th>
              <th style={thStyle}>Last login</th>
              <th style={thStyle}>Access</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr><td colSpan={6} style={tdStyle}>Loading staff…</td></tr>
            ) : staff.length === 0 ? (
              <tr><td colSpan={6} style={tdStyle}>No staff accounts yet.</td></tr>
            ) : (
              staff.map((member) => {
                const badge = roleBadge[member.role] ?? roleBadge.cashier;
                const isResetting = resetId === member.id;
                return (
                  <Fragment key={member.id}>
                    <tr>
                      <td style={tdStyle}>
                        <strong>{member.full_name}</strong>
                      </td>
                      <td style={tdStyle}>{member.username}</td>
                      <td style={tdStyle}>
                        <select
                          value={member.role}
                          onChange={(e) =>
                            patchStaff(member.id, { role: e.target.value as Role })
                          }
                          style={{ ...inputStyle, width: 120, padding: "6px 8px" }}
                          aria-label={`Role for ${member.full_name}`}
                        >
                          {ROLE_OPTIONS.map((r) => (
                            <option key={r} value={r}>{ROLE_LABELS[r]}</option>
                          ))}
                        </select>
                        <span
                          style={{
                            display: "inline-block",
                            marginLeft: 8,
                            padding: "2px 8px",
                            borderRadius: 12,
                            fontSize: 11,
                            fontWeight: 700,
                            background: badge.bg,
                            color: badge.color,
                          }}
                        >
                          {ROLE_LABELS[member.role]}
                        </span>
                      </td>
                      <td style={tdStyle}>
                        <span
                          style={{
                            fontWeight: 700,
                            color: member.is_active ? "#027a48" : "#b42318",
                          }}
                        >
                          {member.is_active ? "Active" : "Disabled"}
                        </span>
                      </td>
                      <td style={{ ...tdStyle, color: "#667085", whiteSpace: "nowrap" }}>
                        {member.last_login_at ? formatDateTime(member.last_login_at) : "Never"}
                      </td>
                      <td style={tdStyle}>
                        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                          <button
                            type="button"
                            onClick={() =>
                              patchStaff(member.id, { is_active: !member.is_active })
                            }
                            style={{ ...secondaryButtonStyle, padding: "6px 10px", fontSize: 12 }}
                          >
                            {member.is_active ? "Disable" : "Enable"}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setResetId(isResetting ? null : member.id);
                              setResetPassword("");
                              setResetPin("");
                            }}
                            style={{ ...secondaryButtonStyle, padding: "6px 10px", fontSize: 12 }}
                          >
                            {isResetting ? "Close" : "Reset login"}
                          </button>
                        </div>
                      </td>
                    </tr>
                    {isResetting && (
                      <tr key={`${member.id}-reset`}>
                        <td colSpan={6} style={{ ...tdStyle, background: "#f9fafb" }}>
                          <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "flex-end" }}>
                            <label style={{ display: "block" }}>
                              <span style={labelStyle}>New password</span>
                              <input
                                type="text"
                                value={resetPassword}
                                onChange={(e) => setResetPassword(e.target.value)}
                                style={{ ...inputStyle, width: 180 }}
                                placeholder="Leave blank to keep"
                                autoComplete="new-password"
                              />
                            </label>
                            <label style={{ display: "block" }}>
                              <span style={labelStyle}>New PIN</span>
                              <input
                                inputMode="numeric"
                                value={resetPin}
                                onChange={(e) => setResetPin(e.target.value.replace(/\D/g, ""))}
                                style={{ ...inputStyle, width: 130 }}
                                placeholder="Digits only"
                                maxLength={12}
                              />
                            </label>
                            <button
                              type="button"
                              disabled={savingReset}
                              onClick={() => handleReset(member.id)}
                              style={{ ...buttonStyle, padding: "9px 14px", opacity: savingReset ? 0.6 : 1 }}
                            >
                              {savingReset ? "Saving…" : "Save new credentials"}
                            </button>
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
