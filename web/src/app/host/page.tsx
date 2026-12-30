"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";

import JoinQrCode from "../../components/JoinQrCode";
import LanguageToggle from "../../components/LanguageToggle";
import { connectionLabel, eventBoxAirdropLabel, maxEventBoxesLabel, maxPersonalItemsLabel, personalItemIntervalLabel, phaseLabel, tr, useDeviceLanguage } from "../../lib/i18n";
import { resolveWebSocketUrl, SocketClient } from "../../lib/socket";
import type { SocketStatus } from "../../lib/socket";
import type { GameSnapshot } from "../../lib/types";

const HUD_UPDATE_MS = 100;

type HostSettings = {
  budgetVnd: number;
  personalItems: Record<string, number>;
  personalItemIntervalSec: number;
  maxPersonalItems: number;
  eventBoxIntervalSec: number;
  maxEventBoxes: number;
  eventBoxContents: Record<string, number>;
  maxNpcs: number;
  maxNpcsPerOwner: number;
};

const DEFAULT_SETTINGS: HostSettings = {
  budgetVnd: 1_000_000,
  personalItems: { mushroom: 1, magnet: 1, skip: 1, reverse: 1, shooting_star: 1, totem: 1 },
  personalItemIntervalSec: 9,
  maxPersonalItems: 6,
  eventBoxIntervalSec: 36,
  maxEventBoxes: 3,
  eventBoxContents: { ghost: 1, chain_chomp: 1, koopa_shell: 1, pacman: 1, airdrop: 1 },
  maxNpcs: 16,
  maxNpcsPerOwner: 4,
};

const PERSONAL_LABELS: Record<string, string> = {
  mushroom: "Red Mushroom", magnet: "Magnet", skip: "Skip", reverse: "Reverse",
  shooting_star: "Shooting Star", totem: "Rescue Totem",
};
const EVENT_BOX_LABELS: Record<string, string> = {
  ghost: "Lantern Ghost", chain_chomp: "Chained Orb",
  koopa_shell: "Spinning Shell", pacman: "Chomper", airdrop: "Airdrop",
};

const HOST_MESSAGES_VI: Record<string, string> = {
  "Could not check the host session.": "Không kiểm tra được phiên quản trị.",
  "Host session expired. Enter the PIN again.": "Phiên quản trị đã hết hạn. Nhập lại mã PIN.",
  "Could not load Host settings.": "Không tải được cài đặt chủ phòng.",
  "Could not save Host settings.": "Không lưu được cài đặt chủ phòng.",
  "Check the settings values and try again.": "Kiểm tra giá trị cài đặt rồi thử lại.",
  "Incorrect PIN. Please try again.": "Mã PIN chưa đúng. Hãy thử lại.",
  "Could not unlock the Host panel.": "Không mở được bảng điều khiển.",
  "Could not lock the Host panel.": "Không khóa được bảng điều khiển.",
  "Enter a positive duration and 0–6 bots.": "Nhập thời lượng lớn hơn 0 và từ 0 đến 6 máy chơi thử.",
  "Could not save the phone URL.": "Không lưu được đường dẫn cho điện thoại.",
  "Saving…": "Đang lưu…",
  "Saved": "Đã lưu",
  "Unsaved": "Chưa lưu",
  "Unsaved changes": "Có thay đổi chưa lưu",
  "Saved. Spawn rates apply now; budget applies to the next match.": "Đã lưu. Tỷ lệ xuất hiện áp dụng ngay; quỹ thưởng áp dụng từ ván sau.",
  "Copied": "Đã sao chép",
  "Select and copy this URL": "Chọn và sao chép đường dẫn này",
};

function hostMessage(language: "vi" | "en", message: string): string {
  return language === "vi" ? HOST_MESSAGES_VI[message] ?? message : message;
}

function hostApiUrl(path: string): string {
  const url = new URL(resolveWebSocketUrl());
  url.protocol = url.protocol === "wss:" ? "https:" : "http:";
  url.pathname = path;
  url.search = "";
  return url.toString();
}

