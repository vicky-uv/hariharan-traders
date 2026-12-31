"use client";

import { KeyboardEvent, useEffect, useMemo, useRef, useState } from "react";
import { SKU, formatMoney } from "../types";
import { inputStyle } from "../styles";

type Props = {
  skus: SKU[];
  selectedSkuId: string;
  customerType: "retail" | "wholesale" | null;
  onSelect: (skuId: string) => void;
};

export function SkuPicker({ skus, selectedSkuId, customerType, onSelect }: Props) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [highlightIndex, setHighlightIndex] = useState(0);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const selectedSku = useMemo(
    () => skus.find((s) => String(s.id) === selectedSkuId) ?? null,
    [skus, selectedSkuId]
  );

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
        setQuery("");
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return skus;
    return skus.filter(
      (s) =>
        s.product_name.toLowerCase().includes(q) ||
        s.sku.toLowerCase().includes(q) ||
        String(Number(s.pack_size_kg)).includes(q)
    );
  }, [skus, query]);

  function pick(sku: SKU) {
    onSelect(String(sku.id));
    setQuery("");
    setOpen(false);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (!open && (event.key === "ArrowDown" || event.key === "Enter")) {
      setOpen(true);
      return;
    }
    if (event.key === "ArrowDown" && filtered.length > 0) {
      event.preventDefault();
      setHighlightIndex((i) => (i + 1) % filtered.length);
    } else if (event.key === "ArrowUp" && filtered.length > 0) {
      event.preventDefault();
      setHighlightIndex((i) => (i - 1 + filtered.length) % filtered.length);
    } else if (event.key === "Enter" && open && filtered.length > 0) {
      event.preventDefault();
      const chosen = filtered[highlightIndex] ?? filtered[0];
      if (chosen) pick(chosen);
    } else if (event.key === "Escape") {
      setOpen(false);
      setQuery("");
    }
  }

  const displayLabel = selectedSku
    ? `${selectedSku.product_name} · ${selectedSku.sku} (${Number(selectedSku.pack_size_kg)} kg) — Stock: ${selectedSku.stock_packs}`
    : "";

  return (
    <div ref={containerRef} style={{ position: "relative" }}>
      <input
        ref={inputRef}
        type="text"
        value={open ? query : displayLabel}
        placeholder={skus.length === 0 ? "No SKUs available" : "Search rice name, SKU, or kg…"}
        onFocus={() => {
          setOpen(true);
          setQuery("");
          setHighlightIndex(0);
        }}
        onChange={(e) => {
          setQuery(e.target.value);
          setOpen(true);
          setHighlightIndex(0);
        }}
        onKeyDown={handleKeyDown}
        style={inputStyle}
        aria-label="Search rice SKU"
        autoComplete="off"
      />
      {open && (
        <div
          style={{
            position: "absolute",
            top: "calc(100% + 4px)",
            left: 0,
            right: 0,
            zIndex: 25,
            background: "white",
            border: "1px solid #d0d5dd",
            borderRadius: 10,
            boxShadow: "0 10px 24px rgba(16,24,40,0.12)",
            maxHeight: 260,
            overflowY: "auto",
          }}
        >
          {filtered.length === 0 ? (
            <div style={{ padding: "10px 12px", fontSize: 13, color: "#667085" }}>
              No matching rice SKU found.
            </div>
          ) : (
            filtered.map((s, idx) => {
              const rate =
                customerType === "wholesale" && s.wholesale_price !== null
                  ? s.wholesale_price
                  : s.selling_price;
              const isOut = s.stock_packs <= 0;
              return (
                <button
                  key={s.id}
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    pick(s);
                  }}
                  onMouseEnter={() => setHighlightIndex(idx)}
                  style={{
                    width: "100%",
                    textAlign: "left",
                    padding: "8px 12px",
                    border: 0,
                    borderBottom: "1px solid #f2f4f7",
                    background: highlightIndex === idx ? "#eff8ff" : "white",
                    cursor: "pointer",
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    gap: 8,
                  }}
                >
                  <div style={{ minWidth: 0 }}>
                    <strong style={{ fontSize: 13, color: "#18212f" }}>{s.product_name}</strong>
                    <div style={{ fontSize: 11, color: "#667085" }}>
                      {s.sku} · {Number(s.pack_size_kg)} kg
                    </div>
                  </div>
                  <div style={{ textAlign: "right", flexShrink: 0 }}>
                    <div style={{ fontSize: 12, fontWeight: 600, color: "#18212f" }}>
                      {formatMoney(rate)}
                    </div>
                    <div style={{ fontSize: 11, fontWeight: 600, color: isOut ? "#b42318" : "#027a48" }}>
                      {s.stock_packs} packs
                    </div>
                  </div>
                </button>
              );
            })
          )}
        </div>
      )}
    </div>
  );
}
