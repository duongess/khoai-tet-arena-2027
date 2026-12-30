# Tết Arena

`khoai-tet-arena-2027` is a LAN multiplayer arena game with a FastAPI server,
a statically exported Next.js client, and SQLite match history in `data/`.

Phones use a bottom-left joystick and five vertically stacked item buttons on
the right. Cells split automatically at a
configurable mass threshold; personal power-ups are collected into one slot
and activated manually, while Event Boxes activate on contact. The five items
are Speed Boost, Magnet, Reverse, Skip, and Rescue Totem. The five
events are Lantern Ghost, Spinning Shell, Chomper, Chained Orb, and UFO Airdrop. Timed
effects can overlap. Final lucky-money rewards use each player's protected
score and 1,000 VND rounding. See [the implemented specification](docs/SPEC.md)
and [the current GDD](docs/Tet_Arena_GDD_v0.2.docx) for rules and balancing
parameters.

## Movement balance defaults

Authoritative movement values live in [`server/src/config.py`](server/src/config.py).
They are flat numeric settings so a future JSON Balance Editor can map them
directly. Speeds use world units per second; accelerations use world units per
second squared.

| Setting | Default | Effect |
| --- | ---: | --- |
| `CELL_BASE_SPEED` | 230 | Speed at starting mass |
| `CELL_MASS_SPEED_EXPONENT` | 0.25 | How speed falls as mass grows |
| `CELL_ACCELERATION` | 850 | Response while steering |
| `CELL_DECELERATION` | 360 | Response after release |
| `CELL_VELOCITY_DAMPING` | 0.9 | Extra release damping, per second |
| `CELL_SEPARATION_STRENGTH` | 320 | Repulsion at full overlap |
| `CELL_COHESION_STRENGTH` | 75 | Pull toward the mass-weighted group center |
| `CELL_MAX_GROUP_SPREAD` | 220 | Distance where cohesion increases, in world units |
| `CELL_SPLIT_IMPULSE_STRENGTH` | 180 | Initial opposing split velocities |
| `CELL_SPLIT_IMPULSE_DURATION` | 0.30 | Impulse fade time, in seconds |
| `CELL_STEERING_LIMIT_RATIO` | 0.55 | Maximum group steering relative to movement speed |
| `NPC_STEERING_ACCELERATION` | 700 | Lantern Ghost and Chained Orb turning acceleration |
| `NPC_ARRIVAL_RADIUS` | 48 | Their slowdown distance near a target |
| `GHOST_SPEED` / `CHAIN_CHOMP_SPEED` | 145 / 160 | Their existing chase speeds |

Client camera rates are in [`web/src/lib/balance.ts`](web/src/lib/balance.ts):
`CAMERA_SMOOTHING.follow = 8` and `CAMERA_SMOOTHING.zoom = 6`, both per second.
The camera class keeps the configured follow rate for other uses; the live arena
tracks already interpolated player positions directly and smooths only zoom.
The Canvas renders on `requestAnimationFrame`, blends 30 Hz snapshots, and follows
interpolated cell positions without a second positional smoothing pass. Larger
cells have mildly slower acceleration, deceleration, and release damping.
Comparable cells and NPC contacts separate at their
boundaries. Mobile mass and score and TV rankings stay hidden during play;
final scores and rewards appear after the match ends.

In the lobby, phones choose a name and one of 25 colors, then toggle Ready.
The host sees the ready count and starts each match manually. Final results
include each player's VND reward and a random Tết wish. Edit
[`data/wishes.txt`](data/wishes.txt), one wish per line, to change the wishes
used by the next match. The server reads this file at match end, so changing it
does not require rebuilding `web/out/`. If the file is missing or empty, the
server uses a default wish. Docker Compose exposes the same file through its
`./data` mount.

## Local development (two terminals)

Install Python 3.11+, Node.js 20.9+, and pnpm. Run each block from the repository root in a separate terminal.

