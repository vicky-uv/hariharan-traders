import type { CSSProperties } from "react";

export const panelStyle: CSSProperties = {
  background: "white",
  padding: 20,
  borderRadius: 12,
  border: "1px solid #e4e7ec",
  boxShadow: "0 1px 2px rgba(16,24,40,0.04)",
};

export const headingStyle: CSSProperties = {
  fontSize: 18,
  margin: "0 0 6px",
};

export const descriptionStyle: CSSProperties = {
  color: "#667085",
  fontSize: 13,
  lineHeight: 1.5,
  margin: "0 0 16px",
};

export const inputStyle: CSSProperties = {
  width: "100%",
  boxSizing: "border-box",
  padding: "9px 11px",
  border: "1px solid #d0d5dd",
  borderRadius: 8,
  fontSize: 14,
  background: "white",
};

export const labelStyle: CSSProperties = {
  display: "block",
  fontSize: 13,
  fontWeight: 600,
  marginBottom: 5,
  color: "#344054",
};

export const buttonStyle: CSSProperties = {
  border: 0,
  borderRadius: 8,
  background: "#175cd3",
  color: "white",
  padding: "10px 15px",
  fontWeight: 600,
  fontSize: 14,
  cursor: "pointer",
};

export const secondaryButtonStyle: CSSProperties = {
  border: "1px solid #d0d5dd",
  borderRadius: 8,
  background: "white",
  color: "#344054",
  padding: "8px 12px",
  fontWeight: 600,
  fontSize: 13,
  cursor: "pointer",
};

export const tableStyle: CSSProperties = {
  width: "100%",
  borderCollapse: "collapse",
  fontSize: 13,
};

export const thStyle: CSSProperties = {
  textAlign: "left",
  padding: "10px 10px",
  borderBottom: "1px solid #e4e7ec",
  color: "#475467",
  fontWeight: 600,
  background: "#f9fafb",
};

export const tdStyle: CSSProperties = {
  padding: "10px 10px",
  borderBottom: "1px solid #f2f4f7",
  verticalAlign: "middle",
};
