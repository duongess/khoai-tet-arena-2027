"""Lobby privacy, readiness, and editable final wishes."""

import json
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from fastapi import WebSocketDisconnect
from pydantic import TypeAdapter, ValidationError

from server.src import main
from server.src.config import PLAYER_COLORS
from server.src.game.world import GameWorld
from server.src.network.connection_manager import ConnectionManager
from server.src.protocol import ClientMessage


class LobbyAndCelebrationTest(unittest.TestCase):
    def test_palette_ready_validation_and_lobby_snapshot_privacy(self) -> None:
        self.assertEqual(len(PLAYER_COLORS), 25)
        self.assertEqual(len(set(PLAYER_COLORS)), 25)
        adapter = TypeAdapter(ClientMessage)
        ready = adapter.validate_python({
            "type": "ready", "name": "  Mai  ", "color": PLAYER_COLORS[0].lower(), "ready": True,
        })
        self.assertEqual((ready.name, ready.color, ready.ready), ("Mai", PLAYER_COLORS[0], True))
        for invalid in ({"name": "   ", "color": PLAYER_COLORS[0], "ready": True},
                        {"name": "Mai", "color": "#FFFFFF", "ready": True},
                        {"name": "Mai", "color": PLAYER_COLORS[0], "ready": "true"}):
            with self.assertRaises(ValidationError):
                adapter.validate_python({"type": "ready", **invalid})

        world = GameWorld()
        player = world.add_player("mai", "Mai")
        self.assertTrue(player.cells)
        lobby = world.to_snapshot()
        self.assertEqual(lobby["foods"], [])
        self.assertEqual(lobby["players"][0]["cells"], [])
        self.assertFalse(lobby["players"][0]["ready"])
        player.ready = True
        self.assertTrue(world.to_snapshot()["players"][0]["ready"])
        world.start_match()
        self.assertTrue(world.to_snapshot()["players"][0]["cells"])

    def test_wishes_are_read_at_result_time_with_fallback(self) -> None:
        world = GameWorld()
        player = world.add_player("mai", "Mai")
        with TemporaryDirectory() as directory:
            path = Path(directory) / "wishes.txt"
            with patch.object(main, "WISHES_PATH", path):
                self.assertEqual(main._results([player], 1000)["standings"][0]["wish"], main.DEFAULT_WISH)
                path.write_text("\n  Chúc mừng năm mới!  \n\n", encoding="utf-8")
                self.assertEqual(main._results([player], 1000)["standings"][0]["wish"], "Chúc mừng năm mới!")
                path.write_text("\n", encoding="utf-8")
                self.assertEqual(main._results([player], 1000)["standings"][0]["wish"], main.DEFAULT_WISH)
        self.assertEqual(main._results([player], 1000)["standings"][0]["rewardVnd"], 1000)


class ReadySocketTest(unittest.IsolatedAsyncioTestCase):
    async def test_player_ready_updates_profile_and_broadcasts_without_starting(self) -> None:
        class Socket:
            def __init__(self):
                self.messages = iter([
                    {"type": "join", "role": "player", "sessionId": "mai"},
                    {"type": "ready", "name": "Mai", "color": PLAYER_COLORS[3], "ready": True},
                ])
                self.sent = []

            async def accept(self):
                pass

            async def receive_text(self):
                try:
                    return json.dumps(next(self.messages))
                except StopIteration:
                    raise WebSocketDisconnect()

            async def send_json(self, message):
                self.sent.append(message)

        world = GameWorld()
        manager = ConnectionManager()
        socket = Socket()
        with patch.object(main, "world", world), patch.object(main, "connections", manager):
            await main.websocket_endpoint(socket)
        self.assertEqual(world.phase, "lobby")
        self.assertEqual((world.players["mai"].name, world.players["mai"].color, world.players["mai"].ready),
                         ("Mai", PLAYER_COLORS[3], True))
        states = [message for message in socket.sent if message["type"] == "state"]
        self.assertTrue(any(state["players"][0]["ready"] for state in states))
        self.assertTrue(all(state["players"][0]["cells"] == [] for state in states))


if __name__ == "__main__":
    unittest.main()
