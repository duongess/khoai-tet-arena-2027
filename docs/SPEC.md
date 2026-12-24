# Tết Arena (`khoai-tet-arena-2027`) — Technical Specification

**Version:** 0.1.0

**License:** MIT

**Target Event:** Family Gathering / Tết 2027 (LAN Multiplayer)

**Display Title:** Tết Arena

## 1. Overview & Goals

`khoai-tet-arena-2027` is a fast-paced, local-network (LAN) multiplayer party game inspired by *Agar.io*. Players connect via mobile phone browsers as one-handed controllers while a laptop runs the authoritative server and displays the full arena on a TV via HDMI.

### Design Principles

* **Zero-install access:** Players scan a QR code on the same Wi-Fi network; no app store downloads required.

* **Minimalist geometric visuals:** Circles, simple vector shapes, particles, and optional emoji/original icons drawn on HTML5 Canvas 2D. No complex hand-drawn sprite animation.

* **Clean IP & open-source safety:** The public repository uses original names and procedural graphics. Local custom asset overrides are supported via a `.gitignore`d directory (`web/public/custom-assets/`).

* **Single-port deployment:** During live play, the Python backend serves both the WebSocket endpoint and the pre-built Next.js static export on a single port.

## 2. Tech Stack

### Backend (`server/`)

* **Language:** Python 3.11+

* **Web & API Framework:** **FastAPI** (handles REST APIs if needed, WebSocket `/ws` endpoint, and static file serving via `StaticFiles`)

* **ASGI Server:** **Uvicorn** (`uvicorn[standard]` with `websockets`)

* **Architecture:** Object-Oriented Programming (OOP) with in-memory authoritative state (`GameWorld`, `Player`, `Entity`, `PowerUp`, `Npc`)

* **Data & Validation:** Python `dataclasses` / Pydantic for message schemas (`protocol.py`) and configuration (`config.py`)

* **Persistence:** None required during gameplay; only `last_result.json` is written when a match ends so final standings can be recovered after a browser refresh

### Frontend (`web/`)

* **Framework:** Next.js (App Router, TypeScript) configured for **Static Export** (`output: 'export'`, `trailingSlash: true`)

* **Rendering:** HTML5 Canvas 2D (no heavy game engine or sprite animations)

* **Styling:** Tailwind CSS

* **Communication:** Native browser `WebSocket` API wrapped in an auto-reconnecting `SocketClient`

## 3. Monorepo Structure

```
khoai-tet-arena-2027/
├── server/                          # Backend: Python + FastAPI + WebSocket (OOP)
│   ├── pyproject.toml               # fastapi, uvicorn[standard], pydantic
│   └── src/
│       ├── main.py                  # Entry point: FastAPI app, /ws + mount ../web/out
│       ├── config.py                # Match constants (MAP_W, MAP_H, TICK_RATE, etc.)
│       ├── protocol.py              # Pydantic message schemas & validation
│       ├── network/
│       │   └── connection_manager.py # TV, Host, Player sockets & reconnect handling
│       └── game/
│           ├── world.py             # GameWorld: authoritative tick loop & rules
│           ├── player.py            # Player: cells, MaxMass/2 scoring, inventory
│           ├── entities/
│           │   ├── base.py          # Abstract Entity
│           │   ├── cell.py          # Player cell
│           │   ├── food.py          # Neutral & ejected food
│           │   └── pickup.py        # Power-up & event box pickups
│           ├── items/
│           │   ├── base.py          # Abstract PowerUp
│           │   ├── speed_boost.py   # Ember Stride movement boost
│           │   ├── magnet.py        # Harvest Pull food attraction
│           │   ├── reverse.py       # Mirror Twist rival input reversal
│           │   ├── skip.py          # Spring Skip rival stun and pushback
│           │   └── totem.py         # Dawn Totem fatal-loss protection
│           └── npcs/
│               ├── base.py          # Abstract Npc
│               ├── ghost.py         # Lantern Ghost leader pursuit
│               ├── shell.py         # Spinning Shell wall bounces
│               ├── chomper.py       # Chomper food patrol
│               └── orb.py           # Chained Orb anchor orbit
│
├── web/                             # Frontend: Next.js (App Router, Static Export)
│   ├── package.json
│   ├── next.config.ts               # output: 'export', trailingSlash: true
│   ├── tsconfig.json
│   ├── public/
│   │   └── custom-assets/           # Gitignored local sprite/sound overrides
│   └── src/
│       ├── app/
│       │   ├── layout.tsx
│       │   ├── page.tsx             # /      -> Phone controller (Joystick, Split, Eject)
│       │   ├── tv/page.tsx          # /tv    -> TV display (Overview, Leaderboard, Fireworks)
│       │   └── host/page.tsx        # /host  -> Host panel (QR, Start/End, Budget)
│       ├── components/
│       │   ├── ArenaCanvas.tsx
│       │   ├── Joystick.tsx
│       │   ├── Leaderboard.tsx
│       │   └── ResultsModal.tsx
│       └── lib/
│           ├── types.ts             # DTOs matching server JSON payloads
│           ├── socket.ts            # Auto-reconnecting WebSocket client
│           ├── camera.ts            # Camera follow, zoom & screen shake
│           ├── renderer.ts          # Canvas 2D renderer
│           └── effects.ts           # Particles, floating text & fireworks
│
├── docs/
├── .gitignore
├── LICENSE                          # MIT
└── SPEC.md


```