export default function HostPage() {
  const [language, setLanguage] = useDeviceLanguage();
  const clientRef = useRef<SocketClient | null>(null);
  const snapshotRef = useRef<GameSnapshot | null>(null);
  const lastHudUpdateRef = useRef(0);
  const settingsReceivedRef = useRef(false);
  const shareInputRef = useRef<HTMLInputElement>(null);
  const shareEditedRef = useRef(false);
  const shareSnapshotRef = useRef(false);
  const [status, setStatus] = useState<SocketStatus>("disconnected");
  const [snapshot, setSnapshot] = useState<GameSnapshot | null>(null);
  const [durationSec, setDurationSec] = useState(600);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsDraft, setSettingsDraft] = useState<HostSettings | null>(null);
  const [settingsSaving, setSettingsSaving] = useState(false);
  const [settingsStatus, setSettingsStatus] = useState("");
  const [settingsReload, setSettingsReload] = useState(0);
  const [botCount, setBotCount] = useState(0);
  const [shareUrl, setShareUrl] = useState("");
  const [shareSaveStatus, setShareSaveStatus] = useState("");
  const [shareSaving, setShareSaving] = useState(false);
  const [copyStatus, setCopyStatus] = useState("");
  const [error, setError] = useState("");
  const [authState, setAuthState] = useState<"checking" | "locked" | "unlocked">("checking");
  const [pin, setPin] = useState("");
  const [authBusy, setAuthBusy] = useState(false);

  useEffect(() => {
    if (!settingsOpen || authState !== "unlocked") return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = previousOverflow; };
  }, [settingsOpen, authState]);

  useEffect(() => {
    setShareUrl(window.location.origin + "/");
    const controller = new AbortController();
    fetch(hostApiUrl("/api/share-url"), { credentials: "include", signal: controller.signal, cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) throw new Error("Could not load the saved phone URL.");
        const saved = await response.json() as { url: string };
        if (!shareEditedRef.current && !shareSnapshotRef.current) setShareUrl(saved.url || window.location.origin + "/");
      })
      .catch(() => {
        // The origin URL remains available when the API cannot be reached.
      });
    fetch(hostApiUrl("/api/host/session"), { credentials: "include", signal: controller.signal })
      .then((response) => {
        if (response.ok) setAuthState("unlocked");
        else if (response.status === 401) setAuthState("locked");
        else throw new Error("Could not check the host session.");
      })
      .catch((reason: unknown) => {
        if (controller.signal.aborted) return;
        setError(reason instanceof Error ? reason.message : "Could not check the host session.");
        setAuthState("locked");
      });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (authState !== "unlocked") return;
    snapshotRef.current = null;
    lastHudUpdateRef.current = 0;
    settingsReceivedRef.current = false;
    const client = new SocketClient({
      role: "host", onStatusChange: setStatus,
      onMessage: (message) => {
        if (message.type === "state") {
          shareSnapshotRef.current = true;
          if (!shareEditedRef.current) setShareUrl(message.shareUrl || window.location.origin + "/");
          if (!settingsReceivedRef.current) {
            settingsReceivedRef.current = true;
            setBotCount(message.botCount);
          }
          const previousPhase = snapshotRef.current?.phase;
          snapshotRef.current = message;
          const now = performance.now();
          if (message.phase !== previousPhase || now - lastHudUpdateRef.current >= HUD_UPDATE_MS) {
            lastHudUpdateRef.current = now;
            setSnapshot(message);
          }
        } else if (message.type === "error") {
          if (message.code === "unauthorized") {
            setAuthState("locked");
            setError("Host session expired. Enter the PIN again.");
          } else setError(message.message);
        }
      },
    });
    clientRef.current = client;
    client.join();
    return () => {
      client.disconnect();
      clientRef.current = null;
    };
  }, [authState]);

  useEffect(() => {
    if (authState !== "unlocked") return;
    setSettingsDraft(null);
    setSettingsStatus("");
    const controller = new AbortController();
    fetch(hostApiUrl("/api/host-settings"), { credentials: "include", cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        if (response.status === 401) { setAuthState("locked"); throw new Error("Host session expired. Enter the PIN again."); }
        if (!response.ok) throw new Error("Could not load Host settings.");
        setSettingsDraft(await response.json() as HostSettings);
        setSettingsStatus("");
      })
      .catch((reason: unknown) => {
        if (!controller.signal.aborted) setSettingsStatus(reason instanceof Error ? reason.message : "Could not load Host settings.");
      });
    return () => controller.abort();
  }, [authState, settingsReload]);

  const saveSettings = async (settings: HostSettings) => {
    setSettingsSaving(true);
    setSettingsStatus("Saving…");
    try {
      const response = await fetch(hostApiUrl("/api/host-settings"), {
        method: "PUT", credentials: "include", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(settings),
      });
      if (response.status === 401) {
        setAuthState("locked");
        throw new Error("Host session expired. Enter the PIN again.");
      }
      if (!response.ok) {
        const failure = await response.json() as { detail?: unknown };
        throw new Error(typeof failure.detail === "string" ? failure.detail : "Check the settings values and try again.");
      }
      setSettingsDraft(await response.json() as HostSettings);
      setSettingsStatus("Saved. Spawn rates apply now; budget applies to the next match.");
    } catch (reason) {
      setSettingsStatus(reason instanceof Error ? reason.message : "Could not save Host settings.");
    } finally {
      setSettingsSaving(false);
    }
  };

  const updateWeight = (group: "personalItems" | "eventBoxContents", key: string, value: number) => {
    setSettingsDraft((current) => current && ({ ...current, [group]: { ...current[group], [key]: value } }));
    setSettingsStatus("Unsaved changes");
  };

  const unlock = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setAuthBusy(true);
    setError("");
    try {
      const response = await fetch(hostApiUrl("/api/host/auth"), {
        method: "POST", credentials: "include", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pin }),
      });
      if (response.status === 401) {
        setError("Incorrect PIN. Please try again.");
        return;
      }
      if (!response.ok) throw new Error("Could not unlock the Host panel.");
      setPin("");
      setAuthState("unlocked");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not unlock the Host panel.");
    } finally {
      setAuthBusy(false);
    }
  };

  const lock = async () => {
    setAuthBusy(true);
    setError("");
    try {
      const response = await fetch(hostApiUrl("/api/host/logout"), { method: "POST", credentials: "include" });
      if (!response.ok && response.status !== 401) throw new Error("Could not lock the Host panel.");
      setAuthState("locked");
      setSnapshot(null);
      setPin("");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not lock the Host panel.");
    } finally {
      setAuthBusy(false);
    }
  };

  const start = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!Number.isInteger(durationSec) || durationSec <= 0 || !Number.isInteger(botCount) || botCount < 0 || botCount > 6) {
      setError("Enter a positive duration and 0–6 bots.");
      return;
    }
    setError("");
    clientRef.current?.hostConfig(durationSec, undefined, botCount);
    clientRef.current?.hostStart();
  };

  const copyUrl = async () => {
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopyStatus("Copied");
    } catch {
      shareInputRef.current?.select();
      setCopyStatus("Select and copy this URL");
    }
  };

  const saveShareUrl = async () => {
    setShareSaving(true);
    setShareSaveStatus("Saving…");
    try {
      const response = await fetch(hostApiUrl("/api/share-url"), {
        method: "PUT", credentials: "include", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: shareUrl }),
      });
      if (response.status === 401) {
        setAuthState("locked");
        throw new Error("Host session expired. Enter the PIN again.");
      }
      if (!response.ok) {
        const failure = await response.json() as { detail?: string };
        throw new Error(failure.detail || "Could not save the phone URL.");
      }
      const saved = await response.json() as { url: string };
      setShareUrl(saved.url);
      shareEditedRef.current = false;
      setShareSaveStatus("Saved");
    } catch (reason) {
      setShareSaveStatus(reason instanceof Error ? reason.message : "Could not save the phone URL.");
    } finally {
      setShareSaving(false);
    }
  };

  const phase = snapshot?.phase ?? "lobby";
  const connectedPlayers = snapshot?.players.filter((player) => !player.isBot && player.isConnected).length ?? 0;
  const joinedPlayers = snapshot?.players.filter((player) => !player.isBot).length ?? 0;
  const readyCount = snapshot?.players.filter((player) => !player.isBot && player.isConnected && player.ready).length ?? 0;
  const isLocal = shareUrl.includes("localhost") || shareUrl.includes("127.0.0.1");

  if (authState !== "unlocked") return (
    <main className="paper-page flex min-h-dvh items-center justify-center px-4 py-8 text-[#243247]">
      <section className="note-card w-full max-w-md p-6 sm:p-8" aria-label={tr(language, "Khóa PIN chủ phòng", "Host PIN lock")}>
        <div className="flex items-start justify-between gap-2">
          <p className="note-heading text-xl text-[#B45309]">Tết Arena · Host</p>
          <LanguageToggle language={language} onChange={setLanguage} />
        </div>
        <h1 className="note-title mt-2 text-4xl">{tr(language, "Điều khiển trận đấu", "Match control")}</h1>
        {authState === "checking" ? <p className="note-readable mt-5 text-[#526075]">{tr(language, "Đang kiểm tra phiên quản trị…", "Checking host session…")}</p> : (
          <form onSubmit={unlock} className="mt-6">
            <label className="note-label block" htmlFor="host-pin">Host PIN</label>
            <input id="host-pin" type="password" inputMode="numeric" autoComplete="off" value={pin}
              onChange={(event) => setPin(event.target.value)} autoFocus required
              className="note-field note-numeric mt-2 w-full px-4 py-3 text-xl text-[#243247] outline-none" />
            <button type="submit" disabled={authBusy || !pin} className="note-button note-button--primary mt-5 w-full px-6 py-3 disabled:opacity-45">
              {authBusy ? tr(language, "Đang mở khóa…", "Unlocking…") : tr(language, "Mở bảng điều khiển", "Unlock Host panel")}
            </button>
          </form>
        )}
        {error && <p role="alert" className="mt-4 text-sm text-[#9F1D1D]">{hostMessage(language, error)}</p>}
        <Link href="/" className="note-readable mt-5 inline-block text-sm text-[#526075] underline">{tr(language, "Về đấu trường", "Back to arena")}</Link>
      </section>
    </main>
  );

  return (
    <main className="paper-page min-h-dvh px-4 py-8 text-[#243247] sm:px-8">
      <div className="mx-auto max-w-3xl">
        <header className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="note-heading text-xl text-[#B45309]">Tết Arena · Host</p>
            <h1 className="note-title mt-2 text-5xl">{tr(language, "Điều khiển trận đấu", "Match control")}</h1>
          </div>
          <nav className="flex flex-wrap gap-3">
            <Link href="/tv/" className="note-button px-4 py-2">{tr(language, "Mở màn hình TV", "Open TV view")}</Link>
            <Link href="/history/" className="note-button px-4 py-2">{tr(language, "Lịch sử trận", "Match history")}</Link>
            <button type="button" onClick={() => setSettingsOpen(true)} className="note-button px-4 py-2">{tr(language, "Cài đặt / Tỷ lệ", "Settings / Rates")}</button>
            <button type="button" onClick={lock} disabled={authBusy} className="note-button px-4 py-2 disabled:opacity-45">{tr(language, "Khóa", "Lock")}</button>
            <LanguageToggle language={language} onChange={setLanguage} />
          </nav>
        </header>
        <div className="mt-8 grid gap-4 sm:grid-cols-3">
          <div className="note-panel p-4">
            <p className="note-label text-[#B45309]">{tr(language, "Trạng thái", "Status")}</p>
            <p className="note-heading mt-2 text-3xl capitalize">{phaseLabel(language, phase)}</p>
            <p className="text-sm text-[#526075]">{connectionLabel(language, status)}</p>
          </div>
          <div className="note-panel p-4">
            <p className="note-label text-[#B45309]">{tr(language, "Người chơi trực tuyến", "Players online")}</p>
            <p className="note-numeric mt-2 text-3xl font-bold">{connectedPlayers}</p>
            <p className="note-readable text-sm text-[#526075]">{joinedPlayers} {tr(language, "đã vào", "joined total")} · {snapshot?.players.filter((player) => player.isBot).length ?? 0} {tr(language, "máy", "bots")}</p>
            <p className="note-numeric mt-2 text-lg font-bold text-[#9A3412]" aria-label={tr(language, "Người chơi sẵn sàng", "Ready players")} aria-live="polite">{tr(language, "Sẵn sàng", "Ready")} {readyCount} / {joinedPlayers}</p>
          </div>
          <div className="note-panel p-4">
            <p className="note-label text-[#B45309]">{phase === "countdown" ? tr(language, "Bắt đầu sau", "Starts in") : tr(language, "Còn lại", "Time left")}</p>
            <p className="note-numeric mt-2 text-3xl font-bold">{Math.ceil(phase === "countdown" ? snapshot?.countdownLeft ?? 0 : snapshot?.timeLeft ?? 0)}s</p>
          </div>
        </div>
        <form onSubmit={start} className="note-card mt-6 p-5 sm:p-6">
          <h2 className="note-heading text-3xl">{tr(language, "Bắt đầu ván", "Start a round")}</h2>
          <div className="mt-5 grid gap-4 sm:grid-cols-2">
            <label className="note-label block">
              {tr(language, "Thời lượng (giây)", "Duration (seconds)")}
              <input type="number" min="1" step="1" value={durationSec} onChange={(event) => setDurationSec(Number(event.target.value))} className="note-field note-numeric mt-2 w-full px-4 py-3 text-lg text-[#243247] outline-none" />
            </label>
            <label className="note-label block">
              {tr(language, "Máy chơi thử (0–6)", "Solo testing bots (0–6)")}
              <input type="number" min="0" max="6" step="1" value={botCount} onChange={(event) => setBotCount(Number(event.target.value))} className="note-field note-numeric mt-2 w-full px-4 py-3 text-lg text-[#243247] outline-none" />
            </label>
          </div>
          <div className="mt-6 flex flex-wrap gap-3">
            <button type="submit" disabled={status !== "connected" || phase !== "lobby"} className="note-button note-button--primary px-6 py-3 disabled:opacity-45">{tr(language, "Bắt đầu trận", "Start Match")}</button>
            <button type="button" disabled={status !== "connected" || phase !== "playing"} onClick={() => clientRef.current?.hostEnd()} className="note-button note-button--danger px-6 py-3 disabled:opacity-45">{tr(language, "Kết thúc trận", "End Match")}</button>
            <button type="button" disabled={status !== "connected" || phase !== "ended"} onClick={() => clientRef.current?.hostReset()} className="note-button px-6 py-3 disabled:opacity-45">{tr(language, "Chơi lại · Về sảnh chờ", "Quick rematch · Return to lobby")}</button>
          </div>
          {error && <p role="alert" className="mt-4 text-sm text-[#9F1D1D]">{hostMessage(language, error)}</p>}
        </form>
        <section className="note-card mt-6 p-5 sm:p-6" aria-label={tr(language, "Đường dẫn vào phòng", "Phone join URL")}>
          <h2 className="note-heading text-3xl">{tr(language, "Mời điện thoại", "Invite phones")}</h2>
          <p className="mt-1 text-sm text-[#526075]">{tr(language, "Chia sẻ đường dẫn này với điện thoại cùng mạng Wi-Fi.", "Share this URL with phones on the same Wi-Fi.")}</p>
          <div className="mt-4 flex flex-col gap-3 sm:flex-row">
            <input ref={shareInputRef} type="url" value={shareUrl} disabled={shareSaving} onChange={(event) => {
              shareEditedRef.current = true;
              setShareUrl(event.target.value);
              setShareSaveStatus("Unsaved");
            }} aria-label={tr(language, "Đường dẫn vào phòng", "Phone join URL")} className="note-field note-readable min-w-0 flex-1 px-4 py-3 text-[#243247] outline-none" />
            <button type="button" onClick={saveShareUrl} disabled={shareSaving || !shareUrl.trim() || shareSaveStatus === "Saved"} className="note-button px-5 py-3 disabled:opacity-45">{shareSaving ? tr(language, "Đang lưu…", "Saving…") : tr(language, "Lưu", "Save")}</button>
            <button type="button" onClick={copyUrl} disabled={!shareUrl} className="note-button px-5 py-3 disabled:opacity-45">{tr(language, "Sao chép", "Copy URL")}</button>
          </div>
          {isLocal && <p className="mt-3 text-sm text-[#9A3412]">{tr(language, "Đổi localhost thành IP nội bộ của máy này trước khi chia sẻ.", "Replace localhost with this computer's LAN IP before sharing.")}</p>}
          {copyStatus && <p role="status" className="mt-2 text-sm text-[#526075]">{hostMessage(language, copyStatus)}</p>}
          {shareSaveStatus && <p role="status" className={`mt-2 text-sm ${shareSaveStatus === "Saved" ? "text-[#526075]" : "text-[#9A3412]"}`}>{hostMessage(language, shareSaveStatus)}</p>}
          <div className="mt-5 flex flex-wrap items-center gap-5">
            <JoinQrCode url={shareUrl} language={language} />
            <p className="note-readable max-w-xs text-sm text-[#526075]">{tr(language, "Quét mã bằng điện thoại cùng mạng Wi-Fi để vào chơi.", "Scan this code on a phone connected to the same Wi-Fi to join.")}</p>
          </div>
        </section>
      </div>
      {settingsOpen && <div className="fixed inset-0 z-50 flex items-center justify-center overflow-hidden bg-[#172338]/65 p-4">
        <section role="dialog" aria-modal="true" aria-label={tr(language, "Cài đặt chủ phòng và tỷ lệ xuất hiện", "Host settings and spawn rates")}
          className="note-card max-h-[calc(100dvh-2rem)] w-full max-w-2xl overflow-y-auto overscroll-contain p-5 sm:p-7">
          <div className="flex items-start justify-between gap-4">
            <div>
              <p className="note-heading text-lg text-[#B45309]">Tết Arena · Host</p>
              <h2 className="note-title mt-1 text-4xl">{tr(language, "Cài đặt / Tỷ lệ", "Settings / Rates")}</h2>
            </div>
            <button type="button" onClick={() => setSettingsOpen(false)} className="note-button px-3 py-2" aria-label={tr(language, "Đóng cài đặt", "Close settings")}>{tr(language, "Đóng", "Close")}</button>
          </div>
          {settingsDraft ? <form onSubmit={(event) => { event.preventDefault(); void saveSettings(settingsDraft); }}>
            <label className="note-label mt-6 block">
              {tr(language, "Quỹ thưởng (VND)", "Prize budget (VND)")}
              <input type="number" min="0" step="1000" value={settingsDraft.budgetVnd}
                onChange={(event) => { setSettingsDraft({ ...settingsDraft, budgetVnd: Number(event.target.value) }); setSettingsStatus("Unsaved changes"); }}
                className="note-field note-numeric mt-2 w-full px-4 py-3 text-lg text-[#243247] outline-none" />
            </label>
            <section className="mt-6" aria-label={tr(language, "Vật phẩm cá nhân", "Personal items")}>
              <h3 className="note-heading text-2xl">{tr(language, "Vật phẩm cá nhân", "Personal items")}</h3>
              <p className="note-readable text-sm text-[#526075]">{tr(language, "Tỷ lệ xuất hiện tương đối. Đặt 0 để tắt vật phẩm.", "Relative weights for personal pickups. Zero disables an item.")}</p>
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                <label className="note-label block">{personalItemIntervalLabel[language]}
                  <input type="number" min="0" max="3600" step="1" value={settingsDraft.personalItemIntervalSec}
                    onChange={(event) => { setSettingsDraft({ ...settingsDraft, personalItemIntervalSec: Number(event.target.value) }); setSettingsStatus("Unsaved changes"); }}
                    className="note-field note-numeric mt-1 w-full px-3 py-2 text-[#243247] outline-none" />
                </label>
                <label className="note-label block">{maxPersonalItemsLabel[language]}
                  <input type="number" min="0" step="1" value={settingsDraft.maxPersonalItems}
                    onChange={(event) => { setSettingsDraft({ ...settingsDraft, maxPersonalItems: Number(event.target.value) }); setSettingsStatus("Unsaved changes"); }}
                    className="note-field note-numeric mt-1 w-full px-3 py-2 text-[#243247] outline-none" />
                </label>
              </div>
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                {Object.entries(PERSONAL_LABELS).map(([key, label]) => <label key={key} className="note-label block">{label}
                  <input type="number" min="0" max="1000" step="1" value={settingsDraft.personalItems[key]}
                    onChange={(event) => updateWeight("personalItems", key, Number(event.target.value))}
                    className="note-field note-numeric mt-1 w-full px-3 py-2 text-[#243247] outline-none" />
                </label>)}
              </div>
            </section>
            <section className="mt-6" aria-label={tr(language, "Tỷ lệ xuất hiện Event Box", "Event Box spawn rate")}>
              <h3 className="note-heading text-2xl">{tr(language, "Tỷ lệ xuất hiện Event Box", "Event Box spawn rate")}</h3>
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                <label className="note-label block">{tr(language, "Chu kỳ Event Box (giây; 0 để tắt)", "Event Box interval (seconds; 0 disables)")}
                  <input type="number" min="0" max="3600" step="1" value={settingsDraft.eventBoxIntervalSec}
                    onChange={(event) => { setSettingsDraft({ ...settingsDraft, eventBoxIntervalSec: Number(event.target.value) }); setSettingsStatus("Unsaved changes"); }}
                    className="note-field note-numeric mt-1 w-full px-3 py-2 text-[#243247] outline-none" />
                </label>
                <label className="note-label block">{maxEventBoxesLabel[language]}
                  <input type="number" min="1" step="1" value={settingsDraft.maxEventBoxes}
                    onChange={(event) => { setSettingsDraft({ ...settingsDraft, maxEventBoxes: Number(event.target.value) }); setSettingsStatus("Unsaved changes"); }}
                    className="note-field note-numeric mt-1 w-full px-3 py-2 text-[#243247] outline-none" />
                </label>
              </div>
            </section>
            <section className="mt-6" aria-label={tr(language, "Nhân vật trong Event Box", "Event Box contents")}>
              <h3 className="note-heading text-2xl">{tr(language, "Nhân vật trong Event Box", "Event Box contents")}</h3>
              <p className="note-readable text-sm text-[#526075]">{tr(language, "Tỷ lệ ra NPC hoặc Thả đồ khi mở hộp. Đặt 0 để tắt kết quả đó.", "Relative NPC or Airdrop weights when a box opens. Zero disables an outcome.")}</p>
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                {Object.entries(EVENT_BOX_LABELS).map(([key, label]) => <label key={key} className="note-label block">{key === "airdrop" ? eventBoxAirdropLabel[language] : label}
                  <input type="number" min="0" max="1000" step="1" value={settingsDraft.eventBoxContents[key]}
                    onChange={(event) => updateWeight("eventBoxContents", key, Number(event.target.value))}
                    className="note-field note-numeric mt-1 w-full px-3 py-2 text-[#243247] outline-none" />
                </label>)}
              </div>
            </section>
            <section className="mt-6" aria-label={tr(language, "Giới hạn NPC", "NPC safety limits")}>
              <h3 className="note-heading text-2xl">{tr(language, "Giới hạn NPC", "NPC safety limits")}</h3>
              <p className="note-readable text-sm text-[#526075]">{tr(language, "Đủ giới hạn NPC thì hộp vẫn có thể mở ra Thả đồ; NPC mới sẽ chờ còn chỗ.", "At the NPC cap, boxes can still trigger Airdrop; new NPCs wait for a free slot.")}</p>
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                <label className="note-label block">{tr(language, "Toàn sân tối đa (2–16)", "Arena maximum (2–16)")}
                  <input type="number" min="2" max="16" step="1" value={settingsDraft.maxNpcs}
                    onChange={(event) => { setSettingsDraft({ ...settingsDraft, maxNpcs: Number(event.target.value) }); setSettingsStatus("Unsaved changes"); }}
                    className="note-field note-numeric mt-1 w-full px-3 py-2 text-[#243247] outline-none" />
                </label>
                <label className="note-label block">{tr(language, "Mỗi người tối đa (1–4)", "Per player maximum (1–4)")}
                  <input type="number" min="1" max="4" step="1" value={settingsDraft.maxNpcsPerOwner}
                    onChange={(event) => { setSettingsDraft({ ...settingsDraft, maxNpcsPerOwner: Number(event.target.value) }); setSettingsStatus("Unsaved changes"); }}
                    className="note-field note-numeric mt-1 w-full px-3 py-2 text-[#243247] outline-none" />
                </label>
              </div>
            </section>
            <div className="mt-7 flex flex-wrap gap-3">
              <button type="submit" disabled={settingsSaving} className="note-button note-button--primary px-5 py-3 disabled:opacity-45">{settingsSaving ? tr(language, "Đang lưu…", "Saving…") : tr(language, "Lưu", "Save")}</button>
              <button type="button" disabled={settingsSaving} onClick={() => { void saveSettings(DEFAULT_SETTINGS); }}
                className="note-button px-5 py-3 disabled:opacity-45">{tr(language, "Đặt lại mặc định", "Reset to defaults")}</button>
            </div>
          </form> : <div className="mt-6">
            <p className="note-readable text-[#526075]">{settingsStatus ? tr(language, "Không tải được cài đặt.", "Settings could not be loaded.") : tr(language, "Đang tải cài đặt…", "Loading settings…")}</p>
            {settingsStatus && <button type="button" onClick={() => { setSettingsStatus(""); setSettingsReload((value) => value + 1); }}
              className="note-button mt-3 px-4 py-2">{tr(language, "Thử lại", "Retry")}</button>}
          </div>}
          {settingsStatus && <p role="status" className={`note-readable mt-4 text-sm ${settingsStatus.startsWith("Saved") ? "text-[#245B44]" : "text-[#9A3412]"}`}>{hostMessage(language, settingsStatus)}</p>}
        </section>
      </div>}
    </main>
  );
}
