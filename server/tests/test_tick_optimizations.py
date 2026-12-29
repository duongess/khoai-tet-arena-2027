"""Behavior checks for the high-cell tick optimizations."""

import asyncio
import json
import time
import unittest
from types import SimpleNamespace
from unittest.mock import patch

from server.src import main
from server.src.game.entities.food import Food
from server.src.game.entities.pickup import Pickup
from server.src.game.npcs.chain_chomp import ChainChomp
from server.src.game.world import GameWorld
from server.src.network.connection_manager import ConnectionManager
from server.src.protocol import StateMessage


class TickOptimizationTest(unittest.TestCase):
    def test_food_growth_reaches_a_later_grid_bucket(self) -> None:
        world = GameWorld()
        player = world.add_player("owner")
        world.start_match()
        world._refill_food = lambda: None
        world.pickups.clear()
        player.cells[0].x, player.cells[0].y = 255, 500
        world.foods = [
            Food(world._next_id(), 255, 500, 5000, color="#fff"),
            Food(world._next_id(), 400, 500, 4, color="#fff"),
        ]

        world.tick(1 / 30)

        self.assertEqual(world.foods, [])
        self.assertEqual(player.total_mass, 5104)

    def test_first_eligible_player_still_claims_shared_food(self) -> None:
        world = GameWorld()
        first = world.add_player("first")
        second = world.add_player("second")
        world.start_match()
        world._refill_food = lambda: None
        world.pickups.clear()
        first.cells[0].x = second.cells[0].x = 500
        first.cells[0].y = second.cells[0].y = 500
        world.foods = [Food(world._next_id(), 500, 500, 4, color="#fff")]

        world.tick(1 / 30)

        self.assertEqual((first.total_mass, second.total_mass), (104, 100))

    def test_snapshot_matches_typed_wire_format(self) -> None:
        world = GameWorld()
        player = world.add_player("owner")
        world.start_match()
        player.active_effects["reverse"] = 1000
        world.pickups.append(Pickup(world._next_id(), 500, 500, 36,
                                    kind="powerup", variant="magnet"))
        world.npcs.append(ChainChomp(world._next_id(), 600, 500, 64,
                                     owner_id=player.session_id))

        snapshot = world.to_snapshot()
        typed = StateMessage.model_validate(snapshot).model_dump(mode="json", by_alias=True)

        self.assertEqual(json.dumps(snapshot, sort_keys=True), json.dumps(typed, sort_keys=True))

    def test_moved_food_refreshes_cached_snapshot_without_mutating_prior_state(self) -> None:
        world = GameWorld()
        world.start_match()
        food = world.foods[0]
        before = world.to_snapshot()
        food.x += 10

        after = world.to_snapshot()

        self.assertEqual(after["foods"][0]["x"], round(food.x, 2))
        self.assertEqual(before["foods"][0]["x"], round(food.x - 10, 2))


class SharedBroadcastTest(unittest.IsolatedAsyncioTestCase):
    async def test_slow_tick_warning_contains_phase_timings_and_counts(self) -> None:
        class SlowWorld:
            phase = "playing"
            players = {"owner": SimpleNamespace(is_bot=True, cells=[object(), object()])}
            foods = [object()] * 3
            npcs = [object()] * 2

            def tick(self, _dt: float) -> None:
                time.sleep(0.025)

            def to_snapshot(self) -> dict:
                return {"type": "state"}

        class Manager:
            async def broadcast(self, _message: dict) -> None:
                pass

        warned = asyncio.Event()
        with (patch.object(main, "world", SlowWorld()),
              patch.object(main, "connections", Manager()),
              patch.object(main.logger, "warning", side_effect=lambda *_args: warned.set()) as log):
            task = asyncio.create_task(main._game_loop())
            try:
                await asyncio.wait_for(warned.wait(), timeout=1)
            finally:
                task.cancel()
                with self.assertRaises(asyncio.CancelledError):
                    await task

        format_string, *values = log.call_args_list[0].args
        self.assertIn("step_ms=", format_string)
        self.assertIn("broadcast_ms=", format_string)
        self.assertIn("skipped_ticks=", format_string)
        self.assertGreater(values[0], 20)
        self.assertEqual(values[3:6], [2, 3, 2])

    async def test_broadcast_serializes_once_for_all_active_roles(self) -> None:
        class Socket:
            def __init__(self) -> None:
                self.texts = []

            async def send_text(self, payload: str) -> None:
                self.texts.append(payload)

        manager = ConnectionManager()
        sockets = [Socket() for _ in range(4)]
        for index, socket in enumerate(sockets):
            await manager.connect(socket, "tv" if index else "player", f"session:{index}")
        waiting = Socket()
        await manager.wait_for_next_match(waiting, "late", "Late")
        message = {"type": "state", "players": [{"name": "Tết"}]}

        with patch("server.src.network.connection_manager.json.dumps", wraps=json.dumps) as dumps:
            await manager.broadcast(message)

        self.assertEqual(dumps.call_count, 1)
        self.assertEqual([len(socket.texts) for socket in sockets], [1] * 4)
        self.assertEqual(len({socket.texts[0] for socket in sockets}), 1)
        self.assertEqual(waiting.texts, [])
        self.assertEqual(json.loads(sockets[0].texts[0]), message)