## 4. Deployment & Routing

### Static Export Configuration (`web/next.config.ts`)

Next.js must be configured with `trailingSlash: true` so that FastAPI's `StaticFiles(..., html=True)` resolves routes automatically without per-route backend declarations:

* `/` $\rightarrow$ `web/out/index.html`

* `/tv/` $\rightarrow$ `web/out/tv/index.html`

* `/host/` $\rightarrow$ `web/out/host/index.html`

```typescript
const nextConfig = {
  output: 'export',
  trailingSlash: true,
  images: { unoptimized: true },
};
export default nextConfig;
```

### FastAPI Mount Order (`server/src/main.py`)

Register `/ws` (and any HTTP `/api/*` endpoints) **before** mounting static files:

```python
from fastapi import FastAPI
from fastapi.staticfiles import StaticFiles

app = FastAPI()

# 1. Register REST endpoints (/api/*) and WebSocket (/ws) here

# 2. Mount Next.js static export last
app.mount("/", StaticFiles(directory="../web/out", html=True), name="static")
```

* **Development:** Run `uvicorn src.main:app --reload --port 8000` in `server/` and `pnpm dev` in `web/` concurrently for hot reload.

* **Production (LAN):** Run `pnpm build` in `web/`, then start FastAPI via `uvicorn src.main:app --host 0.0.0.0 --port 3000`.

## 5. Core Gameplay & Simulation

| Parameter | Default Value | Notes | 
| ----- | ----- | ----- | 
| Players | $\approx 15$ | Configurable target | 
| Match Duration | $600\text{–}900\text{ s}$ | Single continuous match (10–15 min) | 
| Server Tick Rate | $30\text{ Hz}$ | Authoritative fixed-interval simulation | 
| Map Dimensions | $2400 \times 1600$ | Fixed rectangular boundaries | 
| Starting Mass | $100$ | Used on initial spawn and respawn | 
| Max Cells / Player | $8$ | Cap for splitting | 
| Consumption Ratio | $1.15\times$ | Attacker mass must exceed target by 15% | 
| Merge Cooldown | $10\text{ s}$ | Applies after splitting | 

### Mechanics

* **Movement:** Virtual joystick sends normalized direction vector $(x, y)$ with magnitude $\le 1$. Larger cells move slower using a sub-linear decay curve (e.g., $v(m) = v_0 / (m / 100)^{0.28}$).

* **Radius Mapping:** Visual radius derives strictly from actual mass:

  $$
  r(m) = k\sqrt{m}
  $$

  where $k = 2.2$ by default.

* **Split:** Divides eligible cells ($\ge 80$ mass) in half, propelling the new cell forward along the current input vector.

* **Eject:** Releases mass into the arena as a food pellet. To prevent collusion and score inflation, `Eject` either deducts the corresponding score immediately or excludes ejected pellets from `MaxMass` record eligibility.

* **Merge:** Owned cells that overlap after `merge_at` expires recombine, conserving total mass.

* **Respawn:** Eliminated players respawn with `START_MASS` while keeping their protected score floor.

## 6. Lucky-Money Scoring & Gift Distribution

Every unit of mass maps $1:1$ to score. Players maintain three values:

* `Mass`: Sum of actual mass across all owned cells.

* `MaxMass`: Highest actual total mass ever achieved during the match.

* `Score`: Current lucky-money score.

### State Update Rules

* **On Mass Gain:**

  $$
  \text{Mass} \leftarrow \text{Mass} + g
  $$

  $$
  \text{MaxMass} \leftarrow \max(\text{MaxMass}, \text{Mass})
  $$

  $$
  \text{Score} \leftarrow \max(\text{Score}, \text{Mass})
  $$

* **On PvP Mass Loss:**

  $$
  \text{Mass} \leftarrow \text{Mass} - l
  $$

  $$
  \text{Score} \leftarrow \max\!\left(\left\lfloor \frac{\text{MaxMass}}{2} \right\rfloor,\ \text{Score} - l\right)
  $$

### Gift Distribution (End of Match)

A fixed host-funded budget $B$ is distributed proportionally to final scores (with optional equal base gift separated out beforehand):

$$
\text{Gift}_i = B \times \frac{\text{Score}_i}{\sum_{j=1}^{N} \text{Score}_j}
$$

