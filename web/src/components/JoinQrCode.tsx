"use client";

import { useMemo } from "react";

import type { Language } from "../lib/i18n";
import { tr } from "../lib/i18n";
import { qrMatrix } from "../lib/qr";

export default function JoinQrCode({ url, language = "en" }: { url: string; language?: Language }) {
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

  if (!cells) return <p className="note-readable text-sm text-[#9A3412]" role="status">{url ? tr(language, "Đường dẫn chưa hợp lệ hoặc quá dài để tạo mã QR.", error) : tr(language, "Đang tạo mã QR…", "Preparing join QR code…")}</p>;
  return (
    <svg role="img" aria-label={tr(language, `Quét mã để vào: ${url}`, `Scan to join at ${url}`)} viewBox="0 0 45 45" shapeRendering="crispEdges" className="note-qr aspect-square w-40 max-w-full">
      <rect width="45" height="45" fill="white" />
      <path d={cells} fill="#243247" />
    </svg>
  );
}
