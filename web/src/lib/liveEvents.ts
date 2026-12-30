import type { GameSnapshot, PlayerDTO, PickupDTO } from "./types";

export type LiveEventKind = "joined" | "event" | "npcHit" | "totem" | "leader" |
  "pellet" | "split" | "pickup" | "start" | "prestartTick" | "countdown" | "end" |
  "chomperDefeated" | "ghostReturn" | "orbExplosion" | "shellImpact" |
  "starWhoosh" | "starBlast";
export interface LiveEvent {
  kind: LiveEventKind;
  text: string;
  playerId?: string;
  seconds?: number;
}

const EVENT_NAMES: Record<string, string> = {
  ghost: "Lantern Ghost", koopa_shell: "Spinning Shell", pacman: "Chomper",
  chain_chomp: "Chained Orb", ufo_airdrop: "UFO Airdrop",
};

function totalMass(player: PlayerDTO): number {
  return player.cells.reduce((sum, cell) => sum + cell.mass, 0);
}

function leader(snapshot: GameSnapshot): PlayerDTO | undefined {
  return [...snapshot.players].sort((a, b) => b.score - a.score ||
    a.name.localeCompare(b.name) || a.sessionId.localeCompare(b.sessionId))[0];
}

function nearPickup(player: PlayerDTO, pickup: PickupDTO): boolean {
  return player.cells.some((cell) => Math.hypot(cell.x - pickup.x, cell.y - pickup.y) <=
    Math.sqrt(cell.mass) * 2.2 + Math.sqrt(pickup.mass) * 2.2 + 25);
}

/** Derive moments from snapshots already delivered by the normal game socket. */
export function detectLiveEvents(previous: GameSnapshot | null, current: GameSnapshot,
  pelletPlayerId?: string | true): LiveEvent[] {
  if (!previous) return [];
  const events: LiveEvent[] = [];
  if (current.phase !== previous.phase) {
    if (current.phase === "countdown") {
      events.push({ kind: "prestartTick", text: "10 seconds to start", seconds: 10 });
    }
    if (current.phase === "playing") events.push({ kind: "start", text: "Match started" });
    if (current.phase === "ended" && previous.phase === "playing") events.push({ kind: "end", text: "Match ended" });
    return events;
  }
  if (current.worldTimeMs < previous.worldTimeMs) return events;

  if (current.phase === "countdown") {
    const seconds = Math.ceil(current.countdownLeft);
    if (seconds >= 1 && seconds < Math.ceil(previous.countdownLeft)) {
      events.push({ kind: "prestartTick", text: `${seconds} seconds to start`, seconds });
    }
    return events;
  }

  const previousPlayers = new Map(previous.players.map((player) => [player.sessionId, player]));
  for (const player of current.players) {
    if (!player.isBot && !previousPlayers.has(player.sessionId)) {
      events.push({ kind: "joined", playerId: player.sessionId, text: `${player.name} joined` });
    }
  }
  if (current.phase !== "playing") return events;

  const oldNpcs = new Map(previous.npcs.map((npc) => [npc.id, npc]));
  for (const npc of current.npcs) {
    if (!npc.event || !npc.eventAtMs || npc.eventAtMs <= (oldNpcs.get(npc.id)?.eventAtMs ?? 0)) continue;
    if (npc.event === "defeated") events.push({ kind: "chomperDefeated", text: "Chomper defeated" });
    if (npc.kind === "ghost" && (npc.event === "stole" || npc.event === "returned" || npc.event === "faded")) {
      events.push({ kind: "ghostReturn", text: "Lantern Ghost returned" });
    }
    if (npc.event === "exploded") events.push({ kind: "orbExplosion", text: "Chained Orb exploded" });
    if (npc.event === "impact") events.push({ kind: "shellImpact", text: "Spinning Shell impact", seconds: npc.impactSpeed });
  }

  const seconds = Math.ceil(current.timeLeft);
  if (seconds >= 1 && seconds <= 10 && seconds < Math.ceil(previous.timeLeft)) {
    events.push({ kind: "countdown", text: `${seconds} seconds left`, seconds });
  }

  const oldPickups = new Map(previous.pickups.map((pickup) => [pickup.id, pickup]));
  const newPickups = new Set(current.pickups.map((pickup) => pickup.id));
  for (const pickup of oldPickups.values()) {
    if (pickup.kind !== "event" || newPickups.has(pickup.id)) continue;
    const spawned = current.npcs.find((npc) => !oldNpcs.has(npc.id) &&
      (pickup.variant === "event_box" || npc.kind === pickup.variant) &&
      Math.hypot(npc.x - pickup.x, npc.y - pickup.y) < 100);
    const nearby = previous.players.find((player) => nearPickup(player, pickup)) ??
      current.players.find((player) => nearPickup(player, pickup));
    const owner = current.players.find((player) => player.sessionId === spawned?.ownerId) ?? nearby;
    events.push({ kind: "event", playerId: owner?.sessionId,
      text: `${owner ? `${owner.name} triggered` : "Event box triggered:"} ${EVENT_NAMES[spawned?.kind ?? pickup.variant] ?? "an event"}` });
  }

  for (const player of current.players) {
    const before = previousPlayers.get(player.sessionId);
    if (!before) continue;
    if (player.starFlying && (!before.starFlying ||
        Math.floor(current.worldTimeMs / 700) > Math.floor(previous.worldTimeMs / 700))) {
      events.push({ kind: "starWhoosh", playerId: player.sessionId, text: "Shooting Star flying" });
    }
    if (player.starLandedAtMs > before.starLandedAtMs && player.starLandedAtMs <= current.worldTimeMs) {
      events.push({ kind: "starBlast", playerId: player.sessionId, text: "Shooting Star landed" });
    }
    if (before.armedTotem && !player.armedTotem && player.shieldTimeLeft > 0) {
      events.push({ kind: "totem", playerId: player.sessionId, text: `Totem saved ${player.name}` });
    }
    if (player.cells.length > before.cells.length &&
      player.cells.some((cell) => before.cells.some((old) => old.id === cell.id))) {
      events.push({ kind: "split", playerId: player.sessionId, text: `${player.name} split` });
    }
    if ((!before.armedTotem && player.armedTotem) ||
      Object.keys(player.inventory).some((item) => player.inventory[item as keyof typeof player.inventory] &&
      !before.inventory[item as keyof typeof before.inventory])) {
      events.push({ kind: "pickup", playerId: player.sessionId, text: `${player.name} collected a pickup` });
    }
  }

  const oldLeader = leader(previous);
  const newLeader = leader(current);
  if (oldLeader && newLeader && oldLeader.sessionId !== newLeader.sessionId && newLeader.score > 0) {
    events.push({ kind: "leader", playerId: newLeader.sessionId, text: `${newLeader.name} takes the lead` });
  }

  if (pelletPlayerId) {
    const candidates = pelletPlayerId === true ? current.players :
      current.players.filter((entry) => entry.sessionId === pelletPlayerId);
    const remaining = new Set(current.foods.map((food) => food.id));
    const eaten = previous.foods.filter((food) => !remaining.has(food.id));
    for (const player of candidates) {
      const before = previousPlayers.get(player.sessionId);
      if (before && totalMass(player) > totalMass(before) + 0.5 && eaten.some((food) =>
        [...before.cells, ...player.cells].some((cell) =>
          Math.hypot(cell.x - food.x, cell.y - food.y) < cell.effectiveRadius + 20))) {
        events.push({ kind: "pellet", playerId: player.sessionId, text: "Pellet eaten" });
        break;
      }
    }
  }
  return events;
}
