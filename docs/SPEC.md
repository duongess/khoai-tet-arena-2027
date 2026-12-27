# Tết Arena — Implemented Gameplay Specification

This document describes the current implementation. The gameplay rules below supersede the historical v0.1 design document where they differ.

## Match and architecture

Tết Arena is a 10–15 minute, family oriented, LAN multiplayer arena game. A FastAPI server owns movement, collision, mass, score, item effects, events, and the 30 Hz match timer. Phones send normalized joystick input and `use_item`; the Next.js static export renders a Canvas 2D arena and interpolates snapshots. TV and host views share the same WebSocket state. SQLite stores match history and rewards. The LAN site uses one server port after export or Docker deployment. Player session IDs are reused on reconnect.

The host sets a positive match duration and a nonnegative VND budget, starts or ends a match, and can read history. Players enter with 100 mass and respawn after elimination while retaining score history. A fixed 3600 × 2400 map contains Small, Medium, and Large food, personal power-up pickups, and Event Boxes. Medium and Large food require a minimum cell mass, while larger cells can still eat smaller food. Players spawn at the best of 50 sampled positions by distance to other players' cells. The TV shows the full arena, names, timer, and events during play; final rankings, scores, and rewards appear only after the match ends.

## Controls and cells

The phone has a movement joystick and a five-slot personal item bar. Each slot activates its own item by tap. There are no manual Split or Eject commands. All owned cells follow the same authoritative input. Larger cells move more slowly. At or above `MAX_CELL_MASS`, a cell automatically splits into two equal mass cells, subject to `MAX_CELLS_PER_PLAYER`. Each existing cell splits at most once in one tick. The two cells cannot merge before `MERGE_COOLDOWN_MS`; own-cell collision pushes overlapping cells apart to their boundaries until eligible. Opposing cells below `EAT_RATIO` and NPC contacts also separate at their boundaries. Eligible larger cells consume smaller cells on contact. A normal merge is allowed only when its combined mass stays below the split threshold, preventing a repeating split–merge cycle. Splitting and merging conserve actual mass and leave score and historical maximum unchanged.

Magnet can merge a player into a cell above the split threshold, but that cell automatically splits on the next authoritative tick. Speed Boost modifies effective radius for collision and PvP without changing actual mass or triggering a split.

## Inventory and power-ups

Each player has one slot for each of Speed Boost, Magnet, Reverse, Skip, and Rescue Totem. Different items can be held together. A pickup fills only its matching empty slot and never activates on collection; a duplicate stays in the arena for another player. `use_item` names the item to activate, and a successful use immediately frees only that slot. Inventory is independent of active effects, so a player may collect another item of the same type while its previous effect runs. Reusing a timed effect refreshes its duration without stacking strength; each effect expires independently. An armed Rescue Totem is separate from timed effects and cannot be armed again until consumed. Event Boxes activate immediately and never occupy inventory.

The item bar keeps all five icons in fixed positions. Empty icons are dim, ready items have highlighted borders, and timed effects display a smooth circular remaining-time ring and seconds inside the slot. An active effect and a newly ready item show both the ring and a separate ready marker. Rescue Totem shows an armed marker without a countdown; Magnet has no countdown. The bar sits above the joystick on narrow screens and to its right on wider screens. Player and TV arena views keep the normal cell outline, name, and effective Speed Boost size without decorative inventory or effect rings.

The Canvas draws on `requestAnimationFrame` and interpolates stable cell and NPC IDs between 30 Hz authoritative snapshots. The camera tracks the interpolated mass-weighted center directly so position is smoothed once; zoom uses delta-time smoothing. A consumed PvP cell briefly shrinks into its eater using a local visual effect with no extra network traffic.

| Power-up | Implemented behavior | Default |
| --- | --- | --- |
| Speed Boost | Randomly grows effective radius by 1.25 or shrinks it to 0.8; Reverse inverts the factor. Actual mass and score stay unchanged. | 8 s |
| Magnet | Merges all owned cells instantly, conserving mass and score. Requires at least two cells. Reverse pushes cells apart and applies merge cooldown instead. | One use |
| Reverse | Reverses the owner's movement, food, eligible PvP interaction, Speed Boost factor, Magnet action, NPC damage, and Chomper assistance. | 10 s |
| Skip | Blocks the owner's food and PvP consumption and prevents their own PvP consumption. Movement and pickups remain available. Reverse neutralizes these restrictions while both effects run. | 10 s |
| Rescue Totem | Manual activation arms one rescue when the final owned cell would be lost. Rescue restores configured mass, retains score history, and grants a brief shield. | One rescue |

