"""FastAPI entry point for the authoritative game and LAN static hosting."""

import asyncio
import json
import logging
from contextlib import asynccontextmanager, suppress
from datetime import datetime, timezone
from pathlib import Path
from uuid import uuid4

from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from pydantic import TypeAdapter, ValidationError

from .config import BUDGET_VND, MAP_H, MAP_W, MATCH_DURATION_SEC, TICK_RATE
from .game.world import GameWorld
from .network.connection_manager import ConnectionManager
from .protocol import (
    ClientMessage,
    EjectMessage,
    HostEndMessage,
    HostStartMessage,
    InputMessage,
    JoinMessage,
    SplitMessage,
    UseItemMessage,
)
from .storage.history_db import HistoryDB

world = GameWorld()
connections = ConnectionManager()
client_message_adapter = TypeAdapter(ClientMessage)
total_budget = BUDGET_VND
history_db = HistoryDB()
match_started_at: datetime | None = None
pending_history_saves: set[asyncio.Task[None]] = set()
logger = logging.getLogger(__name__)


def _results() -> dict:
    """Allocate the configured budget across final scores exactly once."""
    players = sorted(world.players.values(), key=lambda player: (-player.score, player.session_id))
    if not players:
        return {"type": "results", "standings": [], "totalBudget": total_budget}
    weights = [max(player.score, 0) for player in players]
    weight_total = sum(weights)
    if weight_total == 0:
        weights = [1] * len(players)
        weight_total = len(players)
    exact = [total_budget * weight / weight_total for weight in weights]
    gifts = [int(amount) for amount in exact]
    remainder = total_budget - sum(gifts)
    for index in sorted(range(len(players)), key=lambda i: (-(exact[i] - gifts[i]), i))[:remainder]:
        gifts[index] += 1
    return {
        "type": "results",
        "standings": [
            {"sessionId": player.session_id, "name": player.name, "score": player.score, "giftVnd": gift}
            for player, gift in zip(players, gifts)
        ],
        "totalBudget": total_budget,
    }


def _save_ended_match() -> None:
    """Capture one final state and save it outside the game loop."""
    global match_started_at
    if match_started_at is None or world.phase != "ended":
        return
    started_at = match_started_at
    match_started_at = None
    ended_at = datetime.now(timezone.utc)
    duration_sec = round(world.elapsed_ms / 1000)
    budget_vnd = total_budget
    players = sorted(world.players.values(), key=lambda player: (-player.score, player.session_id))
    results = [
        {
            "player_name": player.name,
            "final_score": player.score,
            "max_mass": player.max_mass,
            "rank": rank,
        }
        for rank, player in enumerate(players, start=1)
    ]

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
        if exc := completed.exception():
            logger.error("Could not save match history", exc_info=(type(exc), exc, exc.__traceback__))

    task.add_done_callback(complete)


async def _game_loop() -> None:
    interval = 1 / TICK_RATE
    loop = asyncio.get_running_loop()
    next_tick = loop.time()
    while True:
        await asyncio.sleep(max(0, next_tick - loop.time()))
        previous_phase = world.phase
        for session_id, player in world.players.items():
            player.is_connected = session_id in connections.players
        world.tick(interval)
        ended_in_tick = previous_phase == "playing" and world.phase == "ended"
        if ended_in_tick:
            _save_ended_match()
        await connections.broadcast(world.to_snapshot())
        if ended_in_tick:
            await connections.broadcast(_results())
        next_tick = max(next_tick + interval, loop.time())


@asynccontextmanager
async def lifespan(_app: FastAPI):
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
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)
app.state.world = world
app.state.connections = connections


@app.get("/api/history")
def get_history() -> list[dict]:
    return history_db.get_recent_matches()


@app.get("/api/health")
def get_health() -> dict[str, str]:
    return {"status": "ok", "phase": world.phase}


@app.websocket("/ws")
async def websocket_endpoint(websocket: WebSocket) -> None:
    global match_started_at, total_budget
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
                session_id = message.session_id or uuid4().hex
                await connections.connect(websocket, message.role, session_id)
                joined = True
                if message.role == "player":
                    world.add_player(session_id, message.name)
                await connections.send(
                    websocket,
                    {"type": "joined", "sessionId": session_id, "role": message.role, "mapW": MAP_W, "mapH": MAP_H},
                )
                await connections.send(websocket, world.to_snapshot())
                continue

            if registration is None:
                await websocket.send_json({"type": "error", "code": "join_required", "message": "Join first"})
                continue
            role, session_id = registration
            if isinstance(message, InputMessage) and role == "player":
                player = world.players[session_id]
                player.input_x, player.input_y = message.x, message.y
            elif isinstance(message, SplitMessage) and role == "player":
                world.split(session_id)
            elif isinstance(message, EjectMessage) and role == "player":
                world.eject(session_id)
            elif isinstance(message, UseItemMessage) and role == "player":
                if not world.use_item(session_id):
                    await connections.send(websocket, {"type": "error", "code": "item_unavailable", "message": "No usable item is ready"})
            elif isinstance(message, HostStartMessage) and role == "host":
                if world.phase == "playing":
                    await connections.send(websocket, {"type": "error", "code": "already_playing", "message": "Match is already playing"})
                    continue
                total_budget = message.budget if message.budget is not None else BUDGET_VND
                world.start_match(message.duration_sec or MATCH_DURATION_SEC)
                match_started_at = datetime.now(timezone.utc)
                await connections.broadcast(world.to_snapshot())
            elif isinstance(message, HostEndMessage) and role == "host":
                if world.phase != "playing":
                    await connections.send(websocket, {"type": "error", "code": "not_playing", "message": "No active match"})
                    continue
                world.end_match()
                _save_ended_match()
                await connections.broadcast(world.to_snapshot())
                await connections.broadcast(_results())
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
