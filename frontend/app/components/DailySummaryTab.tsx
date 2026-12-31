"use client";

import { useCallback, useEffect, useState } from "react";
import { API, DailySummary, formatKg, formatMoney, readError } from "../types";
import {
  buttonStyle,
  descriptionStyle,
  headingStyle,
  inputStyle,
  panelStyle,
  secondaryButtonStyle,
  tableStyle,
  tdStyle,
  thStyle,
} from "../styles";

type Period = "daily" | "weekly" | "monthly" | "custom";

type Props = {
  businessId: number;
  refreshSignal: number;
  onError: (err: string) => void;
};

function todayLocalISO(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function DailySummaryTab({ businessId, refreshSignal, onError }: Props) {
  const [period, setPeriod] = useState<Period>("daily");
  const [reportDate, setReportDate] = useState(todayLocalISO);
  const [startDate, setStartDate] = useState(todayLocalISO);
  const [endDate, setEndDate] = useState(todayLocalISO);
  const [summary, setSummary] = useState<DailySummary | null>(null);
  const [loading, setLoading] = useState(true);

  const fetchSummary = useCallback(async () => {
    setLoading(true);
    try {
      const url =
        period === "custom"
          ? `${API}/businesses/${businessId}/reports/summary?period=custom&start_date=${encodeURIComponent(startDate)}&end_date=${encodeURIComponent(endDate)}`
          : `${API}/businesses/${businessId}/reports/summary?period=${period}&report_date=${encodeURIComponent(reportDate)}`;
      const response = await fetch(url);
      if (!response.ok) throw new Error(await readError(response));
      const data: DailySummary = await response.json();
      setSummary(data);
    } catch (err) {
      onError(err instanceof Error ? err.message : "Could not load sales summary");
    } finally {
      setLoading(false);
    }
  }, [businessId, period, reportDate, startDate, endDate, onError]);

  useEffect(() => {
    fetchSummary();
  }, [fetchSummary, refreshSignal]);

  const rangeLabel = summary
    ? summary.start_date === summary.end_date
      ? summary.start_date
      : `${summary.start_date} to ${summary.end_date}`
    : reportDate;

  const periodTitle =
    period === "daily"
      ? "Daily Closing Summary"
      : period === "weekly"
      ? "Weekly Sales Summary"
      : period === "monthly"
      ? "Monthly Sales Summary"
      : "Custom Range Sales Summary";

  return (
    <div style={{ display: "grid", gap: 20 }}>
      <section style={panelStyle}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 12 }}>
          <div>
            <h2 style={headingStyle}>{periodTitle}</h2>
            <p style={{ ...descriptionStyle, marginBottom: 0 }}>
              Showing period: <strong>{rangeLabel}</strong> · Sales, cash/UPI collections, credit issued, estimated margin &amp; low stock.
            </p>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <div style={{ display: "flex", gap: 4 }}>
              {(["daily", "weekly", "monthly", "custom"] as Period[]).map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => setPeriod(p)}
                  style={{
                    ...(period === p ? buttonStyle : secondaryButtonStyle),
                    padding: "8px 12px",
                    fontSize: 13,
                    textTransform: "capitalize",
                  }}
                >
                  {p}
                </button>
              ))}
            </div>
            {period === "custom" ? (
              <>
                <input
                  type="date"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  aria-label="Start date"
                  style={{ ...inputStyle, width: 150 }}
                />
                <span style={{ fontSize: 13, color: "#667085" }}>to</span>
                <input
                  type="date"
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  aria-label="End date"
                  style={{ ...inputStyle, width: 150 }}
                />
              </>
            ) : (
              <input
                type="date"
                value={reportDate}
                onChange={(e) => setReportDate(e.target.value)}
                style={{ ...inputStyle, width: 155 }}
              />
            )}
            <button type="button" onClick={fetchSummary} style={secondaryButtonStyle}>
              Reload
            </button>
          </div>
        </div>

        {loading && <p style={{ color: "#667085", marginTop: 18 }}>Loading summary…</p>}

        {!loading && summary && (
          <>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))", gap: 14, marginTop: 18 }}>
              <SummaryCard
                label="Confirmed Sales"
                value={formatMoney(summary.total_sales_amount)}
                sub={`${summary.bills_count} bills · ${summary.total_packs_sold} bags · ${Number(summary.total_kg_sold).toLocaleString("en-IN", { maximumFractionDigits: 2 })} kg sold${summary.cancelled_count > 0 ? ` · ${summary.cancelled_count} cancelled` : ""}`}
              />
              <SummaryCard
                label="Total Collected (Net)"
                value={formatMoney(summary.total_collected)}
                accent="#027a48"
                sub={`Cash ${formatMoney(summary.cash_collected)} · UPI ${formatMoney(summary.upi_collected)}`}
              />
              <SummaryCard
                label="New Credit Given"
                value={formatMoney(summary.new_credit_given)}
                accent={Number(summary.new_credit_given) > 0 ? "#b42318" : "#18212f"}
                sub={`Card ${formatMoney(summary.card_collected)} · Bank ${formatMoney(summary.bank_transfer_collected)}`}
              />
              <SummaryCard
                label="Estimated Gross Profit"
                value={formatMoney(summary.estimated_profit)}
                accent="#175cd3"
                sub={
                  summary.items_missing_cost_count > 0
                    ? `Est. cost ${formatMoney(summary.estimated_cost)} (${summary.items_missing_cost_count} sold items missing purchase cost)`
                    : `Est. cost ${formatMoney(summary.estimated_cost)}`
                }
              />
            </div>

            <div style={{ marginTop: 18, padding: 14, borderRadius: 10, background: "#f9fafb", border: "1px solid #eaecf0", fontSize: 13, color: "#475467" }}>
              <strong>Payment Breakdown (includes credit dues collected &amp; refunds for {rangeLabel}):</strong>{" "}
              Cash <strong>{formatMoney(summary.cash_collected)}</strong> · UPI{" "}
              <strong>{formatMoney(summary.upi_collected)}</strong> · Card{" "}
              <strong>{formatMoney(summary.card_collected)}</strong> · Bank Transfer{" "}
              <strong>{formatMoney(summary.bank_transfer_collected)}</strong>
            </div>
          </>
        )}
      </section>

      {!loading && summary && (
        <section style={panelStyle}>
          <h2 style={headingStyle}>Low Stock Reorder Alert</h2>
          <p style={descriptionStyle}>SKUs at or below their reorder level (sealed bags plus loose kg) that may need restocking from the mill.</p>
          {summary.low_stock_skus.length === 0 ? (
            <p style={{ color: "#027a48", fontSize: 13, fontWeight: 600 }}>All active SKUs are above their reorder level.</p>
          ) : (
            <div style={{ overflowX: "auto" }}>
              <table style={tableStyle}>
                <thead>
                  <tr>
                    <th style={thStyle}>Product</th>
                    <th style={thStyle}>SKU</th>
                    <th style={thStyle}>Pack Size</th>
                    <th style={thStyle}>Bags / Loose</th>
                    <th style={thStyle}>Total Weight</th>
                  </tr>
                </thead>
                <tbody>
                  {summary.low_stock_skus.map((sku) => (
                    <tr key={sku.id}>
                      <td style={tdStyle}><strong>{sku.product_name}</strong></td>
                      <td style={tdStyle}>{sku.sku}</td>
                      <td style={tdStyle}>{Number(sku.pack_size_kg)} kg</td>
                      <td style={{ ...tdStyle, fontWeight: 700, color: sku.stock_kg === "0.000" || Number(sku.stock_kg) <= 0 ? "#b42318" : "#b54708", whiteSpace: "nowrap" }}>
                        {sku.stock_packs} bags · {formatKg(sku.loose_stock_kg)} kg loose
                      </td>
                      <td style={tdStyle}>{formatKg(sku.stock_kg)} kg</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </div>
  );
}

function SummaryCard({
  label,
  value,
  sub,
  accent,
}: {
  label: string;
  value: string;
  sub: string;
  accent?: string;
}) {
  return (
    <div style={{ border: "1px solid #e4e7ec", borderRadius: 10, padding: 16, background: "white" }}>
      <p style={{ margin: "0 0 6px", fontSize: 13, color: "#667085" }}>{label}</p>
      <strong style={{ fontSize: 22, color: accent ?? "#18212f", display: "block", marginBottom: 6 }}>{value}</strong>
      <p style={{ margin: 0, fontSize: 12, color: "#667085", lineHeight: 1.4 }}>{sub}</p>
    </div>
  );
}