Reverse collision order is deterministic: active Skip without Reverse blocks PvP; an attacker with Reverse loses the target cell's actual mass without consuming it; otherwise a defender with Reverse gains its own cell's actual mass and cancels consumption; otherwise normal consumption applies. If both have Reverse, the attacker rule applies. Reverse contact effects use a per-cell-pair cooldown. Reverse affects only its owner and does not alter match time, networking, persistence, lucky-money formulas, or Rescue Totem rescue. NPC damage follows the owner's Reverse state and uses contact cooldowns. All mass transfer uses actual mass, regardless of Speed Boost size.

## Event Boxes

Four events spawn conventional NPCs. Their limits default to five globally and one per owner. UFO Airdrop is independent of these limits. All Event Boxes activate on collection if their own capacity allows; otherwise the pickup remains available.

| Event | Implemented behavior |
| --- | --- |
| Lantern Ghost | Hunts the nearest other player's cell, never targets or damages its summoner, and deals 10% mass damage on contact. |
| Spinning Shell | Bounces off map boundaries and deals 12% mass damage to any player, including its summoner. |
| Chomper | Moves around, consumes ordinary food, removes it from the arena, and transfers 50% of that mass to its summoner; Reverse turns the assistance into loss. |
| Chained Orb | Hunts the player with the largest current total actual mass, breaking ties by session ID; it can attack its summoner and deals 20% mass damage. |
| UFO Airdrop | Selects and announces a random arena location with a 20 s countdown. Then it spawns 20 food pellets of 20 mass near that location, open to all players. Only one airdrop may be pending. |

NPC lifetimes default to 40 s. Contact damage uses a 3 s cooldown per NPC and player.

## Mass, score, and rewards

Current mass is the sum of actual owned cell masses. `max_mass` is the highest actual total mass ever achieved. `score` is the current lucky-money score. On gain, the server sets `max_mass = max(max_mass, mass)` and `score = max(score, mass)`. On loss, it sets `score = max(floor(max_mass / 2), score - actual_loss)`. A fully consumed cell loses its actual mass; there is no extra elimination penalty or separate stealable score. Each attacker gains only the actual cell mass it consumes. Respawn preserves `score` and `max_mass`. The enforced invariants are `score >= mass`, `score >= floor(max_mass / 2)`, and nondecreasing `max_mass`.

At match end, fixed-budget rewards are proportional to final score. The shared allocator uses largest fractional remainders in whole 1,000 VND units; the sum never exceeds the budget. If total score is zero, the units are divided equally with deterministic rank-order ties. Live results and SQLite history use the same allocator. There are no participation fees or betting mechanics.

The phone hides numeric mass and score during play. The TV hides the live leaderboard, ranks, scores, and score floor. When the phase becomes `ended`, both views can show final ranks, scores, and allocated VND rewards; the TV also displays persisted `reward_vnd` when matching history is available.

## WebSocket protocol

All messages are JSON objects with a `type` field. Client messages use camelCase field aliases.

| Client type | Payload | Purpose |
| --- | --- | --- |
| `join` | `{role, name?, sessionId?}` | Join or reconnect as `player`, `tv`, or `host`. |
| `input` | `{x, y}` | Unit-circle movement vector. |
| `use_item` | `{itemType}` | Activate the named owned personal item during play. |
| `host:start` | `{durationSec?, budget?}` | Host starts a match. |
| `host:end` | `{}` | Host ends a match. |

The server sends `joined`, `state`, `results`, and `error`. `state` includes phase, time left, authoritative `worldTimeMs`, food, pickups, NPCs, players, and an optional `airdrop` with `x`, `y`, and `timeLeft`. Each cell includes actual `mass` and `effectiveRadius`. Each player includes an `inventory` map of all five booleans, independent `activeEffects` records with `expiresAtMs` and `durationMs`, `armedTotem`, `shieldTimeLeft`, `maxMass`, and `score`. NPCs include `kind` and `ownerId`. The client anchors each received world timestamp to local monotonic time and animates the remaining duration without additional WebSocket messages. Reconnecting receives a fresh authoritative snapshot and timing anchor.

## Deployment

Local development runs Uvicorn on port 8000 and Next.js on port 3000. Static production exports `web/out` and serves it through FastAPI on one LAN port. Docker Compose publishes port 8000 and mounts `./data` for SQLite persistence. Host and TV views generate phone join QR codes locally from the LAN URL without an external service. REST endpoints `/api/health` and `/api/history` remain available before the root static mount.

## Balancing and unresolved decisions

Current tunables include maximum cell mass, cell count, merge cooldown, consumption ratio, food density, movement speed curve, pickup spawn interval, item durations and size factors, NPC counts and damage, contact cooldowns, Rescue Totem rescue mass and shield time, Chomper transfer share, and airdrop delay, count, and food value. The exact values require family playtesting. Speed Boost growth versus shrink is currently random at activation. Event Box probabilities and the zero-total-score equal split are current policies. Deliberate PvP collusion remains possible; removing Eject does not eliminate it.
