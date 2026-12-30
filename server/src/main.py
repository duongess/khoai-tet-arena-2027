"""FastAPI entry point for the authoritative game and LAN static hosting."""

import asyncio
import json
import logging
import random
from urllib.parse import urlsplit
from contextlib import asynccontextmanager, suppress
from datetime import datetime, timezone
from pathlib import Path
from uuid import uuid4

from fastapi import FastAPI, HTTPException, Request, Response, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, TypeAdapter, ValidationError

from .config import GameSettings, HOST_PIN, MAP_H, MAP_W, MATCH_DURATION_SEC, TICK_RATE, load_game_settings, save_game_settings
from .game.player import Player
from .game.world import GameWorld, PREMATCH_COUNTDOWN_SEC
from .host_auth import HOST_COOKIE_MAX_AGE, HOST_COOKIE_NAME, HostAuth
from .network.connection_manager import ConnectionManager
from .protocol import (
    ClientMessage,
    HostEndMessage,
    HostConfigMessage,
    HostResetMessage,
    HostStartMessage,
    InputMessage,
    JoinMessage,
    ReadyMessage,
    UseItemMessage,
    RecallNpcMessage,
)
from .storage.history_db import HistoryDB
from .storage.rewards import split_rewards

SETTINGS_PATH = Path(__file__).resolve().parents[2] / "data" / "game_settings.json"
game_settings = load_game_settings(SETTINGS_PATH)
settings_lock = asyncio.Lock()
world = GameWorld(game_settings)
connections = ConnectionManager()
client_message_adapter = TypeAdapter(ClientMessage)
total_budget = game_settings.budget_vnd
configured_duration_sec = MATCH_DURATION_SEC
history_db = HistoryDB()
match_started_at: datetime | None = None
pending_history_saves: set[asyncio.Task[None]] = set()
logger = logging.getLogger(__name__)
SLOW_TICK_MS = 20.0
WISHES_PATH = Path(__file__).resolve().parents[2] / "data" / "wishes.txt"
DEFAULT_WISH = "Chúc bạn năm Đinh Mùi 2027 an khang, may mắn và nhiều niềm vui!"
last_results: dict | None = None
host_auth = HostAuth(HOST_PIN, Path(__file__).resolve().parents[2] / "data" / ".host-auth.json")
SHARE_URL_PATH = Path(__file__).resolve().parents[2] / "data" / "share_url.txt"


def _load_share_url() -> str:
    try:
        return SHARE_URL_PATH.read_text(encoding="utf-8").strip()
    except FileNotFoundError:
        return ""


share_url = _load_share_url()
share_url_lock = asyncio.Lock()


def _state_snapshot() -> dict:
    return {**world.to_snapshot(), "shareUrl": share_url}


class HostPinRequest(BaseModel):
    pin: str


class ShareUrlRequest(BaseModel):
    url: str


def _validated_share_url(value: str) -> str:
    url = value.strip()
    if not url or len(url) > 2048 or any(char.isspace() for char in url):
        raise HTTPException(status_code=422, detail="Enter a valid HTTP or HTTPS URL under 2049 characters")
    try:
        parsed = urlsplit(url)
        valid = parsed.scheme in ("http", "https") and bool(parsed.hostname)
        _ = parsed.port
    except ValueError:
        valid = False
    if not valid:
        raise HTTPException(status_code=422, detail="Enter a valid HTTP or HTTPS URL")
    return url


def _save_share_url(url: str) -> None:
    SHARE_URL_PATH.parent.mkdir(parents=True, exist_ok=True)
    temporary = SHARE_URL_PATH.with_name(f"{SHARE_URL_PATH.name}.{uuid4().hex}.tmp")
    try:
        temporary.write_text(url + "\n", encoding="utf-8")
        temporary.replace(SHARE_URL_PATH)
    finally:
        temporary.unlink(missing_ok=True)


def _load_wishes() -> list[str]:
    """Read editable wishes for each ending; use a safe fallback if unavailable."""
    try:
        wishes = [line.strip() for line in WISHES_PATH.read_text(encoding="utf-8").splitlines()
                  if line.strip()]
    except (OSError, UnicodeError):
        wishes = []
    return wishes or [DEFAULT_WISH]


