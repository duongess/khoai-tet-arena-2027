"""Persistent Host settings, independent rates, and protected API checks."""

import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
from unittest.mock import patch

from fastapi import HTTPException
from pydantic import ValidationError

from server.src import main
from server.src.config import GameSettings, load_game_settings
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
                                   eventBoxIntervalSec=24,
                                   airdropIntervalSec=60)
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
                saved = await main.put_host_settings(changed, request)
                self.assertEqual(saved["budgetVnd"], 2_500_000)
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
            {"eventBoxIntervalSec": 3601},
            {"airdropIntervalSec": -1},
            {"maxNpcs": 17},
            {"maxNpcs": 2, "maxNpcsPerOwner": 4},
        ):
            with self.subTest(values=values), self.assertRaises(ValidationError):
                GameSettings.model_validate(values)

    def test_pickup_npc_and_airdrop_rates_are_independent(self):
        settings = GameSettings(
            personalItems={"mushroom": 0, "magnet": 1, "skip": 0, "reverse": 0,
                           "shooting_star": 0, "totem": 0},
            eventBoxIntervalSec=2,
            eventBoxContents={"ghost": 0, "chain_chomp": 0, "koopa_shell": 0, "pacman": 1},
            airdropIntervalSec=2,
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
        world.elapsed_ms = 2_000
        world._tick_events(0)
        self.assertIsNotNone(world.airdrop)
        self.assertFalse(any(pickup.kind == "event" for pickup in world.pickups))

        scheduled = GameWorld(settings)
        scheduled.add_player("owner")
        scheduled.start_match()
        scheduled.pickups.clear()
        scheduled.elapsed_ms = 2_000
        scheduled._tick_events(0)
        self.assertTrue(any(pickup.variant == "event_box" for pickup in scheduled.pickups))
        self.assertIsNotNone(scheduled.airdrop)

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
