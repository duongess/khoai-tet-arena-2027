"""Persistent Host settings, Event Box outcomes, and protected API checks."""

import json
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
from unittest.mock import patch

from fastapi import HTTPException
from pydantic import ValidationError

from server.src import main
from server.src.config import AIRDROP_DELAY_MS, GameSettings, load_game_settings, save_game_settings
from server.src.game.entities.pickup import Pickup
from server.src.game.npcs.pacman import PacMan
from server.src.game.world import GameWorld
from server.src.host_auth import HOST_COOKIE_NAME, HostAuth


class HostSettingsTest(unittest.IsolatedAsyncioTestCase):
    async def test_get_put_require_host_cookie_and_persist_live_settings(self):
        with TemporaryDirectory() as directory:
            path = Path(directory) / "game_settings.json"
            auth = HostAuth("2468", Path(directory) / "host.json")
            world = GameWorld()
            settings = GameSettings()
            changed = GameSettings(budgetVnd=2_500_000,
                                   personalItemIntervalSec=4,
                                   maxPersonalItems=8,
                                   eventBoxIntervalSec=24,
                                   maxEventBoxes=25)
            with (patch.object(main, "SETTINGS_PATH", path),
                  patch.object(main, "host_auth", auth),
                  patch.object(main, "world", world),
                  patch.object(main, "game_settings", settings),
                  patch.object(main, "total_budget", settings.budget_vnd)):
                denied_request = SimpleNamespace(cookies={})
                for operation in (lambda: main.get_host_settings(denied_request),
                                  lambda: main.put_host_settings(changed, denied_request)):
                    with self.assertRaises(HTTPException) as denied:
                        result = operation()
                        if hasattr(result, "__await__"):
                            await result
                    self.assertEqual(denied.exception.status_code, 401)
                self.assertFalse(path.exists())

                request = SimpleNamespace(cookies={HOST_COOKIE_NAME: auth.issue_token()})
                self.assertEqual(main.get_host_settings(request)["budgetVnd"], 1_000_000)
                self.assertEqual(main.get_host_settings(request)["personalItemIntervalSec"], 9)
                self.assertEqual(main.get_host_settings(request)["maxPersonalItems"], 6)
                self.assertEqual(main.get_host_settings(request)["maxEventBoxes"], 3)
                saved = await main.put_host_settings(changed, request)
                self.assertEqual(saved["budgetVnd"], 2_500_000)
                self.assertEqual(saved["personalItemIntervalSec"], 4)
                self.assertEqual(saved["maxPersonalItems"], 8)
                self.assertEqual(saved["maxEventBoxes"], 25)
                self.assertEqual(saved["eventBoxContents"]["airdrop"], 1)
                self.assertNotIn("airdropIntervalSec", saved)
                self.assertEqual(main.get_host_settings(request), saved)
                self.assertEqual(load_game_settings(path), changed)
                self.assertIs(world.settings, changed)
                self.assertEqual(main.total_budget, 2_500_000)

                world.phase = "playing"
                future = changed.model_copy(update={"budget_vnd": 3_000_000})
                await main.put_host_settings(future, request)
                self.assertEqual(main.total_budget, 2_500_000)
                self.assertEqual(load_game_settings(path).budget_vnd, 3_000_000)

    def test_settings_validate_complete_weight_groups(self):
        for values in (
            {"personalItems": {"magnet": 1}},
            {"eventBoxContents": {"ghost": -1, "chain_chomp": 1, "koopa_shell": 1, "pacman": 1}},
            {"eventBoxContents": {"ghost": 1, "chain_chomp": 1, "koopa_shell": 1, "pacman": 1}},
            {"airdropIntervalSec": 150},
            {"eventBoxIntervalSec": 3601},
            {"personalItemIntervalSec": -1},
            {"personalItemIntervalSec": 3601},
            {"personalItemIntervalSec": 1.5},
            {"maxPersonalItems": -1},
            {"maxPersonalItems": 1.5},
            {"maxEventBoxes": -1},
            {"maxEventBoxes": 0},
            {"maxEventBoxes": 1.5},
            {"maxNpcs": 17},
            {"maxNpcs": 2, "maxNpcsPerOwner": 4},
        ):
            with self.subTest(values=values), self.assertRaises(ValidationError):
                GameSettings.model_validate(values)
        self.assertEqual(GameSettings(maxEventBoxes=11).max_event_boxes, 11)
        self.assertEqual(GameSettings(maxEventBoxes=100).max_event_boxes, 100)
        self.assertEqual(GameSettings(maxPersonalItems=0).max_personal_items, 0)
        self.assertEqual(GameSettings(maxPersonalItems=100).max_personal_items, 100)

    def test_older_settings_file_gets_personal_spawn_defaults(self):
        with TemporaryDirectory() as directory:
            path = Path(directory) / "game_settings.json"
            previous = GameSettings().model_dump(by_alias=True)
            previous.pop("personalItemIntervalSec")
            previous.pop("maxPersonalItems")
            path.write_text(json.dumps(previous), encoding="utf-8")
            loaded = load_game_settings(path)
            self.assertEqual((loaded.personal_item_interval_sec, loaded.max_personal_items), (9, 6))
            save_game_settings(path, loaded)
            persisted = json.loads(path.read_text(encoding="utf-8"))
            self.assertEqual((persisted["personalItemIntervalSec"], persisted["maxPersonalItems"]), (9, 6))

    def test_legacy_settings_file_migrates_airdrop_into_event_box_pool(self):
        with TemporaryDirectory() as directory:
            path = Path(directory) / "game_settings.json"
            for old_interval, expected_weight in ((150, 1), (0, 0)):
                with self.subTest(old_interval=old_interval):
                    legacy = GameSettings().model_dump(by_alias=True)
                    legacy["eventBoxContents"].pop("airdrop")
                    legacy["airdropIntervalSec"] = old_interval
                    path.write_text(json.dumps(legacy), encoding="utf-8")
                    loaded = load_game_settings(path)
                    self.assertEqual(loaded.event_box_contents["airdrop"], expected_weight)
                    self.assertFalse(hasattr(loaded, "airdrop_interval_sec"))
                    save_game_settings(path, loaded)
                    migrated = json.loads(path.read_text(encoding="utf-8"))
                    self.assertEqual(migrated["eventBoxContents"]["airdrop"], expected_weight)
                    self.assertNotIn("airdropIntervalSec", migrated)

    def test_event_box_cap_pauses_spawning_until_a_later_interval(self):
        settings = GameSettings(eventBoxIntervalSec=2, maxEventBoxes=2)
        world = GameWorld(settings)
        world.add_player("owner")
        world.start_match()

        def event_boxes() -> list:
            return [pickup for pickup in world.pickups if pickup.variant == "event_box"]

        self.assertEqual(len(event_boxes()), 1)
        world.elapsed_ms = 2_000
        world._tick_events(0)
        self.assertEqual(len(event_boxes()), 2)
        world.elapsed_ms = 4_000
        world._tick_events(0)
        self.assertEqual(len(event_boxes()), 2)
        world.pickups.remove(event_boxes()[0])
        world.elapsed_ms = 5_999
        world._tick_events(0)
        self.assertEqual(len(event_boxes()), 1)
        world.elapsed_ms = 6_000
        world._tick_events(0)
        self.assertEqual(len(event_boxes()), 2)

        world.apply_settings(GameSettings(eventBoxIntervalSec=2, maxEventBoxes=12))
        world.pickups.clear()
        for _ in range(13):
            world._spawn_pickup("event")
        self.assertEqual(len(event_boxes()), 12)

    def test_personal_cap_pauses_spawning_until_a_later_interval(self):
        settings = GameSettings(personalItemIntervalSec=2, maxPersonalItems=4,
                                eventBoxIntervalSec=2, maxEventBoxes=2)
        world = GameWorld(settings)
        world.add_player("owner")
        world.start_match()

        def personal_items() -> list:
            return [pickup for pickup in world.pickups if pickup.kind == "powerup"]

        def event_boxes() -> list:
            return [pickup for pickup in world.pickups if pickup.variant == "event_box"]

        self.assertEqual((len(personal_items()), len(event_boxes())), (3, 1))
        world.elapsed_ms = 2_000
        world._tick_events(0)
        self.assertEqual((len(personal_items()), len(event_boxes())), (4, 2))
        world.elapsed_ms = 4_000
        world._tick_events(0)
        self.assertEqual((len(personal_items()), len(event_boxes())), (4, 2))
        world.pickups.remove(personal_items()[0])
        world.elapsed_ms = 5_999
        world._tick_events(0)
        self.assertEqual(len(personal_items()), 3)
        world.elapsed_ms = 6_000
        world._tick_events(0)
        self.assertEqual((len(personal_items()), len(event_boxes())), (4, 2))

        world.apply_settings(GameSettings(personalItemIntervalSec=2, maxPersonalItems=12,
                                          eventBoxIntervalSec=2, maxEventBoxes=2))
        world.pickups.clear()
        world._spawn_pickup("event")
        for _ in range(13):
            world._spawn_pickup()
        self.assertEqual((len(personal_items()), len(event_boxes())), (12, 1))

    def test_zero_personal_interval_or_cap_disables_spawning(self):
        world = GameWorld(GameSettings(personalItemIntervalSec=0))
        world.add_player("owner")
        world.start_match()
        self.assertFalse(any(pickup.kind == "powerup" for pickup in world.pickups))
        world.elapsed_ms = 30_000
        world._tick_events(0)
        self.assertFalse(any(pickup.kind == "powerup" for pickup in world.pickups))

        world.apply_settings(GameSettings(personalItemIntervalSec=2, maxPersonalItems=0))
        self.assertEqual(world.next_pickup_at_ms, 32_000)
        world.elapsed_ms = 32_000
        world._tick_events(0)
        self.assertFalse(any(pickup.kind == "powerup" for pickup in world.pickups))

        world.apply_settings(GameSettings(personalItemIntervalSec=2, maxPersonalItems=1))
        self.assertEqual(world.next_pickup_at_ms, 34_000)
        world.elapsed_ms = 34_000
        world._tick_events(0)
        self.assertEqual(sum(pickup.kind == "powerup" for pickup in world.pickups), 1)

    def test_pickup_and_event_box_rates_are_independent_without_airdrop_timer(self):
        settings = GameSettings(
            personalItems={"mushroom": 0, "magnet": 1, "skip": 0, "reverse": 0,
                           "shooting_star": 0, "totem": 0},
            eventBoxIntervalSec=2,
            eventBoxContents={"ghost": 0, "chain_chomp": 0, "koopa_shell": 0,
                              "pacman": 1, "airdrop": 0},
        )
        world = GameWorld(settings)
        owner = world.add_player("owner")
        world.start_match()
        world.pickups.clear()
        world._spawn_pickup("event")
        self.assertEqual((world.pickups[0].kind, world.pickups[0].variant), ("event", "event_box"))
        pickup = world.pickups.pop()
        self.assertTrue(world._spawn_event(pickup.variant, owner, pickup))
        self.assertIsInstance(world.npcs[0], PacMan)
        self.assertIsNone(world.airdrop)

        world.apply_settings(settings.model_copy(update={"max_npcs_per_owner": 1}))
        self.assertFalse(world._spawn_event(pickup.variant, owner, pickup))
        world.apply_settings(settings.model_copy(update={"max_npcs": 2, "max_npcs_per_owner": 2}))
        self.assertTrue(world._spawn_event(pickup.variant, owner, pickup))
        self.assertFalse(world._spawn_event(pickup.variant, owner, pickup))

        world.apply_settings(settings.model_copy(update={"event_box_interval_sec": 0}))
        world._spawn_pickup()
        self.assertEqual((world.pickups[-1].kind, world.pickups[-1].variant), ("powerup", "magnet"))
        world.elapsed_ms = 150_000
        world._tick_events(0)
        self.assertIsNone(world.airdrop)
        self.assertFalse(any(pickup.kind == "event" for pickup in world.pickups))

        scheduled = GameWorld(settings)
        scheduled.add_player("owner")
        scheduled.start_match()
        scheduled.pickups.clear()
        scheduled.elapsed_ms = 2_000
        scheduled._tick_events(0)
        self.assertTrue(any(pickup.variant == "event_box" for pickup in scheduled.pickups))
        self.assertIsNone(scheduled.airdrop)

    def test_airdrop_roll_from_event_box_ignores_npc_cap_and_keeps_warning(self):
        settings = GameSettings(eventBoxContents={"ghost": 0, "chain_chomp": 0,
                                                 "koopa_shell": 0, "pacman": 0,
                                                 "airdrop": 1},
                                maxNpcs=2, maxNpcsPerOwner=1)
        world = GameWorld(settings)
        owner = world.add_player("owner")
        world.start_match()
        world.npcs.append(PacMan(world._next_id(), 1000, 1000, 64,
                                  owner_id=owner.session_id))
        pickup = Pickup(world._next_id(), owner.cells[0].x, owner.cells[0].y,
                        36, kind="event", variant="event_box")
        world.pickups = [pickup]
        world._tick_events(0)
        self.assertEqual(world.pickups, [])
        self.assertEqual(len(world.npcs), 1)
        self.assertIsNotNone(world.airdrop)
        self.assertEqual(world.airdrop.due_ms - world.elapsed_ms, AIRDROP_DELAY_MS)
        self.assertIsNotNone(world.to_snapshot()["airdrop"])

    def test_routes_precede_static_mount(self):
        routes = main.app.router.routes
        methods = {method for route in routes if route.path == "/api/host-settings"
                   for method in route.methods}
        self.assertEqual(methods, {"GET", "PUT"})
        static = next((index for index, route in enumerate(routes) if route.path == "/"), None)
        if static is not None:
            self.assertLess(next(index for index, route in enumerate(routes)
                                 if route.path == "/api/host-settings"), static)


if __name__ == "__main__":
    unittest.main()