**Terminal 1 — API and WebSocket on port 8000**

```sh
cd server
python3 -m venv .venv
. .venv/bin/activate
python -m pip install -e .
uvicorn src.main:app --reload --host 0.0.0.0 --port 8000
```

**Terminal 2 — Next.js on port 3000**

```sh
cd web
pnpm install --frozen-lockfile
NEXT_PUBLIC_WS_URL=ws://localhost:8000/ws pnpm dev
```

Open `http://localhost:3000/`. The explicit WebSocket URL connects the development client to FastAPI on port 8000.

The Host panel at `/host/` asks for a PIN once and keeps a signed, HttpOnly cookie for 30 days. Set `HOST_PIN` before starting the Python server to choose the PIN. If unset, the server generates a four digit PIN, saves it in `data/.host-auth.json`, and prints it in the startup log. Keep that file across restarts to preserve both the PIN and existing host sessions. The Host page's **Lock** button clears its cookie and ends its control session. Player and TV views need no PIN.

The Host panel's **Settings / Rates** button opens the prize budget, personal pickup weights, personal item interval and on-arena cap, Event Box interval and on-arena cap, and the outcome weights for four NPCs plus Airdrop. Personal items default to one spawn attempt every nine seconds and at most six active items, counted separately from Event Boxes; zero interval or zero cap disables personal spawns. Event Boxes have their own interval and cap. Setting Airdrop's weight to zero disables it; it has no separate timer. An Airdrop outcome announces the least-crowded zone for 20 seconds before the food shower. **Save** applies rates immediately and uses the saved budget for the next match; **Reset to defaults** saves the original values. Settings are stored in `data/game_settings.json` and survive restarts through the `data/` mount; older files gain the personal item defaults and Airdrop weight, and drop the old Airdrop interval field on startup. An old Airdrop interval of zero migrates to weight zero. The API at `GET` and `PUT /api/host-settings` requires the Host cookie. NPC safety limits can be set up to 16 total and four per player; an Airdrop outcome can still activate when NPC slots are full.

## LAN production without Docker (one port)

Build the static web export, then serve it from FastAPI:

```sh
cd web
pnpm install --frozen-lockfile
pnpm build
cd ../server
python3 -m venv .venv
. .venv/bin/activate
python -m pip install -e .
uvicorn src.main:app --host 0.0.0.0 --port 3000
```

Devices on the same LAN can open `http://<server-ip>:3000/`, with `/tv/` for the TV view and `/host/` for host controls. Match history is saved in `data/arena.db`.
Both host and TV views show a locally generated QR code for the phone join URL. Open either view through the server's LAN IP so phones can scan it.

## Docker production

From the repository root, run:

```sh
docker compose up --build
```

Open `http://localhost:8000/` locally or `http://<server-ip>:8000/` on the same LAN. Compose mounts `./data` at `/app/data`, so SQLite match history survives container restarts.

### Host PIN example

Choose a PIN for Docker Compose (replace `2468` with your own):

```sh
HOST_PIN=2468 docker compose up -d --build
```

Compose passes `HOST_PIN` into the server. Without it, the server reuses the saved PIN or generates one on first start; find a newly generated PIN with `docker compose logs --tail=20 arena`. The server creates and maintains `data/.host-auth.json` automatically. Its contents have this shape (the `secret` shown here is a placeholder, not a value to copy):

```json
{
  "pin": "2468",
  "secret": "<server-generated 64-character hex value>"
}
```

`pin` is the saved fallback PIN, while the environment variable `HOST_PIN` overrides it for the running server. A `HOST_PIN` key inside an older JSON file is kept for compatibility; when both `pin` and `HOST_PIN` are present, `pin` is used. The `secret` signs the login cookie and is generated randomly once. Keep this file private and backed up; changing or deleting its secret signs out existing Host browsers. You do not need to enter the secret in the Host page.
