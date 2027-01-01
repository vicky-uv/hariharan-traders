"use client";

import { FormEvent, useEffect, useState } from "react";
import { API, AuthSession, AuthStatus, readError } from "../types";
import { buttonStyle, inputStyle, labelStyle, panelStyle } from "../styles";
import { saveSession } from "../auth";

type Props = {
  onAuthed: (session: AuthSession) => void;
};

export function AuthScreen({ onAuthed }: Props) {
  const [status, setStatus] = useState<AuthStatus | null>(null);
  const [mode, setMode] = useState<"login" | "setup">("login");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  // Login fields
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");

  // Setup fields
  const [shopName, setShopName] = useState("");
  const [ownerName, setOwnerName] = useState("");
  const [ownerUsername, setOwnerUsername] = useState("owner");
  const [ownerPassword, setOwnerPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");

  useEffect(() => {
    let cancelled = false;
    fetch(`${API}/auth/status`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data: AuthStatus | null) => {
        if (cancelled || !data) return;
        setStatus(data);
        if (data.setup_required) {
          setMode("setup");
          setShopName(data.business_name ?? "");
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  async function handleLogin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setBusy(true);
    try {
      const response = await fetch(`${API}/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: username.trim(), password }),
      });
      if (!response.ok) throw new Error(await readError(response));
      const session: AuthSession = await response.json();
      saveSession(session);
      onAuthed(session);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Login failed");
    } finally {
      setBusy(false);
    }
  }

  async function handleSetup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    if (ownerPassword.length < 6) {
      setError("Owner password must be at least 6 characters.");
      return;
    }
    if (ownerPassword !== confirmPassword) {
      setError("Passwords do not match.");
      return;
    }
    setBusy(true);
    try {
      const response = await fetch(`${API}/auth/setup`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          business_name: shopName.trim() || null,
          full_name: ownerName.trim(),
          username: ownerUsername.trim(),
          password: ownerPassword,
        }),
      });
      if (!response.ok) throw new Error(await readError(response));
      const session: AuthSession = await response.json();
      saveSession(session);
      onAuthed(session);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Setup failed");
    } finally {
      setBusy(false);
    }
  }

  const shopTitle = status?.business_name || "Hariharan Traders";

  return (
    <main
      style={{
        minHeight: "100vh",
        display: "grid",
        placeItems: "center",
        padding: "24px 16px",
        background: "linear-gradient(160deg, #f2f6ff 0%, #f9fafb 55%)",
      }}
    >
      <div style={{ width: "100%", maxWidth: 440 }}>
        <div style={{ textAlign: "center", marginBottom: 18 }}>
          <p
            style={{
              color: "#175cd3",
              margin: "0 0 6px",
              fontSize: 12,
              fontWeight: 800,
              letterSpacing: 1.4,
            }}
          >
            RICE SHOP BILLING &amp; CREDIT
          </p>
          <h1 style={{ margin: 0, fontSize: 26, color: "#18212f" }}>{shopTitle}</h1>
          <p style={{ color: "#667085", fontSize: 13.5, margin: "8px 0 0" }}>
            {mode === "setup"
              ? "Create the owner login to secure billing, stock and credit."
              : "Sign in to open the billing counter."}
          </p>
        </div>

        <section style={panelStyle}>
          {error && (
            <p
              role="alert"
              style={{
                margin: "0 0 14px",
                padding: "10px 12px",
                borderRadius: 8,
                background: "#fef3f2",
                color: "#b42318",
                fontSize: 13,
                fontWeight: 600,
              }}
            >
              {error}
            </p>
          )}

          {mode === "setup" ? (
            <form onSubmit={handleSetup}>
              {status?.business_name ? (
                <div
                  style={{
                    background: "#f9fafb",
                    border: "1px solid #eaecf0",
                    borderRadius: 8,
                    padding: "10px 12px",
                    fontSize: 13,
                    color: "#475467",
                    marginBottom: 14,
                  }}
                >
                  Setting up the owner account for{" "}
                  <strong>{status.business_name}</strong>. Your existing bills,
                  stock and customers are untouched.
                </div>
              ) : (
                <label style={{ display: "block", marginBottom: 13 }}>
                  <span style={labelStyle}>Shop / business name</span>
                  <input
                    value={shopName}
                    onChange={(e) => setShopName(e.target.value)}
                    maxLength={150}
                    placeholder="e.g. Sri Murugan Rice Traders"
                    style={inputStyle}
                  />
                </label>
              )}

              <label style={{ display: "block", marginBottom: 13 }}>
                <span style={labelStyle}>Owner full name</span>
                <input
                  required
                  value={ownerName}
                  onChange={(e) => setOwnerName(e.target.value)}
                  maxLength={150}
                  placeholder="e.g. Vicky"
                  style={inputStyle}
                />
              </label>
              <label style={{ display: "block", marginBottom: 13 }}>
                <span style={labelStyle}>Owner username</span>
                <input
                  required
                  value={ownerUsername}
                  onChange={(e) => setOwnerUsername(e.target.value)}
                  maxLength={60}
                  autoComplete="username"
                  style={inputStyle}
                />
              </label>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, marginBottom: 16 }}>
                <label style={{ display: "block" }}>
                  <span style={labelStyle}>Password</span>
                  <input
                    required
                    type="password"
                    value={ownerPassword}
                    onChange={(e) => setOwnerPassword(e.target.value)}
                    minLength={6}
                    autoComplete="new-password"
                    style={inputStyle}
                  />
                </label>
                <label style={{ display: "block" }}>
                  <span style={labelStyle}>Confirm password</span>
                  <input
                    required
                    type="password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    minLength={6}
                    autoComplete="new-password"
                    style={inputStyle}
                  />
                </label>
              </div>
              <button
                type="submit"
                disabled={busy || status === null}
                style={{ ...buttonStyle, width: "100%", opacity: busy ? 0.6 : 1 }}
              >
                {busy ? "Creating owner…" : "Create owner & enter"}
              </button>
            </form>
          ) : (
            <form onSubmit={handleLogin}>
              <label style={{ display: "block", marginBottom: 13 }}>
                <span style={labelStyle}>Username</span>
                <input
                  required
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  maxLength={60}
                  autoComplete="username"
                  placeholder="owner or staff username"
                  style={inputStyle}
                />
              </label>
              <label style={{ display: "block", marginBottom: 16 }}>
                <span style={labelStyle}>Password or PIN</span>
                <input
                  required
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  maxLength={200}
                  autoComplete="current-password"
                  style={inputStyle}
                />
                <span style={{ fontSize: 12, color: "#667085", display: "block", marginTop: 4 }}>
                  Cashier staff can sign in with their numeric PIN.
                </span>
              </label>
              <button
                type="submit"
                disabled={busy}
                style={{ ...buttonStyle, width: "100%", opacity: busy ? 0.6 : 1 }}
              >
                {busy ? "Signing in…" : "Sign in"}
              </button>
            </form>
          )}
        </section>

        <p style={{ textAlign: "center", color: "#98a2b3", fontSize: 12, marginTop: 16 }}>
          Access is restricted to authorised shop staff. All bill, stock and
          credit actions are recorded in the audit log.
        </p>
      </div>
    </main>
  );
}
