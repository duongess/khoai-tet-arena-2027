import type { Metadata } from "next";
import type { ReactNode } from "react";

import "@fontsource/patrick-hand/latin-400.css";
import "@fontsource/patrick-hand/latin-ext-400.css";
import "@fontsource/patrick-hand/vietnamese-400.css";
import "./globals.css";

export const metadata: Metadata = {
  title: "Tết Arena",
  description: "A LAN party game for Tết 2027.",
};

// All routes share one document shell for the static export.
export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
