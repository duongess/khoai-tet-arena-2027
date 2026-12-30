/** The same silhouettes and labels are used by the arena sprites and both lobby guides. */
export const ARENA_GUIDE = [
  { key: "mushroom", group: "pickup", name: "Red Mushroom", effect: "Phóng to 40 giây", description: "Tăng bán kính tế bào trong 40 giây. Dùng sau Reverse sẽ thu nhỏ suốt 40 giây, kể cả khi Reverse đã hết. Nhấn lại khi đang hoạt động để hủy sớm.", color: "#D94A43", path: "M3 21C4 10 10 4 20 4s16 6 17 17H3Zm12 0h10l2 15H13l2-15Z", detail: "M11 15h2 M21 11h2 M29 16h2" },
  { key: "magnet", group: "pickup", name: "Magnet", effect: "Gom 40 giây", description: "Gom mọi tế bào thành một khối lớn trong tối đa 40 giây. Khi hết hoặc nhấn lại, chia khối theo đúng số lượng và tỷ lệ ban đầu. Dùng sau Reverse sẽ chia đều khối ngay; một tế bào cũng tách làm hai.", color: "#CF6B67", path: "M6 5h9v16a5 5 0 0 0 10 0V5h9v16a14 14 0 0 1-28 0V5Z", detail: "M6 11h9 M25 11h9" },
  { key: "skip", group: "pickup", name: "Skip", effect: "Xuyên qua mọi vật", description: "Hóa bóng ma: đi xuyên qua tế bào, thức ăn, vật phẩm và NPC; không tương tác cho đến khi hết hiệu lực. Nhấn lại hoặc bật Reverse để hủy Skip ngay.", color: "#5AA9C8", path: "M20 3a17 17 0 1 0 0 34a17 17 0 1 0 0-34Z", detail: "M8 32 32 8" },
  { key: "reverse", group: "pickup", name: "Reverse", effect: "Đảo hiệu ứng 10 giây", description: "Trong tối đa 10 giây, đổi tác dụng của Red Mushroom, Magnet và Shooting Star; đang Skip thì hủy Skip ngay. Nhấn lại để hủy Reverse sớm. Quy tắc ăn và bị ăn vẫn bình thường.", color: "#8B79D7", shadowOffset: 2, path: "M5 22 C7 12 14 7 26 8 L25 3 L37 7 L31 18 L28 13 C20 12 14 18 11 27 Z M35 18 C33 28 26 33 14 32 L15 37 L3 33 L9 22 L12 27 C20 28 26 22 29 13 Z" },
  { key: "shooting_star", group: "pickup", name: "Shooting Star", effect: "Bay và nổ đẩy lùi", description: "Bay nhanh, không va chạm nhưng hao khối dọc đường. Nhấn lần hai hoặc chạm tường để hạ cánh, nổ đẩy người chơi và thức ăn gần đó. Dùng sau Reverse tạo xoáy hút vật phẩm và tế bào đối thủ; nhấn lại để hủy xoáy.", color: "#F4C05E", path: "M20 2 25 14 38 15 28 23 31 37 20 30 9 37 12 23 2 15 15 14 20 2Z", detail: "M3 31 9 28 M2 37 13 33" },
  { key: "totem", group: "pickup", name: "Rescue Totem", effect: "Tự trang bị khi nhặt", description: "Vật phẩm bị động, tự kích hoạt khi nhặt và hiện huy hiệu trên HUD. Cứu lần bị hạ cuối, hồi sinh với khiên ngắn và giữ sàn điểm bằng nửa MaxMass.", color: "#61AF83", path: "M20 2 35 10 32 27 20 38 8 27 5 10 20 2Z", detail: "M20 10v20 M12 20h16" },
  { key: "event", group: "pickup", name: "Event Box", effect: "Gặp NPC hoặc sự kiện", description: "Nhặt Event Box sẽ kích hoạt ngay một cuộc gặp ngẫu nhiên: thường triệu hồi một trong bốn NPC bên dưới, đôi khi báo trước một sự kiện bất ngờ.", color: "#E9A453", path: "M6 14h28v22H6V14Zm-2-7h32v8H4V7Z", detail: "M20 8v28 M14 3c-5-2-7 4-2 5h8c-1-3-3-5-6-5Zm12 0c5-2 7 4 2 5h-8c1-3-3-5-6-5Z M1 17l2 2 M38 18l-2 2 M2 34l2-2 M38 35l-2-2", mark: "?" },
  { key: "ghost", group: "npc", name: "Lantern Ghost", effect: "Cướp Chomper, trả chủ", description: "Săn Chomper đối thủ, hạ một con rồi mang khối đã cướp về chủ. Không có mục tiêu thì bay quanh chủ.", color: "#F2B45D", path: "M20 3c-8 0-13 7-13 15v17l5-4 5 4 4-4 5 4 4-4 4 4V18C34 10 28 3 20 3Z", detail: "M10 9 7 5 M30 9l3-4", eyes: true },
  { key: "chain_chomp", group: "npc", name: "Chained Orb", effect: "Nổ lan 320 đơn vị", description: "Nhắm tế bào lớn nhất và chớp cảnh báo ngắn. Vụ nổ bán kính 320 gây tối đa 200 khối ở tâm, giảm dần về rìa cho mọi tế bào gần đó của mọi người chơi; điểm có sàn bằng nửa MaxMass.", color: "#A285C9", path: "M20 2 24 7 30 4 31 11 38 12 34 19 38 25 31 28 30 36 23 33 18 38 14 32 7 35 8 27 2 23 7 18 3 11 11 10 13 3 20 7Z", eyes: true },
  { key: "koopa_shell", group: "npc", name: "Spinning Shell", effect: "Húc rơi 15% khối", description: "Phóng nhanh cùng hướng chủ và nảy tường. Cú húc làm rơi tối đa 15% khối theo tốc độ thành thức ăn, phá tế bào quá nhỏ và có thể tách tế bào còn sống khi va thật mạnh. Magnet thường chặn tách; chủ được miễn va chạm 0,5 giây đầu.", color: "#62B7A5", path: "M20 3 29 7 36 16 34 27 25 35 15 35 6 27 4 16 11 7 20 3Z", detail: "M20 9c8 0 12 7 9 14-3 7-14 8-18 1-4-6 2-14 9-12 5 1 6 7 2 10-3 2-7 0-6-3" },
  { key: "pacman", group: "npc", name: "Chomper", effect: "Ăn hoài, chờ gọi", description: "Liên tục ăn thức ăn trong bán kính 640 quanh điểm xuất hiện, không tự về dù đã ăn nhiều. Chỉ bay về nhập khối khi chủ gọi; Lantern Ghost đối thủ có thể hạ và cướp số khối đang mang.", color: "#E77C68", path: "M20 3a17 17 0 1 0 12 29L20 20 35 11A17 17 0 0 0 20 3Z", alternatePath: "M20 3a17 17 0 1 0 16 22L20 20 36 16A17 17 0 0 0 20 3Z", detail: "M15 10h2", eyes: false },
] as const;

