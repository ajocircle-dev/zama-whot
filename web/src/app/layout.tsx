import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Confidential Whot",
  description: "Whot, the Nigerian card game, with hands nobody can see. Built on Zama's FHEVM. Sepolia testnet only.",
};

export const viewport: Viewport = { themeColor: "#0b3a2c", width: "device-width", initialScale: 1 };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
