/** The same silhouettes and labels are used by the arena sprites and both lobby guides. */
export const ARENA_GUIDE = [
  { key: "mushroom", group: "pickup", name: "Speed Boost", effect: "Đổi cỡ, đổi tốc độ", color: "#E7A636", path: "M22 2 8 21h10l-3 17 18-23H22l4-13Z" },
  { key: "magnet", group: "pickup", name: "Magnet", effect: "Gom các tế bào", color: "#CF6B67", path: "M6 5h9v16a5 5 0 0 0 10 0V5h9v16a14 14 0 0 1-28 0V5Z", detail: "M6 11h9 M25 11h9" },
  { key: "reverse", group: "pickup", name: "Reverse", effect: "Đảo chiều tác động", color: "#8B79D7", path: "M5 12 16 3v5h19v8H16v5L5 12Zm30 16L24 37v-5H5v-8h19v-5l11 9Z" },
  { key: "skip", group: "pickup", name: "Skip", effect: "Chặn va chạm đối thủ", color: "#5AA9C8", path: "M3 15h13V9l13 11-13 11v-6H3V15Z", detail: "M31 10c4 5 4 15 0 20 M35 5c7 8 7 22 0 30" },
  { key: "totem", group: "pickup", name: "Rescue Totem", effect: "Cứu khi bị hạ", color: "#61AF83", path: "M20 2 35 10 32 27 20 38 8 27 5 10 20 2Z", detail: "M20 10v20 M12 20h16" },
  { key: "event", group: "pickup", name: "Event Box", effect: "Kích hoạt sự kiện ngay", color: "#E9A453", path: "M6 14h28v22H6V14Zm-2-7h32v8H4V7Z", detail: "M20 8v28 M14 3c-5-2-7 4-2 5h8c-1-3-3-5-6-5Zm12 0c5-2 7 4 2 5h-8c1-3 3-5 6-5Z M1 17l2 2 M38 18l-2 2 M2 34l2-2 M38 35l-2-2", mark: "?" },
  { key: "ghost", group: "npc", name: "Lantern Ghost", effect: "Cướp Chomper, trả chủ", description: "Săn Chomper đối thủ, hạ một con rồi mang khối đã cướp về chủ. Không có mục tiêu thì bay quanh chủ.", color: "#F2B45D", path: "M20 3c-8 0-13 7-13 15v17l5-4 5 4 4-4 5 4 4-4 4 4V18C34 10 28 3 20 3Z", detail: "M10 9 7 5 M30 9l3-4", eyes: true },
  { key: "chain_chomp", group: "npc", name: "Chained Orb", effect: "Nổ trừ 200 khối", description: "Nhắm tế bào lớn nhất. Chớp cảnh báo rồi nổ trừ 200 khối đúng tế bào đó; điểm có sàn bằng nửa MaxMass.", color: "#A285C9", path: "M20 2 24 7 30 4 31 11 38 12 34 19 38 25 31 28 30 36 23 33 18 38 14 32 7 35 8 27 2 23 7 18 3 11 11 10 13 3 20 7Z", eyes: true },
  { key: "koopa_shell", group: "npc", name: "Spinning Shell", effect: "Húc văng khối thức ăn", description: "Phóng nhanh cùng hướng di chuyển của chủ, nảy tường. Cú va mạnh đẩy tế bào và hất tối đa 24 khối thành thức ăn, có hồi chiêu ngắn.", color: "#62B7A5", path: "M20 3 29 7 36 16 34 27 25 35 15 35 6 27 4 16 11 7 20 3Z", detail: "M20 9c8 0 12 7 9 14-3 7-14 8-18 1-4-6 2-14 9-12 5 1 6 7 2 10-3 2-7 0-6-3" },
  { key: "pacman", group: "npc", name: "Chomper", effect: "Ăn 200, về chủ", description: "Tự ăn để tích khối. Đạt 200 khối hoặc được gọi về, Chomper bay đến tế bào gần nhất của chủ để nhập khối.", color: "#E77C68", path: "M20 3a17 17 0 1 0 12 29L20 20 35 11A17 17 0 0 0 20 3Z", alternatePath: "M20 3a17 17 0 1 0 16 22L20 20 36 16A17 17 0 0 0 20 3Z", detail: "M15 10h2 M27 17l2 3 2-5 M27 25l2-3 2 5", eyes: false },
] as const;

export type ArenaGuideEntry = typeof ARENA_GUIDE[number];
export type ArenaGuideKey = ArenaGuideEntry["key"];
const PICKUP_KEYS = new Set<string>(ARENA_GUIDE.filter((entry) => entry.group === "pickup").map((entry) => entry.key));

export function guideKeyForPickup(kind: string, variant: string): ArenaGuideKey {
  return kind === "event" ? "event" :
    PICKUP_KEYS.has(variant)
      ? variant as ArenaGuideKey : "event";
}

export function guideEntry(key: ArenaGuideKey): ArenaGuideEntry {
  return ARENA_GUIDE.find((entry) => entry.key === key)!;
}
