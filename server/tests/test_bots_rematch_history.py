"""Regression checks for solo bots, rematches, and accumulated rewards."""

import asyncio
import json
import unittest
from datetime import datetime, timezone
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from fastapi import WebSocketDisconnect
from pydantic import TypeAdapter, ValidationError

from server.src import main
from server.src.config import PLAYER_COLORS
from server.src.game.entities.food import Food
from server.src.game.entities.pickup import Pickup
from server.src.game.world import GameWorld
from server.src.host_auth import HOST_COOKIE_NAME, HostAuth
from server.src.network.connection_manager import ConnectionManager
from server.src.protocol import ClientMessage
from server.src.storage.history_db import HistoryDB


class BotAndRematchTest(unittest.TestCase):
    def test_ready_palette_and_lobby_reset(self) -> None:
        adapter = TypeAdapter(ClientMessage)
        message = adapter.validate_python({"type": "ready", "name": " Alice ",
                                           "color": PLAYER_COLORS[4].lower(), "ready": True})
        self.assertEqual((message.name, message.color, message.ready),
                         ("Alice", PLAYER_COLORS[4], True))
        for payload in ({"name": " ", "color": PLAYER_COLORS[0], "ready": True},
                        {"name": "Alice", "color": "#FFFFFF", "ready": True},
                        {"name": "Alice", "color": PLAYER_COLORS[0], "ready": "yes"}):
            with self.assertRaises(ValidationError):
                adapter.validate_python({"type": "ready", **payload})
        self.assertEqual(len(PLAYER_COLORS), len(set(PLAYER_COLORS)))
        self.assertEqual(len(PLAYER_COLORS), 25)
        world = GameWorld()
        player = world.add_player("alice", "Alice")
        player.ready = True
        self.assertTrue(world.to_snapshot()["players"][0]["ready"])
        world.reset_to_lobby()
        self.assertFalse(player.ready)

    def test_bot_setting_validation_and_ai_steering(self) -> None:
        adapter = TypeAdapter(ClientMessage)
        for count in (-1, 7, 1.5):
            with self.assertRaises(ValidationError):
                adapter.validate_python({"type": "host:config", "botCount": count})
        self.assertEqual(adapter.validate_python({"type": "host:config", "botCount": 6}).bot_count, 6)

        world = GameWorld()
        world.set_bot_count(1)
        world.start_match()
        bot = world.players["bot:1"]
        self.assertTrue(bot.is_bot)
        self.assertTrue(world.to_snapshot()["players"][0]["isBot"])
        bot.cells[0].x, bot.cells[0].y = 500, 500
        world.foods = [Food(world._next_id(), 700, 500, 4, color="#fff")]
        world.pickups = [Pickup(world._next_id(), 750, 500, 36, kind="powerup", variant="mushroom")]
        world._steer_bots()
        self.assertGreater(bot.input_x, 0)

        rival = world.add_player("human", "Human")
        rival.cells[0].x, rival.cells[0].y = 550, 500
        rival.cells[0].mass = 500
        world._steer_bots()
        self.assertLess(bot.input_x, 0)

        rival.cells[0].x = 1500
        bot.cells[0].x = bot.cells[0].radius
        world.foods = [Food(world._next_id(), 8, 500, 4, color="#fff")]
        world.pickups.clear()
        world._steer_bots()
        self.assertGreater(bot.input_x, 0)

    def test_reset_keeps_connected_humans_and_clears_round_state(self) -> None:
        world = GameWorld()
        human = world.add_player("human", "Human")
        absent = world.add_player("absent", "Absent")
        absent.is_connected = False
        world.set_bot_count(2)
        world.start_match()
        human.score = 900
        world.tick(0.1)
        world.end_match()
        world.reset_to_lobby()

        self.assertEqual(world.phase, "lobby")
        self.assertEqual(list(world.players), ["human"])
        self.assertIs(world.players["human"], human)
        self.assertEqual(human.score, 100)
        self.assertEqual(len(human.cells), 1)
        self.assertEqual(world.elapsed_ms, 0)
        self.assertFalse(world.pickups or world.npcs or world.airdrop)
        self.assertEqual(world.bot_count, 2)
        world.start_match()
        self.assertEqual(sum(player.is_bot for player in world.players.values()), 2)


class HistoryTotalsTest(unittest.TestCase):
    def test_totals_include_matches_outside_recent_page(self) -> None:
        with TemporaryDirectory() as directory:
            db = HistoryDB(Path(directory) / "arena.db")
            for index in range(25):
                db.save_match(
                    started_at=f"2026-12-{index + 1:02d}T00:00:00+00:00",
                    ended_at=f"2026-12-{index + 1:02d}T00:01:00+00:00",
                    duration_sec=60,
                    budget_vnd=1000,
                    results=[{"player_name": "Alice", "final_score": 100, "max_mass": 100, "rank": 1}],
                )
            with patch.object(main, "history_db", db):
                response = main.get_history()
            self.assertEqual(len(response["matches"]), 20)
            self.assertEqual(response["totals"], [
                {"player_name": "Alice", "total_reward_vnd": 25_000, "matches_played": 25},
            ])