def _results(players: list[Player] | None = None, budget_vnd: int | None = None) -> dict:
    """Build live standings from final scores and the match budget."""
    ranked_players = players if players is not None else sorted(
        world.players.values(), key=lambda player: (-player.score, player.session_id),
    )
    humans = [player for player in ranked_players if not player.is_bot]
    bots = [player for player in ranked_players if player.is_bot]
    budget = total_budget if budget_vnd is None else budget_vnd
    if not ranked_players:
        return {"type": "results", "standings": [], "totalBudget": budget}
    gifts = split_rewards([player.score for player in humans], budget)
    wishes = _load_wishes()
    return {
        "type": "results",
        "standings": [
            {"sessionId": player.session_id, "name": player.name, "score": player.score,
             "giftVnd": gift, "rewardVnd": gift, "wish": random.choice(wishes), "isBot": False}
            for player, gift in zip(humans, gifts)
        ] + [
            {"sessionId": bot.session_id, "name": bot.name, "score": bot.score,
             "giftVnd": 0, "rewardVnd": 0, "wish": random.choice(wishes), "isBot": True}
            for bot in bots
        ],
        "totalBudget": budget,
    }


def _save_ended_match() -> dict | None:
    """Capture one final state for both the live message and SQLite save."""
    global match_started_at, last_results
    if match_started_at is None or world.phase != "ended":
        return None
    started_at = match_started_at
    match_started_at = None
    ended_at = datetime.now(timezone.utc)
    duration_sec = round(world.elapsed_ms / 1000)
    budget_vnd = total_budget
    players = sorted((player for player in world.players.values() if not player.is_bot),
                     key=lambda player: (-player.score, player.session_id))
    results = [
        {
            "player_name": player.name,
            "final_score": player.score,
            "max_mass": player.max_mass,
            "rank": rank,
        }
        for rank, player in enumerate(players, start=1)
    ]
    live_results = _results(sorted(world.players.values(),
                                   key=lambda player: (-player.score, player.session_id)), budget_vnd)
    last_results = live_results

    async def persist() -> None:
        await asyncio.to_thread(
            history_db.save_match,
            started_at=started_at,
            ended_at=ended_at,
            duration_sec=duration_sec,
            budget_vnd=budget_vnd,
            results=results,
        )

    task = asyncio.create_task(persist())
    pending_history_saves.add(task)

    def complete(completed: asyncio.Task[None]) -> None:
        pending_history_saves.discard(completed)
        if completed.cancelled():
            return
        if exc := completed.exception():
            logger.error("Could not save match history", exc_info=(type(exc), exc, exc.__traceback__))

    task.add_done_callback(complete)
    return live_results


def _next_tick_deadline(previous: float, now: float, interval: float) -> float:
    """Advance on the fixed clock grid, skipping slots missed by slow work."""
    deadline = previous + interval
    if deadline < now:
        deadline += (int((now - deadline) / interval) + 1) * interval
    return deadline


async def _game_loop() -> None:
    global match_started_at
    interval = 1 / TICK_RATE
    loop = asyncio.get_running_loop()
    next_tick = loop.time()
    skipped_ticks_total = 0
    while True:
        await asyncio.sleep(max(0, next_tick - loop.time()))
        tick_started = loop.time()
        previous_phase = world.phase
        for session_id, player in world.players.items():
            if not player.is_bot:
                player.is_connected = session_id in connections.players
        world.tick(interval)
        if previous_phase == "countdown" and world.phase == "playing":
            match_started_at = datetime.now(timezone.utc)
        ended_in_tick = previous_phase == "playing" and world.phase == "ended"
        live_results = _save_ended_match() if ended_in_tick else None
        step_ended = loop.time()
        await connections.broadcast(_state_snapshot())
        if live_results is not None:
            await connections.broadcast(live_results)
        broadcast_ended = loop.time()
        next_deadline = _next_tick_deadline(next_tick, broadcast_ended, interval)
        skipped_ticks = max(0, round((next_deadline - next_tick) / interval) - 1)
        skipped_ticks_total += skipped_ticks
        step_ms = (step_ended - tick_started) * 1000
        broadcast_ms = (broadcast_ended - step_ended) * 1000
        if step_ms + broadcast_ms > SLOW_TICK_MS:
            logger.warning(
                "slow tick step_ms=%.2f broadcast_ms=%.2f total_ms=%.2f "
                "cells=%d food=%d npcs=%d skipped_ticks=%d skipped_ticks_total=%d",
                step_ms, broadcast_ms, step_ms + broadcast_ms,
                sum(len(player.cells) for player in world.players.values()),
                len(world.foods), len(world.npcs), skipped_ticks, skipped_ticks_total,
            )
        next_tick = next_deadline


@asynccontextmanager
async def lifespan(_app: FastAPI):
    save_game_settings(SETTINGS_PATH, game_settings)
    host_auth.ensure_ready()
    if HOST_PIN is None:
        logger.warning("Host control PIN: %s (set HOST_PIN to override)", host_auth.pin)
    task = asyncio.create_task(_game_loop())
    try:
        yield
    finally:
        task.cancel()
        with suppress(asyncio.CancelledError):
            await task
        if pending_history_saves:
            await asyncio.gather(*pending_history_saves, return_exceptions=True)


app = FastAPI(title="Tết Arena", lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=[],
    allow_origin_regex=r"https?://.*",
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)
app.state.world = world
app.state.connections = connections


