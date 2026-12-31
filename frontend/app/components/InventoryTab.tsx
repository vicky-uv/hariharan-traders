"use client";

import { FormEvent, Fragment, useState } from "react";
import {
  API,
  InventoryTransaction,
  SKU,
  StocktakeResult,
  Supplier,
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
import { Pagination, usePagination } from "./Pagination";

const LEDGER_PAGE_SIZE = 25;

const TX_TYPE_LABELS: Record<string, string> = {
  purchase_in: "Purchase In",
  opening_stock: "Opening Stock",
  adjustment_in: "Adjustment (+)",
  adjustment_out: "Adjustment (−)",
  sale_out: "Sale",
  sale_return_in: "Sale Return",
  sale_cancel_in: "Cancel Restock",
  bag_open: "Open Bag",
};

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
  const [editReorder, setEditReorder] = useState("5");
  const [savingPrices, setSavingPrices] = useState(false);

  const [stocktakeSkuId, setStocktakeSkuId] = useState("");
  const [countedPacks, setCountedPacks] = useState("");
  const [countedLooseKg, setCountedLooseKg] = useState("");
  const [stocktakeNote, setStocktakeNote] = useState("");
  const [savingStocktake, setSavingStocktake] = useState(false);

  const [openBagSkuId, setOpenBagSkuId] = useState<number | null>(null);
  const [openBagPacks, setOpenBagPacks] = useState("1");
  const [savingOpenBag, setSavingOpenBag] = useState(false);

  const ledgerPager = usePagination(transactions, LEDGER_PAGE_SIZE);

  const effectiveStocktakeSkuId =
    stocktakeSkuId || (skus[0] ? String(skus[0].id) : "");
  const stocktakeSku = skus.find((s) => String(s.id) === effectiveStocktakeSkuId);

  // Both count fields are optional, but at least one must be filled.
  const packsProvided = countedPacks.trim() !== "";
  const looseProvided = countedLooseKg.trim() !== "";
  const countedPacksNumber = packsProvided ? Number(countedPacks) : NaN;
  const countedLooseNumber = looseProvided ? Number(countedLooseKg) : NaN;
  const packsValid =
    !packsProvided ||
    (Number.isFinite(countedPacksNumber) &&
      countedPacksNumber >= 0 &&
      Number.isInteger(countedPacksNumber));
  const looseValid =
    !looseProvided || (Number.isFinite(countedLooseNumber) && countedLooseNumber >= 0);
  const stocktakeDeltaPacks =
    stocktakeSku && packsProvided && packsValid
      ? countedPacksNumber - stocktakeSku.stock_packs
      : null;
  const stocktakeDeltaLoose =
    stocktakeSku && looseProvided && looseValid
      ? countedLooseNumber - Number(stocktakeSku.loose_stock_kg)
      : null;
  const stocktakeCanSubmit =
    !!stocktakeSku &&
    (packsProvided || looseProvided) &&
    packsValid &&
    looseValid &&
    !savingStocktake;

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

  async function handleStocktake(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!stocktakeCanSubmit || !stocktakeSku) return;
    onError("");
    onNotice("");
    setSavingStocktake(true);
    try {
      const payload: Record<string, unknown> = {
        sku_id: Number(effectiveStocktakeSkuId),
        note: stocktakeNote.trim() || null,
      };
      if (packsProvided) payload.counted_packs = Math.trunc(countedPacksNumber);
      if (looseProvided) payload.counted_loose_kg = countedLooseNumber.toFixed(3);

      const response = await fetch(
        `${API}/businesses/${businessId}/inventory/stocktake`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        }
      );
      if (!response.ok) throw new Error(await readError(response));
      const result: StocktakeResult = await response.json();
      await onRefresh();
      setCountedPacks("");
      setCountedLooseKg("");
      setStocktakeNote("");

      const parts: string[] = [];
      if (packsProvided && result.delta_packs !== 0) {
        parts.push(`bags ${result.previous_packs} → ${result.counted_packs} (${result.delta_packs > 0 ? "+" : ""}${result.delta_packs})`);
      }
      if (looseProvided && Number(result.delta_loose_kg) !== 0) {
        parts.push(
          `loose kg ${formatKg(result.previous_loose_kg)} → ${formatKg(result.counted_loose_kg)} (${Number(result.delta_loose_kg) > 0 ? "+" : ""}${formatKg(result.delta_loose_kg)})`
        );
      }
      if (parts.length === 0) {
        onNotice(`Stocktake for ${stocktakeSku.sku}: counts match system stock. No adjustment needed.`);
      } else {
        onNotice(`Stocktake saved for ${stocktakeSku.sku}: ${parts.join("; ")}.`);
      }
    } catch (err) {
      onError(err instanceof Error ? err.message : "Could not save stocktake");
    } finally {
      setSavingStocktake(false);
    }
  }

  async function handleOpenBag(sku: SKU) {
    const packs = Math.trunc(Number(openBagPacks) || 0);
    if (packs < 1) {
      onError("Enter at least 1 bag to open.");
      return;
    }
    if (packs > sku.stock_packs) {
      onError(`Only ${sku.stock_packs} sealed bags available for ${sku.sku}.`);
      return;
    }
    onError("");
    onNotice("");
    setSavingOpenBag(true);
    try {
      const response = await fetch(
        `${API}/businesses/${businessId}/skus/${sku.id}/open-bag`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ packs }),
        }
      );
      if (!response.ok) throw new Error(await readError(response));
      await response.json();
      await onRefresh();
      setOpenBagSkuId(null);
      setOpenBagPacks("1");
      onNotice(`Opened ${packs} bag(s) of ${sku.sku} into the loose-kg bin.`);
    } catch (err) {
      onError(err instanceof Error ? err.message : "Could not open bag");
    } finally {
      setSavingOpenBag(false);
    }
  }

  function startEditPrices(sku: SKU) {
    setEditingSkuId(sku.id);
    setEditRetail(sku.selling_price ?? "");
    setEditWholesale(sku.wholesale_price ?? "");
    setEditCost(sku.purchase_cost ?? "");
    setEditReorder(String(sku.reorder_level_packs ?? 5));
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
          reorder_level_packs: Math.max(0, Math.trunc(Number(editReorder) || 0)),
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

        <form onSubmit={handleStocktake} style={panelStyle}>
          <h2 style={headingStyle}>Stocktake / Physical Count</h2>
          <p style={descriptionStyle}>
            Count sealed bags on the shelf and/or loose kg in the bin, then enter the
            absolute totals (leave a field blank to skip it). The system posts any gain
            or loss adjustment automatically.
          </p>
          <label style={{ display: "block", marginBottom: 12 }}>
            <span style={labelStyle}>Package SKU</span>
            <select
              required
              value={effectiveStocktakeSkuId}
              onChange={(e) => setStocktakeSkuId(e.target.value)}
              style={inputStyle}
            >
              {skus.length === 0 && <option value="">Add a SKU in Catalog first</option>}
              {skus.map((sku) => (
                <option key={sku.id} value={sku.id}>
                  {sku.product_name} · {sku.sku} ({sku.stock_packs} bags · {formatKg(sku.loose_stock_kg)} kg loose)
                </option>
              ))}
            </select>
          </label>
          {stocktakeSku && (
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                gap: 8,
                flexWrap: "wrap",
                background: "#f9fafb",
                border: "1px solid #eaecf0",
                borderRadius: 8,
                padding: "8px 12px",
                fontSize: 13,
                color: "#344054",
                marginBottom: 12,
              }}
            >
              <span>
                Sealed: <strong>{stocktakeSku.stock_packs} bags</strong>
              </span>
              <span>
                Loose bin: <strong>{formatKg(stocktakeSku.loose_stock_kg)} kg</strong>
              </span>
              <span>Total {formatKg(stocktakeSku.stock_kg)} kg</span>
            </div>
          )}
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12, marginBottom: 10 }}>
            <label style={{ display: "block" }}>
              <span style={labelStyle}>Full bags counted</span>
              <input
                type="number"
                min="0"
                step="1"
                inputMode="numeric"
                placeholder="Leave blank to skip"
                value={countedPacks}
                onChange={(e) => setCountedPacks(e.target.value)}
                style={inputStyle}
              />
            </label>
            <label style={{ display: "block" }}>
              <span style={labelStyle}>Loose kg counted</span>
              <input
                type="number"
                min="0"
                step="0.001"
                inputMode="decimal"
                placeholder="Leave blank to skip"
                value={countedLooseKg}
                onChange={(e) => setCountedLooseKg(e.target.value)}
                style={inputStyle}
              />
            </label>
          </div>
          {(stocktakeDeltaPacks !== null || stocktakeDeltaLoose !== null) && stocktakeSku && (
            <div style={{ display: "grid", gap: 6, marginBottom: 12 }}>
              {stocktakeDeltaPacks !== null && (
                <div
                  style={{
                    borderRadius: 8,
                    padding: "8px 12px",
                    fontSize: 13,
                    fontWeight: 600,
                    background:
                      stocktakeDeltaPacks === 0 ? "#f2f4f7" : stocktakeDeltaPacks > 0 ? "#ecfdf3" : "#fef3f2",
                    color:
                      stocktakeDeltaPacks === 0 ? "#475467" : stocktakeDeltaPacks > 0 ? "#027a48" : "#b42318",
                  }}
                >
                  {stocktakeDeltaPacks === 0
                    ? "Bags match system — no adjustment."
                    : `Bags: ${stocktakeDeltaPacks > 0 ? "gain +" : "loss "}${stocktakeDeltaPacks} (${formatKg(
                        Math.abs(stocktakeDeltaPacks) * Number(stocktakeSku.pack_size_kg)
                      )} kg)`}
                </div>
              )}
              {stocktakeDeltaLoose !== null && (
                <div
                  style={{
                    borderRadius: 8,
                    padding: "8px 12px",
                    fontSize: 13,
                    fontWeight: 600,
                    background:
                      Math.abs(stocktakeDeltaLoose) < 0.0005
                        ? "#f2f4f7"
                        : stocktakeDeltaLoose > 0
                        ? "#ecfdf3"
                        : "#fef3f2",
                    color:
                      Math.abs(stocktakeDeltaLoose) < 0.0005
                        ? "#475467"
                        : stocktakeDeltaLoose > 0
                        ? "#027a48"
                        : "#b42318",
                  }}
                >
                  {Math.abs(stocktakeDeltaLoose) < 0.0005
                    ? "Loose kg matches system — no adjustment."
                    : `Loose: ${stocktakeDeltaLoose > 0 ? "gain +" : "loss "}${formatKg(stocktakeDeltaLoose)} kg`}
                </div>
              )}
            </div>
          )}
          <label style={{ display: "block", marginBottom: 14 }}>
            <span style={labelStyle}>Count note (optional)</span>
            <input
              maxLength={500}
              placeholder="e.g. Year-end count, damaged bags removed"
              value={stocktakeNote}
              onChange={(e) => setStocktakeNote(e.target.value)}
              style={inputStyle}
            />
          </label>
          <button
            disabled={!stocktakeCanSubmit || skus.length === 0}
            style={{
              ...buttonStyle,
              opacity: !stocktakeCanSubmit || skus.length === 0 ? 0.6 : 1,
            }}
          >
            {savingStocktake ? "Saving count…" : "Save stocktake"}
          </button>
        </form>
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
                <th style={thStyle}>Stock (Bags / Loose)</th>
                <th style={thStyle}>Total Weight</th>
                <th style={thStyle}>Retail Price</th>
                <th style={thStyle}>Wholesale Price</th>
                <th style={thStyle}>Purchase Cost</th>
                <th style={thStyle}>Reorder At</th>
                <th style={thStyle}>Action</th>
              </tr>
            </thead>
            <tbody>
              {skus.map((sku) => {
                const isEditing = editingSkuId === sku.id;
                const looseKg = Number(sku.loose_stock_kg || 0);
                const totalKg = Number(sku.stock_kg);
                const reorderKg = sku.reorder_level_packs * Number(sku.pack_size_kg);
                const lowStock = totalKg <= reorderKg;
                const fullyEmpty = sku.stock_packs === 0 && looseKg <= 0;
                const bagPanelOpen = openBagSkuId === sku.id;
                return (
                  <Fragment key={sku.id}>
                  <tr>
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
                          background: fullyEmpty ? "#fef3f2" : lowStock ? "#fffaeb" : "#ecfdf3",
                          color: fullyEmpty ? "#b42318" : lowStock ? "#b54708" : "#027a48",
                        }}
                      >
                        {sku.stock_packs} bags
                      </span>
                      <span
                        style={{
                          display: "block",
                          marginTop: 4,
                          fontSize: 12,
                          fontWeight: 600,
                          color: looseKg > 0 ? "#175cd3" : "#98a2b3",
                        }}
                      >
                        {formatKg(looseKg)} kg loose
                      </span>
                    </td>
                    <td style={tdStyle}>{formatKg(sku.stock_kg)} kg</td>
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
                        <input
                          type="number"
                          min="0"
                          step="1"
                          aria-label="Reorder level in packs"
                          value={editReorder}
                          onChange={(e) => setEditReorder(e.target.value)}
                          style={{ ...inputStyle, width: 78, padding: "6px 8px" }}
                        />
                      ) : (
                        <span style={{ fontWeight: 600, color: lowStock ? "#b54708" : "#475467" }}>
                          {sku.reorder_level_packs} packs
                        </span>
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
                        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                          <button type="button" onClick={() => startEditPrices(sku)} style={{ ...secondaryButtonStyle, padding: "6px 10px", fontSize: 12 }}>
                            Edit prices
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setOpenBagSkuId(bagPanelOpen ? null : sku.id);
                              setOpenBagPacks("1");
                              onError("");
                            }}
                            disabled={sku.stock_packs <= 0}
                            title={sku.stock_packs <= 0 ? "No sealed bags available to open" : "Open sealed bags into the loose-kg bin"}
                            style={{
                              ...secondaryButtonStyle,
                              padding: "6px 10px",
                              fontSize: 12,
                              opacity: sku.stock_packs <= 0 ? 0.45 : 1,
                            }}
                          >
                            {bagPanelOpen ? "Close" : "Open bag"}
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                  {bagPanelOpen && !isEditing && (
                    <tr>
                      <td colSpan={9} style={{ ...tdStyle, background: "#f9fafb" }}>
                        <div
                          style={{
                            display: "flex",
                            gap: 12,
                            alignItems: "flex-end",
                            flexWrap: "wrap",
                            padding: "6px 4px",
                          }}
                        >
                          <label style={{ display: "block" }}>
                            <span style={labelStyle}>Bags of {formatKg(sku.pack_size_kg)} kg to open</span>
                            <input
                              type="number"
                              min="1"
                              max={sku.stock_packs}
                              step="1"
                              value={openBagPacks}
                              onChange={(e) => setOpenBagPacks(e.target.value)}
                              style={{ ...inputStyle, width: 130 }}
                            />
                          </label>
                          <div style={{ fontSize: 13, color: "#475467", paddingBottom: 8 }}>
                            {(() => {
                              const n = Math.trunc(Number(openBagPacks) || 0);
                              const addKg = n > 0 ? n * Number(sku.pack_size_kg) : 0;
                              return (
                                <>
                                  Converts <strong>{n > 0 ? n : 0} bag{n === 1 ? "" : "s"}</strong> →{" "}
                                  <strong style={{ color: "#175cd3" }}>+{formatKg(addKg)} kg loose</strong>.
                                  Sealed stock becomes {Math.max(0, sku.stock_packs - (n > 0 ? n : 0))} bags;
                                  total kg is conserved.
                                </>
                              );
                            })()}
                          </div>
                          <div style={{ display: "flex", gap: 6, paddingBottom: 2 }}>
                            <button
                              type="button"
                              disabled={savingOpenBag}
                              onClick={() => handleOpenBag(sku)}
                              style={{ ...buttonStyle, padding: "8px 14px", fontSize: 13, opacity: savingOpenBag ? 0.6 : 1 }}
                            >
                              {savingOpenBag ? "Opening…" : "Confirm open"}
                            </button>
                            <button
                              type="button"
                              onClick={() => setOpenBagSkuId(null)}
                              style={{ ...secondaryButtonStyle, padding: "8px 14px", fontSize: 13 }}
                            >
                              Cancel
                            </button>
                          </div>
                        </div>
                      </td>
                    </tr>
                  )}
                  </Fragment>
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
                  <th style={thStyle}>Bags Δ</th>
                  <th style={thStyle}>Loose Kg Δ</th>
                  <th style={thStyle}>Net Weight</th>
                  <th style={thStyle}>Supplier / Note</th>
                </tr>
              </thead>
              <tbody>
                {ledgerPager.pageItems.map((tx) => {
                  const packDelta = tx.quantity_change_packs;
                  const kgDelta = Number(tx.quantity_change_kg || 0);
                  const packColor = packDelta > 0 ? "#027a48" : packDelta < 0 ? "#b42318" : "#98a2b3";
                  const kgColor = kgDelta > 0 ? "#027a48" : kgDelta < 0 ? "#b42318" : "#98a2b3";
                  return (
                    <tr key={tx.id}>
                      <td style={{ ...tdStyle, color: "#667085" }}>{formatDateTime(tx.created_at)}</td>
                      <td style={tdStyle}>
                        <strong>{tx.sku}</strong>
                        <div style={{ fontSize: 12, color: "#667085" }}>{tx.product_name}</div>
                      </td>
                      <td style={tdStyle}>{TX_TYPE_LABELS[tx.transaction_type] ?? tx.transaction_type}</td>
                      <td style={{ ...tdStyle, fontWeight: 700, color: packColor, whiteSpace: "nowrap" }}>
                        {packDelta === 0 ? "—" : packDelta > 0 ? `+${packDelta}` : packDelta}
                      </td>
                      <td style={{ ...tdStyle, fontWeight: 700, color: kgColor, whiteSpace: "nowrap" }}>
                        {kgDelta === 0
                          ? "—"
                          : `${kgDelta > 0 ? "+" : ""}${formatKg(kgDelta)}`}
                      </td>
                      <td style={{ ...tdStyle, whiteSpace: "nowrap" }}>{formatKg(tx.weight_change_kg)} kg</td>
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
