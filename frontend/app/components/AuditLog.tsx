"use client";

import { useCallback, useEffect, useState } from "react";
import { API, AuditLog as AuditLogType, formatDateTime } from "../types";
import { fetchAllPages } from "../api";
import {
  descriptionStyle,
  headingStyle,
  panelStyle,
  secondaryButtonStyle,
  tableStyle,
  tdStyle,
  thStyle,
} from "../styles";
import { Pagination, usePagination } from "./Pagination";

const PAGE_SIZE = 25;

const ACTION_LABELS: Record<string, string> = {
  "auth.login": "Login",
  "auth.login_failed": "Failed login",
  "auth.setup": "Owner setup",
  "sale.create": "Bill created",
  "sale.return": "Return",
  "sale.cancel": "Bill cancelled",
  "payment.create": "Payment",
  "customer.create": "Customer added",
  "customer.update": "Customer edited",
  "customer.merge": "Customers merged",
  "customer.opening_balance": "Opening balance",
  "stocktake.create": "Stocktake",
  "bag.open": "Bag opened",
  "inventory.adjust": "Stock adjustment",
  "sku.create": "SKU created",
  "sku.update": "Price/SKU updated",
  "product.create": "Product created",
  "supplier.create": "Supplier added",
  "staff.create": "Staff added",
  "staff.update": "Staff updated",
  "business.update": "Settings changed",
};

function actionColor(action: string): { bg: string; color: string } {
  if (action.includes("failed") || action.includes("cancel") || action.includes("merge")) {
    return { bg: "#fef3f2", color: "#b42318" };
  }
  if (action.includes("login") || action.includes("setup")) {
    return { bg: "#eff8ff", color: "#175cd3" };
  }
  if (action.includes("sale") || action.includes("payment") || action.includes("return")) {
    return { bg: "#ecfdf3", color: "#027a48" };
  }
  return { bg: "#f2f4f7", color: "#344054" };
}

export function AuditLog({ businessId }: { businessId: number }) {
  const [logs, setLogs] = useState<AuditLogType[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const pager = usePagination(logs, PAGE_SIZE);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const rows = await fetchAllPages<AuditLogType>(
        `${API}/businesses/${businessId}/audit-logs`
      );
      setLogs(rows);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load audit log");
    } finally {
      setLoading(false);
    }
  }, [businessId]);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <section style={panelStyle}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12, flexWrap: "wrap" }}>
        <div>
          <h2 style={headingStyle}>Audit Trail</h2>
          <p style={descriptionStyle}>
            Every bill, payment, return, stock change, price edit, login and staff change is
            recorded with the staff member and time. Newest first.
          </p>
        </div>
        <button type="button" onClick={load} style={secondaryButtonStyle}>
          Refresh
        </button>
      </div>

      {error && (
        <p role="alert" style={{ color: "#b42318", fontSize: 13, fontWeight: 600 }}>{error}</p>
      )}

      <div style={{ overflowX: "auto" }}>
        <table style={tableStyle}>
          <thead>
            <tr>
              <th style={thStyle}>When</th>
              <th style={thStyle}>Staff</th>
              <th style={thStyle}>Action</th>
              <th style={thStyle}>Record</th>
              <th style={thStyle}>Details</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr><td colSpan={5} style={tdStyle}>Loading audit entries…</td></tr>
            ) : pager.pageItems.length === 0 ? (
              <tr><td colSpan={5} style={tdStyle}>No audit entries yet.</td></tr>
            ) : (
              pager.pageItems.map((log) => {
                const colors = actionColor(log.action);
                return (
                  <tr key={log.id}>
                    <td style={{ ...tdStyle, color: "#667085", whiteSpace: "nowrap" }}>
                      {formatDateTime(log.created_at)}
                    </td>
                    <td style={tdStyle}>
                      <strong>{log.actor_name || "System"}</strong>
                    </td>
                    <td style={tdStyle}>
                      <span
                        style={{
                          padding: "3px 9px",
                          borderRadius: 12,
                          fontSize: 11.5,
                          fontWeight: 700,
                          background: colors.bg,
                          color: colors.color,
                          whiteSpace: "nowrap",
                        }}
                      >
                        {ACTION_LABELS[log.action] ?? log.action}
                      </span>
                    </td>
                    <td style={{ ...tdStyle, whiteSpace: "nowrap", color: "#475467" }}>
                      {log.entity_type
                        ? `${log.entity_type}${log.entity_id ? ` #${log.entity_id}` : ""}`
                        : "—"}
                    </td>
                    <td style={{ ...tdStyle, color: "#667085", fontSize: 12 }}>
                      {log.summary || "—"}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {logs.length > PAGE_SIZE && (
        <Pagination
          page={pager.page}
          pageCount={pager.pageCount}
          total={pager.total}
          start={pager.start}
          end={pager.end}
          onPageChange={pager.setPage}
        />
      )}
    </section>
  );
}