export type ArenaGuideEntry = typeof ARENA_GUIDE[number];
export type ArenaGuideKey = ArenaGuideEntry["key"];
export const ARENA_GUIDE_SECTIONS = [
  { key: "personal", title: "Vật phẩm cá nhân", entryKeys: ["mushroom", "magnet", "skip", "reverse", "shooting_star", "totem"] },
  { key: "event-box", title: "Event Box", entryKeys: ["event", "ghost", "chain_chomp", "koopa_shell", "pacman"] },
  { key: "events", title: "Sự kiện", note: {
    name: "Sự kiện bất ngờ",
    description: "Thỉnh thoảng sẽ có một sự kiện bất kỳ xảy ra trên sân — hãy chú ý thông báo và mũi tên trên màn hình.",
  } },
] as const;
const PICKUP_KEYS = new Set<string>(ARENA_GUIDE.filter((entry) => entry.group === "pickup").map((entry) => entry.key));

export function guideKeyForPickup(kind: string, variant: string): ArenaGuideKey {
  return kind === "event" ? "event" :
    PICKUP_KEYS.has(variant)
      ? variant as ArenaGuideKey : "event";
}

export function guideEntry(key: ArenaGuideKey): ArenaGuideEntry {
  return ARENA_GUIDE.find((entry) => entry.key === key)!;
}
