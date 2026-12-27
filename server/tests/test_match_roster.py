"""Only players present in a match's lobby may join it during play."""

import asyncio
import json
import unittest
from unittest.mock import patch

from fastapi import WebSocketDisconnect

from server.src import main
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


class MatchRosterSocketTest(unittest.IsolatedAsyncioTestCase):
    async def test_lobby_player_reconnects_and_controls_same_cell_during_play(self) -> None:
        world = GameWorld()
        manager = ConnectionManager()
        lobby_socket = FakeSocket()
        lobby_socket.send({"type": "join", "role": "player", "sessionId": "mai", "name": "Mai"})
        with patch.object(main, "world", world), patch.object(main, "connections", manager):
            lobby_task = asyncio.create_task(main.websocket_endpoint(lobby_socket))
            await lobby_socket.next_message("joined")
            world.start_match()
            cell_id = world.players["mai"].cells[0].id
            self.assertEqual(world.roster_player_ids, {"mai"})
            lobby_socket.send(None)
            await lobby_task

            reconnect_socket = FakeSocket()
            reconnect_socket.send({"type": "join", "role": "player", "sessionId": "mai"})
            reconnect_task = asyncio.create_task(main.websocket_endpoint(reconnect_socket))
            try:
                self.assertEqual((await reconnect_socket.next_message("joined"))["sessionId"], "mai")
                self.assertEqual((await reconnect_socket.next_message("state"))["phase"], "playing")
                self.assertEqual(world.players["mai"].cells[0].id, cell_id)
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
        world.start_match()
        manager = ConnectionManager()
        late_socket = FakeSocket()
        late_socket.send({"type": "join", "role": "player", "name": "Late"})
        with patch.object(main, "world", world), patch.object(main, "connections", manager):
            task = asyncio.create_task(main.websocket_endpoint(late_socket))
            try:
                self.assertEqual((await late_socket.next_message("error"))["code"], "match_in_progress")
                self.assertEqual(set(world.players), {"mai"})
                self.assertFalse(manager.players)
                self.assertEqual(manager.waiting_players[late_socket][1], "Late")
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
