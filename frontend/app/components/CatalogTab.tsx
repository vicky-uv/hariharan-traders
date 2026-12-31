"use client";

import { FormEvent, useMemo, useState } from "react";
import { API, Product, SKU, formatKg, formatMoney, readError } from "../types";
import {
  buttonStyle,
  descriptionStyle,
  headingStyle,
  inputStyle,
  labelStyle,
  panelStyle,
} from "../styles";

type Props = {
  businessId: number;
  products: Product[];
  skus: SKU[];
  loading: boolean;
  onRefresh: () => Promise<void>;
  onNotice: (msg: string) => void;
  onError: (err: string) => void;
};

export function CatalogTab({ businessId, products, skus, loading, onRefresh, onNotice, onError }: Props) {
  const [productName, setProductName] = useState("");
  const [variety, setVariety] = useState("");
  const [brand, setBrand] = useState("");
  const [savingProduct, setSavingProduct] = useState(false);

  const [selectedProductId, setSelectedProductId] = useState(products[0] ? String(products[0].id) : "");
  const [skuCode, setSkuCode] = useState("");
  const [packSize, setPackSize] = useState("26");
  const [purchaseCost, setPurchaseCost] = useState("");
  const [sellingPrice, setSellingPrice] = useState("");
  const [wholesalePrice, setWholesalePrice] = useState("");
  const [savingSku, setSavingSku] = useState(false);

  const groupedSkus = useMemo(() => {
    const map = new Map<number, SKU[]>();
    for (const sku of skus) {
      map.set(sku.product_id, [...(map.get(sku.product_id) ?? []), sku]);
    }
    return map;
  }, [skus]);

  const effectiveProductId = selectedProductId || (products[0] ? String(products[0].id) : "");

  async function handleAddProduct(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    onError("");
    onNotice("");
    setSavingProduct(true);
    try {
      const response = await fetch(`${API}/businesses/${businessId}/products`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: productName.trim(),
          variety: variety.trim() || null,
          brand: brand.trim() || null,
        }),
      });
      if (!response.ok) throw new Error(await readError(response));
      const created: Product = await response.json();
      await onRefresh();
      setSelectedProductId(String(created.id));
      setProductName("");
      setVariety("");
      setBrand("");
      onNotice(`${created.name} added successfully. Now add its package SKU.`);
    } catch (err) {
      onError(err instanceof Error ? err.message : "Could not add product");
    } finally {
      setSavingProduct(false);
    }
  }

  async function handleAddSku(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    onError("");
    onNotice("");
    setSavingSku(true);
    try {
      const response = await fetch(`${API}/businesses/${businessId}/skus`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          product_id: Number(effectiveProductId),
          sku: skuCode.trim().toUpperCase(),
          pack_size_kg: packSize,
          purchase_cost: purchaseCost === "" ? null : purchaseCost,
          selling_price: sellingPrice === "" ? null : sellingPrice,
          wholesale_price: wholesalePrice === "" ? null : wholesalePrice,
        }),
      });
      if (!response.ok) throw new Error(await readError(response));
      const created: SKU = await response.json();
      await onRefresh();
      setSkuCode("");
      setPurchaseCost("");
      setSellingPrice("");
      setWholesalePrice("");
      onNotice(`${created.sku} package added successfully.`);
    } catch (err) {
      onError(err instanceof Error ? err.message : "Could not add package");
    } finally {
      setSavingSku(false);
    }
  }

  return (
    <div>
      <section style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))", gap: 18 }}>
        <form onSubmit={handleAddProduct} style={panelStyle}>
          <h2 style={headingStyle}>Add rice variety</h2>
          <p style={descriptionStyle}>Create the parent product first. Package sizes are added separately.</p>
          <label style={{ display: "block", marginBottom: 14 }}>
            <span style={labelStyle}>Product name</span>
            <input required maxLength={150} placeholder="e.g. Ponni Rice" value={productName} onChange={(e) => setProductName(e.target.value)} style={inputStyle} />
          </label>
          <label style={{ display: "block", marginBottom: 14 }}>
            <span style={labelStyle}>Variety (optional)</span>
            <input maxLength={100} placeholder="e.g. Boiled / Raw / Steam" value={variety} onChange={(e) => setVariety(e.target.value)} style={inputStyle} />
          </label>
          <label style={{ display: "block", marginBottom: 14 }}>
            <span style={labelStyle}>Brand (optional)</span>
            <input maxLength={100} placeholder="e.g. Double Roses / VIP Three Roses" value={brand} onChange={(e) => setBrand(e.target.value)} style={inputStyle} />
          </label>
          <button disabled={savingProduct || loading} style={{ ...buttonStyle, opacity: savingProduct || loading ? 0.6 : 1 }}>
            {savingProduct ? "Saving…" : "Add product"}
          </button>
        </form>

        <form onSubmit={handleAddSku} style={panelStyle}>
          <h2 style={headingStyle}>Add package SKU</h2>
          <p style={descriptionStyle}>Set pack weight (kg), retail price, and wholesale price per bag.</p>
          <label style={{ display: "block", marginBottom: 14 }}>
            <span style={labelStyle}>Rice variety</span>
            <select required value={effectiveProductId} onChange={(e) => setSelectedProductId(e.target.value)} style={inputStyle}>
              <option value="">Select a product</option>
              {products.map((product) => (
                <option key={product.id} value={product.id}>{product.name}</option>
              ))}
            </select>
          </label>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12, marginBottom: 14 }}>
            <label style={{ display: "block" }}>
              <span style={labelStyle}>SKU code</span>
              <input required maxLength={60} placeholder="e.g. PONNI-26KG" value={skuCode} onChange={(e) => setSkuCode(e.target.value)} style={inputStyle} />
            </label>
            <label style={{ display: "block" }}>
              <span style={labelStyle}>Package size (kg)</span>
              <input required type="number" min="0.001" step="0.001" value={packSize} onChange={(e) => setPackSize(e.target.value)} style={inputStyle} />
            </label>
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 10, marginBottom: 14 }}>
            <label style={{ display: "block" }}>
              <span style={labelStyle}>Purchase cost (₹)</span>
              <input type="number" min="0" step="0.01" placeholder="Optional" value={purchaseCost} onChange={(e) => setPurchaseCost(e.target.value)} style={inputStyle} />
            </label>
            <label style={{ display: "block" }}>
              <span style={labelStyle}>Retail price (₹)</span>
              <input type="number" min="0" step="0.01" placeholder="Optional" value={sellingPrice} onChange={(e) => setSellingPrice(e.target.value)} style={inputStyle} />
            </label>
            <label style={{ display: "block" }}>
              <span style={labelStyle}>Wholesale price (₹)</span>
              <input type="number" min="0" step="0.01" placeholder="Optional" value={wholesalePrice} onChange={(e) => setWholesalePrice(e.target.value)} style={inputStyle} />
            </label>
          </div>
          <button disabled={savingSku || loading || products.length === 0} style={{ ...buttonStyle, opacity: savingSku || loading || products.length === 0 ? 0.6 : 1 }}>
            {savingSku ? "Saving…" : "Add package"}
          </button>
        </form>
      </section>

      <section style={{ ...panelStyle, marginTop: 20 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap", marginBottom: 12 }}>
          <div>
            <h2 style={headingStyle}>Product catalogue</h2>
            <p style={{ ...descriptionStyle, marginBottom: 0 }}>Products, package SKUs, retail/wholesale prices, and current pack stock.</p>
          </div>
        </div>
        {!loading && products.length === 0 && <p style={{ color: "#667085" }}>No products yet. Add your first rice variety above.</p>}
        <div style={{ display: "grid", gap: 12 }}>
          {products.map((product) => (
            <article key={product.id} style={{ border: "1px solid #eaecf0", borderRadius: 10, padding: 14 }}>
              <div style={{ display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
                <div>
                  <strong>{product.name}</strong>
                  <p style={{ margin: "4px 0 0", color: "#667085", fontSize: 13 }}>
                    {[product.variety, product.brand].filter(Boolean).join(" · ") || "No variety or brand specified"}
                  </p>
                </div>
                <span style={{ color: "#667085", fontSize: 12 }}>Product #{product.id}</span>
              </div>
              <div style={{ marginTop: 12, display: "flex", flexWrap: "wrap", gap: 8 }}>
                {(groupedSkus.get(product.id) ?? []).length === 0 ? (
                  <span style={{ color: "#98a2b3", fontSize: 13 }}>No package SKUs added yet</span>
                ) : (
                  (groupedSkus.get(product.id) ?? []).map((sku) => (
                    <span key={sku.id} style={{ border: "1px solid #d0d5dd", borderRadius: 8, padding: "7px 10px", fontSize: 13, background: "#f9fafb" }}>
                      <strong>{sku.sku}</strong> · {Number(sku.pack_size_kg)} kg
                      {sku.selling_price !== null ? ` · Retail ${formatMoney(sku.selling_price)}` : ""}
                      {sku.wholesale_price !== null ? ` · Wholesale ${formatMoney(sku.wholesale_price)}` : ""}
                      {` · Stock: ${sku.stock_packs} bags`}
                      {Number(sku.loose_stock_kg) > 0 ? ` + ${formatKg(sku.loose_stock_kg)} kg loose` : ""}
                    </span>
                  ))
                )}
              </div>
            </article>
          ))}
        </div>
      </section>
    </div>
  );
}
