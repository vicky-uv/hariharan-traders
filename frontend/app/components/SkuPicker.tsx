"use client";

import {
  KeyboardEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { createPortal } from "react-dom";
import { SKU, formatMoney } from "../types";
import { inputStyle } from "../styles";

type Props = {
  skus: SKU[];
  selectedSkuId: string;
  customerType: "retail" | "wholesale" | null;
  onSelect: (skuId: string) => void;
};

const MENU_MAX_HEIGHT = 300;
const MENU_GAP = 4;
const VIEWPORT_MARGIN = 12;

export function SkuPicker({ skus, selectedSkuId, customerType, onSelect }: Props) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [highlightIndex, setHighlightIndex] = useState(0);
  const [menuStyle, setMenuStyle] = useState<CSSProperties>({});
  const containerRef = useRef<HTMLDivElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const selectedSku = useMemo(
    () => skus.find((s) => String(s.id) === selectedSkuId) ?? null,
    [skus, selectedSkuId]
  );

  // The menu is portaled to <body> and positioned fixed relative to the
  // input so it is never clipped by the billing table's overflow container.
  const updateMenuPosition = useCallback(() => {
    const input = inputRef.current;
    if (!input) return;
    const rect = input.getBoundingClientRect();
    const viewportWidth = window.innerWidth;
    const viewportHeight = window.innerHeight;

    const width = Math.min(
      460,
      Math.max(rect.width, 400),
      viewportWidth - VIEWPORT_MARGIN * 2
    );
    const left = Math.min(
      Math.max(VIEWPORT_MARGIN, rect.left),
      viewportWidth - width - VIEWPORT_MARGIN
    );

    const spaceBelow = viewportHeight - rect.bottom;
    const spaceAbove = rect.top;
    const openUp = spaceBelow < 240 && spaceAbove > spaceBelow;

    const style: CSSProperties = {
      position: "fixed",
      left,
      width,
      zIndex: 1000,
      ...(openUp
        ? {
            bottom: viewportHeight - rect.top + MENU_GAP,
            maxHeight: Math.min(MENU_MAX_HEIGHT, Math.max(120, spaceAbove - 8)),
          }
        : {
            top: rect.bottom + MENU_GAP,
            maxHeight: Math.min(MENU_MAX_HEIGHT, Math.max(120, spaceBelow - 8)),
          }),
    };
    setMenuStyle(style);
  }, []);

  useLayoutEffect(() => {
    if (open) updateMenuPosition();
  }, [open, updateMenuPosition]);

  // Keep the floating menu anchored on scroll/resize (capture-phase scroll
  // catches scrolling in ancestor containers too). Ignore scrolls that happen
  // inside the menu's own option list.
  useEffect(() => {
    if (!open) return;
    function handleScroll(event: Event) {
      if (panelRef.current && event.target instanceof Node && panelRef.current.contains(event.target)) {
        return;
      }
      updateMenuPosition();
    }
    window.addEventListener("resize", updateMenuPosition);
    window.addEventListener("scroll", handleScroll, true);
    return () => {
      window.removeEventListener("resize", updateMenuPosition);
      window.removeEventListener("scroll", handleScroll, true);
    };
  }, [open, updateMenuPosition]);

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      const target = event.target as Node;
      if (
        containerRef.current?.contains(target) ||
        panelRef.current?.contains(target)
      ) {
        return;
      }
      setOpen(false);
      setQuery("");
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
    ? `${selectedSku.product_name} · ${selectedSku.sku} (${Number(selectedSku.pack_size_kg)} kg) — ${selectedSku.stock_packs} bags · ${Number(selectedSku.loose_stock_kg || 0)} kg loose`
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
      {open &&
        createPortal(
          <div
            ref={panelRef}
            role="listbox"
            aria-label="Rice SKU options"
            style={{
              ...menuStyle,
              boxSizing: "border-box",
              background: "white",
              border: "1px solid #d0d5dd",
              borderRadius: 10,
              boxShadow: "0 12px 28px rgba(16,24,40,0.18)",
              overflowY: "auto",
              padding: 4,
            }}
          >
            {filtered.length === 0 ? (
              <div style={{ padding: "12px 14px", fontSize: 13, color: "#667085" }}>
                No matching rice SKU found.
              </div>
            ) : (
              filtered.map((s, idx) => {
                const rate =
                  customerType === "wholesale" && s.wholesale_price !== null
                    ? s.wholesale_price
                    : s.selling_price;
                const looseKg = Number(s.loose_stock_kg || 0);
                const isOut = s.stock_packs <= 0 && looseKg <= 0;
                const isActive = highlightIndex === idx;
                return (
                  <button
                    key={s.id}
                    type="button"
                    role="option"
                    aria-selected={selectedSkuId === String(s.id)}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      pick(s);
                    }}
                    onMouseEnter={() => setHighlightIndex(idx)}
                    style={{
                      boxSizing: "border-box",
                      width: "100%",
                      textAlign: "left",
                      padding: "9px 12px",
                      border: 0,
                      borderRadius: 8,
                      background: isActive ? "#eff8ff" : "white",
                      cursor: "pointer",
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      gap: 12,
                    }}
                  >
                    <div style={{ minWidth: 0, flex: "1 1 auto" }}>
                      <strong
                        style={{
                          fontSize: 13,
                          color: "#18212f",
                          display: "block",
                          whiteSpace: "normal",
                          lineHeight: 1.35,
                        }}
                      >
                        {s.product_name}
                      </strong>
                      <div style={{ fontSize: 12, color: "#667085", marginTop: 2 }}>
                        {s.sku} · {Number(s.pack_size_kg)} kg
                      </div>
                    </div>
                    <div style={{ textAlign: "right", flexShrink: 0 }}>
                      <div style={{ fontSize: 13, fontWeight: 700, color: "#18212f" }}>
                        {formatMoney(rate)}
                      </div>
                      <div
                        style={{
                          fontSize: 11,
                          fontWeight: 700,
                          marginTop: 2,
                          color: isOut ? "#b42318" : "#027a48",
                          whiteSpace: "nowrap",
                        }}
                      >
                        {s.stock_packs} bags
                        {looseKg > 0 ? ` · ${looseKg.toLocaleString("en-IN", { maximumFractionDigits: 2 })} kg` : ""}
                      </div>
                    </div>
                  </button>
                );
              })
            )}
          </div>,
          document.body
        )}
    </div>
  );
}
