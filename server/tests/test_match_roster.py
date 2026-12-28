"""Only players present in a match's lobby may join it during play."""

import asyncio
import json
import unittest
from unittest.mock import patch

from fastapi import WebSocketDisconnect

from server.src import main
from server.src.config import PLAYER_COLORS
from server.src.game.world import GameWorld
from server.src.network.connection_manager import ConnectionManager


class FakeSocket:
    def __init__(self) -> None:
        self.cookies = {}
        self.incoming: asyncio.Queue[dict | None] = asyncio.Queue()
        self.outgoing: asyncio.Queue[dict] = asyncio.Queue()
        self.sent: list[dict] = []

    async def accept(self) -> None:
        pass

    async def receive_text(self) -> str:
        message = await self.incoming.get()
        if message is None:
            raise WebSocketDisconnect()
        return json.dumps(message)

    async def send_json(self, message: dict) -> None:
        self.sent.append(message)
        self.outgoing.put_nowait(message)

    async def close(self, code: int = 1000) -> None:
        self.incoming.put_nowait(None)

    def send(self, message: dict | None) -> None:
        self.incoming.put_nowait(message)

    async def next_message(self, message_type: str, phase: str | None = None) -> dict:
        while True:
            message = await asyncio.wait_for(self.outgoing.get(), timeout=1)
            if message["type"] == message_type and (phase is None or message.get("phase") == phase):
                return message


class CountdownWorldTest(unittest.TestCase):
    def test_display_names_are_unique_and_reconnects_keep_them(self) -> None:
        world = GameWorld()
        first = world.add_player("one", "  Mai ")
        second = world.add_player("two", "mai")
        third = world.add_player("three", "MAI")
        self.assertEqual([first.name, second.name, third.name], ["Mai", "mai (2)", "MAI (3)"])
        self.assertIs(world.add_player("two", "Someone else"), second)
        self.assertEqual(second.name, "mai (2)")
        self.assertEqual(world.unique_display_name("three", "  mAi  "), "mAi (3)")

        long_name = "A" * 32
        self.assertEqual(world.add_player("four", long_name).name, long_name)
        self.assertEqual(world.add_player("five", long_name.lower()).name, "a" * 28 + " (2)")
        self.assertEqual(len(world.players["five"].name), 32)

    def test_prematch_clock_freezes_gameplay_and_preserves_match_duration(self) -> None:
        world = GameWorld()
        player = world.add_player("mai", "Mai")
        world.start_match(duration_sec=60, countdown_sec=10)
        player.input_x = 1
        position = (player.cells[0].x, player.cells[0].y)
        food_ids = [food.id for food in world.foods]
        self.assertEqual(world.roster_player_ids, {"mai"})
        self.assertEqual((world.phase, world.to_snapshot()["countdownLeft"]), ("countdown", 10))

        for _ in range(299):
            world.tick(1 / 30)
        self.assertEqual(world.phase, "countdown")
        self.assertEqual(world.time_left, 60)
        self.assertEqual(world.elapsed_ms, 0)
        self.assertEqual((player.cells[0].x, player.cells[0].y), position)
        self.assertEqual([food.id for food in world.foods], food_ids)
        self.assertFalse(world.use_item("mai", "mushroom"))

        world.tick(1 / 30)
        self.assertEqual((world.phase, world.countdown_left, world.time_left), ("playing", 0, 60))
        world.tick(1 / 30)
        self.assertLess(world.time_left, 60)


