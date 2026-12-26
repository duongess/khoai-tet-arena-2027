"use client";

import { useMemo } from "react";

import { qrMatrix } from "../lib/qr";

export default function JoinQrCode({ url }: { url: string }) {
  const { cells, error } = useMemo(() => {
    try {
      const parsed = new URL(url);
      if ((parsed.protocol !== "http:" && parsed.protocol !== "https:") || !parsed.hostname) {
        throw new Error("Enter a valid HTTP join URL.");
      }
      const matrix = qrMatrix(parsed.toString());
      return {
        cells: matrix.flatMap((row, y) => row.map((dark, x) => dark ? `M${x + 4} ${y + 4}h1v1h-1z` : "")).join(""),
        error: "",
      };
    } catch (cause) {
      return { cells: "", error: cause instanceof Error ? cause.message : "Enter a valid HTTP join URL." };
    }
  }, [url]);

  if (!cells) return <p className="text-sm text-[#ffcf8b]" role="status">{url ? error : "Preparing join QR code…"}</p>;
  return (
    <svg role="img" aria-label={`Scan to join at ${url}`} viewBox="0 0 45 45" shapeRendering="crispEdges" className="aspect-square w-40 max-w-full rounded-lg bg-white shadow-lg">
      <rect width="45" height="45" fill="white" />
      <path d={cells} fill="#21080d" />
    </svg>
  );
}