Use deterministic rounding so the sum of individual gifts reconciles exactly with $B$. If total score is $0$, distribute equally.

Final results are persisted to `last_result.json` when the match transitions to `ended` so a browser refresh never loses standings.

## 7. Personal Power-Ups (5 Items)

One inventory slot per player. Activation uses `use_item`. At most one owned active power-up at a time. Power-up pickups appear at match start and periodically during play.

| Item | Behavior | Timing | 
| ----- | ----- | ----- | 
| **Ember Stride** | Multiplies movement speed by 1.6 without changing mass or score. | $8\text{ s}$ |
| **Harvest Pull** | Pulls food within 260 world units toward owned cells. | $7\text{ s}$ |
| **Mirror Twist** | Reverses input of opponents within 320 world units at activation. | $6\text{ s}$ |
| **Spring Skip** | Stuns and pushes the nearest rival within 380 world units. | $1.5\text{ s}$ |
| **Dawn Totem** | Arms one fatal-loss save; respawns the owner with a 3-second shield. | Until triggered |

Stun takes priority over reversed input for movement. Totem and the shield protect against fatal player collisions; the shield also blocks NPC damage. NPC mass loss uses the ordinary score-loss rule, so score never falls below the integer half of recorded `MaxMass`. Stun and pushback do not change score.

## 8. Event Boxes (4 Events)

Event boxes activate immediately on pickup and do not use the personal inventory slot.

| Event (Original Name) | Reference | Behavior | 
| ----- | ----- | ----- | 
| **Lantern Ghost** | Geometric lantern | Chases the nearest cell belonging to a score leader; removes 10% mass on contact. |
| **Spinning Shell** | Geometric shell | Bounces off arena walls and removes 12% mass on contact. |
| **Chomper** | Geometric food eater | Patrols a curved path, consumes food, and transfers half its mass to its summoner. |
| **Chained Orb** | Geometric orb | Orbits its fixed pickup anchor and removes 20% mass on contact. |

NPCs last 40 seconds and have a 3-second contact cooldown per player. The arena allows one active NPC per owner and five simultaneous NPCs. Event pickups spawn alongside power-ups and activate on contact.

## 9. WebSocket Protocol (`/ws`)

All messages are UTF-8 JSON objects with a `type` field.

### Client $\rightarrow$ Server

| `type` | Payload | Description | 
| ----- | ----- | ----- | 
| `join` | `{ role: "player" \| "tv" \| "host", name?: string, sessionId?: string }` | Register or reconnect | 
| `input` | `{ x: number, y: number }` | Normalized joystick vector | 
| `split` | `{}` | Split eligible cells | 
| `eject` | `{}` | Eject mass pellet | 
| `use_item` | `{}` | Activate held power-up | 
| `host:start` | `{ durationSec?: number, budget?: number }` | Start match | 
| `host:end` | `{}` | End match and freeze scores | 

### Server $\rightarrow$ Client

| `type` | Payload | Description | 
| ----- | ----- | ----- | 
| `joined` | `{ sessionId, role, mapW, mapH }` | Confirms registration | 
| `state` | `{ phase, timeLeft, foods, pickups, npcs, players, airdrop }` | Periodic world snapshot | 
| `results` | `{ standings: [...], totalBudget }` | Frozen final standings & gift amounts | 
| `error` | `{ code, message }` | Validation or state error | 

Each pickup has a `kind` and `variant`. Each NPC has a `kind`; Chained Orb snapshots also carry `anchorX` and `anchorY` for the geometric chain. Player snapshots report `heldItem` and `activeEffect` so the controller and renderer can show inventory and status.

## 10. Frontend Responsibilities

The Next.js client holds **no authoritative game logic**. It is divided into:

* **DTO Layer (`lib/types.ts`):** TypeScript interfaces matching the server JSON schema.

* **Network Layer (`lib/socket.ts`):** Manages WebSocket lifecycle and automatic reconnection using a persisted `sessionId`.

* **Mobile Controller (`app/page.tsx`):** Enables the item action during play when an item is held, alongside split and eject.

* **Rendering Layer (`lib/camera.ts`, `lib/renderer.ts`):** Handles world-to-screen projection, smooth interpolation, zoom, and screen shake on Canvas 2D.

* **Geometric Items and NPCs:** Draws each power-up and event NPC with Canvas paths; the orb's anchor and chain are visible without external sprites.

* **Client-Only VFX (`lib/effects.ts`):** Procedural particles, floating score numbers, and end-of-match fireworks.

## 11. Open Items & Playtesting Checklist

* Finalize anti-collusion rule for `Eject` (score deduction vs. non-record mass).

* Tune food density, speed curve, consumption ratio, and NPC damage attribution.

* Verify deterministic rounding for gift distribution and zero-score edge cases.

* Verify reconnect flow on mobile browsers (screen lock / Wi-Fi drop).
