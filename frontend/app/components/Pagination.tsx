"use client";

import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { secondaryButtonStyle } from "../styles";

/**
 * Client-side pagination for an already-loaded array.
 *
 * The app loads complete lists from the API (see app/api.ts) and keeps
 * filtering/search on the client, so this only slices the array for display.
 * The current page is clamped if the list shrinks (e.g. after a refresh).
 */
export function usePagination<T>(items: T[], pageSize: number) {
  const [page, setPage] = useState(1);

  const pageCount = Math.max(1, Math.ceil(items.length / pageSize));
  const currentPage = Math.min(page, pageCount);

  useEffect(() => {
    if (page > pageCount) setPage(pageCount);
  }, [page, pageCount]);

  const start = (currentPage - 1) * pageSize;
  const end = Math.min(start + pageSize, items.length);

  const pageItems = useMemo(
    () => items.slice(start, start + pageSize),
    [items, start, pageSize]
  );

  return {
    page: currentPage,
    setPage,
    pageCount,
    total: items.length,
    start,
    end,
    pageItems,
  };
}

type PageToken = number | "ellipsis";

function pageNumbers(current: number, count: number): PageToken[] {
  if (count <= 7) return Array.from({ length: count }, (_, i) => i + 1);

  const pages: PageToken[] = [1];
  const left = Math.max(2, current - 1);
  const right = Math.min(count - 1, current + 1);

  if (left > 2) pages.push("ellipsis");
  for (let p = left; p <= right; p += 1) pages.push(p);
  if (right < count - 1) pages.push("ellipsis");
  pages.push(count);
  return pages;
}

type PaginationProps = {
  page: number;
  pageCount: number;
  total: number;
  start: number;
  end: number;
  onPageChange: (page: number) => void;
};

const activeButtonStyle: CSSProperties = {
  ...secondaryButtonStyle,
  background: "#175cd3",
  border: "1px solid #175cd3",
  color: "#ffffff",
};

function pageButtonStyle(disabled: boolean): CSSProperties {
  return {
    ...secondaryButtonStyle,
    padding: "4px 10px",
    fontSize: 12,
    minWidth: 32,
    opacity: disabled ? 0.45 : 1,
    cursor: disabled ? "default" : "pointer",
  };
}

export function Pagination({
  page,
  pageCount,
  total,
  start,
  end,
  onPageChange,
}: PaginationProps) {
  if (total === 0) return null;

  const numbers = pageNumbers(page, pageCount);

  return (
    <div
      className="no-print"
      style={{
        display: "flex",
        justifyContent: "space-between",
        alignItems: "center",
        gap: 12,
        flexWrap: "wrap",
        marginTop: 12,
      }}
    >
      <span style={{ fontSize: 12, color: "#667085" }}>
        Showing {start + 1}–{end} of {total}
      </span>

      {pageCount > 1 && (
        <div style={{ display: "flex", gap: 4, alignItems: "center", flexWrap: "wrap" }}>
          <button
            type="button"
            style={pageButtonStyle(page === 1)}
            disabled={page === 1}
            onClick={() => onPageChange(page - 1)}
          >
            Prev
          </button>

          {numbers.map((token, index) =>
            token === "ellipsis" ? (
              <span
                key={`ellipsis-${index}`}
                style={{ color: "#98a2b3", fontSize: 12, padding: "0 2px" }}
              >
                …
              </span>
            ) : (
              <button
                key={token}
                type="button"
                aria-current={token === page ? "page" : undefined}
                style={token === page ? activeButtonStyle : pageButtonStyle(false)}
                onClick={() => onPageChange(token)}
              >
                {token}
              </button>
            )
          )}

          <button
            type="button"
            style={pageButtonStyle(page === pageCount)}
            disabled={page === pageCount}
            onClick={() => onPageChange(page + 1)}
          >
            Next
          </button>
        </div>
      )}
    </div>
  );
}
