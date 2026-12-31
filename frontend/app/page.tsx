"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  API,
  BusinessProfile,
  Customer,
  InventoryTransaction,
  Payment,
  Product,
  SKU,
  Sale,
  Supplier,
  formatMoney,
  readError,
} from "./types";
import { buttonStyle, secondaryButtonStyle } from "./styles";
import { fetchAllPages, fetchJson } from "./api";
import { BillingTab } from "./components/BillingTab";
import { InventoryTab } from "./components/InventoryTab";
import { CustomersCreditTab } from "./components/CustomersCreditTab";
import { CatalogTab } from "./components/CatalogTab";
import { DailySummaryTab } from "./components/DailySummaryTab";
import { SettingsTab } from "./components/SettingsTab";

type TabId = "billing" | "inventory" | "customers" | "summary" | "catalog" | "settings";

export default function Home() {
  const [businessId, setBusinessId] = useState<number | null>(null);
  const [activeTab, setActiveTab] = useState<TabId>("billing");

  const [business, setBusiness] = useState<BusinessProfile | null>(null);
  const [products, setProducts] = useState<Product[]>([]);
  const [skus, setSkus] = useState<SKU[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [transactions, setTransactions] = useState<InventoryTransaction[]>([]);
  const [sales, setSales] = useState<Sale[]>([]);
  const [payments, setPayments] = useState<Payment[]>([]);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [refreshSignal, setRefreshSignal] = useState(0);
  const [salesPeriod, setSalesPeriod] = useState<"daily" | "weekly" | "monthly">("daily");
  const [kpiSalesTotal, setKpiSalesTotal] = useState<string>("0.00");

  const loadAll = useCallback(async (id: number) => {
    // Reference data sets are small and returned in full. The three history
    // lists are paged through completely so the UI never silently truncates
    // at the API's default/maximum page size.
    const [profileData, prodData, skuData, custData, supData, txData, saleData, payData] =
      await Promise.all([
        fetchJson<BusinessProfile>(`${API}/businesses/${id}`),
        fetchJson<Product[]>(`${API}/businesses/${id}/products`),
        fetchJson<SKU[]>(`${API}/businesses/${id}/skus`),
        fetchJson<Customer[]>(`${API}/businesses/${id}/customers`),
        fetchJson<Supplier[]>(`${API}/businesses/${id}/suppliers`),
        fetchAllPages<InventoryTransaction>(
          `${API}/businesses/${id}/inventory/transactions`
        ),
        fetchAllPages<Sale>(`${API}/businesses/${id}/sales`),
        fetchAllPages<Payment>(`${API}/businesses/${id}/payments`),
      ]);

    setBusiness(profileData);
    setProducts(prodData);
    setSkus(skuData);
    setCustomers(custData);
    setSuppliers(supData);
    setTransactions(txData);
    setSales(saleData);
    setPayments(payData);
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function initialize() {
      try {
        const seedResponse = await fetch(`${API}/businesses/seed-demo`, { method: "POST" });
        if (!seedResponse.ok) throw new Error(await readError(seedResponse));
        const seed = await seedResponse.json();
        if (cancelled) return;
        setBusinessId(seed.business_id);
        await loadAll(seed.business_id);
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : "Could not connect to API");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    initialize();
    return () => {
      cancelled = true;
    };
  }, [loadAll]);

  const totalStockPacks = useMemo(
    () => skus.reduce((sum, sku) => sum + sku.stock_packs, 0),
    [skus]
  );
  const totalStockKg = useMemo(
    () => skus.reduce((sum, sku) => sum + Number(sku.stock_kg), 0),
    [skus]
  );
  useEffect(() => {
    if (!businessId) return;
    let cancelled = false;
    fetch(`${API}/businesses/${businessId}/reports/summary?period=${salesPeriod}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!cancelled && data && data.total_sales_amount !== undefined) {
          setKpiSalesTotal(data.total_sales_amount);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [businessId, salesPeriod, refreshSignal]);

  const totalPendingCredit = useMemo(
    () => customers.reduce((sum, c) => sum + Math.max(0, Number(c.outstanding_balance)), 0),
    [customers]
  );

  const handleRefresh = useCallback(async () => {
    if (!businessId) return;
    await loadAll(businessId);
    setRefreshSignal((s) => s + 1);
  }, [businessId, loadAll]);

  const tabs: { id: TabId; label: string }[] = [
    { id: "billing", label: "Billing & Sales" },
    { id: "inventory", label: "Inventory & Prices" },
    { id: "customers", label: "Customers & Credit" },
    { id: "summary", label: "Sales Summary" },
    { id: "catalog", label: "Product Catalog" },
    { id: "settings", label: "Settings" },
  ];

  return (
    <main style={{ maxWidth: 1200, margin: "0 auto", padding: "28px 20px 56px" }}>
      <header className="no-print" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 16, flexWrap: "wrap" }}>
        <div>
          <p style={{ color: "#667085", margin: "0 0 6px", fontSize: 12, fontWeight: 700, letterSpacing: 1 }}>
            STORE OPERATIONS & BILLING
          </p>
          <h1 style={{ margin: 0, fontSize: 30 }}>{business?.name ?? "Hariharan Traders"}</h1>
          <p style={{ color: "#667085", margin: "6px 0 0", fontSize: 14 }}>
            {business?.phone ? `${business.phone} · ` : ""}
            Sales, Retail/Wholesale Pricing, Credit Ledger & Pack Inventory
          </p>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <button
            type="button"
            onClick={handleRefresh}
            disabled={!businessId || loading}
            style={secondaryButtonStyle}
          >
            Refresh data
          </button>
          <span style={{ background: error ? "#fef3f2" : "#ecfdf3", color: error ? "#b42318" : "#027a48", padding: "8px 12px", borderRadius: 20, fontSize: 13, fontWeight: 600 }}>
            {error ? "Check error" : "API connected"}
          </span>
        </div>
      </header>

      <section className="no-print" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: 14, marginTop: 22 }}>
        <Stat label="Rice Varieties / SKUs" value={loading ? "—" : `${products.length} / ${skus.length}`} />
        <Stat label="Stock On Hand" value={loading ? "—" : `${totalStockPacks} bags (${totalStockKg.toLocaleString("en-IN", { maximumFractionDigits: 1 })} kg incl. loose)`} />
        <div style={{ background: "white", border: "1px solid #e4e7ec", borderRadius: 10, padding: 16 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6, marginBottom: 8 }}>
            <p style={{ color: "#667085", fontSize: 13, margin: 0 }}>Sales</p>
            <select
              value={salesPeriod}
              onChange={(e) => setSalesPeriod(e.target.value as "daily" | "weekly" | "monthly")}
              aria-label="Sales period"
              style={{
                border: "1px solid #d0d5dd",
                borderRadius: 6,
                padding: "2px 6px",
                fontSize: 12,
                color: "#344054",
                background: "#f9fafb",
              }}
            >
              <option value="daily">Today</option>
              <option value="weekly">This Week</option>
              <option value="monthly">This Month</option>
            </select>
          </div>
          <strong style={{ fontSize: 20, color: "#18212f" }}>
            {loading ? "—" : formatMoney(kpiSalesTotal)}
          </strong>
        </div>
        <Stat
          label="Pending Credit (Udhaar)"
          value={loading ? "—" : formatMoney(totalPendingCredit)}
          highlight={totalPendingCredit > 0 ? "#b42318" : "#027a48"}
        />
      </section>

      <nav className="no-print" style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 22, marginBottom: 20 }}>
        {tabs.map((tab) => {
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                setActiveTab(tab.id);
                setError("");
                setMessage("");
              }}
              style={{
                ...(isActive ? buttonStyle : secondaryButtonStyle),
                padding: "10px 16px",
                fontSize: 14,
              }}
            >
              {tab.label}
            </button>
          );
        })}
      </nav>

      {error && (
        <p role="alert" className="no-print" style={{ marginBottom: 18, padding: 12, borderRadius: 8, background: "#fef3f2", color: "#b42318" }}>
          {error}
        </p>
      )}
      {message && (
        <p role="status" className="no-print" style={{ marginBottom: 18, padding: 12, borderRadius: 8, background: "#ecfdf3", color: "#027a48" }}>
          {message}
        </p>
      )}
      {loading && <p style={{ color: "#667085", marginTop: 24 }}>Connecting to the database…</p>}

      {!loading && businessId !== null && (
        <>
          {activeTab === "billing" && (
            <BillingTab
              businessId={businessId}
              business={business}
              skus={skus}
              customers={customers}
              sales={sales}
              onRefresh={handleRefresh}
              onNotice={setMessage}
              onError={setError}
            />
          )}
          {activeTab === "inventory" && (
            <InventoryTab
              businessId={businessId}
              skus={skus}
              suppliers={suppliers}
              transactions={transactions}
              onRefresh={handleRefresh}
              onNotice={setMessage}
              onError={setError}
            />
          )}
          {activeTab === "customers" && (
            <CustomersCreditTab
              businessId={businessId}
              business={business}
              customers={customers}
              sales={sales}
              payments={payments}
              onRefresh={handleRefresh}
              onNotice={setMessage}
              onError={setError}
            />
          )}
          {activeTab === "summary" && (
            <DailySummaryTab
              businessId={businessId}
              refreshSignal={refreshSignal}
              onError={setError}
            />
          )}
          {activeTab === "catalog" && (
            <CatalogTab
              businessId={businessId}
              products={products}
              skus={skus}
              loading={loading}
              onRefresh={handleRefresh}
              onNotice={setMessage}
              onError={setError}
            />
          )}
          {activeTab === "settings" && business && (
            <SettingsTab
              business={business}
              onSaved={setBusiness}
              onNotice={setMessage}
              onError={setError}
            />
          )}
        </>
      )}
    </main>
  );
}

function Stat({ label, value, highlight }: { label: string; value: string | number; highlight?: string }) {
  return (
    <div style={{ background: "white", border: "1px solid #e4e7ec", borderRadius: 10, padding: 16 }}>
      <p style={{ color: "#667085", fontSize: 13, margin: "0 0 8px" }}>{label}</p>
      <strong style={{ fontSize: 20, color: highlight ?? "#18212f" }}>{value}</strong>
    </div>
  );
}