class MatchRosterSocketTest(unittest.IsolatedAsyncioTestCase):
    async def test_lobby_rename_resolves_collision_and_match_reconnect_keeps_name(self) -> None:
        world = GameWorld()
        manager = ConnectionManager()
        first = FakeSocket()
        second = FakeSocket()
        first.send({"type": "join", "role": "player", "sessionId": "one", "name": "Mai"})
        second.send({"type": "join", "role": "player", "sessionId": "two", "name": "Mai"})
        with patch.object(main, "world", world), patch.object(main, "connections", manager):
            first_task = asyncio.create_task(main.websocket_endpoint(first))
            second_task = asyncio.create_task(main.websocket_endpoint(second))
            try:
                await first.next_message("joined")
                await second.next_message("joined")
                self.assertEqual(world.players["two"].name, "Mai (2)")
                second.send({"type": "ready", "name": "mAi", "color": PLAYER_COLORS[0], "ready": True})
                for _ in range(100):
                    if world.players["two"].ready:
                        break
                    await asyncio.sleep(0.001)
                self.assertEqual(world.players["two"].name, "mAi (2)")
                world.start_match(countdown_sec=10)
                second.send(None)
                await second_task
                reconnect = FakeSocket()
                reconnect.send({"type": "join", "role": "player", "sessionId": "two", "name": "Other"})
                reconnect_task = asyncio.create_task(main.websocket_endpoint(reconnect))
                try:
                    await reconnect.next_message("joined")
                    self.assertEqual(world.players["two"].name, "mAi (2)")
                    self.assertEqual(world.roster_player_ids, {"one", "two"})
                finally:
                    reconnect.send(None)
                    await reconnect_task
            finally:
                first.send(None)
                await first_task
                if not second_task.done():
                    second.send(None)
                    await second_task

    async def test_lobby_player_reconnects_and_controls_same_cell_during_play(self) -> None:
        world = GameWorld()
        manager = ConnectionManager()
        lobby_socket = FakeSocket()
        lobby_socket.send({"type": "join", "role": "player", "sessionId": "mai", "name": "Mai"})
        with patch.object(main, "world", world), patch.object(main, "connections", manager):
            lobby_task = asyncio.create_task(main.websocket_endpoint(lobby_socket))
            await lobby_socket.next_message("joined")
            world.start_match(countdown_sec=10)
            cell_id = world.players["mai"].cells[0].id
            self.assertEqual(world.roster_player_ids, {"mai"})
            self.assertEqual(world.phase, "countdown")
            lobby_socket.send(None)
            await lobby_task

            reconnect_socket = FakeSocket()
            reconnect_socket.send({"type": "join", "role": "player", "sessionId": "mai"})
            reconnect_task = asyncio.create_task(main.websocket_endpoint(reconnect_socket))
            try:
                self.assertEqual((await reconnect_socket.next_message("joined"))["sessionId"], "mai")
                self.assertEqual((await reconnect_socket.next_message("state"))["phase"], "countdown")
                self.assertEqual(world.players["mai"].cells[0].id, cell_id)
                reconnect_socket.send({"type": "input", "x": 0.5, "y": 0})
                await asyncio.sleep(0.01)
                self.assertEqual(world.players["mai"].input_x, 0)
                world.tick(10)
                self.assertEqual(world.phase, "playing")
                reconnect_socket.send({"type": "input", "x": 0.5, "y": 0})
                for _ in range(100):
                    if world.players["mai"].input_x == 0.5:
                        break
                    await asyncio.sleep(0.001)
                self.assertEqual(world.players["mai"].input_x, 0.5)
            finally:
                reconnect_socket.send(None)
                await reconnect_task

    async def test_brand_new_player_is_held_out_without_a_cell(self) -> None:
        world = GameWorld()
        world.add_player("mai", "Mai")
        world.start_match(countdown_sec=10)
        manager = ConnectionManager()
        late_socket = FakeSocket()
        late_socket.send({"type": "join", "role": "player", "name": "Late"})
        with patch.object(main, "world", world), patch.object(main, "connections", manager):
            task = asyncio.create_task(main.websocket_endpoint(late_socket))
            try:
                self.assertEqual((await late_socket.next_message("error"))["code"], "match_in_progress")
                self.assertEqual(world.phase, "countdown")
                self.assertEqual(set(world.players), {"mai"})
                self.assertFalse(manager.players)
                self.assertEqual(manager.waiting_players[late_socket][1], "Late")
                await manager.broadcast(world.to_snapshot())
                self.assertFalse(any(message["type"] in {"joined", "state"} for message in late_socket.sent))
                world.tick(10)
                await manager.broadcast(world.to_snapshot())
                self.assertFalse(any(message["type"] in {"joined", "state"} for message in late_socket.sent))
            finally:
                late_socket.send(None)
                await task

    async def test_previous_match_absentee_waits_until_next_lobby(self) -> None:
        world = GameWorld()
        old_player = world.add_player("old", "Old")
        first_match_id = world.match_id
        world.start_match()
        self.assertIn("old", world.roster_player_ids)
        world.end_match()
        old_player.is_connected = False
        world.reset_to_lobby()
        self.assertNotEqual(world.match_id, first_match_id)
        self.assertFalse(world.roster_player_ids)
        world.add_player("current", "Current")
        world.start_match()
        self.assertEqual(world.roster_player_ids, {"current"})

        manager = ConnectionManager()
        old_socket = FakeSocket()
        old_socket.send({"type": "join", "role": "player", "sessionId": "old", "name": "Old"})
        with (patch.object(main, "world", world), patch.object(main, "connections", manager),
              patch.object(main.host_auth, "valid", return_value=True), patch.object(main, "last_results", None)):
            old_task = asyncio.create_task(main.websocket_endpoint(old_socket))
            try:
                self.assertEqual((await old_socket.next_message("error"))["code"], "match_in_progress")
                self.assertNotIn("old", world.players)
                world.end_match()
                host_socket = FakeSocket()
                host_socket.send({"type": "join", "role": "host"})
                host_socket.send({"type": "host:reset"})
                host_socket.send(None)
                await main.websocket_endpoint(host_socket)
                self.assertEqual((await old_socket.next_message("joined"))["sessionId"], "old")
                self.assertEqual((await old_socket.next_message("state"))["phase"], "lobby")
                self.assertEqual(world.phase, "lobby")
                self.assertIn("old", world.players)
                self.assertFalse(world.roster_player_ids)
            finally:
                old_socket.send(None)
                await old_task


if __name__ == "__main__":
    unittest.main()