@app.post("/api/host/auth")
def authenticate_host(payload: HostPinRequest, response: Response) -> dict[str, bool]:
    if not host_auth.verify_pin(payload.pin):
        raise HTTPException(status_code=401, detail="Incorrect host PIN")
    response.set_cookie(
        HOST_COOKIE_NAME, host_auth.issue_token(), max_age=HOST_COOKIE_MAX_AGE,
        httponly=True, samesite="lax", secure=False, path="/",
    )
    return {"authenticated": True}


@app.get("/api/host/session")
def get_host_session(request: Request) -> dict[str, bool]:
    if not host_auth.valid(request.cookies.get(HOST_COOKIE_NAME)):
        raise HTTPException(status_code=401, detail="Host PIN required")
    return {"authenticated": True}


@app.post("/api/host/logout")
def logout_host(request: Request, response: Response) -> dict[str, bool]:
    host_auth.revoke(request.cookies.get(HOST_COOKIE_NAME))
    response.delete_cookie(HOST_COOKIE_NAME, path="/", samesite="lax", secure=False, httponly=True)
    return {"authenticated": False}


@app.get("/api/share-url")
def get_share_url() -> dict[str, str]:
    return {"url": share_url}


@app.put("/api/share-url")
async def put_share_url(payload: ShareUrlRequest, request: Request) -> dict[str, str]:
    global share_url
    if not host_auth.valid(request.cookies.get(HOST_COOKIE_NAME)):
        raise HTTPException(status_code=401, detail="Host PIN required")
    url = _validated_share_url(payload.url)
    async with share_url_lock:
        _save_share_url(url)
        share_url = url
        await connections.broadcast(_state_snapshot())
    return {"url": url}


@app.get("/api/host-settings")
def get_host_settings(request: Request) -> dict:
    if not host_auth.valid(request.cookies.get(HOST_COOKIE_NAME)):
        raise HTTPException(status_code=401, detail="Host PIN required")
    return game_settings.model_dump(by_alias=True)


@app.put("/api/host-settings")
async def put_host_settings(payload: GameSettings, request: Request) -> dict:
    global game_settings, total_budget
    if not host_auth.valid(request.cookies.get(HOST_COOKIE_NAME)):
        raise HTTPException(status_code=401, detail="Host PIN required")
    async with settings_lock:
        save_game_settings(SETTINGS_PATH, payload)
        game_settings = payload
        world.apply_settings(payload)
        if world.phase in ("lobby", "ended"):
            total_budget = payload.budget_vnd
    return payload.model_dump(by_alias=True)


@app.get("/api/history")
def get_history() -> dict:
    return {"totals": history_db.get_player_totals(), "matches": history_db.get_recent_matches()}


@app.get("/api/health")
def get_health() -> dict[str, str]:
    return {"status": "ok", "phase": world.phase}


