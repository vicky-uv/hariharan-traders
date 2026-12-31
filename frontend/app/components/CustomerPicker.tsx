"use client";

import { KeyboardEvent, useEffect, useMemo, useRef, useState } from "react";
import { API, Customer, formatMoney } from "../types";
import { inputStyle } from "../styles";

type Props = {
  businessId: number;
  customers: Customer[];
  selectedCustomerId: string;
  onSelect: (customerId: string, customer?: Customer | null) => void;
};

export function CustomerPicker({
  businessId,
  customers,
  selectedCustomerId,
  onSelect,
}: Props) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [remoteResults, setRemoteResults] = useState<Customer[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [highlightIndex, setHighlightIndex] = useState(0);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const selectedCustomer = useMemo(
    () =>
      customers.find((c) => String(c.id) === selectedCustomerId) ??
      remoteResults?.find((c) => String(c.id) === selectedCustomerId) ??
      null,
    [customers, remoteResults, selectedCustomerId]
  );

  // Close dropdown when clicking outside
  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  // Debounced server-side search by name or phone (handles thousands of customers)
  useEffect(() => {
    const trimmed = query.trim();
    if (!open || trimmed === "") {
      setRemoteResults(null);
      setSearching(false);
      return;
    }

    let cancelled = false;
    setSearching(true);
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(
          `${API}/businesses/${businessId}/customers?search=${encodeURIComponent(trimmed)}&limit=20`
        );
        if (!res.ok) return;
        const data: Customer[] = await res.json();
        if (!cancelled) {
          setRemoteResults(data);
          setHighlightIndex(0);
        }
      } catch {
        // Fallback silently to local list filtering
      } finally {
        if (!cancelled) setSearching(false);
      }
    }, 200);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [businessId, open, query]);

  const displayedCustomers = useMemo(() => {
    const trimmed = query.trim().toLowerCase();
    if (trimmed !== "" && remoteResults !== null) {
      return remoteResults;
    }
    if (trimmed === "") {
      return customers.slice(0, 20);
    }
    return customers
      .filter(
        (c) =>
          c.name.toLowerCase().includes(trimmed) ||
          (c.phone ?? "").toLowerCase().includes(trimmed)
      )
      .slice(0, 20);
  }, [customers, query, remoteResults]);

  // Index 0 = Walk-in, 1..N = displayedCustomers
  const totalOptions = 1 + displayedCustomers.length;

  function chooseWalkIn() {
    onSelect("", null);
    setQuery("");
    setOpen(false);
  }

  function chooseCustomer(customer: Customer) {
    onSelect(String(customer.id), customer);
    setQuery("");
    setOpen(false);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (!open && (event.key === "ArrowDown" || event.key === "Enter")) {
      setOpen(true);
      return;
    }
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setHighlightIndex((i) => (i + 1) % totalOptions);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setHighlightIndex((i) => (i - 1 + totalOptions) % totalOptions);
    } else if (event.key === "Enter" && open) {
      event.preventDefault();
      if (highlightIndex === 0) {
        chooseWalkIn();
      } else {
        const picked = displayedCustomers[highlightIndex - 1];
        if (picked) chooseCustomer(picked);
      }
    } else if (event.key === "Escape") {
      setOpen(false);
    }
  }

  if (selectedCustomer && !open) {
    return (
      <div
        ref={containerRef}
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          gap: 10,
          padding: "8px 11px",
          border: "1px solid #175cd3",
          borderRadius: 8,
          background: "#eff8ff",
          minHeight: 39,
          boxSizing: "border-box",
        }}
      >
        <div style={{ minWidth: 0 }}>
          <strong style={{ fontSize: 14, color: "#18212f" }}>{selectedCustomer.name}</strong>
          <div style={{ fontSize: 12, color: "#475467" }}>
            {selectedCustomer.customer_type.toUpperCase()}
            {selectedCustomer.phone ? ` · ${selectedCustomer.phone}` : ""}
            {Number(selectedCustomer.outstanding_balance) > 0
              ? ` · Due ${formatMoney(selectedCustomer.outstanding_balance)}`
              : ""}
          </div>
        </div>
        <div style={{ display: "flex", gap: 6, flexShrink: 0 }}>
          <button
            type="button"
            onClick={() => {
              setOpen(true);
              setQuery("");
              setHighlightIndex(0);
              setTimeout(() => inputRef.current?.focus(), 0);
            }}
            style={{
              border: "1px solid #b2ddff",
              background: "white",
              color: "#175cd3",
              borderRadius: 6,
              padding: "4px 8px",
              fontSize: 12,
              fontWeight: 600,
              cursor: "pointer",
            }}
          >
            Change
          </button>
          <button
            type="button"
            onClick={chooseWalkIn}
            style={{
              border: "1px solid #d0d5dd",
              background: "white",
              color: "#475467",
              borderRadius: 6,
              padding: "4px 8px",
              fontSize: 12,
              fontWeight: 600,
              cursor: "pointer",
            }}
          >
            Walk-in
          </button>
        </div>
      </div>
    );
  }

  return (
    <div ref={containerRef} style={{ position: "relative" }}>
      <input
        ref={inputRef}
        type="text"
        value={query}
        onFocus={() => setOpen(true)}
        onChange={(e) => {
          setQuery(e.target.value);
          setOpen(true);
          setHighlightIndex(0);
        }}
        onKeyDown={handleKeyDown}
        placeholder="Walk-in Customer — or type name / phone…"
        style={inputStyle}
        aria-label="Search customer by name or phone"
        autoComplete="off"
      />

      {open && (
        <div
          style={{
            position: "absolute",
            top: "calc(100% + 4px)",
            left: 0,
            right: 0,
            zIndex: 30,
            background: "white",
            border: "1px solid #d0d5dd",
            borderRadius: 10,
            boxShadow: "0 10px 24px rgba(16,24,40,0.12)",
            maxHeight: 280,
            overflowY: "auto",
          }}
        >
          <button
            type="button"
            onMouseDown={(e) => {
              e.preventDefault();
              chooseWalkIn();
            }}
            style={{
              width: "100%",
              textAlign: "left",
              padding: "10px 12px",
              border: 0,
              borderBottom: "1px solid #eaecf0",
              background: highlightIndex === 0 ? "#f2f4f7" : "white",
              cursor: "pointer",
              fontSize: 13,
            }}
          >
            <strong>Walk-in Customer</strong>{" "}
            <span style={{ color: "#667085" }}>(Full payment only)</span>
          </button>

          {searching && (
            <div style={{ padding: "10px 12px", fontSize: 12, color: "#667085" }}>
              Searching…
            </div>
          )}

          {!searching && displayedCustomers.length === 0 && (
            <div style={{ padding: "10px 12px", fontSize: 13, color: "#667085" }}>
              No matching customer found. Use &ldquo;+ Quick add customer&rdquo; to create one.
            </div>
          )}

          {displayedCustomers.map((c, idx) => {
            const isHighlighted = highlightIndex === idx + 1;
            const hasDue = Number(c.outstanding_balance) > 0;
            return (
              <button
                key={c.id}
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault();
                  chooseCustomer(c);
                }}
                onMouseEnter={() => setHighlightIndex(idx + 1)}
                style={{
                  width: "100%",
                  textAlign: "left",
                  padding: "9px 12px",
                  border: 0,
                  borderBottom: "1px solid #f2f4f7",
                  background: isHighlighted ? "#eff8ff" : "white",
                  cursor: "pointer",
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  gap: 8,
                }}
              >
                <div>
                  <strong style={{ fontSize: 13, color: "#18212f" }}>{c.name}</strong>
                  <div style={{ fontSize: 12, color: "#667085" }}>
                    {c.phone || "No phone"}
                  </div>
                </div>
                <div style={{ textAlign: "right", flexShrink: 0 }}>
                  <span
                    style={{
                      display: "inline-block",
                      padding: "2px 7px",
                      borderRadius: 10,
                      fontSize: 11,
                      fontWeight: 600,
                      background: c.customer_type === "wholesale" ? "#eff8ff" : "#f2f4f7",
                      color: c.customer_type === "wholesale" ? "#175cd3" : "#344054",
                    }}
                  >
                    {c.customer_type === "wholesale" ? "Wholesale" : "Retail"}
                  </span>
                  {hasDue && (
                    <div style={{ fontSize: 11, color: "#b42318", fontWeight: 700, marginTop: 2 }}>
                      Due {formatMoney(c.outstanding_balance)}
                    </div>
                  )}
                </div>
              </button>
            );
          })}

          {query.trim() === "" && customers.length > 20 && (
            <div style={{ padding: "8px 12px", fontSize: 11, color: "#667085", background: "#f9fafb", textAlign: "center" }}>
              Showing first 20 of {customers.length} customers — type name or phone to search all.
            </div>
          )}
        </div>
      )}
    </div>
  );
}
