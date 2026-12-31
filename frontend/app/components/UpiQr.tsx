"use client";

import { useEffect, useState } from "react";
import QRCode from "qrcode";

/** Build a standard UPI deep-link for collect-and-pay QR codes. */
export function buildUpiUri(options: {
  upiId: string;
  payeeName: string;
  amount?: number | string | null;
  note?: string | null;
}): string {
  const params = new URLSearchParams();
  params.set("pa", options.upiId.trim());
  params.set("pn", options.payeeName.trim().slice(0, 50) || "Merchant");
  const amount = Number(options.amount);
  if (options.amount !== null && options.amount !== undefined && options.amount !== "" && Number.isFinite(amount) && amount > 0) {
    params.set("am", amount.toFixed(2));
  }
  params.set("cu", "INR");
  if (options.note) params.set("tn", options.note.slice(0, 40));
  return `upi://pay?${params.toString()}`;
}

export function UpiQr({ value, size = 128 }: { value: string; size?: number }) {
  const [dataUrl, setDataUrl] = useState("");

  useEffect(() => {
    let active = true;
    QRCode.toDataURL(value, {
      width: size * 2,
      margin: 1,
      errorCorrectionLevel: "M",
    })
      .then((url) => {
        if (active) setDataUrl(url);
      })
      .catch(() => {
        // QR generation is a progressive enhancement; the UPI ID is still shown as text.
      });
    return () => {
      active = false;
    };
  }, [value, size]);

  if (!dataUrl) {
    return (
      <div
        aria-label="UPI QR code"
        style={{
          width: size,
          height: size,
          borderRadius: 8,
          border: "1px solid #eaecf0",
          background:
            "repeating-conic-gradient(#f2f4f7 0% 25%, #ffffff 0% 50%) 50% / 12px 12px",
        }}
      />
    );
  }

  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={dataUrl}
      width={size}
      height={size}
      alt="UPI payment QR code"
      style={{ width: size, height: size, display: "block", borderRadius: 8 }}
    />
  );
}
