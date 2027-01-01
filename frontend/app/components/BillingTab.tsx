"use client";

import { FormEvent, useMemo, useState } from "react";
import {
  API,
  BusinessProfile,
  Customer,
  Role,
  SKU,
  Sale,
  formatDateTime,
  formatKg,
  formatMoney,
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
import { CustomerPicker } from "./CustomerPicker";
import { SkuPicker } from "./SkuPicker";
import { Pagination, usePagination } from "./Pagination";
import { UpiQr, buildUpiUri } from "./UpiQr";

const BILLS_PAGE_SIZE = 25;

type DraftUnit = "bags" | "kg";

type DraftLine = {
  key: number;
  skuId: string;
  unit: DraftUnit;
  quantity: string;
  unitPrice: string;
};

type Props = {
  businessId: number;
  business: BusinessProfile | null;
  skus: SKU[];
  customers: Customer[];
  sales: Sale[];
  role: Role;
  onRefresh: () => Promise<void>;
  onNotice: (msg: string) => void;
  onError: (err: string) => void;
};

function defaultPriceForSku(sku: SKU | undefined, customerType: "retail" | "wholesale" | null): string {
  if (!sku) return "";
  if (customerType === "wholesale" && sku.wholesale_price !== null) {
    return sku.wholesale_price;
  }
  return sku.selling_price ?? "";
}

// Loose rice is priced per kg; the default rate is the applicable bag price
// divided by the bag's kg size (rounded to paise), matching the backend.
function kgPriceForSku(sku: SKU | undefined, customerType: "retail" | "wholesale" | null): string {
  if (!sku) return "";
  const bagPrice = defaultPriceForSku(sku, customerType);
  if (bagPrice === "") return "";
  const perKg = Number(bagPrice) / Number(sku.pack_size_kg);
  return Number.isFinite(perKg) ? perKg.toFixed(2) : "";
}

function defaultPriceForLine(
  sku: SKU | undefined,
  customerType: "retail" | "wholesale" | null,
  unit: DraftUnit
): string {
  return unit === "kg" ? kgPriceForSku(sku, customerType) : defaultPriceForSku(sku, customerType);
}

// If a SKU has no sealed bags but still has loose kg in the bin, start in kg mode.
function defaultUnitForSku(sku: SKU | undefined): DraftUnit {
  if (sku && sku.stock_packs <= 0 && Number(sku.loose_stock_kg) > 0) return "kg";
  return "bags";
}

function makeDraftLine(
  key: number,
  sku: SKU | undefined,
  customerType: "retail" | "wholesale" | null
): DraftLine {
  const unit = defaultUnitForSku(sku);
  return {
    key,
    skuId: sku ? String(sku.id) : "",
    unit,
    quantity: "1",
    unitPrice: defaultPriceForLine(sku, customerType, unit),
  };
}

export function BillingTab({
  businessId,
  business,
  skus,
  customers,
  sales,
  role,
  onRefresh,
  onNotice,
  onError,
}: Props) {
  const canCancelBills = role === "owner" || role === "manager";
  const firstAvailableSku =
    skus.find((s) => s.stock_packs > 0 || Number(s.loose_stock_kg) > 0) ?? skus[0];
  const billsPager = usePagination(sales, BILLS_PAGE_SIZE);

  const [customerId, setCustomerId] = useState("");
  const [walkInName, setWalkInName] = useState("");
  const [walkInPhone, setWalkInPhone] = useState("");
  const [lines, setLines] = useState<DraftLine[]>(() => [makeDraftLine(1, firstAvailableSku, null)]);
  const [nextKey, setNextKey] = useState(2);

  const [discountAmount, setDiscountAmount] = useState("");
  const [extraCharges, setExtraCharges] = useState("");
  const [extraChargesLabel, setExtraChargesLabel] = useState("Loading / Transport");
  const [paymentMode, setPaymentMode] = useState<"full" | "partial" | "credit">("full");
  const [partialPaid, setPartialPaid] = useState("");
  const [paymentMethod, setPaymentMethod] = useState<"cash" | "upi" | "card" | "bank_transfer">("cash");
  const [paymentReference, setPaymentReference] = useState("");
  const [notes, setNotes] = useState("");
  const [savingBill, setSavingBill] = useState(false);

  const [showQuickCustomer, setShowQuickCustomer] = useState(false);
  const [quickName, setQuickName] = useState("");
  const [quickPhone, setQuickPhone] = useState("");
  const [quickType, setQuickType] = useState<"retail" | "wholesale">("wholesale");
  const [savingCustomer, setSavingCustomer] = useState(false);

  const [activeBill, setActiveBill] = useState<Sale | null>(null);
  const [cancellingBillId, setCancellingBillId] = useState<number | null>(null);
  const [cancelReason, setCancelReason] = useState("");
  const [submittingCancel, setSubmittingCancel] = useState(false);

  const [returningBillId, setReturningBillId] = useState<number | null>(null);
  const [returnQtyMap, setReturnQtyMap] = useState<Record<number, string>>({});
  const [returnReason, setReturnReason] = useState("");
  const [submittingReturn, setSubmittingReturn] = useState(false);

  const selectedCustomer = customers.find((c) => String(c.id) === customerId) ?? null;
  const activeCustomerType = selectedCustomer?.customer_type ?? null;

  const itemsSubtotal = useMemo(() => {
    return lines.reduce((sum, line) => {
      const qty = Number(line.quantity) || 0;
      const price = Number(line.unitPrice) || 0;
      return sum + qty * price;
    }, 0);
  }, [lines]);

  const discountVal = Math.max(0, Number(discountAmount) || 0);
  const extraVal = Math.max(0, Number(extraCharges) || 0);
  const billTotal = Math.max(0, itemsSubtotal - discountVal + extraVal);

  const paidNow = useMemo(() => {
    if (paymentMode === "full") return billTotal;
    if (paymentMode === "credit") return 0;
    const val = Number(partialPaid);
    return Number.isNaN(val) ? 0 : Math.max(0, val);
  }, [paymentMode, billTotal, partialPaid]);

  const balanceDue = Math.max(0, billTotal - paidNow);

  function handleCustomerChange(newCustomerId: string) {
    setCustomerId(newCustomerId);
    const nextCustomer = customers.find((c) => String(c.id) === newCustomerId);
    const nextType = nextCustomer?.customer_type ?? null;
    if (!newCustomerId && paymentMode !== "full") {
      setPaymentMode("full");
    }
    setLines((prev) =>
      prev.map((line) => {
        const sku = skus.find((s) => String(s.id) === line.skuId);
        return {
          ...line,
          unitPrice: defaultPriceForLine(sku, nextType, line.unit),
        };
      })
    );
  }

  function handleSkuChange(lineKey: number, newSkuId: string) {
    const sku = skus.find((s) => String(s.id) === newSkuId);
    setLines((prev) =>
      prev.map((line) =>
        line.key === lineKey
          ? {
              ...line,
              skuId: newSkuId,
              unitPrice: defaultPriceForLine(sku, activeCustomerType, line.unit),
            }
          : line
      )
    );
  }

  function handleUnitChange(lineKey: number, unit: DraftUnit) {
    setLines((prev) =>
      prev.map((line) => {
        if (line.key !== lineKey || line.unit === unit) return line;
        const sku = skus.find((s) => String(s.id) === line.skuId);
        return {
          ...line,
          unit,
          quantity: "1",
          unitPrice: defaultPriceForLine(sku, activeCustomerType, unit),
        };
      })
    );
  }

  function addLine() {
    const candidate =
      skus.find((s) => s.stock_packs > 0 || Number(s.loose_stock_kg) > 0) ?? skus[0];
    setLines((prev) => [...prev, makeDraftLine(nextKey, candidate, activeCustomerType)]);
    setNextKey((k) => k + 1);
  }

  function removeLine(lineKey: number) {
    setLines((prev) => (prev.length <= 1 ? prev : prev.filter((l) => l.key !== lineKey)));
  }

  async function handleQuickAddCustomer(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    onError("");
    setSavingCustomer(true);
    try {
      const response = await fetch(`${API}/businesses/${businessId}/customers`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: quickName.trim(),
          phone: quickPhone.trim() || null,
          customer_type: quickType,
        }),
      });
      if (!response.ok) throw new Error(await readError(response));
      const created: Customer = await response.json();
      await onRefresh();
      handleCustomerChange(String(created.id));
      setQuickName("");
      setQuickPhone("");
      setShowQuickCustomer(false);
      onNotice(`Customer "${created.name}" created and selected.`);
    } catch (err) {
      onError(err instanceof Error ? err.message : "Could not add customer");
    } finally {
      setSavingCustomer(false);
    }
  }

  async function handleCreateSale(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    onError("");
    onNotice("");
    setSavingBill(true);
    try {
      const payload = {
        customer_id: customerId ? Number(customerId) : null,
        walk_in_name: customerId ? null : (walkInName.trim() || null),
        walk_in_phone: customerId ? null : (walkInPhone.trim() || null),
        channel: "in_store",
        items: lines.map((line) => {
          const unitPrice = line.unitPrice === "" ? null : Number(line.unitPrice).toFixed(2);
          return line.unit === "kg"
            ? {
                sku_id: Number(line.skuId),
                quantity_kg: Number(line.quantity),
                unit_price: unitPrice,
              }
            : {
                sku_id: Number(line.skuId),
                quantity_packs: Number(line.quantity),
                unit_price: unitPrice,
              };
        }),
        discount_amount: discountVal.toFixed(2),
        extra_charges: extraVal.toFixed(2),
        extra_charges_label: extraVal > 0 ? (extraChargesLabel.trim() || "Loading / Transport") : null,
        paid_amount: paidNow.toFixed(2),
        payment_method: paymentMethod,
        payment_reference: paymentReference.trim() || null,
        notes: notes.trim() || null,
      };
      const response = await fetch(`${API}/businesses/${businessId}/sales`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!response.ok) throw new Error(await readError(response));
      const created: Sale = await response.json();
      await onRefresh();
      setActiveBill(created);
      setWalkInName("");
      setWalkInPhone("");
      setDiscountAmount("");
      setExtraCharges("");
      setExtraChargesLabel("Loading / Transport");
      setPaymentMode("full");
      setPartialPaid("");
      setPaymentReference("");
      setNotes("");
      setLines([makeDraftLine(nextKey, firstAvailableSku, activeCustomerType)]);
      setNextKey((k) => k + 1);
      onNotice(`Bill ${created.bill_number} created (${formatMoney(created.total_amount)}).`);
    } catch (err) {
      onError(err instanceof Error ? err.message : "Could not create bill");
    } finally {
      setSavingBill(false);
    }
  }

  async function handleCancelBill(saleId: number) {
    onError("");
    onNotice("");
    setSubmittingCancel(true);
    try {
      const response = await fetch(`${API}/businesses/${businessId}/sales/${saleId}/cancel`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          reason: cancelReason.trim() || null,
        }),
      });
      if (!response.ok) throw new Error(await readError(response));
      const updated: Sale = await response.json();
      await onRefresh();
      if (activeBill && activeBill.id === updated.id) {
        setActiveBill(updated);
      }
      setCancellingBillId(null);
      setCancelReason("");
      onNotice(`Bill ${updated.bill_number} cancelled. Stock has been restored to inventory.`);
    } catch (err) {
      onError(err instanceof Error ? err.message : "Could not cancel bill");
    } finally {
      setSubmittingCancel(false);
    }
  }

  function startPartialReturn(sale: Sale) {
    setCancellingBillId(null);
    setReturningBillId(sale.id);
    setReturnReason("");
    const initialMap: Record<number, string> = {};
    for (const item of sale.items) {
      initialMap[item.id] = "0";
    }
    setReturnQtyMap(initialMap);
  }

  async function handleReturnItems(sale: Sale) {
    onError("");
    onNotice("");
    const itemsToReturn: Array<
      { sale_item_id: number; quantity_packs: number } | { sale_item_id: number; quantity_kg: number }
    > = [];
    for (const item of sale.items) {
      const qty = Number(returnQtyMap[item.id] || 0);
      if (!(qty > 0)) continue;
      if (item.quantity_kg !== null) {
        itemsToReturn.push({ sale_item_id: item.id, quantity_kg: qty });
      } else {
        itemsToReturn.push({ sale_item_id: item.id, quantity_packs: qty });
      }
    }

    if (itemsToReturn.length === 0) {
      onError("Enter at least 1 bag or kg to return.");
      return;
    }

    setSubmittingReturn(true);
    try {
      const response = await fetch(`${API}/businesses/${businessId}/sales/${sale.id}/return`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          items: itemsToReturn,
          reason: returnReason.trim() || null,
        }),
      });
      if (!response.ok) throw new Error(await readError(response));
      const updated: Sale = await response.json();
      await onRefresh();
      if (activeBill && activeBill.id === updated.id) {
        setActiveBill(updated);
      }
      setReturningBillId(null);
      setReturnQtyMap({});
      setReturnReason("");
      onNotice(`Return recorded on ${updated.bill_number}. Stock and balance updated.`);
    } catch (err) {
      onError(err instanceof Error ? err.message : "Could not process return");
    } finally {
      setSubmittingReturn(false);
    }
  }

  return (
    <div style={{ display: "grid", gap: 20 }}>
      <section className="no-print" style={panelStyle}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12, flexWrap: "wrap", marginBottom: 14 }}>
          <div>
            <h2 style={headingStyle}>Create Simple Bill (POS)</h2>
            <p style={{ ...descriptionStyle, marginBottom: 0 }}>
              Select a retail or wholesale customer, add sealed bags or loose kg, and record full, partial, or credit (udhaar) payment.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowQuickCustomer((v) => !v)}
            style={secondaryButtonStyle}
          >
            {showQuickCustomer ? "Close quick customer" : "+ Quick add customer"}
          </button>
        </div>

        {showQuickCustomer && (
          <form
            onSubmit={handleQuickAddCustomer}
            style={{ background: "#f9fafb", border: "1px solid #e4e7ec", borderRadius: 10, padding: 14, marginBottom: 16 }}
          >
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 10, alignItems: "end" }}>
              <label style={{ display: "block" }}>
                <span style={labelStyle}>Customer name</span>
                <input required placeholder="e.g. Murugan Stores" value={quickName} onChange={(e) => setQuickName(e.target.value)} style={inputStyle} />
              </label>
              <label style={{ display: "block" }}>
                <span style={labelStyle}>Phone</span>
                <input placeholder="Optional" value={quickPhone} onChange={(e) => setQuickPhone(e.target.value)} style={inputStyle} />
              </label>
              <label style={{ display: "block" }}>
                <span style={labelStyle}>Type</span>
                <select value={quickType} onChange={(e) => setQuickType(e.target.value as "retail" | "wholesale")} style={inputStyle}>
                  <option value="wholesale">Wholesale</option>
                  <option value="retail">Retail</option>
                </select>
              </label>
              <button disabled={savingCustomer} style={buttonStyle}>
                {savingCustomer ? "Saving…" : "Save & Select"}
              </button>
            </div>
          </form>
        )}

        <form onSubmit={handleCreateSale}>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: 14, marginBottom: 16 }}>
            <div style={{ display: "block" }}>
              <span style={labelStyle}>Customer</span>
              <CustomerPicker
                businessId={businessId}
                customers={customers}
                selectedCustomerId={customerId}
                onSelect={(id) => handleCustomerChange(id)}
              />
            </div>
            {!customerId && (
              <>
                <label style={{ display: "block" }}>
                  <span style={labelStyle}>Walk-in name (for bill print)</span>
                  <input
                    maxLength={150}
                    placeholder="Optional — e.g. Ramesh"
                    value={walkInName}
                    onChange={(e) => setWalkInName(e.target.value)}
                    style={inputStyle}
                  />
                </label>
                <label style={{ display: "block" }}>
                  <span style={labelStyle}>Walk-in phone (optional)</span>
                  <input
                    maxLength={25}
                    placeholder="Optional — e.g. 9876543210"
                    value={walkInPhone}
                    onChange={(e) => setWalkInPhone(e.target.value)}
                    style={inputStyle}
                  />
                </label>
              </>
            )}
            <div style={{ display: "flex", alignItems: "center", gap: 10, paddingTop: 22 }}>
              <span
                style={{
                  padding: "6px 12px",
                  borderRadius: 16,
                  fontSize: 13,
                  fontWeight: 600,
                  background: activeCustomerType === "wholesale" ? "#eff8ff" : "#f2f4f7",
                  color: activeCustomerType === "wholesale" ? "#175cd3" : "#344054",
                }}
              >
                Pricing tier: {activeCustomerType === "wholesale" ? "Wholesale" : "Retail"}
              </span>
              {selectedCustomer && Number(selectedCustomer.outstanding_balance) > 0 && (
                <span style={{ fontSize: 13, color: "#b42318", fontWeight: 600 }}>
                  Existing due: {formatMoney(selectedCustomer.outstanding_balance)}
                </span>
              )}
            </div>
          </div>

          <div style={{ overflowX: "auto", marginBottom: 14 }}>
            <table style={tableStyle}>
              <thead>
                <tr>
                  <th style={thStyle}>Rice SKU</th>
                  <th style={thStyle}>Quantity</th>
                  <th style={thStyle}>Weight</th>
                  <th style={thStyle}>Rate (₹)</th>
                  <th style={thStyle}>Line Total</th>
                  <th style={thStyle}></th>
                </tr>
              </thead>
              <tbody>
                {lines.map((line) => {
                  const sku = skus.find((s) => String(s.id) === line.skuId);
                  const qty = Number(line.quantity) || 0;
                  const price = Number(line.unitPrice) || 0;
                  const isKg = line.unit === "kg";
                  const lineKg = sku
                    ? isKg
                      ? qty
                      : qty * Number(sku.pack_size_kg)
                    : 0;
                  const looseAvailable = sku ? Number(sku.loose_stock_kg) : 0;
                  const outOfStock = sku
                    ? isKg
                      ? qty > looseAvailable
                      : qty > sku.stock_packs
                    : false;
                  return (
                    <tr key={line.key}>
                      <td style={{ ...tdStyle, minWidth: 300 }}>
                        <SkuPicker
                          skus={skus}
                          selectedSkuId={line.skuId}
                          customerType={activeCustomerType}
                          onSelect={(newId) => handleSkuChange(line.key, newId)}
                        />
                        {outOfStock && (
                          <span style={{ fontSize: 12, color: "#b42318", display: "block", marginTop: 4 }}>
                            {isKg
                              ? `Only ${Number(sku?.loose_stock_kg ?? 0).toLocaleString("en-IN", { maximumFractionDigits: 3 })} kg loose in stock`
                              : `Only ${sku?.stock_packs} bags in stock`}
                          </span>
                        )}
                        {!outOfStock && isKg && sku && (
                          <span style={{ fontSize: 11.5, color: "#667085", display: "block", marginTop: 4 }}>
                            {Number(sku.loose_stock_kg).toLocaleString("en-IN", { maximumFractionDigits: 3 })} kg loose available
                          </span>
                        )}
                      </td>
                      <td style={{ ...tdStyle, minWidth: 128 }}>
                        <div
                          style={{
                            display: "inline-flex",
                            border: "1px solid #d0d5dd",
                            borderRadius: 7,
                            overflow: "hidden",
                            marginBottom: 6,
                          }}
                        >
                          {(["bags", "kg"] as const).map((u) => (
                            <button
                              key={u}
                              type="button"
                              onClick={() => handleUnitChange(line.key, u)}
                              style={{
                                border: "none",
                                padding: "3px 12px",
                                fontSize: 11.5,
                                fontWeight: 700,
                                cursor: "pointer",
                                background: line.unit === u ? "#175cd3" : "#ffffff",
                                color: line.unit === u ? "#ffffff" : "#475467",
                              }}
                            >
                              {u === "bags" ? "Bags" : "Kg"}
                            </button>
                          ))}
                        </div>
                        <input
                          required
                          type="number"
                          min={isKg ? "0.001" : "1"}
                          step={isKg ? "0.001" : "1"}
                          value={line.quantity}
                          onChange={(e) =>
                            setLines((prev) =>
                              prev.map((l) => (l.key === line.key ? { ...l, quantity: e.target.value } : l))
                            )
                          }
                          style={inputStyle}
                        />
                      </td>
                      <td style={{ ...tdStyle, whiteSpace: "nowrap" }}>
                        {lineKg.toLocaleString("en-IN", { maximumFractionDigits: 3 })} kg
                      </td>
                      <td style={{ ...tdStyle, width: 140 }}>
                        <input
                          required
                          type="number"
                          min="0"
                          step="0.01"
                          placeholder="0.00"
                          value={line.unitPrice}
                          onChange={(e) =>
                            setLines((prev) =>
                              prev.map((l) => (l.key === line.key ? { ...l, unitPrice: e.target.value } : l))
                            )
                          }
                          style={inputStyle}
                        />
                        <span style={{ fontSize: 11, color: "#667085" }}>
                          per {isKg ? "kg" : "bag"}
                        </span>
                      </td>
                      <td style={{ ...tdStyle, fontWeight: 700, whiteSpace: "nowrap" }}>
                        {formatMoney(qty * price)}
                      </td>
                      <td style={tdStyle}>
                        <button
                          type="button"
                          onClick={() => removeLine(line.key)}
                          disabled={lines.length <= 1}
                          style={{ ...secondaryButtonStyle, padding: "6px 10px", opacity: lines.length <= 1 ? 0.4 : 1 }}
                        >
                          Remove
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <button type="button" onClick={addLine} disabled={skus.length === 0} style={{ ...secondaryButtonStyle, marginBottom: 18 }}>
            + Add another item
          </button>

          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", gap: 16, padding: 16, background: "#f9fafb", borderRadius: 10, border: "1px solid #eaecf0" }}>
            <div>
              <span style={labelStyle}>Payment mode</span>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 12 }}>
                {(["full", "partial", "credit"] as const).map((mode) => {
                  const disabled = mode !== "full" && !customerId;
                  const active = paymentMode === mode;
                  return (
                    <button
                      key={mode}
                      type="button"
                      disabled={disabled}
                      onClick={() => setPaymentMode(mode)}
                      style={{
                        ...secondaryButtonStyle,
                        background: active ? "#175cd3" : "white",
                        color: active ? "white" : "#344054",
                        border: active ? "1px solid #175cd3" : "1px solid #d0d5dd",
                        opacity: disabled ? 0.45 : 1,
                      }}
                    >
                      {mode === "full" ? "Full Payment" : mode === "partial" ? "Partial (Credit)" : "Full Credit (Udhaar)"}
                    </button>
                  );
                })}
              </div>
              {!customerId && (
                <p style={{ fontSize: 12, color: "#667085", margin: "0 0 10px" }}>
                  Select a customer above to enable Partial or Credit billing.
                </p>
              )}

              {paymentMode === "partial" && (
                <label style={{ display: "block", marginBottom: 10 }}>
                  <span style={labelStyle}>Paid amount now (₹)</span>
                  <input
                    required
                    type="number"
                    min="0"
                    max={billTotal}
                    step="0.01"
                    value={partialPaid}
                    onChange={(e) => setPartialPaid(e.target.value)}
                    style={inputStyle}
                  />
                </label>
              )}

              {paymentMode !== "credit" && (
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
                  <label style={{ display: "block" }}>
                    <span style={labelStyle}>Method</span>
                    <select value={paymentMethod} onChange={(e) => setPaymentMethod(e.target.value as typeof paymentMethod)} style={inputStyle}>
                      <option value="cash">Cash</option>
                      <option value="upi">UPI</option>
                      <option value="card">Card</option>
                      <option value="bank_transfer">Bank Transfer</option>
                    </select>
                  </label>
                  <label style={{ display: "block" }}>
                    <span style={labelStyle}>Reference</span>
                    <input placeholder="Optional" value={paymentReference} onChange={(e) => setPaymentReference(e.target.value)} style={inputStyle} />
                  </label>
                </div>
              )}
            </div>

            <div style={{ display: "flex", flexDirection: "column", justifyContent: "space-between", gap: 12 }}>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
                <label style={{ display: "block" }}>
                  <span style={labelStyle}>Discount (₹)</span>
                  <input
                    type="number"
                    min="0"
                    max={itemsSubtotal}
                    step="0.01"
                    placeholder="0.00"
                    value={discountAmount}
                    onChange={(e) => setDiscountAmount(e.target.value)}
                    style={inputStyle}
                  />
                </label>
                <label style={{ display: "block" }}>
                  <span style={labelStyle}>Loading / Extra (₹)</span>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    placeholder="0.00"
                    value={extraCharges}
                    onChange={(e) => setExtraCharges(e.target.value)}
                    style={inputStyle}
                  />
                </label>
              </div>
              {extraVal > 0 && (
                <label style={{ display: "block" }}>
                  <span style={labelStyle}>Extra charge label</span>
                  <input
                    maxLength={100}
                    placeholder="Loading / Lorry / Transport"
                    value={extraChargesLabel}
                    onChange={(e) => setExtraChargesLabel(e.target.value)}
                    style={inputStyle}
                  />
                </label>
              )}
              <label style={{ display: "block" }}>
                <span style={labelStyle}>Bill note (optional)</span>
                <input maxLength={500} placeholder="e.g. Lorry / Parcel note" value={notes} onChange={(e) => setNotes(e.target.value)} style={inputStyle} />
              </label>
              <div style={{ borderTop: "1px solid #e4e7ec", paddingTop: 10 }}>
                <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 4, fontSize: 13, color: "#475467" }}>
                  <span>Items Subtotal</span>
                  <span>{formatMoney(itemsSubtotal)}</span>
                </div>
                {discountVal > 0 && (
                  <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 4, fontSize: 13, color: "#027a48" }}>
                    <span>Discount</span>
                    <span>-{formatMoney(discountVal)}</span>
                  </div>
                )}
                {extraVal > 0 && (
                  <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 4, fontSize: 13, color: "#475467" }}>
                    <span>{extraChargesLabel.trim() || "Loading / Extra"}</span>
                    <span>+{formatMoney(extraVal)}</span>
                  </div>
                )}
                <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 4, fontSize: 14 }}>
                  <span>Bill Total</span>
                  <strong>{formatMoney(billTotal)}</strong>
                </div>
                <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 4, fontSize: 14, color: "#027a48" }}>
                  <span>Paid Now</span>
                  <strong>{formatMoney(paidNow)}</strong>
                </div>
                <div style={{ display: "flex", justifyContent: "space-between", fontSize: 15, color: balanceDue > 0 ? "#b42318" : "#344054" }}>
                  <span>Balance Due (Credit)</span>
                  <strong>{formatMoney(balanceDue)}</strong>
                </div>
              </div>
              <button disabled={savingBill || skus.length === 0} style={{ ...buttonStyle, width: "100%", opacity: savingBill || skus.length === 0 ? 0.6 : 1 }}>
                {savingBill ? "Creating bill…" : "Confirm & Generate Bill"}
              </button>
            </div>
          </div>
        </form>
      </section>

      {activeBill && (
        <section className="printable-bill" style={{ ...panelStyle, border: "2px solid #175cd3" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: 12, borderBottom: "1px solid #eaecf0", paddingBottom: 12, marginBottom: 14 }}>
            <div>
              <p style={{ margin: 0, fontSize: 12, fontWeight: 700, color: activeBill.status === "cancelled" ? "#b42318" : "#667085" }}>
                {activeBill.status === "cancelled" ? "CANCELLED BILL RECEIPT" : "SIMPLE BILL RECEIPT"}
              </p>
              <h2 style={{ margin: "4px 0 2px", fontSize: 22 }}>
                {business?.name || "Hariharan Traders"}
              </h2>
              {business?.address && (
                <p style={{ margin: 0, fontSize: 12.5, color: "#475467", maxWidth: 360 }}>
                  {business.address}
                </p>
              )}
              {(business?.phone || business?.gstin) && (
                <p style={{ margin: "2px 0 0", fontSize: 12.5, color: "#475467" }}>
                  {business.phone ? `Ph: ${business.phone}` : ""}
                  {business.phone && business.gstin ? " · " : ""}
                  {business.gstin ? `GSTIN: ${business.gstin}` : ""}
                </p>
              )}
              <p style={{ margin: "2px 0 0", fontSize: 13, color: "#475467" }}>
                Bill No: <strong>{activeBill.bill_number}</strong> · {formatDateTime(activeBill.created_at)}
              </p>
              <p style={{ margin: "4px 0 0", fontSize: 13, color: "#475467" }}>
                Customer:{" "}
                <strong>
                  {activeBill.customer_name || activeBill.walk_in_name || "Walk-in Customer"}
                </strong>
                {activeBill.customer_type
                  ? ` (${activeBill.customer_type})`
                  : activeBill.walk_in_name
                  ? " (walk-in)"
                  : ""}
                {activeBill.walk_in_phone ? ` · ${activeBill.walk_in_phone}` : ""}
              </p>
            </div>
            <div className="no-print" style={{ display: "flex", gap: 8 }}>
              <button type="button" onClick={() => window.print()} style={buttonStyle}>
                Print Bill
              </button>
              <button type="button" onClick={() => setActiveBill(null)} style={secondaryButtonStyle}>
                Close
              </button>
            </div>
          </div>

          <table style={tableStyle}>
            <thead>
              <tr>
                <th style={thStyle}>Item</th>
                <th style={thStyle}>Quantity</th>
                <th style={thStyle}>Weight</th>
                <th style={thStyle}>Rate</th>
                <th style={thStyle}>Amount</th>
              </tr>
            </thead>
            <tbody>
              {activeBill.items.map((item) => {
                const isKgLine = item.quantity_kg !== null;
                return (
                <tr key={item.id}>
                  <td style={tdStyle}>
                    <strong>{item.product_name}</strong> ({item.sku})
                  </td>
                  <td style={tdStyle}>
                    {isKgLine ? (
                      <>
                        {formatKg(item.quantity_kg)} kg loose
                        {Number(item.returned_kg) > 0 ? (
                          <span style={{ fontSize: 12, color: "#b42318", display: "block" }}>
                            -{formatKg(item.returned_kg)} kg returned ({formatKg(item.net_kg)} kg net)
                          </span>
                        ) : null}
                      </>
                    ) : (
                      <>
                        {item.quantity_packs} bag{item.quantity_packs === 1 ? "" : "s"}
                        {item.returned_packs > 0 ? (
                          <span style={{ fontSize: 12, color: "#b42318", display: "block" }}>
                            -{item.returned_packs} returned ({item.net_packs} net)
                          </span>
                        ) : null}
                      </>
                    )}
                  </td>
                  <td style={tdStyle}>{formatKg(item.total_kg)} kg</td>
                  <td style={tdStyle}>
                    {formatMoney(item.unit_price)}
                    <span style={{ fontSize: 11, color: "#667085" }}>/{isKgLine ? "kg" : "bag"}</span>
                  </td>
                  <td style={{ ...tdStyle, fontWeight: 600 }}>{formatMoney(item.line_total)}</td>
                </tr>
                );
              })}
            </tbody>
          </table>

          <div style={{ marginTop: 14, display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: 12 }}>
            <div style={{ fontSize: 13, color: "#667085", minWidth: 220, flex: "1 1 220px" }}>
              {activeBill.notes ? <div>Note: {activeBill.notes}</div> : null}
              {business?.upi_id && Number(activeBill.balance_due) > 0 && (
                <div style={{ display: "flex", gap: 12, alignItems: "center", marginTop: 12 }}>
                  <UpiQr
                    size={108}
                    value={buildUpiUri({
                      upiId: business.upi_id,
                      payeeName: business.name,
                      amount: activeBill.balance_due,
                      note: activeBill.bill_number,
                    })}
                  />
                  <div style={{ fontSize: 12, color: "#475467", lineHeight: 1.5 }}>
                    <strong style={{ display: "block", fontSize: 13, color: "#18212f" }}>
                      Pay via UPI
                    </strong>
                    <span style={{ wordBreak: "break-all" }}>{business.upi_id}</span>
                    <div style={{ marginTop: 4, fontWeight: 700, color: "#b42318" }}>
                      Due {formatMoney(activeBill.balance_due)}
                    </div>
                  </div>
                </div>
              )}
            </div>
            <div style={{ minWidth: 240, fontSize: 14 }}>
              <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 4, color: "#475467" }}>
                <span>Subtotal</span>
                <span>{formatMoney(activeBill.subtotal_amount)}</span>
              </div>
              {Number(activeBill.discount_amount) > 0 && (
                <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 4, color: "#027a48" }}>
                  <span>Discount</span>
                  <span>-{formatMoney(activeBill.discount_amount)}</span>
                </div>
              )}
              {Number(activeBill.extra_charges) > 0 && (
                <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 4, color: "#475467" }}>
                  <span>{activeBill.extra_charges_label || "Loading / Extra"}</span>
                  <span>+{formatMoney(activeBill.extra_charges)}</span>
                </div>
              )}
              {Number(activeBill.returned_amount) > 0 && (
                <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 4, color: "#b42318" }}>
                  <span>Returns / Refund</span>
                  <span>-{formatMoney(activeBill.returned_amount)}</span>
                </div>
              )}
              <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 4, borderTop: "1px solid #eaecf0", paddingTop: 4 }}>
                <span>{Number(activeBill.returned_amount) > 0 ? "Net Bill Total" : "Total Amount"}</span>
                <strong>{formatMoney(activeBill.net_total)}</strong>
              </div>
              <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 4, color: "#027a48" }}>
                <span>Paid</span>
                <strong>{formatMoney(activeBill.paid_amount)}</strong>
              </div>
              <div style={{ display: "flex", justifyContent: "space-between", fontSize: 15, color: Number(activeBill.balance_due) > 0 ? "#b42318" : "#18212f" }}>
                <span>Balance Due</span>
                <strong>{formatMoney(activeBill.balance_due)}</strong>
              </div>
            </div>
          </div>
          {business?.invoice_footer && (
            <p
              style={{
                textAlign: "center",
                fontSize: 12,
                color: "#667085",
                margin: "14px 0 0",
                borderTop: "1px dashed #d0d5dd",
                paddingTop: 10,
              }}
            >
              {business.invoice_footer}
            </p>
          )}
        </section>
      )}

      <section className="no-print" style={panelStyle}>
        <h2 style={headingStyle}>Recent Bills & Sales</h2>
        <p style={descriptionStyle}>All confirmed bills with payment status and remaining credit balance.</p>
        {sales.length === 0 ? (
          <p style={{ color: "#667085", fontSize: 13 }}>No bills created yet.</p>
        ) : (
          <>
          <div style={{ overflowX: "auto" }}>
            <table style={tableStyle}>
              <thead>
                <tr>
                  <th style={thStyle}>Bill #</th>
                  <th style={thStyle}>Date</th>
                  <th style={thStyle}>Customer</th>
                  <th style={thStyle}>Items</th>
                  <th style={thStyle}>Total</th>
                  <th style={thStyle}>Paid</th>
                  <th style={thStyle}>Due</th>
                  <th style={thStyle}>Status</th>
                  <th style={thStyle}>Action</th>
                </tr>
              </thead>
              <tbody>
                {billsPager.pageItems.map((sale) => (
                  <tr key={sale.id}>
                    <td style={tdStyle}><strong>{sale.bill_number}</strong></td>
                    <td style={{ ...tdStyle, color: "#667085" }}>{formatDateTime(sale.created_at)}</td>
                    <td style={tdStyle}>
                      {sale.customer_name || sale.walk_in_name || "Walk-in"}
                      {sale.customer_type ? (
                        <span style={{ color: "#667085", fontSize: 12 }}> ({sale.customer_type})</span>
                      ) : sale.walk_in_name ? (
                        <span style={{ color: "#667085", fontSize: 12 }}> (walk-in)</span>
                      ) : null}
                      {sale.walk_in_phone ? (
                        <div style={{ color: "#667085", fontSize: 11 }}>{sale.walk_in_phone}</div>
                      ) : null}
                    </td>
                    <td style={tdStyle}>
                      {(() => {
                        const netBags = sale.items
                          .filter((i) => i.quantity_kg === null)
                          .reduce((acc, i) => acc + i.net_packs, 0);
                        const netLooseKg = sale.items
                          .filter((i) => i.quantity_kg !== null)
                          .reduce((acc, i) => acc + Number(i.net_kg ?? 0), 0);
                        const returnedBags = sale.items.reduce((acc, i) => acc + i.returned_packs, 0);
                        const returnedKg = sale.items.reduce((acc, i) => acc + Number(i.returned_kg || 0), 0);
                        return (
                          <>
                            {netBags > 0 && <span>{netBags} bags</span>}
                            {netBags > 0 && netLooseKg > 0 && <span> · </span>}
                            {netLooseKg > 0 && <span>{formatKg(netLooseKg)} kg loose</span>}
                            {netBags === 0 && netLooseKg === 0 && <span>0</span>}
                            {(returnedBags > 0 || returnedKg > 0) && (
                              <span style={{ display: "block", fontSize: 11, color: "#b42318" }}>
                                ({returnedBags > 0 ? `${returnedBags} bags` : ""}
                                {returnedBags > 0 && returnedKg > 0 ? ", " : ""}
                                {returnedKg > 0 ? `${formatKg(returnedKg)} kg` : ""} returned)
                              </span>
                            )}
                          </>
                        );
                      })()}
                    </td>
                    <td style={{ ...tdStyle, fontWeight: 600 }}>
                      {formatMoney(sale.status === "cancelled" ? sale.total_amount : sale.net_total)}
                      {Number(sale.returned_amount) > 0 && sale.status !== "cancelled" && (
                        <span style={{ display: "block", fontSize: 11, color: "#667085", fontWeight: 400 }}>
                          Orig {formatMoney(sale.total_amount)}
                        </span>
                      )}
                    </td>
                    <td style={{ ...tdStyle, color: "#027a48" }}>{formatMoney(sale.paid_amount)}</td>
                    <td style={{ ...tdStyle, fontWeight: 700, color: Number(sale.balance_due) > 0 ? "#b42318" : "#344054" }}>
                      {formatMoney(sale.balance_due)}
                    </td>
                    <td style={tdStyle}>
                      <span
                        style={{
                          padding: "3px 8px",
                          borderRadius: 12,
                          fontSize: 12,
                          fontWeight: 600,
                          background:
                            sale.payment_status === "paid"
                              ? "#ecfdf3"
                              : sale.payment_status === "partial"
                              ? "#fffaeb"
                              : sale.payment_status === "cancelled"
                              ? "#f2f4f7"
                              : "#fef3f2",
                          color:
                            sale.payment_status === "paid"
                              ? "#027a48"
                              : sale.payment_status === "partial"
                              ? "#b54708"
                              : sale.payment_status === "cancelled"
                              ? "#667085"
                              : "#b42318",
                        }}
                      >
                        {sale.payment_status === "paid"
                          ? "Paid"
                          : sale.payment_status === "partial"
                          ? "Partial"
                          : sale.payment_status === "cancelled"
                          ? "Cancelled"
                          : "Credit"}
                      </span>
                    </td>
                    <td style={tdStyle}>
                      <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                        <button type="button" onClick={() => setActiveBill(sale)} style={{ ...secondaryButtonStyle, padding: "6px 10px", fontSize: 12 }}>
                          View / Print
                        </button>
                        {sale.status !== "cancelled" &&
                          sale.items.some(
                            (i) => i.net_packs > 0 || (i.net_kg !== null && Number(i.net_kg) > 0)
                          ) && (
                          <button
                            type="button"
                            onClick={() => startPartialReturn(sale)}
                            style={{ ...secondaryButtonStyle, padding: "6px 10px", fontSize: 12 }}
                          >
                            Return
                          </button>
                        )}
                        {sale.status !== "cancelled" && canCancelBills && (
                          <button
                            type="button"
                            onClick={() => {
                              setReturningBillId(null);
                              setCancellingBillId(sale.id);
                              setCancelReason("");
                            }}
                            style={{ ...secondaryButtonStyle, padding: "6px 10px", fontSize: 12, color: "#b42318", border: "1px solid #fecdca" }}
                          >
                            Cancel
                          </button>
                        )}
                      </div>
                      {returningBillId === sale.id && (
                        <div style={{ marginTop: 8, padding: 10, background: "#fffaeb", border: "1px solid #fedf89", borderRadius: 8, minWidth: 260 }}>
                          <p style={{ margin: "0 0 8px", fontSize: 12, color: "#b54708", fontWeight: 600 }}>
                            Partial Return on {sale.bill_number}
                          </p>
                          <div style={{ display: "grid", gap: 6, marginBottom: 8 }}>
                            {sale.items
                              .filter(
                                (item) =>
                                  item.net_packs > 0 ||
                                  (item.net_kg !== null && Number(item.net_kg) > 0)
                              )
                              .map((item) => {
                                const isKgLine = item.quantity_kg !== null;
                                const maxQty = isKgLine ? Number(item.net_kg ?? 0) : item.net_packs;
                                return (
                                  <div key={item.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, fontSize: 12 }}>
                                    <span>
                                      <strong>{item.sku}</strong> (max {formatKg(maxQty)}{" "}
                                      {isKgLine ? "kg" : "bags"})
                                    </span>
                                    <input
                                      type="number"
                                      min="0"
                                      max={maxQty}
                                      step={isKgLine ? "0.001" : "1"}
                                      value={returnQtyMap[item.id] ?? "0"}
                                      onChange={(e) =>
                                        setReturnQtyMap((prev) => ({ ...prev, [item.id]: e.target.value }))
                                      }
                                      style={{ ...inputStyle, width: 80, padding: "4px 6px", fontSize: 12 }}
                                    />
                                  </div>
                                );
                              })}
                          </div>
                          <input
                            placeholder="Reason (optional)"
                            value={returnReason}
                            onChange={(e) => setReturnReason(e.target.value)}
                            style={{ ...inputStyle, padding: "6px 8px", fontSize: 12, marginBottom: 8 }}
                          />
                          <div style={{ display: "flex", gap: 6 }}>
                            <button
                              type="button"
                              disabled={submittingReturn}
                              onClick={() => handleReturnItems(sale)}
                              style={{ ...buttonStyle, background: "#b54708", padding: "6px 10px", fontSize: 12 }}
                            >
                              {submittingReturn ? "Saving…" : "Confirm Return"}
                            </button>
                            <button
                              type="button"
                              onClick={() => setReturningBillId(null)}
                              style={{ ...secondaryButtonStyle, padding: "6px 10px", fontSize: 12 }}
                            >
                              Close
                            </button>
                          </div>
                        </div>
                      )}
                      {cancellingBillId === sale.id && (
                        <div style={{ marginTop: 8, padding: 10, background: "#fef3f2", border: "1px solid #fecdca", borderRadius: 8, minWidth: 230 }}>
                          <p style={{ margin: "0 0 6px", fontSize: 12, color: "#b42318", fontWeight: 600 }}>
                            Cancel {sale.bill_number}? Stock will be restored &amp; any payment refunded.
                          </p>
                          <input
                            placeholder="Reason (optional)"
                            value={cancelReason}
                            onChange={(e) => setCancelReason(e.target.value)}
                            style={{ ...inputStyle, padding: "6px 8px", fontSize: 12, marginBottom: 8 }}
                          />
                          <div style={{ display: "flex", gap: 6 }}>
                            <button
                              type="button"
                              disabled={submittingCancel}
                              onClick={() => handleCancelBill(sale.id)}
                              style={{ ...buttonStyle, background: "#b42318", padding: "6px 10px", fontSize: 12 }}
                            >
                              {submittingCancel ? "Cancelling…" : "Confirm Cancel"}
                            </button>
                            <button
                              type="button"
                              onClick={() => setCancellingBillId(null)}
                              style={{ ...secondaryButtonStyle, padding: "6px 10px", fontSize: 12 }}
                            >
                              Keep Bill
                            </button>
                          </div>
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pagination
            page={billsPager.page}
            pageCount={billsPager.pageCount}
            total={billsPager.total}
            start={billsPager.start}
            end={billsPager.end}
            onPageChange={billsPager.setPage}
          />
          </>
        )}
      </section>
    </div>
  );
}
