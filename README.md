# Tết Arena

`khoai-tet-arena-2027` is a LAN multiplayer arena game with a FastAPI server,
a statically exported Next.js client, and SQLite match history in `data/`.

Phones use a joystick and one item button. Cells split automatically at a
configurable mass threshold; personal power-ups are collected into one slot
and activated manually, while Event Boxes activate on contact. The five items
are Mushroom, Magnet, UNO Reverse, UNO Skip, and Totem of Undying. The five
events are Ghost, Koopa Shell, Pac-Man, Chain Chomp, and UFO Airdrop. Timed
effects can overlap. Final lucky-money rewards use each player's protected
score and 1,000 VND rounding. See [the implemented specification](docs/SPEC.md)
and [the current GDD](docs/Tet_Arena_GDD_v0.2.docx) for rules and balancing
parameters.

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

## Docker production

From the repository root, run:

```sh
docker compose up --build
```

Open `http://localhost:8000/` locally or `http://<server-ip>:8000/` on the same LAN. Compose mounts `./data` at `/app/data`, so SQLite match history survives container restarts.
