# Tết Arena

`khoai-tet-arena-2027` is a root-level monorepo for a LAN party game. This is
the initial scaffold: the web routes are placeholders, and gameplay is not yet
implemented.

- `server/` — Python 3.11+ FastAPI application
- `web/` — Next.js App Router, TypeScript, and Tailwind CSS
- `data/` — local runtime data
- `docs/` — project specification

## Local development (two terminals)

Install Python 3.11+, Node.js 20.9+, and pnpm. From the repository root:

**Terminal 1 — API**

```sh
cd server
python3 -m venv .venv
. .venv/bin/activate
python -m pip install -e .
uvicorn src.main:app --reload --port 8000
```

**Terminal 2 — web**

```sh
cd web
pnpm install
pnpm dev
```

Open `http://localhost:3000/`. In this mode, the API runs separately on port
8000 and the web app runs on port 3000.

## LAN production (one port)

Build the static web export, then serve it from FastAPI:

```sh
cd web
pnpm install
pnpm build
cd ../server
# Create and install the Python environment as shown above if needed.
. .venv/bin/activate
uvicorn src.main:app --host 0.0.0.0 --port 3000
```

Devices on the same LAN can open `http://<server-ip>:3000/`. FastAPI mounts
`web/out/` when that build exists. The placeholder routes are `/`, `/tv/`, and
`/host/`.
