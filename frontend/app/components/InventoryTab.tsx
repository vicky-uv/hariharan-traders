"use client";

import { FormEvent, useState } from "react";
import {
  API,
  InventoryTransaction,
  SKU,
  Supplier,
  formatDateTime,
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
import { Pagination, usePagination } from "./Pagination";

const LEDGER_PAGE_SIZE = 25;

type Props = {
  businessId: number;
  skus: SKU[];
  suppliers: Supplier[];
  transactions: InventoryTransaction[];
  onRefresh: () => Promise<void>;
  onNotice: (msg: string) => void;
  onError: (err: string) => void;
};

export function InventoryTab({
  businessId,
  skus,
  suppliers,
  transactions,
  onRefresh,
  onNotice,
  onError,
}: Props) {
  const [skuId, setSkuId] = useState(skus[0] ? String(skus[0].id) : "");
  const [txType, setTxType] = useState<"purchase_in" | "opening_stock" | "adjustment_in" | "adjustment_out">("purchase_in");
  const [quantityPacks, setQuantityPacks] = useState("10");
  const [supplierId, setSupplierId] = useState("");
  const [unitCost, setUnitCost] = useState("");
  const [note, setNote] = useState("");
  const [savingTx, setSavingTx] = useState(false);

  const [showSupplierForm, setShowSupplierForm] = useState(false);
  const [supplierName, setSupplierName] = useState("");
  const [supplierPhone, setSupplierPhone] = useState("");
  const [savingSupplier, setSavingSupplier] = useState(false);

  const [editingSkuId, setEditingSkuId] = useState<number | null>(null);
  const [editRetail, setEditRetail] = useState("");
  const [editWholesale, setEditWholesale] = useState("");
  const [editCost, setEditCost] = useState("");
  const [savingPrices, setSavingPrices] = useState(false);

  const ledgerPager = usePagination(transactions, LEDGER_PAGE_SIZE);

  const effectiveSkuId = skuId || (skus[0] ? String(skus[0].id) : "");
  const selectedSku = skus.find((s) => String(s.id) === effectiveSkuId);
  const estimatedKg =
    selectedSku && Number(quantityPacks) > 0
      ? (Number(quantityPacks) * Number(selectedSku.pack_size_kg)).toFixed(2)
      : "0";

  async function handleStockSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    onError("");
    onNotice("");
    setSavingTx(true);
    try {
      const response = await fetch(`${API}/businesses/${businessId}/inventory/transactions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sku_id: Number(effectiveSkuId),
          transaction_type: txType,
          quantity_packs: Number(quantityPacks),
          supplier_id: supplierId ? Number(supplierId) : null,
          unit_cost: unitCost === "" ? null : unitCost,
          note: note.trim() || null,
        }),
      });
      if (!response.ok) throw new Error(await readError(response));
      await onRefresh();
      setQuantityPacks("10");
      setUnitCost("");
      setNote("");
      onNotice("Inventory updated successfully.");
    } catch (err) {
      onError(err instanceof Error ? err.message : "Could not record stock transaction");
    } finally {
      setSavingTx(false);
    }
  }

  async function handleAddSupplier(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    onError("");
    setSavingSupplier(true);
    try {
      const response = await fetch(`${API}/businesses/${businessId}/suppliers`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: supplierName.trim(),
          phone: supplierPhone.trim() || null,
        }),
      });
      if (!response.ok) throw new Error(await readError(response));
      const created: Supplier = await response.json();
      await onRefresh();
      setSupplierId(String(created.id));
      setSupplierName("");
      setSupplierPhone("");
      setShowSupplierForm(false);
      onNotice(`Supplier "${created.name}" added.`);
    } catch (err) {
      onError(err instanceof Error ? err.message : "Could not add supplier");
    } finally {
      setSavingSupplier(false);
    }
  }

  function startEditPrices(sku: SKU) {
    setEditingSkuId(sku.id);
    setEditRetail(sku.selling_price ?? "");
    setEditWholesale(sku.wholesale_price ?? "");
    setEditCost(sku.purchase_cost ?? "");
  }

  async function saveSkuPrices(targetSkuId: number) {
    onError("");
    onNotice("");
    setSavingPrices(true);
    try {
      const response = await fetch(`${API}/businesses/${businessId}/skus/${targetSkuId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          selling_price: editRetail === "" ? null : editRetail,
          wholesale_price: editWholesale === "" ? null : editWholesale,
          purchase_cost: editCost === "" ? null : editCost,
        }),
      });
      if (!response.ok) throw new Error(await readError(response));
      await onRefresh();
      setEditingSkuId(null);
      onNotice("SKU prices updated.");
    } catch (err) {
      onError(err instanceof Error ? err.message : "Could not update prices");
    } finally {
      setSavingPrices(false);
    }
  }

  return (
    <div style={{ display: "grid", gap: 20 }}>
      <section style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))", gap: 18 }}>
        <form onSubmit={handleStockSubmit} style={panelStyle}>
          <h2 style={headingStyle}>Stock-In & Adjustments</h2>
          <p style={descriptionStyle}>Record mill/supplier stock receipts, opening balances, or manual adjustments.</p>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12, marginBottom: 14 }}>
            <label style={{ display: "block" }}>
              <span style={labelStyle}>Transaction type</span>
              <select value={txType} onChange={(e) => setTxType(e.target.value as typeof txType)} style={inputStyle}>
                <option value="purchase_in">Purchase Stock-In (+)</option>
                <option value="opening_stock">Opening Stock (+)</option>
                <option value="adjustment_in">Adjustment (+)</option>
                <option value="adjustment_out">Adjustment / Damage (-)</option>
              </select>
            </label>
            <label style={{ display: "block" }}>
              <span style={labelStyle}>Package SKU</span>
              <select required value={effectiveSkuId} onChange={(e) => setSkuId(e.target.value)} style={inputStyle}>
                {skus.length === 0 && <option value="">Add a SKU in Catalog first</option>}
                {skus.map((sku) => (
                  <option key={sku.id} value={sku.id}>
                    {sku.product_name} · {sku.sku} ({sku.stock_packs} packs)
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12, marginBottom: 14 }}>
            <label style={{ display: "block" }}>
              <span style={labelStyle}>Quantity (packs)</span>
              <input required type="number" min="1" step="1" value={quantityPacks} onChange={(e) => setQuantityPacks(e.target.value)} style={inputStyle} />
              <span style={{ fontSize: 12, color: "#667085", display: "block", marginTop: 4 }}>
                Total weight: {estimatedKg} kg
              </span>
            </label>
            <label style={{ display: "block" }}>
              <span style={labelStyle}>Unit cost per pack (₹)</span>
              <input type="number" min="0" step="0.01" placeholder="Optional" value={unitCost} onChange={(e) => setUnitCost(e.target.value)} style={inputStyle} />
            </label>
          </div>
          <div style={{ marginBottom: 14 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 5 }}>
              <span style={{ ...labelStyle, marginBottom: 0 }}>Supplier (optional)</span>
              <button
                type="button"
                onClick={() => setShowSupplierForm((v) => !v)}
                style={{ background: "none", border: 0, color: "#175cd3", fontSize: 12, fontWeight: 600, cursor: "pointer", padding: 0 }}
              >
                {showSupplierForm ? "Cancel" : "+ Add supplier"}
              </button>
            </div>
            <select value={supplierId} onChange={(e) => setSupplierId(e.target.value)} style={inputStyle}>
              <option value="">— No supplier —</option>
              {suppliers.map((sup) => (
                <option key={sup.id} value={sup.id}>{sup.name}</option>
              ))}
            </select>
          </div>
          <label style={{ display: "block", marginBottom: 14 }}>
            <span style={labelStyle}>Note / Mill bill reference</span>
            <input maxLength={500} placeholder="e.g. Mill batch #42 / Lorry receipt" value={note} onChange={(e) => setNote(e.target.value)} style={inputStyle} />
          </label>
          <button disabled={savingTx || skus.length === 0} style={{ ...buttonStyle, opacity: savingTx || skus.length === 0 ? 0.6 : 1 }}>
            {savingTx ? "Saving…" : "Record stock movement"}
          </button>
        </form>

        {showSupplierForm ? (
          <form onSubmit={handleAddSupplier} style={panelStyle}>
            <h2 style={headingStyle}>Add supplier / mill</h2>
            <p style={descriptionStyle}>Save rice mills or wholesale suppliers for purchase stock-in tracking.</p>
            <label style={{ display: "block", marginBottom: 14 }}>
              <span style={labelStyle}>Supplier name</span>
              <input required maxLength={150} placeholder="e.g. Sri Murugan Rice Mill" value={supplierName} onChange={(e) => setSupplierName(e.target.value)} style={inputStyle} />
            </label>
            <label style={{ display: "block", marginBottom: 14 }}>
              <span style={labelStyle}>Phone (optional)</span>
              <input maxLength={25} placeholder="e.g. 9876543210" value={supplierPhone} onChange={(e) => setSupplierPhone(e.target.value)} style={inputStyle} />
            </label>
            <button disabled={savingSupplier} style={{ ...buttonStyle, opacity: savingSupplier ? 0.6 : 1 }}>
              {savingSupplier ? "Saving…" : "Save supplier"}
            </button>
          </form>
        ) : (
          <section style={panelStyle}>
            <h2 style={headingStyle}>Suppliers</h2>
            <p style={descriptionStyle}>Active mills and suppliers configured for stock-in receipts.</p>
            {suppliers.length === 0 ? (
              <p style={{ color: "#667085", fontSize: 13 }}>No suppliers added yet. Click &ldquo;+ Add supplier&rdquo; on the left if needed.</p>
            ) : (
              <div style={{ display: "grid", gap: 8 }}>
                {suppliers.map((s) => (
                  <div key={s.id} style={{ padding: "10px 12px", border: "1px solid #eaecf0", borderRadius: 8, display: "flex", justifyContent: "space-between", fontSize: 13 }}>
                    <strong>{s.name}</strong>
                    <span style={{ color: "#667085" }}>{s.phone || "No phone"}</span>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}
      </section>

      <section style={panelStyle}>
        <h2 style={headingStyle}>Live Stock & Pricing by SKU</h2>
        <p style={descriptionStyle}>Balances are summed from the inventory ledger. Click &ldquo;Edit prices&rdquo; to set separate retail and wholesale prices.</p>
        <div style={{ overflowX: "auto" }}>
          <table style={tableStyle}>
            <thead>
              <tr>
                <th style={thStyle}>Product / SKU</th>
                <th style={thStyle}>Pack</th>
                <th style={thStyle}>Stock (Packs)</th>
                <th style={thStyle}>Total Weight</th>
                <th style={thStyle}>Retail Price</th>
                <th style={thStyle}>Wholesale Price</th>
                <th style={thStyle}>Purchase Cost</th>
                <th style={thStyle}>Action</th>
              </tr>
            </thead>
            <tbody>
              {skus.map((sku) => {
                const isEditing = editingSkuId === sku.id;
                const lowStock = sku.stock_packs <= 5;
                return (
                  <tr key={sku.id}>
                    <td style={tdStyle}>
                      <strong>{sku.product_name}</strong>
                      <div style={{ color: "#667085", fontSize: 12 }}>{sku.sku}</div>
                    </td>
                    <td style={tdStyle}>{Number(sku.pack_size_kg)} kg</td>
                    <td style={tdStyle}>
                      <span
                        style={{
                          display: "inline-block",
                          padding: "3px 8px",
                          borderRadius: 12,
                          fontWeight: 700,
                          background: sku.stock_packs === 0 ? "#fef3f2" : lowStock ? "#fffaeb" : "#ecfdf3",
                          color: sku.stock_packs === 0 ? "#b42318" : lowStock ? "#b54708" : "#027a48",
                        }}
                      >
                        {sku.stock_packs} packs
                      </span>
                    </td>
                    <td style={tdStyle}>{Number(sku.stock_kg).toLocaleString("en-IN")} kg</td>
                    <td style={tdStyle}>
                      {isEditing ? (
                        <input type="number" min="0" step="0.01" value={editRetail} onChange={(e) => setEditRetail(e.target.value)} style={{ ...inputStyle, width: 100, padding: "6px 8px" }} />
                      ) : (
                        formatMoney(sku.selling_price)
                      )}
                    </td>
                    <td style={tdStyle}>
                      {isEditing ? (
                        <input type="number" min="0" step="0.01" value={editWholesale} onChange={(e) => setEditWholesale(e.target.value)} style={{ ...inputStyle, width: 100, padding: "6px 8px" }} />
                      ) : (
                        formatMoney(sku.wholesale_price)
                      )}
                    </td>
                    <td style={tdStyle}>
                      {isEditing ? (
                        <input type="number" min="0" step="0.01" value={editCost} onChange={(e) => setEditCost(e.target.value)} style={{ ...inputStyle, width: 100, padding: "6px 8px" }} />
                      ) : (
                        formatMoney(sku.purchase_cost)
                      )}
                    </td>
                    <td style={tdStyle}>
                      {isEditing ? (
                        <div style={{ display: "flex", gap: 6 }}>
                          <button type="button" disabled={savingPrices} onClick={() => saveSkuPrices(sku.id)} style={{ ...buttonStyle, padding: "6px 10px", fontSize: 12 }}>
                            Save
                          </button>
                          <button type="button" onClick={() => setEditingSkuId(null)} style={{ ...secondaryButtonStyle, padding: "6px 10px", fontSize: 12 }}>
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <button type="button" onClick={() => startEditPrices(sku)} style={{ ...secondaryButtonStyle, padding: "6px 10px", fontSize: 12 }}>
                          Edit prices
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      <section style={panelStyle}>
        <h2 style={headingStyle}>Recent Inventory Ledger</h2>
        <p style={descriptionStyle}>All stock-in receipts, sales deductions, and adjustments.</p>
        {transactions.length === 0 ? (
          <p style={{ color: "#667085", fontSize: 13 }}>No stock movements yet.</p>
        ) : (
          <>
          <div style={{ overflowX: "auto" }}>
            <table style={tableStyle}>
              <thead>
                <tr>
                  <th style={thStyle}>Date</th>
                  <th style={thStyle}>SKU</th>
                  <th style={thStyle}>Type</th>
                  <th style={thStyle}>Packs</th>
                  <th style={thStyle}>Weight</th>
                  <th style={thStyle}>Supplier / Note</th>
                </tr>
              </thead>
              <tbody>
                {ledgerPager.pageItems.map((tx) => {
                  const isPositive = tx.quantity_change_packs >= 0;
                  return (
                    <tr key={tx.id}>
                      <td style={{ ...tdStyle, color: "#667085" }}>{formatDateTime(tx.created_at)}</td>
                      <td style={tdStyle}>
                        <strong>{tx.sku}</strong>
                        <div style={{ fontSize: 12, color: "#667085" }}>{tx.product_name}</div>
                      </td>
                      <td style={tdStyle}>{tx.transaction_type}</td>
                      <td style={{ ...tdStyle, fontWeight: 700, color: isPositive ? "#027a48" : "#b42318" }}>
                        {isPositive ? `+${tx.quantity_change_packs}` : tx.quantity_change_packs}
                      </td>
                      <td style={tdStyle}>{Number(tx.weight_change_kg)} kg</td>
                      <td style={{ ...tdStyle, color: "#475467" }}>
                        {[tx.supplier_name, tx.note].filter(Boolean).join(" · ") || "—"}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <Pagination
            page={ledgerPager.page}
            pageCount={ledgerPager.pageCount}
            total={ledgerPager.total}
            start={ledgerPager.start}
            end={ledgerPager.end}
            onPageChange={ledgerPager.setPage}
          />
          </>
        )}
      </section>
    </div>
  );
}