class MatchFlowTest(unittest.IsolatedAsyncioTestCase):
    @staticmethod
    async def save_in_process(function, *args, **kwargs):
        return function(*args, **kwargs)

    async def test_bots_appear_live_but_are_not_saved_or_rewarded(self) -> None:
        with TemporaryDirectory() as directory:
            db = HistoryDB(Path(directory) / "arena.db")
            world = GameWorld()
            human = world.add_player("human", "Alice")
            world.set_bot_count(1)
            world.start_match()
            bot = world.players["bot:1"]
            human.score, bot.score = 100, 900
            world.end_match()
            with (patch.object(main, "world", world), patch.object(main, "history_db", db),
                  patch.object(main, "total_budget", 3000),
                  patch.object(main, "match_started_at", datetime.now(timezone.utc)),
                  patch.object(main, "pending_history_saves", set()),
                  patch.object(main.asyncio, "to_thread", self.save_in_process)):
                live = main._save_ended_match()
                await asyncio.gather(*main.pending_history_saves)
            self.assertIsNotNone(live)
            assert live is not None
            self.assertEqual([(row["name"], row["giftVnd"], row["isBot"])
                              for row in live["standings"]],
                             [("Alice", 3000, False), ("Bot 1", 0, True)])
            self.assertEqual([row["player_name"] for row in db.get_recent_matches()[0]["results"]], ["Alice"])

    async def test_wishes_are_read_at_end_with_fallback(self) -> None:
        world = GameWorld()
        alice = world.add_player("alice", "Alice")
        bob = world.add_player("bob", "Bob")
        with TemporaryDirectory() as directory:
            wishes = Path(directory) / "wishes.txt"
            wishes.write_text("Chúc vui vẻ!\n\nChúc bình an!\n", encoding="utf-8")
            with (patch.object(main, "world", world), patch.object(main, "WISHES_PATH", wishes),
                  patch.object(main, "total_budget", 3000)):
                results = main._results([alice, bob])
                self.assertTrue(all(row["wish"] in {"Chúc vui vẻ!", "Chúc bình an!"}
                                    for row in results["standings"]))
                self.assertEqual(sum(row["rewardVnd"] for row in results["standings"]), 3000)
                self.assertTrue(all(row["rewardVnd"] == row["giftVnd"]
                                    for row in results["standings"]))
                wishes.unlink()
                fallback = main._results([alice])
                self.assertEqual(fallback["standings"][0]["wish"], main.DEFAULT_WISH)

    async def test_ready_message_updates_authoritative_lobby(self) -> None:
        class Socket:
            def __init__(self):
                self.messages = iter([{"type": "join", "role": "player", "name": "Old"},
                                      {"type": "ready", "name": "New", "color": PLAYER_COLORS[8],
                                       "ready": True}])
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
        states = [message for message in socket.sent if message["type"] == "state"]
        self.assertEqual(len(states), 2)
        self.assertEqual((states[-1]["players"][0]["name"], states[-1]["players"][0]["color"],
                          states[-1]["players"][0]["ready"]), ("New", PLAYER_COLORS[8], True))

    async def test_host_messages_configure_then_reset_without_rejoin(self) -> None:
        class Socket:
            def __init__(self, messages, cookies=None):
                self.messages = iter(messages)
                self.sent = []
                self.cookies = cookies or {}

            async def accept(self):
                pass

            async def receive_text(self):
                try:
                    message = next(self.messages)
                    if message["type"] == "host:end":
                        world.tick(10)
                        await manager.broadcast(world.to_snapshot())
                    return json.dumps(message)
                except StopIteration:
                    raise WebSocketDisconnect()

            async def send_json(self, message):
                self.sent.append(message)

        world = GameWorld()
        human = world.add_player("human", "Alice")
        manager = ConnectionManager()
        player_socket = Socket([])
        await manager.connect(player_socket, "player", "human")
        with TemporaryDirectory() as auth_directory:
            auth = HostAuth("2468", Path(auth_directory) / "host.json")
            token = auth.issue_token()
        host_socket = Socket([
            {"type": "join", "role": "host"},
            {"type": "host:config", "durationSec": 30, "budget": 5000, "botCount": 1},
            {"type": "host:start"},
            {"type": "host:end"},
            {"type": "host:reset"},
        ], {HOST_COOKIE_NAME: token})
        with (patch.object(main, "world", world), patch.object(main, "connections", manager),
              patch.object(main, "host_auth", auth),
              patch.object(main, "match_started_at", None),
              patch.object(main, "total_budget", 0),
              patch.object(main, "configured_duration_sec", 600),
              patch.object(main, "pending_history_saves", set()),
              patch.object(main.asyncio, "to_thread", self.save_in_process),
              TemporaryDirectory() as directory):
            with patch.object(main, "history_db", HistoryDB(Path(directory) / "arena.db")):
                await main.websocket_endpoint(host_socket)
                await asyncio.gather(*main.pending_history_saves)
        self.assertEqual([message["phase"] for message in host_socket.sent if message["type"] == "state"],
                         ["lobby", "lobby", "countdown", "playing", "ended", "lobby"])
        self.assertIs(world.players["human"], human)
        self.assertEqual(world.bot_count, 1)
        self.assertEqual(list(world.players), ["human"])


if __name__ == "__main__":
    unittest.main()
