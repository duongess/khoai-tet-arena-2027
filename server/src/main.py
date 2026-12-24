"""FastAPI entry point for the authoritative game and LAN static hosting."""

import asyncio
import json
from contextlib import asynccontextmanager, suppress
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
)

world = GameWorld()
connections = ConnectionManager()
client_message_adapter = TypeAdapter(ClientMessage)
total_budget = BUDGET_VND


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


app = FastAPI(title="Tết Arena", lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)
app.state.world = world
app.state.connections = connections


@app.websocket("/ws")
async def websocket_endpoint(websocket: WebSocket) -> None:
    global total_budget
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
            elif isinstance(message, HostStartMessage) and role == "host":
                if world.phase == "playing":
                    await connections.send(websocket, {"type": "error", "code": "already_playing", "message": "Match is already playing"})
                    continue
                total_budget = message.budget if message.budget is not None else BUDGET_VND
                world.start_match(message.duration_sec or MATCH_DURATION_SEC)
                await connections.broadcast(world.to_snapshot())
            elif isinstance(message, HostEndMessage) and role == "host":
                if world.phase != "playing":
                    await connections.send(websocket, {"type": "error", "code": "not_playing", "message": "No active match"})
                    continue
                world.end_match()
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