@app.websocket("/ws")
async def websocket_endpoint(websocket: WebSocket) -> None:
    global match_started_at, total_budget, configured_duration_sec, last_results
    host_cookie = getattr(websocket, "cookies", {}).get(HOST_COOKIE_NAME)
    await websocket.accept()
    joined = False
    try:
        while True:
            raw = await websocket.receive_text()
            if joined and connections.registration(websocket) is None:
                break
            try:
                message = client_message_adapter.validate_python(json.loads(raw))
            except (TypeError, ValueError, ValidationError) as exc:
                error = {"type": "error", "code": "invalid_message", "message": str(exc)}
                if joined:
                    await connections.send(websocket, error)
                else:
                    await websocket.send_json(error)
                continue

            registration = connections.registration(websocket)
            if isinstance(message, JoinMessage):
                if joined:
                    await connections.send(websocket, {"type": "error", "code": "already_joined", "message": "Already joined"})
                    continue
                if message.role == "host" and not host_auth.valid(host_cookie):
                    await websocket.send_json({"type": "error", "code": "unauthorized", "message": "Host PIN required"})
                    continue
                session_id = message.session_id or uuid4().hex
                if message.role == "player" and session_id.startswith("bot:"):
                    await websocket.send_json({"type": "error", "code": "invalid_session", "message": "Reserved player session"})
                    continue
                if message.role == "player" and world.phase in ("countdown", "playing") and session_id not in world.roster_player_ids:
                    await connections.wait_for_next_match(websocket, session_id, message.name)
                    joined = True
                    await connections.send(websocket, {"type": "error", "code": "match_in_progress",
                                                       "message": "Match in progress. Please wait for the next lobby."})
                    continue
                await connections.connect(websocket, message.role, session_id)
                joined = True
                if message.role == "player":
                    world.add_player(session_id, message.name)
                await connections.send(
                    websocket,
                    {"type": "joined", "sessionId": session_id, "role": message.role, "mapW": MAP_W, "mapH": MAP_H},
                )
                await connections.send(websocket, _state_snapshot())
                if world.phase == "ended" and last_results is not None:
                    await connections.send(websocket, last_results)
                continue

            if registration is None:
                await websocket.send_json({"type": "error", "code": "join_required", "message": "Join first"})
                continue
            role, session_id = registration
            if isinstance(message, (HostStartMessage, HostConfigMessage, HostEndMessage, HostResetMessage)):
                if role != "host":
                    await connections.send(websocket, {"type": "error", "code": "forbidden", "message": "Host control required"})
                    continue
                if not host_auth.valid(host_cookie):
                    await connections.send(websocket, {"type": "error", "code": "unauthorized", "message": "Host PIN required"})
                    continue
            if isinstance(message, InputMessage) and role == "player":
                if world.phase == "playing":
                    player = world.players[session_id]
                    player.input_x, player.input_y = message.x, message.y
            elif isinstance(message, ReadyMessage) and role == "player":
                if world.phase != "lobby":
                    await connections.send(websocket, {"type": "error", "code": "not_lobby", "message": "Ready state is available in the lobby"})
                    continue
                player = world.players[session_id]
                player.name = world.unique_display_name(session_id, message.name)
                player.color, player.ready = message.color, message.ready
                await connections.broadcast(_state_snapshot())
            elif isinstance(message, UseItemMessage) and role == "player":
                if not world.use_item(session_id, message.item_type):
                    await connections.send(websocket, {"type": "error", "code": "item_unavailable", "message": "No usable item is ready"})
            elif isinstance(message, RecallNpcMessage) and role == "player":
                if not world.recall_npc(session_id, message.npc_id):
                    await connections.send(websocket, {"type": "error", "code": "npc_unavailable", "message": "No active owned Chomper to recall"})
            elif isinstance(message, HostStartMessage) and role == "host":
                if world.phase in ("countdown", "playing"):
                    await connections.send(websocket, {"type": "error", "code": "already_playing", "message": "Match is already playing"})
                    continue
                total_budget = message.budget if message.budget is not None else total_budget
                configured_duration_sec = message.duration_sec if message.duration_sec is not None else configured_duration_sec
                world.start_match(configured_duration_sec, PREMATCH_COUNTDOWN_SEC)
                last_results = None
                match_started_at = datetime.now(timezone.utc)
                await connections.broadcast(_state_snapshot())
            elif isinstance(message, HostConfigMessage) and role == "host":
                if world.phase != "lobby":
                    await connections.send(websocket, {"type": "error", "code": "not_lobby", "message": "Configure bots in the lobby"})
                    continue
                if message.duration_sec is not None:
                    configured_duration_sec = message.duration_sec
                if message.budget is not None:
                    total_budget = message.budget
                if message.bot_count is not None:
                    world.set_bot_count(message.bot_count)
                await connections.broadcast(_state_snapshot())
            elif isinstance(message, HostEndMessage) and role == "host":
                if world.phase != "playing":
                    await connections.send(websocket, {"type": "error", "code": "not_playing", "message": "No active match"})
                    continue
                world.end_match()
                live_results = _save_ended_match()
                await connections.broadcast(_state_snapshot())
                if live_results is not None:
                    await connections.broadcast(live_results)
            elif isinstance(message, HostResetMessage) and role == "host":
                if world.phase != "ended":
                    await connections.send(websocket, {"type": "error", "code": "not_ended", "message": "Finish the current match first"})
                    continue
                world.reset_to_lobby()
                total_budget = game_settings.budget_vnd
                last_results = None
                for waiting_socket, (waiting_session_id, waiting_name) in tuple(connections.waiting_players.items()):
                    if connections.registration(waiting_socket) != ("waiting", waiting_session_id):
                        continue
                    await connections.connect(waiting_socket, "player", waiting_session_id)
                    world.add_player(waiting_session_id, waiting_name)
                    await connections.send(waiting_socket, {"type": "joined", "sessionId": waiting_session_id,
                                                            "role": "player", "mapW": MAP_W, "mapH": MAP_H})
                await connections.broadcast(_state_snapshot())
            else:
                await connections.send(websocket, {"type": "error", "code": "forbidden", "message": "Message is unavailable for this role"})
    except WebSocketDisconnect:
        pass
    finally:
        registration = connections.disconnect(websocket)
        if registration is not None and registration[0] == "player":
            player = world.players.get(registration[1])
            if player is not None:
                player.is_connected = False
                player.input_x = player.input_y = 0.0


# Resolve from this file so the production command works from any directory.
out_dir = Path(__file__).resolve().parents[2] / "web" / "out"
if out_dir.exists():
    app.mount("/", StaticFiles(directory=out_dir, html=True), name="web")
