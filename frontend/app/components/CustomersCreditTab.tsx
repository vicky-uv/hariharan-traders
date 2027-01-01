"use client";

import { FormEvent, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import {
  API,
  BusinessProfile,
  Customer,
  CustomerStatement,
  Payment,
  Role,
  Sale,
  formatDateTime,
  formatMoney,
  readError,
} from "../types";
import { CustomerPicker } from "./CustomerPicker";
import { Pagination, usePagination } from "./Pagination";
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

const CUSTOMERS_PAGE_SIZE = 25;
const PAYMENTS_PAGE_SIZE = 25;

type Props = {
  businessId: number;
  business: BusinessProfile | null;
  customers: Customer[];
  sales: Sale[];
  payments: Payment[];
  role: Role;
  onRefresh: () => Promise<void>;
  onNotice: (msg: string) => void;
  onError: (err: string) => void;
};

export function CustomersCreditTab({
  businessId,
  business,
  customers,
  sales,
  payments,
  role,
  onRefresh,
  onNotice,
  onError,
}: Props) {
  // Cashiers can view credit and record payments, but opening balances,
  // customer edits and merges are manager/owner finance actions.
  const canManageCredit = role === "owner" || role === "manager";
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [customerType, setCustomerType] = useState<"retail" | "wholesale">("retail");
  const [newOpening, setNewOpening] = useState("");
  const [savingCustomer, setSavingCustomer] = useState(false);

  const [openingEditor, setOpeningEditor] = useState<Customer | null>(null);
  const [openingAmount, setOpeningAmount] = useState("");
  const [openingDate, setOpeningDate] = useState("");
  const [savingOpening, setSavingOpening] = useState(false);

  const [customerEditor, setCustomerEditor] = useState<Customer | null>(null);
  const [editName, setEditName] = useState("");
  const [editPhone, setEditPhone] = useState("");
  const [editType, setEditType] = useState<"retail" | "wholesale">("retail");
  const [savingCustomerEdit, setSavingCustomerEdit] = useState(false);
  const [mergeTargetId, setMergeTargetId] = useState("");
  const [merging, setMerging] = useState(false);

  const [payCustomerId, setPayCustomerId] = useState("");
  const [paySaleId, setPaySaleId] = useState("");
  const [payAmount, setPayAmount] = useState("");
  const [payMethod, setPayMethod] = useState<"cash" | "upi" | "card" | "bank_transfer">("cash");
  const [payReference, setPayReference] = useState("");
  const [payNotes, setPayNotes] = useState("");
  const [savingPayment, setSavingPayment] = useState(false);

  const [customerSearch, setCustomerSearch] = useState("");
  const [statement, setStatement] = useState<CustomerStatement | null>(null);
  const [loadingStatement, setLoadingStatement] = useState(false);

  const customersWithDue = useMemo(
    () => customers.filter((c) => Number(c.outstanding_balance) > 0),
    [customers]
  );

  const filteredCustomers = useMemo(() => {
    const q = customerSearch.trim().toLowerCase();
    if (!q) return customers;
    return customers.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        (c.phone ?? "").toLowerCase().includes(q)
    );
  }, [customers, customerSearch]);

  const customersPager = usePagination(filteredCustomers, CUSTOMERS_PAGE_SIZE);
  const paymentsPager = usePagination(payments, PAYMENTS_PAGE_SIZE);

  function buildWhatsAppReminderUrl(customer: Customer): string {
    const digits = (customer.phone ?? "").replace(/\D/g, "");
    const phoneParam =
      digits.length === 10 ? `91${digits}` : digits.length >= 11 ? digits : "";
    const msg = `Hello ${customer.name}, friendly reminder from Hariharan Traders that your pending balance is ${formatMoney(customer.outstanding_balance)}. Kindly settle at your convenience. Thank you!`;
    return phoneParam
      ? `https://wa.me/${phoneParam}?text=${encodeURIComponent(msg)}`
      : `https://wa.me/?text=${encodeURIComponent(msg)}`;
  }

  async function openStatement(customerId: number) {
    onError("");
    setLoadingStatement(true);
    try {
      const response = await fetch(
        `${API}/businesses/${businessId}/customers/${customerId}/statement`
      );
      if (!response.ok) throw new Error(await readError(response));
      const data: CustomerStatement = await response.json();
      setStatement(data);
    } catch (err) {
      onError(err instanceof Error ? err.message : "Could not load customer statement");
    } finally {
      setLoadingStatement(false);
    }
  }

  const activePayCustomerId = payCustomerId || (customersWithDue[0] ? String(customersWithDue[0].id) : "");

  const customerOpenBills = useMemo(
    () =>
      sales.filter(
        (s) =>
          String(s.customer_id) === activePayCustomerId &&
          Number(s.balance_due) > 0
      ),
    [sales, activePayCustomerId]
  );

  const selectedPayCustomer = customers.find((c) => String(c.id) === activePayCustomerId);

  async function handleAddCustomer(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    onError("");
    onNotice("");
    setSavingCustomer(true);
    try {
      const response = await fetch(`${API}/businesses/${businessId}/customers`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          phone: phone.trim() || null,
          customer_type: customerType,
          opening_balance: newOpening === "" ? null : newOpening,
        }),
      });
      if (!response.ok) throw new Error(await readError(response));
      const created: Customer = await response.json();
      await onRefresh();
      setName("");
      setPhone("");
      setNewOpening("");
      onNotice(
        Number(created.opening_balance) > 0
          ? `${created.name} added with opening due ${formatMoney(created.opening_balance)}.`
          : `${created.name} (${created.customer_type}) added.`
      );
    } catch (err) {
      onError(err instanceof Error ? err.message : "Could not add customer");
    } finally {
      setSavingCustomer(false);
    }
  }

  async function handleRecordPayment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!activePayCustomerId) return;
    onError("");
    onNotice("");
    setSavingPayment(true);
    try {
      const response = await fetch(`${API}/businesses/${businessId}/payments`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          customer_id: Number(activePayCustomerId),
          sale_id: paySaleId ? Number(paySaleId) : null,
          amount: payAmount,
          method: payMethod,
          reference: payReference.trim() || null,
          notes: payNotes.trim() || null,
        }),
      });
      if (!response.ok) throw new Error(await readError(response));
      const created: Payment = await response.json();
      await onRefresh();
      setPaySaleId("");
      setPayAmount("");
      setPayReference("");
      setPayNotes("");
      onNotice(`Collected ${formatMoney(created.amount)} from ${created.customer_name}.`);
    } catch (err) {
      onError(err instanceof Error ? err.message : "Could not record payment");
    } finally {
      setSavingPayment(false);
    }
  }

  function prefillCustomerPayment(customer: Customer) {
    setPayCustomerId(String(customer.id));
    setPaySaleId("");
    setPayAmount(customer.outstanding_balance);
  }

  function openCustomerEditor(customer: Customer) {
    setCustomerEditor(customer);
    setEditName(customer.name);
    setEditPhone(customer.phone ?? "");
    setEditType(customer.customer_type);
    setMergeTargetId("");
    onError("");
  }

  async function saveCustomerEdit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!customerEditor) return;
    onError("");
    onNotice("");
    setSavingCustomerEdit(true);
    try {
      const response = await fetch(
        `${API}/businesses/${businessId}/customers/${customerEditor.id}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: editName.trim(),
            phone: editPhone.trim() || null,
            customer_type: editType,
          }),
        }
      );
      if (!response.ok) throw new Error(await readError(response));
      await onRefresh();
      setCustomerEditor(null);
      onNotice("Customer details updated.");
    } catch (err) {
      onError(err instanceof Error ? err.message : "Could not update customer");
    } finally {
      setSavingCustomerEdit(false);
    }
  }

  async function handleMerge() {
    if (!customerEditor || !mergeTargetId) return;
    const target = customers.find((c) => String(c.id) === mergeTargetId);
    const confirmed = window.confirm(
      `Merge "${customerEditor.name}" into "${target?.name ?? "the selected customer"}"?\n\n` +
        "All of the first customer's bills, payments and opening balance will move to the " +
        "second customer, and the first record will be hidden. This cannot be undone from the screen."
    );
    if (!confirmed) return;
    onError("");
    onNotice("");
    setMerging(true);
    try {
      const response = await fetch(`${API}/businesses/${businessId}/customers/merge`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          source_customer_id: customerEditor.id,
          target_customer_id: Number(mergeTargetId),
        }),
      });
      if (!response.ok) throw new Error(await readError(response));
      const merged: Customer = await response.json();
      await onRefresh();
      setCustomerEditor(null);
      onNotice(`Customers merged into "${merged.name}".`);
    } catch (err) {
      onError(err instanceof Error ? err.message : "Could not merge customers");
    } finally {
      setMerging(false);
    }
  }

  function openOpeningEditor(customer: Customer) {
    setOpeningEditor(customer);
    setOpeningAmount(
      customer.opening_balance && Number(customer.opening_balance) > 0
        ? customer.opening_balance
        : ""
    );
    setOpeningDate("");
    onError("");
  }

  async function saveOpeningBalance(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!openingEditor) return;
    onError("");
    onNotice("");
    setSavingOpening(true);
    try {
      const response = await fetch(
        `${API}/businesses/${businessId}/customers/${openingEditor.id}/opening-balance`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            amount: openingAmount === "" ? 0 : openingAmount,
            opening_date: openingDate || null,
          }),
        }
      );
      if (!response.ok) throw new Error(await readError(response));
      const updated: Customer = await response.json();
      await onRefresh();
      setOpeningEditor(null);
      onNotice(
        Number(updated.opening_balance) > 0
          ? `Opening balance for ${updated.name} set to ${formatMoney(updated.opening_balance)}.`
          : `Opening balance for ${updated.name} cleared.`
      );
    } catch (err) {
      onError(err instanceof Error ? err.message : "Could not save opening balance");
    } finally {
      setSavingOpening(false);
    }
  }

  return (
    <div style={{ display: "grid", gap: 20 }}>
      <section style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))", gap: 18 }}>
        <form onSubmit={handleAddCustomer} className="no-print" style={panelStyle}>
          <h2 style={headingStyle}>Add Customer</h2>
          <p style={descriptionStyle}>Set customer type to Retail or Wholesale for automatic pricing during billing.</p>
          <label style={{ display: "block", marginBottom: 14 }}>
            <span style={labelStyle}>Customer / Store name</span>
            <input required maxLength={150} placeholder="e.g. Lakshmi Super Market" value={name} onChange={(e) => setName(e.target.value)} style={inputStyle} />
          </label>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12, marginBottom: 14 }}>
            <label style={{ display: "block" }}>
              <span style={labelStyle}>Phone (optional)</span>
              <input maxLength={25} placeholder="e.g. 9876543210" value={phone} onChange={(e) => setPhone(e.target.value)} style={inputStyle} />
            </label>
            <label style={{ display: "block" }}>
              <span style={labelStyle}>Customer type</span>
              <select value={customerType} onChange={(e) => setCustomerType(e.target.value as "retail" | "wholesale")} style={inputStyle}>
                <option value="retail">Retail</option>
                <option value="wholesale">Wholesale</option>
              </select>
            </label>
          </div>
          {canManageCredit && (
            <label style={{ display: "block", marginBottom: 14 }}>
              <span style={labelStyle}>Opening credit / old udhaar due (₹, optional)</span>
              <input
                type="number"
                min="0"
                step="0.01"
                placeholder="0.00"
                value={newOpening}
                onChange={(e) => setNewOpening(e.target.value)}
                style={inputStyle}
              />
              <span style={{ fontSize: 12, color: "#667085", display: "block", marginTop: 4 }}>
                Amount this customer already owed before you started using the app. It is collected first when recording payments.
              </span>
            </label>
          )}
          <button disabled={savingCustomer} style={{ ...buttonStyle, opacity: savingCustomer ? 0.6 : 1 }}>
            {savingCustomer ? "Saving…" : "Add customer"}
          </button>
        </form>

        <form onSubmit={handleRecordPayment} className="no-print" style={panelStyle}>
          <h2 style={headingStyle}>Collect Credit Payment (Udhaar)</h2>
          <p style={descriptionStyle}>Search by name or phone to record payments against a bill or oldest unpaid bills first.</p>
          <div style={{ display: "block", marginBottom: 12 }}>
            <span style={labelStyle}>Customer with pending balance</span>
            <CustomerPicker
              businessId={businessId}
              customers={customersWithDue}
              selectedCustomerId={activePayCustomerId}
              onSelect={(id) => {
                setPayCustomerId(id);
                setPaySaleId("");
              }}
            />
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12, marginBottom: 12 }}>
            <label style={{ display: "block" }}>
              <span style={labelStyle}>Apply to bill</span>
              <select value={paySaleId} onChange={(e) => setPaySaleId(e.target.value)} style={inputStyle}>
                <option value="">Auto-allocate (oldest first)</option>
                {customerOpenBills.map((bill) => (
                  <option key={bill.id} value={bill.id}>
                    {bill.bill_number} · Due {formatMoney(bill.balance_due)}
                  </option>
                ))}
              </select>
            </label>
            <label style={{ display: "block" }}>
              <span style={labelStyle}>
                Amount (₹) {selectedPayCustomer ? `(Max ${formatMoney(selectedPayCustomer.outstanding_balance)})` : ""}
              </span>
              <input required type="number" min="0.01" step="0.01" value={payAmount} onChange={(e) => setPayAmount(e.target.value)} style={inputStyle} />
            </label>
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12, marginBottom: 14 }}>
            <label style={{ display: "block" }}>
              <span style={labelStyle}>Method</span>
              <select value={payMethod} onChange={(e) => setPayMethod(e.target.value as typeof payMethod)} style={inputStyle}>
                <option value="cash">Cash</option>
                <option value="upi">UPI</option>
                <option value="bank_transfer">Bank Transfer</option>
                <option value="card">Card</option>
              </select>
            </label>
            <label style={{ display: "block" }}>
              <span style={labelStyle}>Reference (optional)</span>
              <input maxLength={100} placeholder="UPI / UTR / Receipt #" value={payReference} onChange={(e) => setPayReference(e.target.value)} style={inputStyle} />
            </label>
          </div>
          <label style={{ display: "block", marginBottom: 14 }}>
            <span style={labelStyle}>Notes (optional)</span>
            <input maxLength={500} placeholder="Optional payment note" value={payNotes} onChange={(e) => setPayNotes(e.target.value)} style={inputStyle} />
          </label>
          <button disabled={savingPayment || customersWithDue.length === 0} style={{ ...buttonStyle, opacity: savingPayment || customersWithDue.length === 0 ? 0.6 : 1 }}>
            {savingPayment ? "Recording…" : "Record payment"}
          </button>
        </form>
      </section>

      {(loadingStatement || statement) && (
        <section className="printable-bill" style={{ ...panelStyle, border: "2px solid #175cd3" }}>
          {loadingStatement && <p style={{ color: "#667085" }}>Loading customer khata statement…</p>}
          {!loadingStatement && statement && (
            <>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: 12, borderBottom: "1px solid #eaecf0", paddingBottom: 12, marginBottom: 14 }}>
                <div>
                  <p style={{ margin: 0, fontSize: 12, fontWeight: 700, color: "#667085" }}>CUSTOMER KHATA STATEMENT</p>
                  <h2 style={{ margin: "4px 0 2px", fontSize: 22 }}>{business?.name || "Hariharan Traders"}</h2>
                  {(business?.address || business?.phone || business?.gstin) && (
                    <p style={{ margin: "0 0 2px", fontSize: 12, color: "#667085" }}>
                      {[business.address, business.phone ? `Ph: ${business.phone}` : null, business.gstin ? `GSTIN: ${business.gstin}` : null]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                  )}
                  <p style={{ margin: 0, fontSize: 14, color: "#18212f" }}>
                    <strong>{statement.customer.name}</strong> ({statement.customer.customer_type})
                    {statement.customer.phone ? ` · ${statement.customer.phone}` : ""}
                  </p>
                  <p style={{ margin: "6px 0 0", fontSize: 13, color: "#475467" }}>
                    Opening Due: <strong>{formatMoney(statement.customer.opening_balance)}</strong> · Bills:{" "}
                    <strong>{formatMoney(statement.customer.total_billed)}</strong> · Paid:{" "}
                    <strong style={{ color: "#027a48" }}>{formatMoney(statement.customer.total_paid)}</strong> · Pending:{" "}
                    <strong style={{ color: Number(statement.customer.outstanding_balance) > 0 ? "#b42318" : "#027a48" }}>
                      {formatMoney(statement.customer.outstanding_balance)}
                    </strong>
                  </p>
                </div>
                <div className="no-print" style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                  {Number(statement.customer.outstanding_balance) > 0 && (
                    <a
                      href={buildWhatsAppReminderUrl(statement.customer)}
                      target="_blank"
                      rel="noopener noreferrer"
                      style={{
                        ...secondaryButtonStyle,
                        textDecoration: "none",
                        background: "#ecfdf3",
                        border: "1px solid #a6f4c5",
                        color: "#027a48",
                      }}
                    >
                      WhatsApp Reminder
                    </a>
                  )}
                  <button type="button" onClick={() => window.print()} style={buttonStyle}>
                    Print Statement
                  </button>
                  <button type="button" onClick={() => setStatement(null)} style={secondaryButtonStyle}>
                    Close
                  </button>
                </div>
              </div>

              {statement.entries.length === 0 ? (
                <p style={{ color: "#667085", fontSize: 13 }}>No bills or payments recorded for this customer yet.</p>
              ) : (
                <div style={{ overflowX: "auto" }}>
                  <table style={tableStyle}>
                    <thead>
                      <tr>
                        <th style={thStyle}>Date</th>
                        <th style={thStyle}>Ref</th>
                        <th style={thStyle}>Details</th>
                        <th style={thStyle}>Billed (Dr)</th>
                        <th style={thStyle}>Paid (Cr)</th>
                        <th style={thStyle}>Balance</th>
                      </tr>
                    </thead>
                    <tbody>
                      {statement.entries.map((entry, idx) => (
                        <tr key={`${entry.entry_type}-${entry.reference}-${idx}`}>
                          <td style={{ ...tdStyle, color: "#667085" }}>{formatDateTime(entry.date)}</td>
                          <td style={tdStyle}><strong>{entry.reference}</strong></td>
                          <td style={tdStyle}>{entry.description}</td>
                          <td style={{ ...tdStyle, color: Number(entry.debit) > 0 ? "#b42318" : "#98a2b3" }}>
                            {Number(entry.debit) > 0 ? formatMoney(entry.debit) : "—"}
                          </td>
                          <td style={{ ...tdStyle, color: Number(entry.credit) > 0 ? "#027a48" : "#98a2b3" }}>
                            {Number(entry.credit) > 0 ? formatMoney(entry.credit) : "—"}
                          </td>
                          <td style={{ ...tdStyle, fontWeight: 700, color: Number(entry.running_balance) > 0 ? "#b42318" : "#027a48" }}>
                            {formatMoney(entry.running_balance)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}
        </section>
      )}

      <section className="no-print" style={panelStyle}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 12, marginBottom: 12 }}>
          <div>
            <h2 style={headingStyle}>Customer Accounts & Credit Ledger</h2>
            <p style={{ ...descriptionStyle, marginBottom: 0 }}>Overview of retail and wholesale buyers with total billed, paid, and pending udhaar.</p>
          </div>
          <input
            type="text"
            value={customerSearch}
            onChange={(e) => {
              setCustomerSearch(e.target.value);
              customersPager.setPage(1);
            }}
            placeholder="Search name or phone…"
            style={{ ...inputStyle, maxWidth: 260 }}
            aria-label="Search customers"
          />
        </div>
        {filteredCustomers.length === 0 ? (
          <p style={{ color: "#667085", fontSize: 13 }}>
            {customers.length === 0 ? "No customers added yet." : "No customers match your search."}
          </p>
        ) : (
          <>
          <div style={{ overflowX: "auto" }}>
            <table style={tableStyle}>
              <thead>
                <tr>
                  <th style={thStyle}>Customer</th>
                  <th style={thStyle}>Type</th>
                  <th style={thStyle}>Phone</th>
                  <th style={thStyle}>Opening Balance</th>
                  <th style={thStyle}>Total Billed</th>
                  <th style={thStyle}>Total Paid</th>
                  <th style={thStyle}>Outstanding Due</th>
                  <th style={thStyle}>Action</th>
                </tr>
              </thead>
              <tbody>
                {customersPager.pageItems.map((c) => {
                  const hasDue = Number(c.outstanding_balance) > 0;
                  return (
                    <tr key={c.id}>
                      <td style={tdStyle}><strong>{c.name}</strong></td>
                      <td style={tdStyle}>
                        <span
                          style={{
                            padding: "3px 8px",
                            borderRadius: 12,
                            fontSize: 12,
                            fontWeight: 600,
                            background: c.customer_type === "wholesale" ? "#eff8ff" : "#f2f4f7",
                            color: c.customer_type === "wholesale" ? "#175cd3" : "#344054",
                          }}
                        >
                          {c.customer_type === "wholesale" ? "Wholesale" : "Retail"}
                        </span>
                      </td>
                      <td style={tdStyle}>{c.phone || "—"}</td>
                      <td style={{ ...tdStyle, color: Number(c.opening_balance) > 0 ? "#b54708" : "#98a2b3", fontWeight: Number(c.opening_balance) > 0 ? 600 : 400 }}>
                        {Number(c.opening_balance) > 0 ? formatMoney(c.opening_balance) : "—"}
                      </td>
                      <td style={tdStyle}>{formatMoney(c.total_billed)}</td>
                      <td style={tdStyle}>{formatMoney(c.total_paid)}</td>
                      <td style={{ ...tdStyle, fontWeight: 700, color: hasDue ? "#b42318" : "#027a48" }}>
                        {formatMoney(c.outstanding_balance)}
                      </td>
                      <td style={tdStyle}>
                        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                          <button type="button" onClick={() => openStatement(c.id)} style={{ ...secondaryButtonStyle, padding: "6px 10px", fontSize: 12 }}>
                            Statement
                          </button>
                          {canManageCredit && (
                            <button type="button" onClick={() => openCustomerEditor(c)} style={{ ...secondaryButtonStyle, padding: "6px 10px", fontSize: 12 }}>
                              Edit
                            </button>
                          )}
                          {canManageCredit && (
                            <button type="button" onClick={() => openOpeningEditor(c)} style={{ ...secondaryButtonStyle, padding: "6px 10px", fontSize: 12 }}>
                              {Number(c.opening_balance) > 0 ? "Edit Opening" : "Set Opening"}
                            </button>
                          )}
                          {hasDue && (
                            <>
                              <button type="button" onClick={() => prefillCustomerPayment(c)} style={{ ...secondaryButtonStyle, padding: "6px 10px", fontSize: 12 }}>
                                Collect due
                              </button>
                              <a
                                href={buildWhatsAppReminderUrl(c)}
                                target="_blank"
                                rel="noopener noreferrer"
                                style={{
                                  ...secondaryButtonStyle,
                                  padding: "6px 10px",
                                  fontSize: 12,
                                  textDecoration: "none",
                                  background: "#ecfdf3",
                                  border: "1px solid #a6f4c5",
                                  color: "#027a48",
                                }}
                              >
                                WhatsApp
                              </a>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <Pagination
            page={customersPager.page}
            pageCount={customersPager.pageCount}
            total={customersPager.total}
            start={customersPager.start}
            end={customersPager.end}
            onPageChange={customersPager.setPage}
          />
          </>
        )}
      </section>

      <section className="no-print" style={panelStyle}>
        <h2 style={headingStyle}>Recent Payments Received</h2>
        <p style={descriptionStyle}>Receipts recorded at billing or collected against credit balances.</p>
        {payments.length === 0 ? (
          <p style={{ color: "#667085", fontSize: 13 }}>No payments recorded yet.</p>
        ) : (
          <>
          <div style={{ overflowX: "auto" }}>
            <table style={tableStyle}>
              <thead>
                <tr>
                  <th style={thStyle}>Date</th>
                  <th style={thStyle}>Customer</th>
                  <th style={thStyle}>Amount</th>
                  <th style={thStyle}>Method</th>
                  <th style={thStyle}>Allocated Bills</th>
                  <th style={thStyle}>Reference / Notes</th>
                </tr>
              </thead>
              <tbody>
                {paymentsPager.pageItems.map((p) => {
                  const isRefund = Number(p.amount) < 0;
                  return (
                    <tr key={p.id}>
                      <td style={{ ...tdStyle, color: "#667085" }}>{formatDateTime(p.created_at)}</td>
                      <td style={tdStyle}>{p.customer_name || "Walk-in"}</td>
                      <td style={{ ...tdStyle, fontWeight: 700, color: isRefund ? "#b42318" : "#027a48" }}>
                        {isRefund ? `Refund ${formatMoney(Math.abs(Number(p.amount)))}` : formatMoney(p.amount)}
                      </td>
                      <td style={{ ...tdStyle, textTransform: "uppercase" }}>{p.method.replace("_", " ")}</td>
                      <td style={tdStyle}>
                        {p.allocations.length === 0
                          ? "—"
                          : p.allocations.map((a) => `${a.bill_number} (${formatMoney(a.amount)})`).join(", ")}
                      </td>
                      <td style={{ ...tdStyle, color: "#475467" }}>
                        {[p.reference, p.notes].filter(Boolean).join(" · ") || "—"}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <Pagination
            page={paymentsPager.page}
            pageCount={paymentsPager.pageCount}
            total={paymentsPager.total}
            start={paymentsPager.start}
            end={paymentsPager.end}
            onPageChange={paymentsPager.setPage}
          />
          </>
        )}
      </section>

      {openingEditor &&
        createPortal(
          <div
            onMouseDown={(e) => {
              if (e.target === e.currentTarget && !savingOpening) setOpeningEditor(null);
            }}
            style={{
              position: "fixed",
              inset: 0,
              background: "rgba(16,24,40,0.55)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              padding: 16,
              zIndex: 1100,
            }}
          >
            <form
              onSubmit={saveOpeningBalance}
              style={{
                width: "100%",
                maxWidth: 440,
                background: "white",
                borderRadius: 14,
                padding: 24,
                boxShadow: "0 24px 60px rgba(16,24,40,0.30)",
                boxSizing: "border-box",
              }}
            >
              <h3 style={{ margin: "0 0 4px", fontSize: 18, color: "#101828" }}>
                Opening balance
              </h3>
              <p style={{ margin: "0 0 16px", fontSize: 13, color: "#667085" }}>
                Pre-existing credit (old udhaar) for{" "}
                <strong>{openingEditor.name}</strong> carried into the app. It is
                collected first by auto-allocated payments and appears as the first
                line of the khata statement.
              </p>
              <label style={{ display: "block", marginBottom: 12 }}>
                <span style={labelStyle}>Opening due amount (₹)</span>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  autoFocus
                  required
                  placeholder="0.00"
                  value={openingAmount}
                  onChange={(e) => setOpeningAmount(e.target.value)}
                  style={inputStyle}
                />
                <span style={{ fontSize: 12, color: "#667085", display: "block", marginTop: 4 }}>
                  Enter 0 to clear an opening balance that has no payments against it.
                </span>
              </label>
              <label style={{ display: "block", marginBottom: 14 }}>
                <span style={labelStyle}>As-of date (optional)</span>
                <input
                  type="date"
                  value={openingDate}
                  onChange={(e) => setOpeningDate(e.target.value)}
                  style={inputStyle}
                />
              </label>
              <div
                style={{
                  background: "#fffaeb",
                  border: "1px solid #fedf89",
                  color: "#b54708",
                  borderRadius: 8,
                  padding: "8px 12px",
                  fontSize: 12,
                  marginBottom: 16,
                }}
              >
                The opening balance cannot be edited after a payment is allocated
                against it.
              </div>
              <div style={{ display: "flex", gap: 10, justifyContent: "flex-end" }}>
                <button
                  type="button"
                  onClick={() => setOpeningEditor(null)}
                  disabled={savingOpening}
                  style={secondaryButtonStyle}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingOpening}
                  style={{ ...buttonStyle, opacity: savingOpening ? 0.6 : 1 }}
                >
                  {savingOpening ? "Saving…" : "Save opening balance"}
                </button>
              </div>
            </form>
          </div>,
          document.body
        )}

      {customerEditor &&
        createPortal(
          <div
            onMouseDown={(e) => {
              if (e.target === e.currentTarget && !savingCustomerEdit && !merging) setCustomerEditor(null);
            }}
            style={{
              position: "fixed",
              inset: 0,
              background: "rgba(16,24,40,0.55)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              padding: 16,
              zIndex: 1100,
            }}
          >
            <div
              style={{
                width: "100%",
                maxWidth: 460,
                maxHeight: "90vh",
                overflowY: "auto",
                background: "white",
                borderRadius: 14,
                padding: 24,
                boxShadow: "0 24px 60px rgba(16,24,40,0.30)",
                boxSizing: "border-box",
              }}
            >
              <h3 style={{ margin: "0 0 4px", fontSize: 18, color: "#101828" }}>
                Edit customer
              </h3>
              <p style={{ margin: "0 0 16px", fontSize: 13, color: "#667085" }}>
                Update contact details or merge a duplicate account.
              </p>

              <form onSubmit={saveCustomerEdit}>
                <label style={{ display: "block", marginBottom: 12 }}>
                  <span style={labelStyle}>Customer / store name</span>
                  <input
                    required
                    maxLength={150}
                    value={editName}
                    onChange={(e) => setEditName(e.target.value)}
                    style={inputStyle}
                  />
                </label>
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12, marginBottom: 16 }}>
                  <label style={{ display: "block" }}>
                    <span style={labelStyle}>Phone</span>
                    <input
                      maxLength={25}
                      value={editPhone}
                      onChange={(e) => setEditPhone(e.target.value)}
                      style={inputStyle}
                    />
                  </label>
                  <label style={{ display: "block" }}>
                    <span style={labelStyle}>Type</span>
                    <select
                      value={editType}
                      onChange={(e) => setEditType(e.target.value as "retail" | "wholesale")}
                      style={inputStyle}
                    >
                      <option value="retail">Retail</option>
                      <option value="wholesale">Wholesale</option>
                    </select>
                  </label>
                </div>
                <div style={{ display: "flex", gap: 10, justifyContent: "flex-end", marginBottom: 18 }}>
                  <button
                    type="button"
                    onClick={() => setCustomerEditor(null)}
                    disabled={savingCustomerEdit || merging}
                    style={secondaryButtonStyle}
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={savingCustomerEdit || merging}
                    style={{ ...buttonStyle, opacity: savingCustomerEdit ? 0.6 : 1 }}
                  >
                    {savingCustomerEdit ? "Saving…" : "Save changes"}
                  </button>
                </div>
              </form>

              <div style={{ borderTop: "1px solid #eaecf0", paddingTop: 16 }}>
                <h4 style={{ margin: "0 0 4px", fontSize: 14, color: "#b42318" }}>
                  Merge duplicate
                </h4>
                <p style={{ margin: "0 0 10px", fontSize: 12.5, color: "#667085" }}>
                  Move all bills, payments and opening balance from{" "}
                  <strong>{customerEditor.name}</strong> into another customer, then hide
                  this duplicate.
                </p>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                  <select
                    value={mergeTargetId}
                    onChange={(e) => setMergeTargetId(e.target.value)}
                    style={{ ...inputStyle, flex: "1 1 200px", marginBottom: 0 }}
                    aria-label="Merge into customer"
                  >
                    <option value="">Select the correct customer…</option>
                    {customers
                      .filter((c) => c.id !== customerEditor.id)
                      .map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                          {c.phone ? ` · ${c.phone}` : ""}
                        </option>
                      ))}
                  </select>
                  <button
                    type="button"
                    onClick={handleMerge}
                    disabled={!mergeTargetId || merging || savingCustomerEdit}
                    style={{
                      ...secondaryButtonStyle,
                      color: "#b42318",
                      borderColor: "#fda29b",
                      opacity: !mergeTargetId || merging ? 0.6 : 1,
                    }}
                  >
                    {merging ? "Merging…" : "Merge into selected"}
                  </button>
                </div>
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}
