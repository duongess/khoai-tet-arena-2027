import { useEffect, useState } from "react";

export type Language = "vi" | "en";

const LANGUAGE_KEY = "tet-arena-lang";

export const maxEventBoxesLabel: Record<Language, string> = {
  vi: "Số hộp tối đa trên sân",
  en: "Max Event Boxes on arena",
};

export const personalItemIntervalLabel: Record<Language, string> = {
  vi: "Chu kỳ vật phẩm (giây; 0 để tắt)",
  en: "Item interval (seconds; 0 disables)",
};

export const maxPersonalItemsLabel: Record<Language, string> = {
  vi: "Số vật phẩm tối đa trên sân",
  en: "Max items on arena",
};

export const eventBoxAirdropLabel: Record<Language, string> = {
  vi: "Thả đồ",
  en: "Airdrop",
};

export function tr(language: Language, vietnamese: string, english: string): string {
  return language === "vi" ? vietnamese : english;
}

export function phaseLabel(language: Language, phase: string): string {
  const vietnamese: Record<string, string> = {
    lobby: "Sảnh chờ", countdown: "Đếm ngược", playing: "Đang chơi", ended: "Đã kết thúc",
  };
  return language === "vi" ? vietnamese[phase] ?? phase : phase;
}

export function connectionLabel(language: Language, status: string): string {
  const vietnamese: Record<string, string> = {
    connected: "Đã kết nối", connecting: "Đang kết nối…", disconnected: "Đang kết nối lại…",
  };
  return language === "vi" ? vietnamese[status] ?? status :
    status === "connected" ? "Connected" : status === "connecting" ? "Connecting…" : "Reconnecting…";
}

export function useDeviceLanguage(): [Language, (next: Language) => void] {
  const [language, setLanguage] = useState<Language>("vi");

  useEffect(() => {
    const readLanguage = () => {
      try {
        setLanguage(window.localStorage.getItem(LANGUAGE_KEY) === "en" ? "en" : "vi");
      } catch {
        setLanguage("vi");
      }
    };
    readLanguage();
    window.addEventListener("storage", readLanguage);
    return () => window.removeEventListener("storage", readLanguage);
  }, []);

  useEffect(() => {
    const previousLanguage = document.documentElement.lang;
    document.documentElement.lang = language;
    return () => { document.documentElement.lang = previousLanguage; };
  }, [language]);

  const changeLanguage = (next: Language) => {
    setLanguage(next);
    try {
      window.localStorage.setItem(LANGUAGE_KEY, next);
    } catch {
      // The toggle still works for this page if storage is unavailable.
    }
  };

  return [language, changeLanguage];
}
