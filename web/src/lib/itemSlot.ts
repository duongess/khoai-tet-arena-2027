import type { PlayerDTO, PowerUpType } from "./types";

/** The server treats a press on an active item as cancellation, even if its slot is ready again. */
export function itemSlotAction(
  player: PlayerDTO | undefined, item: PowerUpType, active: boolean, canAct: boolean,
): "cancel" | "use" | null {
  if (!canAct || !player) return null;
  if (active || (item === "shooting_star" && player.starFlying)) return "cancel";
  return player.inventory[item] ? "use" : null;
}
