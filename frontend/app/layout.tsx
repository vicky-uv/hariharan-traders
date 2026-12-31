import type { ReactNode } from "react";

export const metadata = {
  title: "Hariharan Traders | Management",
  description: "Business management dashboard",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body style={{ margin: 0, fontFamily: "Arial, sans-serif", background: "#f5f6f8", color: "#18212f" }}>
        <style>{`
          @media print {
            body { background: white !important; }
            .no-print { display: none !important; }
            .printable-bill { border: none !important; box-shadow: none !important; padding: 0 !important; }
          }
        `}</style>
        {children}
      </body>
    </html>
  );
}
