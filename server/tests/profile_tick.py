"""Reproducible 96-cell tick benchmark with four simulated WebSocket receivers.

Run from the repository root with PYTHONPATH=. server/.venv/bin/python server/tests/profile_tick.py.
Set ARENA_CPROFILE=1 to print cumulative Python hotspots.
"""

import asyncio
import cProfile
import io
import json
import os
import pstats
import random
import statistics
import time

from server.src.game.entities.cell import Cell
from server.src.game.world import GameWorld
from server.src.network.connection_manager import ConnectionManager


class Socket:
    async def send_text(self, payload):
        len(payload)

    async def send_json(self, message):
        json.dumps(message, separators=(",", ":"), ensure_ascii=False)


def build_world():
    random.seed(2027)
    world = GameWorld()
    for index in range(12):
        player = world.add_player(f"stress:{index}")
        player.is_connected = True
    world.start_match(duration_sec=600)
    for index, player in enumerate(world.players.values()):
        cx = 300 + index % 4 * 850
        cy = 300 + index // 4 * 800
        player.cells.clear()
        for offset in range(8):
            player.cells.append(Cell(world._next_id(), cx + offset % 4 * 125,
                                     cy + offset // 4 * 125, 200,
                                     owner_id=player.session_id, merge_at=1_000_000))
    return world


async def main():
    world = build_world()
    manager = ConnectionManager()
    for index in range(4):
        await manager.connect(Socket(), "tv", f"tv:{index}")
    step, broadcast = [], []
    profiler = cProfile.Profile() if os.getenv("ARENA_CPROFILE") else None
    if profiler:
        profiler.enable()
    for _ in range(90):
        start = time.perf_counter()
        world.tick(1 / 30)
        after_step = time.perf_counter()
        await manager.broadcast(world.to_snapshot())
        after_broadcast = time.perf_counter()
        step.append((after_step - start) * 1000)
        broadcast.append((after_broadcast - after_step) * 1000)
    if profiler:
        profiler.disable()
    print("cells", sum(len(p.cells) for p in world.players.values()), "food", len(world.foods), "npcs", len(world.npcs))
    for name, samples in (("step", step), ("broadcast", broadcast)):
        print(name, "p50", round(statistics.median(samples), 2), "p95", round(sorted(samples)[int(len(samples)*0.95)], 2), "max", round(max(samples), 2), "mean", round(statistics.mean(samples), 2))
    if profiler:
        stream = io.StringIO()
        pstats.Stats(profiler, stream=stream).sort_stats("cumtime").print_stats(20)
        print(stream.getvalue())


asyncio.run(main())
