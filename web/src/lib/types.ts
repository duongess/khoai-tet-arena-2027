/** Camel-case JSON emitted by server/src/protocol.py. */
export const POWER_UP_TYPES = ["mushroom", "magnet", "skip", "reverse", "shooting_star"] as const;
export type PowerUpType = typeof POWER_UP_TYPES[number];

export interface EffectTimingDTO {
  expiresAtMs: number;
  durationMs: number;
}

export interface CellDTO {
  id: number;
  x: number;
  y: number;
  mass: number;
  ownerId: string;
  vx: number;
  vy: number;
  mergeAt: number;
  effectiveRadius: number;
}

export interface FoodDTO {
  id: number;
  x: number;
  y: number;
  mass: number;
  color: string;
  tier: "small" | "medium" | "large";
  minCellMass: number;
}

export interface PickupDTO {
  id: number;
  x: number;
  y: number;
  mass: number;
  kind: "powerup" | "event";
  variant: string;
}

export interface NpcDTO {
  id: number;
  x: number;
  y: number;
  kind: string;
  ownerId: string | null;
  state?: "active" | "returning" | "telegraph" | "defeated" | "fading" | "exploded";
  stateSinceMs?: number;
  carriedMass?: number;
  mass?: number;
  vx?: number;
  vy?: number;
  event?: "defeated" | "merged" | "stole" | "returned" | "faded" | "warning" | "exploded" | "impact" | null;
  eventAtMs?: number;
  eventX?: number | null;
  eventY?: number | null;
  impactSpeed?: number;
  anchorX?: number | null;
  anchorY?: number | null;
}

export interface PlayerDTO {
  sessionId: string;
  name: string;
  color: string;
  isConnected: boolean;
  isBot: boolean;
  ready: boolean;
  cells: CellDTO[];
  maxMass: number;
  score: number;
  inventory: Record<PowerUpType, boolean>;
  activeEffects: Partial<Record<PowerUpType | "vortex", EffectTimingDTO>>;
  armedTotem: boolean;
  shieldTimeLeft: number;
  starFlying: boolean;
  starLandedAtMs: number;
}

export interface GameSnapshot {
  type: "state";
  phase: "lobby" | "countdown" | "playing" | "ended";
  botCount: number;
  shareUrl: string;
  timeLeft: number;
  countdownLeft: number;
  worldTimeMs: number;
  foods: FoodDTO[];
  pickups: PickupDTO[];
  npcs: NpcDTO[];
  players: PlayerDTO[];
  airdrop: { x: number; y: number; radius: number; timeLeft: number } | null;
}

export interface MatchStanding {
  sessionId: string;
  name: string;
  score: number;
  giftVnd: number;
  rewardVnd: number;
  wish: string;
  isBot: boolean;
}

/** The final WebSocket results message, rather than a history API row. */
export interface MatchResult {
  type: "results";
  standings: MatchStanding[];
  totalBudget: number;
}

export interface JoinedMessage {
  type: "joined";
  sessionId: string;
  role: "player" | "tv" | "host";
  mapW: number;
  mapH: number;
}

export interface ErrorMessage {
  type: "error";
  code: string;
  message: string;
}

export type ServerMessage = JoinedMessage | GameSnapshot | MatchResult | ErrorMessage;
