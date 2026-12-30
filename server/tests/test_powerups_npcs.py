"""Regression checks for the authoritative gameplay contract."""

import asyncio
import json
import math
import random
import unittest
from datetime import datetime, timezone
from tempfile import TemporaryDirectory
from pathlib import Path
from unittest.mock import patch

from fastapi import WebSocketDisconnect
from pydantic import TypeAdapter, ValidationError

from server.src import main
from server.src.config import (
    AIRDROP_DELAY_MS, AIRDROP_FOOD_COUNT, AIRDROP_FOOD_MASS,
    AIRDROP_SHOWER_MS, AIRDROP_ZONE_RADIUS, CELL_MAX_GROUP_SPREAD,
    CHOMPER_HOME_RADIUS, FOOD_COUNT, FOOD_TIER_MASSES,
    FOOD_TIER_MIN_CELL_MASS, MAP_H, MAP_W, MAX_CELL_MASS,
    MAX_CELLS_PER_PLAYER, MERGE_COOLDOWN_MS, MUSHROOM_DURATION_MS,
    MAGNET_DURATION_MS, REVERSE_DURATION_MS, STAR_MIN_CELL_MASS,
    ORB_BLAST_RADIUS, SHELL_LAUNCH_SPEED, SPAWN_CANDIDATES, SPAWN_WALL_PADDING,
    STAR_VORTEX_DURATION_MS,
)
from server.src.game.entities.cell import Cell
from server.src.game.entities.food import Food
from server.src.game.entities.pickup import Pickup
from server.src.game.effects import EffectResolver
from server.src.game.npcs.chain_chomp import ChainChomp
from server.src.game.npcs.ghost import Ghost
from server.src.game.npcs.koopa_shell import KoopaShell
from server.src.game.npcs.pacman import PacMan
from server.src.game.world import EVENTS, ITEMS, GameWorld
from server.src.network.connection_manager import ConnectionManager
from server.src.protocol import ClientMessage, StateMessage
from server.src.storage.history_db import HistoryDB
from server.src.storage.rewards import split_rewards


class GameplayTest(unittest.TestCase):
    def setUp(self) -> None:
        self.world = GameWorld()
        self.owner = self.world.add_player("owner")
        self.rival = self.world.add_player("rival")
        self.world.start_match()
        self.world.foods.clear()
        self.world.pickups.clear()
        self.world._refill_food = lambda: None
        self.owner.cells[0].x, self.owner.cells[0].y = 500, 500
        self.rival.cells[0].x, self.rival.cells[0].y = 800, 500

    def activate(self, item: str, player=None) -> bool:
        player = player or self.owner
        player.inventory[item] = True
        return self.world.use_item(player.session_id, item)

    def test_exact_item_and_event_registries(self) -> None:
        self.assertEqual(ITEMS, ("mushroom", "magnet", "skip", "reverse", "shooting_star"))
        self.assertEqual(set(EVENTS), {"ghost", "koopa_shell", "pacman", "chain_chomp", "ufo_airdrop"})

    def test_chained_orb_snapshot_keeps_spawn_anchor(self) -> None:
        orb = ChainChomp(self.world._next_id(), 450, 470, 64, owner_id=self.owner.session_id)
        self.world.npcs.append(orb)
        orb.x, orb.y = 610, 520
        snap = next(npc for npc in self.world.to_snapshot()["npcs"] if npc["id"] == orb.id)
        self.assertEqual((snap["anchorX"], snap["anchorY"]), (450, 470))
        self.assertEqual((snap["x"], snap["y"]), (610, 520))

    def test_food_tiers_gate_only_smaller_cells(self) -> None:
        cell = self.owner.cells[0]
        self.world.foods = [Food(self.world._next_id(), 500, 500, mass,
                                 color="#fff", tier=tier)
                            for tier, mass in FOOD_TIER_MASSES.items()]
        self.world.tick(0.03)
        self.assertEqual([food.tier for food in self.world.foods], ["medium", "large"])
        self.assertEqual(cell.mass, 104)

        cell.mass = FOOD_TIER_MIN_CELL_MASS["medium"]
        self.world.tick(0.03)
        self.assertEqual([food.tier for food in self.world.foods], ["large"])
        self.assertEqual(cell.mass, FOOD_TIER_MIN_CELL_MASS["medium"] + FOOD_TIER_MASSES["medium"])

        cell.mass = FOOD_TIER_MIN_CELL_MASS["large"]
        self.world.foods.append(Food(self.world._next_id(), 500, 500, 4, color="#fff"))
        self.world.tick(0.03)
        self.assertEqual(self.world.foods, [])
        self.assertEqual(cell.mass, FOOD_TIER_MIN_CELL_MASS["large"] + 36 + 4)

    def test_food_spawn_density_and_snapshot_eligibility(self) -> None:
        self.world.foods.clear()
        tiers = ["small", "medium", "large"] * (FOOD_COUNT // 3)
        with patch("server.src.game.world.random.choices", side_effect=[[tier] for tier in tiers]):
            GameWorld._refill_food(self.world)
        self.assertEqual(len(self.world.foods), FOOD_COUNT)
        self.assertEqual({food.tier for food in self.world.foods}, set(FOOD_TIER_MASSES))
        self.assertTrue(all(food.mass == FOOD_TIER_MASSES[food.tier] for food in self.world.foods))
        sample = self.world.to_snapshot()["foods"][:3]
        self.assertEqual([(food["tier"], food["minCellMass"]) for food in sample],
                         [(tier, FOOD_TIER_MIN_CELL_MASS[tier]) for tier in tiers[:3]])

    def test_pickups_remain_collectible_by_oversized_cell(self) -> None:
        self.owner.cells[0].mass = 500
        self.world.pickups = [
            Pickup(self.world._next_id(), 500, 500, 36, kind="powerup", variant="magnet"),
            Pickup(self.world._next_id(), 500, 500, 36, kind="event", variant="ufo_airdrop"),
        ]
        self.world.tick(0.03)
        self.assertTrue(self.owner.inventory["magnet"])
        self.assertIsNotNone(self.world.airdrop)
        self.assertEqual(self.world.pickups, [])

    def test_spawn_and_respawn_choose_separated_positions_with_wall_margin(self) -> None:
        world = GameWorld()
        world._refill_food = lambda: None
        rng = random.Random(2027)
        with patch("server.src.game.world.random.uniform", side_effect=rng.uniform):
            for index in range(10):
                world.add_player(f"player:{index}")
            world.start_match()
        cells = [player.cells[0] for player in world.players.values()]
        margin = cells[0].radius + SPAWN_WALL_PADDING
        self.assertTrue(all(margin <= cell.x <= MAP_W - margin and
                            margin <= cell.y <= MAP_H - margin for cell in cells))
        self.assertGreater(min(first.distance_to(second) for index, first in enumerate(cells)
                               for second in cells[index + 1:]), 300)

        owner = world.players["player:0"]
        for player in list(world.players.values())[1:]:
            player.cells[0].x, player.cells[0].y = 200, 200
        candidates = [250, 250, 1600, 1200, 3400, 2200]
        with (patch("server.src.game.world.SPAWN_CANDIDATES", 3),
              patch("server.src.game.world.random.uniform", side_effect=candidates)):
            world.apply_mass_delta(owner, owner.cells[0], -owner.cells[0].mass)
        self.assertEqual((owner.cells[0].x, owner.cells[0].y), (3400, 2200))
        world.armed_totems.add(owner.session_id)
        with (patch("server.src.game.world.SPAWN_CANDIDATES", 3),
              patch("server.src.game.world.random.uniform", side_effect=candidates)):
            self.assertTrue(world._save_with_totem(owner))
        self.assertEqual((owner.cells[0].x, owner.cells[0].y), (3400, 2200))
        self.assertGreater(world.shielded_until[owner.session_id], world.elapsed_ms)

    def test_manual_actions_are_rejected_by_protocol(self) -> None:
        adapter = TypeAdapter(ClientMessage)
        for action in ("split", "eject"):
            with self.assertRaises(ValidationError):
                adapter.validate_python({"type": action})
        with self.assertRaises(ValidationError):
            adapter.validate_python({"type": "use_item"})
        with self.assertRaises(ValidationError):
            adapter.validate_python({"type": "use_item", "itemType": "unknown"})
        with self.assertRaises(ValidationError):
            adapter.validate_python({"type": "use_item", "itemType": "totem"})
        self.assertEqual(adapter.validate_python({"type": "use_item", "itemType": "reverse"}).item_type, "reverse")
        self.assertEqual(adapter.validate_python({"type": "use_item", "itemType": "shooting_star"}).item_type, "shooting_star")
        self.assertEqual(adapter.validate_python({"type": "recall_npc", "npcId": 5}).npc_id, 5)
        with self.assertRaises(ValidationError):
            adapter.validate_python({"type": "recall_npc", "npcId": 0})

    def test_automatic_split_conserves_mass_and_score(self) -> None:
        cell = self.owner.cells[0]
        cell.mass = MAX_CELL_MASS
        self.owner.on_mass_gain()
        score = self.owner.score
        self.world.tick(0.03)
        self.assertEqual(len(self.owner.cells), 2)
        self.assertEqual(self.owner.total_mass, MAX_CELL_MASS)
        self.assertEqual(self.owner.score, score)
        self.assertEqual(self.owner.max_mass, MAX_CELL_MASS)
        self.assertTrue(all(c.merge_at > self.world.elapsed_ms for c in self.owner.cells))

    def test_normal_merge_cannot_create_split_loop(self) -> None:
        first = self.owner.cells[0]
        first.mass = MAX_CELL_MASS / 2
        second = Cell(self.world._next_id(), first.x, first.y, MAX_CELL_MASS / 2,
                      owner_id=self.owner.session_id)
        self.owner.cells.append(second)
        self.world._resolve_own_cells(self.owner, 20_000)
        self.assertEqual(len(self.owner.cells), 2)
        self.assertEqual(self.owner.total_mass, MAX_CELL_MASS)

    def test_all_slots_collect_without_activation_and_duplicate_stays(self) -> None:
        pickups = [Pickup(self.world._next_id(), 500, 500, 36, kind="powerup", variant=item)
                   for item in ITEMS]
        duplicate = Pickup(self.world._next_id(), 500, 500, 36, kind="powerup", variant="reverse")
        self.world.pickups = pickups + [duplicate]
        self.world.tick(0.03)
        self.assertTrue(all(self.owner.inventory.values()))
        self.assertEqual(self.owner.active_effects, {})
        self.assertEqual(self.world.pickups, [duplicate])
        self.assertTrue(self.world.use_item("owner", "reverse"))
        self.assertFalse(self.owner.inventory["reverse"])
        self.assertTrue(all(self.owner.inventory[item] for item in ITEMS if item != "reverse"))
        self.assertIn("reverse", self.owner.active_effects)
        self.world.tick(0.03)
        self.assertTrue(self.owner.inventory["reverse"])
        self.assertIn("reverse", self.owner.active_effects)

    def test_duplicate_pickup_remains_available_to_other_players(self) -> None:
        self.owner.inventory["reverse"] = True
        pickup = Pickup(self.world._next_id(), 500, 500, 36, kind="powerup", variant="reverse")
        self.world.pickups = [pickup]
        self.world.tick(0.03)
        self.assertIn(pickup, self.world.pickups)
        self.owner.cells[0].x = self.owner.cells[0].y = 300
        self.rival.cells[0].x = self.rival.cells[0].y = 500
        self.world.tick(0.03)
        self.assertTrue(self.rival.inventory["reverse"])
        self.assertNotIn(pickup, self.world.pickups)

    def test_simultaneous_effects_expire_independently(self) -> None:
        self.assertTrue(self.activate("reverse"))
        self.world.tick(1)
        self.assertTrue(self.activate("skip"))
        self.world.tick(9.1)
        self.assertNotIn("reverse", self.owner.active_effects)
        self.assertIn("skip", self.owner.active_effects)
        self.assertFalse(self.world.use_item("owner", "reverse"))

    def test_specific_activation_and_failed_actions_preserve_slots(self) -> None:
        self.owner.inventory["reverse"] = True
        self.owner.inventory["magnet"] = True
        self.assertTrue(self.world.use_item("owner", "magnet"))
        self.assertFalse(self.owner.inventory["magnet"])
        self.assertIn("magnet", self.owner.active_effects)
        self.assertTrue(self.world.use_item("owner", "magnet"))
        self.assertNotIn("magnet", self.owner.active_effects)
        self.assertFalse(self.world.use_item("owner", "skip"))
        self.assertFalse(self.world.use_item("missing", "reverse"))
        self.assertTrue(self.world.use_item("owner", "reverse"))
        self.assertFalse(self.owner.inventory["reverse"])
        self.assertFalse(self.owner.inventory["magnet"])
        self.owner.inventory["magnet"] = True
        self.world.end_match()
        self.assertFalse(self.world.use_item("owner", "magnet"))
        self.assertTrue(self.owner.inventory["magnet"])

    def test_three_effects_and_duplicate_press_cancels(self) -> None:
        for item in ("reverse", "skip", "mushroom"):
            self.assertTrue(self.activate(item))
        self.assertEqual(set(self.owner.active_effects), {"reverse", "skip", "mushroom"})
        original_scale = self.owner.mushroom_scale
        old_expiry = self.owner.active_effects["mushroom"]
        self.world.tick(1)
        self.assertTrue(self.activate("mushroom"))
        self.assertNotIn("mushroom", self.owner.active_effects)
        self.assertEqual(self.owner.mushroom_scale, 1.0)
        self.assertTrue(self.owner.inventory["mushroom"])
        self.assertTrue(self.world.use_item("owner", "mushroom"))
        self.assertGreater(self.owner.active_effects["mushroom"], old_expiry)
        self.assertEqual(self.owner.mushroom_scale, original_scale)
        self.assertEqual(set(self.owner.active_effects), {"reverse", "skip", "mushroom"})
        self.world.tick(7.1)
        self.assertIn("reverse", self.owner.active_effects)
        self.assertIn("skip", self.owner.active_effects)
        self.assertIn("mushroom", self.owner.active_effects)
        self.world.tick(1)
        self.assertIn("mushroom", self.owner.active_effects)
        self.assertIn("reverse", self.owner.active_effects)
        self.assertIn("skip", self.owner.active_effects)
        self.world.tick(1.1)
        self.assertNotIn("reverse", self.owner.active_effects)
        self.assertNotIn("skip", self.owner.active_effects)
        self.assertIn("mushroom", self.owner.active_effects)
        self.world.tick(31)
        self.assertNotIn("mushroom", self.owner.active_effects)
        self.assertEqual(self.owner.mushroom_scale, 1.0)

    def test_totem_armed_and_instant_magnet(self) -> None:
        self.world.pickups = [Pickup(self.world._next_id(), 500, 500, 36,
                                     kind="powerup", variant="totem")]
        self.world.tick(0.03)
        self.assertIn("owner", self.world.armed_totems)
        self.assertFalse(self.world.use_item("owner", "totem"))
        self.assertNotIn("totem", self.owner.inventory)
        self.owner.cells.append(Cell(self.world._next_id(), 650, 500, 100, owner_id="owner"))
        self.assertTrue(self.activate("magnet"))
        self.assertEqual(len(self.owner.cells), 1)
        self.assertIn("magnet", self.owner.active_effects)
        self.assertFalse(self.owner.inventory["magnet"])

    def test_reverse_keeps_normal_movement_and_food(self) -> None:
        self.assertTrue(self.activate("reverse"))
        self.owner.input_x = 1
        before = self.owner.cells[0].x
        self.world.tick(0.1)
        self.assertGreater(self.owner.cells[0].x, before)
        food = Food(self.world._next_id(), self.owner.cells[0].x, self.owner.cells[0].y, 4, color="#fff")
        self.world.foods.append(food)
        mass = self.owner.total_mass
        self.owner.input_x = 0
        self.world.tick(0.03)
        self.assertEqual(self.owner.total_mass, mass + 4)

    def test_reverse_cancels_active_skip_immediately(self) -> None:
        self.assertTrue(self.activate("skip"))
        food = Food(self.world._next_id(), 500, 500, 4, color="#fff")
        self.world.foods.append(food)
        self.world.tick(0.03)
        self.assertIn(food, self.world.foods)
        self.assertTrue(self.activate("reverse"))
        self.assertNotIn("skip", self.owner.active_effects)
        self.world.tick(0.03)
        self.assertNotIn(food, self.world.foods)
        self.owner.active_effects.pop("reverse")
        self.assertNotIn("skip", self.owner.active_effects)

    def test_reverse_mushroom_shrinks_for_full_40_seconds(self) -> None:
        self.assertTrue(self.activate("mushroom"))
        actual = self.owner.total_mass
        score = self.owner.score
        normal = self.world.effective_radius(self.owner, self.owner.cells[0])
        self.assertTrue(self.activate("reverse"))
        self.assertEqual(self.world.effective_radius(self.owner, self.owner.cells[0]), normal)
        self.assertTrue(self.activate("mushroom"))
        self.assertNotIn("mushroom", self.owner.active_effects)
        self.assertTrue(self.world.use_item("owner", "mushroom"))
        shrunk = self.world.effective_radius(self.owner, self.owner.cells[0])
        self.assertLess(shrunk, self.owner.cells[0].radius)
        self.assertEqual(self.owner.active_effects["mushroom"], MUSHROOM_DURATION_MS)
        self.world.tick(10.1)
        self.assertNotIn("reverse", self.owner.active_effects)
        self.assertEqual(self.world.effective_radius(self.owner, self.owner.cells[0]), shrunk)
        self.world.tick(30)
        self.assertEqual(self.world.effective_radius(self.owner, self.owner.cells[0]), self.owner.cells[0].radius)
        self.assertEqual((self.owner.total_mass, self.owner.score), (actual, score))

    def test_skip_ignores_food_pickups_npcs_and_other_cells(self) -> None:
        self.assertTrue(self.activate("skip"))
        food = Food(self.world._next_id(), 500, 500, 4, color="#fff")
        pickup = Pickup(self.world._next_id(), 500, 500, 36,
                        kind="powerup", variant="totem")
        shell = KoopaShell(self.world._next_id(), 500, 500, 64, vx=0, vy=0)
        self.world.foods = [food]
        self.world.pickups = [pickup]
        self.world.npcs = [shell]
        self.rival.cells[0].x = 560
        self.rival.cells[0].mass = 300
        mass = self.owner.total_mass
        self.world.tick(1 / 30)
        self.assertEqual(self.owner.total_mass, mass)
        self.assertIn(food, self.world.foods)
        self.assertIn(pickup, self.world.pickups)
        self.assertNotIn("owner", self.world.armed_totems)
        self.assertLess(self.owner.cells[0].distance_to(shell),
                        self.owner.cells[0].radius + shell.radius)

    def test_shooting_star_launch_land_and_wall_stop(self) -> None:
        self.owner.input_x, self.owner.input_y = 0, 1
        self.assertTrue(self.activate("shooting_star"))
        self.assertTrue(self.owner.star_flying)
        self.assertFalse(self.owner.inventory["shooting_star"])
        before = self.owner.cells[0].y
        self.world.tick(1 / 30)
        self.assertGreater(self.owner.cells[0].y - before, 20)
        self.assertTrue(self.world.use_item("owner", "shooting_star"))
        self.assertFalse(self.owner.star_flying)
        landed = self.owner.cells[0].y
        self.assertEqual(self.owner.star_landed_at_ms, self.world.elapsed_ms)
        self.world.tick(1 / 30)
        self.assertLess(self.owner.cells[0].y - landed, 20)
        self.owner.cells[0].x = MAP_W - self.owner.cells[0].radius - 5
        self.owner.input_x, self.owner.input_y = 1, 0
        self.assertTrue(self.activate("shooting_star"))
        self.world.tick(1 / 30)
        self.assertFalse(self.owner.star_flying)
        self.assertAlmostEqual(self.owner.cells[0].x, MAP_W - self.owner.cells[0].radius, delta=0.02)
        self.owner.input_x = 0
        self.owner.cells[0].vx = self.owner.cells[0].vy = 0
        self.assertTrue(self.activate("shooting_star"))
        self.assertEqual((self.owner.star_dx, self.owner.star_dy), (1, 0))

    def test_reverse_shooting_star_vortex_pulls_pickups_and_rivals(self) -> None:
        self.assertTrue(self.activate("reverse"))
        food = Food(self.world._next_id(), 700, 500, 4, color="#fff")
        pickup = Pickup(self.world._next_id(), 620, 500, 36,
                        kind="powerup", variant="magnet")
        self.world.foods = [food]
        self.world.pickups = [pickup]
        self.rival.cells[0].x = 720
        self.rival.cells[0].mass = 300
        self.assertTrue(self.activate("shooting_star"))
        self.assertFalse(self.owner.star_flying)
        self.assertIn("vortex", self.owner.active_effects)
        before = (food.x, pickup.x, self.rival.cells[0].x)
        self.world.tick(1 / 30)
        self.assertLess(food.x, before[0])
        self.assertLess(pickup.x, before[1])
        self.assertLess(self.rival.cells[0].x, before[2])
        self.assertEqual(self.owner.active_effects["vortex"], STAR_VORTEX_DURATION_MS)
        self.world.tick(STAR_VORTEX_DURATION_MS / 1000)
        self.assertNotIn("vortex", self.owner.active_effects)

    def test_reverse_star_vortex_pulls_until_its_full_deadline(self) -> None:
        self.assertEqual(STAR_VORTEX_DURATION_MS, REVERSE_DURATION_MS)
        self.world.next_pickup_at_ms = float("inf")
        self.assertTrue(self.activate("reverse"))
        self.world.tick(5)
        self.assertTrue(self.activate("shooting_star"))
        deadline = self.owner.active_effects["vortex"]
        self.assertEqual(deadline, self.world.elapsed_ms + STAR_VORTEX_DURATION_MS)

        self.world.tick(5)
        self.assertNotIn("reverse", self.owner.active_effects)
        self.assertIn("vortex", self.owner.active_effects)
        food = Food(self.world._next_id(), 700, 500, 4, color="#fff")
        self.world.foods = [food]
        self.world.tick(1 / 30)
        self.assertLess(food.x, 700)
        effect = self.world.to_snapshot()["players"][0]["activeEffects"]["vortex"]
        self.assertEqual(effect["durationMs"], STAR_VORTEX_DURATION_MS)
        self.assertEqual(effect["expiresAtMs"], deadline)

        self.world.tick((deadline - self.world.elapsed_ms - 1) / 1000)
        food = Food(self.world._next_id(), 700, 500, 4, color="#fff")
        self.world.foods = [food]
        self.world.tick(0.0005)
        self.assertLess(food.x, 700)
        self.assertIn("vortex", self.owner.active_effects)

        self.world.tick(0.001)
        self.assertNotIn("vortex", self.owner.active_effects)
        food = Food(self.world._next_id(), 700, 500, 4, color="#fff")
        self.world.foods = [food]
        self.world.tick(1 / 30)
        self.assertEqual(food.x, 700)

    def test_magnet_holds_oversized_cell_until_cancel(self) -> None:
        cell = self.owner.cells[0]
        cell.mass = MAX_CELL_MASS / 2 + 10
        self.owner.cells.append(Cell(self.world._next_id(), 600, 500, MAX_CELL_MASS / 2 + 10,
                                     owner_id="owner"))
        self.owner.on_mass_gain()
        before = (self.owner.total_mass, self.owner.score)
        self.assertTrue(self.activate("magnet"))
        self.assertEqual(len(self.owner.cells), 1)
        self.assertEqual((self.owner.total_mass, self.owner.score), before)
        self.world.tick(0.03)
        self.assertEqual(len(self.owner.cells), 1)
        self.assertEqual(self.owner.active_effects["magnet"], MAGNET_DURATION_MS)
        self.assertTrue(self.world.use_item("owner", "magnet"))
        self.world.tick(0.03)
        self.assertEqual(len(self.owner.cells), 2)
        self.assertEqual((self.owner.total_mass, self.owner.score), before)
        self.assertTrue(all(cell.merge_at > self.world.elapsed_ms for cell in self.owner.cells))

    def test_magnet_restores_saved_nonuniform_ratios_at_40_seconds(self) -> None:
        self.owner.cells = [
            Cell(self.world._next_id(), 500 + index * 180, 500, mass, owner_id="owner")
            for index, mass in enumerate((300, 180, 120))
        ]
        self.owner.on_mass_gain()
        self.world.next_pickup_at_ms = float("inf")
        self.assertTrue(self.activate("magnet"))
        self.assertEqual(self.owner.magnet_ratios, (0.5, 0.3, 0.2))
        self.world.apply_mass_delta(self.owner, self.owner.cells[0], 60)
        self.world.tick(39.99)
        self.assertEqual(len(self.owner.cells), 1)
        self.assertGreater(self.owner.cells[0].mass, MAX_CELL_MASS)
        self.world.tick(0.01)
        self.assertNotIn("magnet", self.owner.active_effects)
        self.assertEqual(len(self.owner.cells), 3)
        for cell, expected in zip(self.owner.cells, (330, 198, 132)):
            self.assertAlmostEqual(cell.mass, expected)
        self.assertAlmostEqual(self.owner.total_mass, 660)

    def test_magnet_cancel_restores_ratios_before_threshold_split(self) -> None:
        self.owner.cells = [
            Cell(self.world._next_id(), 500 + index * 180, 500, mass, owner_id="owner")
            for index, mass in enumerate((300, 100))
        ]
        self.assertTrue(self.activate("magnet"))
        self.world.apply_mass_delta(self.owner, self.owner.cells[0], 200)
        self.assertTrue(self.world.use_item("owner", "magnet"))
        self.assertEqual([round(cell.mass) for cell in self.owner.cells], [450, 150])
        self.world.tick(1 / 30)
        self.assertEqual(len(self.owner.cells), 3)
        self.assertAlmostEqual(self.owner.total_mass, 600)

    def test_active_items_cancel_without_consuming_a_new_pickup(self) -> None:
        for item in ("mushroom", "skip", "reverse"):
            with self.subTest(item=item):
                self.assertTrue(self.activate(item))
                self.owner.inventory[item] = True
                self.assertTrue(self.world.use_item("owner", item))
                self.assertNotIn(item, self.owner.active_effects)
                self.assertTrue(self.owner.inventory[item])
        self.assertEqual(self.owner.mushroom_scale, 1.0)
        self.assertTrue(self.activate("reverse"))
        self.assertEqual(self.owner.active_effects["reverse"], REVERSE_DURATION_MS)
        self.assertTrue(self.activate("shooting_star"))
        self.assertIn("vortex", self.owner.active_effects)
        self.assertTrue(self.world.use_item("owner", "shooting_star"))
        self.assertNotIn("vortex", self.owner.active_effects)
        food = Food(self.world._next_id(), 700, 500, 4, color="#fff")
        self.world.foods = [food]
        self.world.tick(1 / 30)
        self.assertEqual(food.x, 700)

    def test_star_flight_is_intangible_and_loses_mass_safely(self) -> None:
        self.owner.input_x = 1
        self.rival.cells[0].x = 570
        self.rival.cells[0].mass = 300
        food = Food(self.world._next_id(), 505, 500, 4, color="#fff")
        pickup = Pickup(self.world._next_id(), 505, 500, 36,
                        kind="powerup", variant="skip")
        shell = KoopaShell(self.world._next_id(), 505, 500, 64, vx=0, vy=0)
        self.world.foods = [food]
        self.world.pickups = [pickup]
        self.world.npcs = [shell]
        self.assertTrue(self.activate("shooting_star"))
        mass = self.owner.total_mass
        self.world.tick(1 / 30)
        self.assertTrue(self.owner.star_flying)
        self.assertLess(self.owner.total_mass, mass)
        self.assertIn(food, self.world.foods)
        self.assertIn(pickup, self.world.pickups)
        self.assertFalse(self.owner.inventory["skip"])
        self.assertEqual(len(self.owner.cells), 1)
        self.assertEqual(len(self.rival.cells), 1)
        self.assertLess(self.owner.cells[0].distance_to(shell),
                        self.owner.cells[0].radius + shell.radius)
        self.owner.cells[0].mass = STAR_MIN_CELL_MASS + 0.1
        self.world.foods.clear()
        self.world.pickups.clear()
        self.world.tick(1)
        self.assertAlmostEqual(self.owner.cells[0].mass, STAR_MIN_CELL_MASS)

    def test_star_manual_and_wall_landings_push_players_and_food(self) -> None:
        self.owner.input_x = 1
        self.rival.cells[0].x = 650
        food = Food(self.world._next_id(), 680, 500, 4, color="#fff")
        self.world.foods = [food]
        self.assertTrue(self.activate("shooting_star"))
        self.assertTrue(self.world.use_item("owner", "shooting_star"))
        self.assertGreater(self.rival.cells[0].x, 650)
        self.assertGreater(self.rival.cells[0].vx, 0)
        self.assertGreater(food.x, 680)
        self.assertEqual(self.owner.star_landed_at_ms, self.world.elapsed_ms)

        self.owner.cells[0].x = MAP_W - self.owner.cells[0].radius - 5
        self.rival.cells[0].x = self.owner.cells[0].x - 150
        self.rival.cells[0].vx = 0
        self.world.foods.clear()
        self.assertTrue(self.activate("shooting_star"))
        self.world.tick(1 / 30)
        self.assertFalse(self.owner.star_flying)
        self.assertLess(self.rival.cells[0].vx, 0)

    def test_auto_split_stops_at_cell_cap(self) -> None:
        first = self.owner.cells[0]
        first.mass = MAX_CELL_MASS
        first.merge_at = MERGE_COOLDOWN_MS + 1000
        self.owner.cells.extend(Cell(self.world._next_id(), 500 + index * 80, 700, 100,
                                     owner_id="owner", merge_at=first.merge_at)
                                for index in range(MAX_CELLS_PER_PLAYER - 1))
        self.owner.on_mass_gain()
        before = (self.owner.total_mass, self.owner.score)
        self.world.tick(1 / 30)
        self.assertEqual(len(self.owner.cells), MAX_CELLS_PER_PLAYER)
        self.assertEqual((self.owner.total_mass, self.owner.score), before)

    def test_comparable_rivals_touch_without_eating_or_overlap(self) -> None:
        first, second = self.owner.cells[0], self.rival.cells[0]
        first.mass, second.mass = 110, 100
        self.owner.on_mass_gain()
        first.x = second.x = 500
        first.y = second.y = 500
        self.owner.input_x, self.rival.input_x = 1, -1
        for _ in range(12):
            self.world.tick(1 / 30)
            self.assertGreaterEqual(first.distance_to(second) + 1e-5,
                                    first.radius + second.radius)
        self.assertEqual((first.mass, second.mass), (110, 100))

    def test_crowded_comparable_cells_settle_without_visible_overlap(self) -> None:
        players = [self.owner, self.rival] + [self.world.add_player(str(index)) for index in range(6)]
        for player in players:
            player.cells[0].x = player.cells[0].y = 500
        self.world.tick(1 / 30)
        for index, first in enumerate(players):
            for second in players[index + 1:]:
                left, right = first.cells[0], second.cells[0]
                self.assertGreaterEqual(left.distance_to(right) + 0.01,
                                        left.radius + right.radius)

    def test_eligible_pvp_eats_on_boundary_contact(self) -> None:
        large, small = self.owner.cells[0], self.rival.cells[0]
        large.mass = 200
        self.owner.on_mass_gain()
        small.x = large.x + large.radius + small.radius - 0.5
        small.y = large.y
        self.world.tick(1 / 30)
        self.assertEqual(large.mass, 300)
        self.assertEqual(self.owner.score, 300)
        self.assertGreaterEqual(self.rival.score, int(self.rival.max_mass / 2))

    def test_npc_contact_pushes_cell_to_boundary_after_hit(self) -> None:
        cell = self.owner.cells[0]
        shell = KoopaShell(self.world._next_id(), cell.x, cell.y, 64, vx=0, vy=0)
        self.world.npcs = [shell]
        self.world.tick(1 / 30)
        self.assertGreaterEqual(cell.distance_to(shell) + 1e-5,
                                self.world.effective_radius(self.owner, cell) + shell.radius)

    def test_reverse_magnet_equalizes_and_splits_single_cell(self) -> None:
        self.assertTrue(self.activate("magnet"))
        self.assertTrue(self.world.use_item("owner", "magnet"))
        self.owner.inventory["magnet"] = True
        self.assertTrue(self.activate("reverse"))
        self.assertTrue(self.activate("magnet"))
        self.assertEqual(len(self.owner.cells), 2)
        self.assertEqual([cell.mass for cell in self.owner.cells], [50, 50])
        self.assertEqual(self.owner.total_mass, 100)
        self.assertTrue(all(cell.merge_at > self.world.elapsed_ms for cell in self.owner.cells))
        self.owner.cells.append(Cell(self.world._next_id(), 700, 500, 200, owner_id="owner"))
        self.owner.on_mass_gain()
        self.assertTrue(self.activate("magnet"))
        self.assertEqual([cell.mass for cell in self.owner.cells], [100, 100, 100])
        self.assertEqual(self.owner.total_mass, 300)

    def test_totem_only_saves_final_cell_and_keeps_history(self) -> None:
        self.world.pickups = [Pickup(self.world._next_id(), 500, 500, 36,
                                     kind="powerup", variant="totem")]
        self.world.tick(0.03)
        self.assertIn("owner", self.world.armed_totems)
        self.owner.max_mass = 500
        self.owner.score = 300
        second = Cell(self.world._next_id(), 550, 500, 50, owner_id="owner")
        self.owner.cells.append(second)
        self.world.apply_mass_delta(self.owner, second, -50)
        self.assertIn("owner", self.world.armed_totems)
        self.world.apply_mass_delta(self.owner, self.owner.cells[0], -100)
        self.assertNotIn("owner", self.world.armed_totems)
        self.assertEqual(self.owner.total_mass, 100)
        self.assertEqual(self.owner.max_mass, 500)
        self.assertGreaterEqual(self.owner.score, 250)
        before = self.owner.total_mass
        self.world.damage_player(self.owner, 0.2)
        self.assertEqual(self.owner.total_mass, before)

    def test_pvp_score_floor_and_multiple_attackers(self) -> None:
        self.owner.max_mass = self.owner.score = 400
        self.owner.cells = [Cell(self.world._next_id(), 500, 500, 100, owner_id="owner"),
                            Cell(self.world._next_id(), 800, 500, 100, owner_id="owner")]
        self.rival.cells[0].mass = 200
        third = self.world.add_player("third")
        third.cells[0].mass = 200
        third.cells[0].x, third.cells[0].y = 800, 500
        self.rival.cells[0].x, self.rival.cells[0].y = 500, 500
        self.world.tick(0.03)
        self.assertEqual(self.owner.max_mass, 400)
        self.assertEqual(self.owner.score, 200)
        self.assertEqual(self.rival.total_mass, 300)
        self.assertEqual(third.total_mass, 300)

    def test_reverse_attacker_still_eats_normal_pvp(self) -> None:
        self.assertTrue(self.activate("reverse"))
        self.owner.cells[0].mass = 300
        self.owner.on_mass_gain()
        self.rival.cells[0].x, self.rival.cells[0].y = 500, 500
        self.world.tick(0.03)
        self.assertEqual(self.owner.total_mass, 400)
        self.assertEqual(self.rival.total_mass, 100)

    def test_reverse_defender_keeps_normal_pvp(self) -> None:
        self.assertTrue(self.activate("reverse", self.rival))
        self.owner.cells[0].mass = 300
        self.owner.on_mass_gain()
        self.rival.cells[0].x, self.rival.cells[0].y = 500, 500
        self.world.tick(0.03)
        self.assertEqual(self.rival.total_mass, 100)
        self.assertEqual(self.owner.total_mass, 400)

    def test_both_reverse_keep_normal_pvp(self) -> None:
        self.assertTrue(self.activate("reverse"))
        self.assertTrue(self.activate("reverse", self.rival))
        self.owner.cells[0].mass = 300
        self.owner.on_mass_gain()
        self.rival.cells[0].x, self.rival.cells[0].y = 500, 500
        self.world.tick(0.03)
        self.assertEqual(self.owner.total_mass, 400)
        self.assertEqual(self.rival.total_mass, 100)

    def test_event_boxes_spawn_multiple_npcs_and_recall_by_id(self) -> None:
        ghost = Pickup(self.world._next_id(), 500, 500, 36, kind="event", variant="ghost")
        shell = Pickup(self.world._next_id(), 500, 500, 36, kind="event", variant="koopa_shell")
        self.world.pickups = [ghost, shell]
        self.world.tick(0.03)
        self.assertEqual(len(self.world.npcs), 2)
        self.assertIsInstance(self.world.npcs[0], Ghost)
        self.assertEqual(self.world.pickups, [])

        self.world.npcs.clear()
        self.world.settings = self.world.settings.model_copy(update={
            "event_box_contents": {"ghost": 0, "chain_chomp": 0, "koopa_shell": 0,
                                   "pacman": 1, "airdrop": 0},
        })
        self.world.pickups = [Pickup(self.world._next_id(), 500, 500, 36,
                                     kind="event", variant="event_box") for _ in range(5)]
        self.world.tick(0.03)
        self.assertEqual(len(self.world.npcs), 4)
        self.assertEqual(len(self.world.pickups), 1)
        first, second = self.world.npcs[:2]
        self.assertFalse(self.world.recall_npc("rival", first.id))
        self.assertTrue(self.world.recall_npc("owner", second.id))
        self.assertEqual(first.state, "active")
        self.assertEqual(second.state, "returning")
        self.assertTrue(self.world.recall_npc("owner", first.id))
        self.assertFalse(self.world.recall_npc("owner", second.id))

    def test_npc_collision_cooldown(self) -> None:
        shell = KoopaShell(self.world._next_id(), 500, 500, 64, vx=0, vy=0)
        self.world.npcs = [shell]
        self.world.tick(0.03)
        mass = self.owner.total_mass
        self.world.tick(0.03)
        self.assertEqual(self.owner.total_mass, mass)

    def test_event_collection_and_airdrop(self) -> None:
        pickup = Pickup(self.world._next_id(), 500, 500, 36, kind="event", variant="ufo_airdrop")
        self.world.pickups = [pickup]
        self.world.tick(0.03)
        self.assertFalse(any(self.owner.inventory.values()))
        drop = self.world.airdrop
        self.assertIsNotNone(drop)
        snapshot = self.world.to_snapshot()["airdrop"]
        self.assertAlmostEqual(snapshot["radius"] ** 2 / 90 ** 2, 10, places=2)
        self.assertEqual(AIRDROP_FOOD_COUNT * AIRDROP_FOOD_MASS, 1_000)
        self.assertEqual(len(self.world.foods), 0)
        self.world.elapsed_ms = drop.due_ms
        self.world._tick_events(0)
        self.assertEqual(len(self.world.foods), 1)
        self.world.elapsed_ms = drop.due_ms + AIRDROP_SHOWER_MS / 2
        self.world._tick_events(0)
        self.assertEqual(len(self.world.foods), AIRDROP_FOOD_COUNT // 2)
        self.world.elapsed_ms = drop.due_ms + AIRDROP_SHOWER_MS
        self.world._tick_events(0)
        self.assertIsNone(self.world.airdrop)
        self.assertIsNone(self.world.to_snapshot()["airdrop"])
        self.assertEqual(len(self.world.foods), AIRDROP_FOOD_COUNT)
        self.assertEqual(sum(food.mass for food in self.world.foods), 1_000)
        self.assertTrue(all(math.hypot(food.x - drop.x, food.y - drop.y) <= AIRDROP_ZONE_RADIUS
                            for food in self.world.foods))

    def test_airdrop_chooses_most_open_sample_inside_padded_bounds(self) -> None:
        margin = AIRDROP_ZONE_RADIUS + math.sqrt(AIRDROP_FOOD_MASS) * 2.2
        candidates = ([(600, 500), (MAP_W - margin, MAP_H - margin)]
                      + [(750, 500)] * (SPAWN_CANDIDATES - 2))
        with patch("server.src.game.world.random.uniform",
                   side_effect=[coordinate for point in candidates for coordinate in point]) as sample:
            pickup = Pickup(self.world._next_id(), 500, 500, 36,
                            kind="event", variant="ufo_airdrop")
            self.assertTrue(self.world._spawn_event("ufo_airdrop", self.owner, pickup))
        self.assertEqual(sample.call_count, 2 * SPAWN_CANDIDATES)
        drop = self.world.airdrop
        self.assertIsNotNone(drop)
        self.assertEqual((drop.x, drop.y), candidates[1])
        self.assertGreaterEqual(drop.x, margin)
        self.assertLessEqual(drop.x, MAP_W - margin)
        self.assertGreaterEqual(drop.y, margin)
        self.assertLessEqual(drop.y, MAP_H - margin)

    def test_npc_rules_and_reverse_damage(self) -> None:
        ghost = Ghost(self.world._next_id(), 500, 500, 64, owner_id="owner")
        mass = self.owner.total_mass
        ghost.on_hit_player(self.owner, self.world)
        self.assertEqual(self.owner.total_mass, mass)
        self.assertTrue(self.activate("reverse"))
        food = Food(self.world._next_id(), 500, 500, 4, color="#fff")
        self.world.foods = [food]
        pacman = PacMan(self.world._next_id(), 500, 500, 64, owner_id="owner")
        before = self.owner.total_mass
        pacman.update(0.03, self.world)
        self.assertEqual(self.owner.total_mass, before)
        self.assertEqual(pacman.carried_mass, 4)
        self.assertEqual(self.world.foods, [])

    def test_chain_chomp_uses_current_mass(self) -> None:
        self.owner.max_mass = self.owner.score = 1000
        self.rival.cells[0].mass = 250
        chomp = ChainChomp(self.world._next_id(), 650, 500, 64, owner_id="rival")
        chomp.update(0.1, self.world)
        self.assertGreater(chomp.x, 650)

    def test_chomper_collects_beyond_200_until_owner_recalls(self) -> None:
        chomper = PacMan(self.world._next_id(), 620, 500, 64, owner_id="owner")
        self.world.npcs = [chomper]
        self.world.foods = [Food(self.world._next_id(), 620, 500, 36,
                                 color="#fff", tier="large") for _ in range(4)]
        before = self.owner.total_mass
        chomper.update(0.03, self.world)
        self.assertEqual(chomper.state, "active")
        self.assertEqual(chomper.mass, 208)
        self.assertEqual(chomper.carried_mass, 144)
        self.assertEqual(self.owner.total_mass, before)
        chomper.age_ms = chomper.duration_ms + 1_000
        self.world._tick_events(0)
        self.assertEqual(chomper.state, "active")
        self.assertTrue(self.world.recall_npc("owner", chomper.id))
        for _ in range(40):
            chomper.update(1 / 30, self.world)
            if chomper.state == "fading":
                break
        self.assertEqual(chomper.state, "fading")
        self.assertEqual(self.owner.total_mass, before + 144)
        self.assertEqual(chomper.carried_mass, 0)

    def test_chomper_seeks_only_food_in_its_spawn_area(self) -> None:
        self.assertGreater(CHOMPER_HOME_RADIUS, 420)
        chomper = PacMan(self.world._next_id(), 620, 500, 64, owner_id="owner")
        local = Food(self.world._next_id(), 610, 500, 4, color="#fff")
        remote = Food(self.world._next_id(), 620 + CHOMPER_HOME_RADIUS + 30, 500,
                      4, color="#fff")
        self.world.foods = [local, remote]
        self.assertEqual((chomper.home_x, chomper.home_y), (620, 500))
        chomper.update(1 / 30, self.world)
        self.assertLess(chomper.vx, 0)
        self.assertNotIn(local, self.world.foods)
        self.assertIn(remote, self.world.foods)
        chomper.x = chomper.home_x + CHOMPER_HOME_RADIUS - 1
        self.world.foods = [remote]
        for _ in range(90):
            chomper.update(1 / 30, self.world)
            self.assertLessEqual(math.hypot(chomper.x - chomper.home_x,
                                            chomper.y - chomper.home_y), CHOMPER_HOME_RADIUS + 1e-6)
        self.assertIn(remote, self.world.foods)

    def test_chomper_collects_food_beyond_old_home_radius(self) -> None:
        chomper = PacMan(self.world._next_id(), 900, 700, 64, owner_id="owner")
        food = Food(self.world._next_id(), 900 + 500, 700, 36, color="#fff")
        self.world.foods = [food]
        for _ in range(250):
            chomper.update(1 / 30, self.world)
            if food not in self.world.foods:
                break
        self.assertNotIn(food, self.world.foods)
        self.assertEqual(chomper.state, "active")
        self.assertLessEqual(math.hypot(chomper.x - chomper.home_x,
                                        chomper.y - chomper.home_y), CHOMPER_HOME_RADIUS)

    def test_ghost_steals_one_opponent_chomper_then_returns(self) -> None:
        chomper = PacMan(self.world._next_id(), 560, 500, 114,
                         owner_id="rival", carried_mass=50)
        ghost = Ghost(self.world._next_id(), 560, 500, 64, owner_id="owner")
        self.world.npcs = [chomper, ghost]
        before = self.owner.total_mass
        ghost.update(0.03, self.world)
        self.assertEqual(chomper.state, "defeated")
        self.assertEqual(ghost.state, "returning")
        self.assertEqual(ghost.carried_mass, 50)
        ghost_wire = next(npc for npc in self.world.to_snapshot()["npcs"] if npc["id"] == ghost.id)
        self.assertEqual((ghost_wire["state"], ghost_wire["carriedMass"], ghost_wire["event"]),
                         ("returning", 50, "stole"))
        for _ in range(40):
            ghost.update(1 / 30, self.world)
            if ghost.state == "fading":
                break
        self.assertEqual(ghost.state, "fading")
        self.assertEqual(self.owner.total_mass, before + 50)
        self.assertEqual(chomper.carried_mass, 0)

    def test_orb_blasts_all_nearby_cells_with_linear_falloff_and_score_floor(self) -> None:
        primary = self.owner.cells[0]
        primary.mass = 300
        other = Cell(self.world._next_id(), 600, 500, 190, owner_id="owner")
        edge = Cell(self.world._next_id(), 500 + ORB_BLAST_RADIUS, 500, 50, owner_id="owner")
        self.owner.cells.extend((other, edge))
        self.owner.max_mass = 500
        self.owner.score = 500
        rival_cell = self.rival.cells[0]
        rival_cell.x, rival_cell.y, rival_cell.mass = 660, 500, 250
        self.rival.on_mass_gain()
        orb = ChainChomp(self.world._next_id(), 500, 500, 64)
        self.world.npcs = [orb]
        orb.on_hit_cell(primary, self.world)
        self.assertEqual(orb.state, "telegraph")
        self.world.elapsed_ms += 700
        orb.update(1 / 30, self.world)
        self.assertEqual(orb.state, "exploded")
        self.assertEqual(primary.mass, 100)
        self.assertAlmostEqual(other.mass, 52.5)
        self.assertEqual(edge.mass, 50)
        self.assertAlmostEqual(rival_cell.mass, 150)
        self.assertEqual(self.owner.score, 250)
        self.assertEqual(self.rival.score, 150)
        self.assertEqual(orb.anchor_x, 500)

    def test_orb_last_cell_respawns_and_still_loses_exact_mass_under_reverse(self) -> None:
        original = self.owner.cells[0]
        original.mass = 120
        self.owner.max_mass = 400
        self.owner.score = 210
        self.owner.active_effects["reverse"] = 10_000
        orb = ChainChomp(self.world._next_id(), original.x, original.y, 64)
        orb.on_hit_cell(original, self.world)
        self.world.elapsed_ms += 700
        orb.update(1 / 30, self.world)
        self.assertNotEqual(self.owner.cells[0].id, original.id)
        self.assertEqual(self.owner.cells[0].mass, 100)
        self.assertEqual(self.owner.score, 200)

    def test_shell_spawns_along_owner_motion_at_boosted_speed_with_launch_grace(self) -> None:
        self.owner.cells[0].vx, self.owner.cells[0].vy = 120, 40
        pickup = Pickup(self.world._next_id(), 500, 500, 36,
                        kind="event", variant="koopa_shell")
        self.assertTrue(self.world._spawn_event("koopa_shell", self.owner, pickup))
        shell = self.world.npcs[0]
        dot = shell.vx * self.owner.cells[0].vx + shell.vy * self.owner.cells[0].vy
        self.assertAlmostEqual(dot / (math.hypot(shell.vx, shell.vy) *
                                     math.hypot(self.owner.cells[0].vx, self.owner.cells[0].vy)), 1)
        self.assertAlmostEqual(math.hypot(shell.vx, shell.vy), SHELL_LAUNCH_SPEED)
        self.assertEqual(SHELL_LAUNCH_SPEED, 2200)
        self.assertEqual(shell.owner_grace_until_ms, self.world.elapsed_ms + 500)
        self.world._resolve_npc_contacts()
        self.assertIsNone(shell.event)

    def test_shell_loses_only_ten_percent_kinetic_energy_per_wall_bounce(self) -> None:
        shell = KoopaShell(self.world._next_id(), MAP_W - 35, MAP_H / 2, 64,
                           vx=1200, vy=500)
        self.world.npcs = [shell]
        initial_speed = math.hypot(shell.vx, shell.vy)
        shell.update(0.001, self.world)
        self.assertAlmostEqual(math.hypot(shell.vx, shell.vy), initial_speed)
        shell.update(1 / 30, self.world)
        self.assertLess(shell.vx, 0)
        self.assertGreater(shell.vy, 0)
        self.assertAlmostEqual(math.hypot(shell.vx, shell.vy) ** 2 / initial_speed ** 2,
                               0.9, places=9)
        shell.x = shell.radius + 1
        first_bounce_speed = math.hypot(shell.vx, shell.vy)
        shell.update(1 / 30, self.world)
        self.assertGreater(shell.vx, 0)
        self.assertAlmostEqual(math.hypot(shell.vx, shell.vy) ** 2 / first_bounce_speed ** 2,
                               0.9, places=9)
        snap = next(npc for npc in self.world.to_snapshot()["npcs"] if npc["id"] == shell.id)
        self.assertAlmostEqual(math.hypot(snap["vx"], snap["vy"]),
                               math.hypot(shell.vx, shell.vy), delta=0.02)

    def test_shell_corner_contact_counts_as_two_wall_bounces(self) -> None:
        shell = KoopaShell(self.world._next_id(), MAP_W - 30, MAP_H - 30, 64,
                           vx=1200, vy=1200)
        initial_energy = shell.vx ** 2 + shell.vy ** 2
        shell.update(1 / 30, self.world)
        self.assertLess(shell.vx, 0)
        self.assertLess(shell.vy, 0)
        self.assertAlmostEqual((shell.vx ** 2 + shell.vy ** 2) / initial_energy,
                               0.9 ** 2, places=9)

    def test_manual_recall_is_owner_only(self) -> None:
        chomper = PacMan(self.world._next_id(), 650, 500, 80,
                         owner_id="owner", carried_mass=16)
        self.world.npcs = [chomper]
        self.assertFalse(self.world.recall_npc("rival", chomper.id))
        self.assertTrue(self.world.recall_npc("owner", chomper.id))
        self.assertEqual(chomper.state, "returning")
        self.assertFalse(self.world.recall_npc("owner", chomper.id))

    def test_fast_shell_hit_scales_mass_loss_and_cools_down_per_cell(self) -> None:
        cell = self.owner.cells[0]
        shell = KoopaShell(self.world._next_id(), 460, 500, 64,
                           owner_id="rival", vx=400, vy=0)
        before = cell.mass
        shell.on_hit_cell(self.owner, cell, self.world)
        loss = before - cell.mass
        self.assertGreater(loss, 0)
        self.assertAlmostEqual(loss, before * 0.15 * (400 - 120) / (700 - 120))
        self.assertAlmostEqual(sum(food.mass for food in self.world.foods), loss)
        self.assertGreater(cell.vx, 0)
        shell.vx = 400
        shell.on_hit_cell(self.owner, cell, self.world)
        self.assertEqual(cell.mass, before - loss)
        second = Cell(self.world._next_id(), 500, 500, 100, owner_id="rival")
        shell.on_hit_cell(self.rival, second, self.world)
        self.assertEqual(second.mass, 100)
        self.assertEqual(second.vx, 0)

    def test_shell_uncapped_loss_and_normal_magnet_immunity(self) -> None:
        cell = self.owner.cells[0]
        cell.mass = 1_000
        self.owner.on_mass_gain()
        self.owner.active_effects["magnet"] = 40_000
        shell = KoopaShell(self.world._next_id(), 460, 500, 64,
                           owner_id="rival", vx=900, vy=0)
        shell.on_hit_cell(self.owner, cell, self.world)
        self.assertEqual(len(self.owner.cells), 1)
        self.assertAlmostEqual(cell.mass, 850)
        self.assertAlmostEqual(sum(food.mass for food in self.world.foods), 150)
        self.assertEqual(self.owner.score, 850)

    def test_shell_destroys_too_small_cell_and_respects_totem_and_floor(self) -> None:
        cell = self.owner.cells[0]
        cell.mass = 21
        self.owner.max_mass = 400
        self.owner.score = 210
        shell = KoopaShell(self.world._next_id(), 460, 500, 64,
                           owner_id="rival", vx=900, vy=0)
        shell.on_hit_cell(self.owner, cell, self.world)
        self.assertNotIn(cell, self.owner.cells)
        self.assertEqual(self.owner.cells[0].mass, 100)
        self.assertEqual(self.owner.score, 200)
        self.assertAlmostEqual(sum(food.mass for food in self.world.foods), 3.15)

        rescued = self.owner.cells[0]
        rescued.x, rescued.y, rescued.mass = 500, 500, 21
        self.owner.score = 210
        self.world.armed_totems.add("owner")
        self.world.elapsed_ms += 500
        shell.x, shell.y, shell.vx, shell.vy = 460, 500, 900, 0
        food_before = sum(food.mass for food in self.world.foods)
        shell.on_hit_cell(self.owner, rescued, self.world)
        self.assertNotIn("owner", self.world.armed_totems)
        self.assertNotIn(rescued, self.owner.cells)
        self.assertEqual(self.owner.score, 210)
        self.assertEqual(sum(food.mass for food in self.world.foods), food_before)

    def test_shell_splits_surviving_cell_into_two_or_three_with_cooldown(self) -> None:
        for speed, expected_count in ((800, 2), (1_300, 3)):
            with self.subTest(speed=speed):
                world = GameWorld()
                player = world.add_player("target")
                world.start_match()
                player.cells[0].x, player.cells[0].y = 500, 500
                player.cells[0].mass = 200
                player.on_mass_gain()
                world.foods.clear()
                shell = KoopaShell(world._next_id(), 460, 500, 64,
                                   owner_id="other", vx=speed, vy=0)
                shell.on_hit_cell(player, player.cells[0], world)
                self.assertEqual(len(player.cells), expected_count)
                self.assertAlmostEqual(player.total_mass, 170)
                self.assertAlmostEqual(sum(food.mass for food in world.foods), 30)
                self.assertTrue(all(cell.merge_at > world.elapsed_ms and
                                    math.hypot(cell.split_impulse_x, cell.split_impulse_y) > 0
                                    for cell in player.cells))
                self.assertEqual(len(world.pair_cooldowns),
                                 expected_count * (expected_count - 1) // 2)

    def test_snapshot_and_reconnection_keep_state(self) -> None:
        self.assertTrue(self.activate("reverse"))
        self.owner.inventory["reverse"] = True
        self.owner.inventory["skip"] = True
        self.world.armed_totems.add("owner")
        snapshot = self.world.to_snapshot()
        StateMessage.model_validate(snapshot)
        own = next(p for p in snapshot["players"] if p["sessionId"] == "owner")
        self.assertIn("reverse", own["activeEffects"])
        self.assertTrue(own["inventory"]["reverse"])
        self.assertTrue(own["inventory"]["skip"])
        self.assertTrue(own["armedTotem"])
        self.assertEqual(snapshot["worldTimeMs"], self.world.elapsed_ms)
        self.assertEqual(own["activeEffects"]["reverse"]["durationMs"], 10_000)
        self.assertEqual(own["activeEffects"]["reverse"]["expiresAtMs"], self.owner.active_effects["reverse"])
        self.owner.is_connected = False
        same = self.world.add_player("owner", "changed")
        self.assertIs(same, self.owner)
        self.assertTrue(same.is_connected)
        self.assertIn("reverse", same.active_effects)
        self.assertTrue(same.inventory["reverse"])
        self.assertTrue(same.inventory["skip"])
        self.assertIn("owner", self.world.armed_totems)


class MovementTest(unittest.TestCase):
    def setUp(self) -> None:
        self.world = GameWorld()
        self.player = self.world.add_player("moving")
        self.world.start_match()
        self.world.foods.clear()
        self.world.pickups.clear()
        self.world._refill_food = lambda: None

    def arrange(self, count: int, masses: list[float] | None = None) -> None:
        self.player.cells.clear()
        for index in range(count):
            angle = 2 * math.pi * index / count
            self.player.cells.append(Cell(
                self.world._next_id(), 800 + math.cos(angle) * (95 if count > 1 else 0),
                700 + math.sin(angle) * (95 if count > 1 else 0),
                masses[index] if masses else 100,
                owner_id="moving", merge_at=MERGE_COOLDOWN_MS + 30_000,
            ))

    def advance(self, ticks: int) -> None:
        for _ in range(ticks):
            self.world.tick(1 / 30)

    def test_each_cell_moves_at_one_two_four_and_maximum_count(self) -> None:
        for count in (1, 2, 4, MAX_CELLS_PER_PLAYER):
            with self.subTest(count=count):
                self.arrange(count)
                before = {cell.id: cell.x for cell in self.player.cells}
                self.player.input_x = 1
                self.advance(20)
                self.assertEqual(len(self.player.cells), count)
                self.assertTrue(all(cell.x - before[cell.id] > 60 for cell in self.player.cells))
                center_x = sum(cell.x * cell.mass for cell in self.player.cells) / self.player.total_mass
                self.assertLess(max(abs(cell.x - center_x) for cell in self.player.cells),
                                CELL_MAX_GROUP_SPREAD)

    def test_mixed_mass_group_stays_bounded_on_a_long_straight_run(self) -> None:
        self.arrange(MAX_CELLS_PER_PLAYER, [40, 60, 80, 100, 120, 160, 200, 280])
        before = {cell.id: cell.x for cell in self.player.cells}
        self.player.input_x = 1
        self.advance(120)
        center_x = sum(cell.x * cell.mass for cell in self.player.cells) / self.player.total_mass
        center_y = sum(cell.y * cell.mass for cell in self.player.cells) / self.player.total_mass
        spread = max(math.hypot(cell.x - center_x, cell.y - center_y) for cell in self.player.cells)
        self.assertLess(spread, CELL_MAX_GROUP_SPREAD)
        self.assertTrue(all(cell.x - before[cell.id] > 700 for cell in self.player.cells))

    def test_overlapping_unequal_cells_separate_without_freezing_or_rigid_motion(self) -> None:
        self.arrange(2, [60, 180])
        first, second = self.player.cells
        first.x, first.y = 800, 700
        second.x, second.y = 825, 700
        before = {cell.id: cell.x for cell in self.player.cells}
        self.player.input_x = 1
        self.advance(18)
        self.assertTrue(all(cell.x > before[cell.id] for cell in self.player.cells))
        self.assertGreater(first.distance_to(second), 25)
        self.assertGreaterEqual(first.distance_to(second) + 1e-5,
                                first.radius + second.radius)
        self.assertLess(first.distance_to(second), CELL_MAX_GROUP_SPREAD)

    def test_own_cells_touch_at_boundary_during_merge_cooldown(self) -> None:
        self.arrange(2)
        first, second = self.player.cells
        first.x, first.y = 800, 700
        second.x, second.y = 805, 700
        self.advance(1)
        self.assertEqual(len(self.player.cells), 2)
        self.assertGreaterEqual(first.distance_to(second) + 1e-5,
                                first.radius + second.radius)

    def test_circling_and_rapid_reversal_remain_responsive(self) -> None:
        self.arrange(4)
        initial = {cell.id: (cell.x, cell.y) for cell in self.player.cells}
        for tick in range(60):
            angle = 2 * math.pi * tick / 60
            self.player.input_x, self.player.input_y = math.cos(angle), math.sin(angle)
            self.world.tick(1 / 30)
        self.assertTrue(all(math.hypot(cell.x - initial[cell.id][0], cell.y - initial[cell.id][1]) > 20
                            for cell in self.player.cells))
        self.player.input_x, self.player.input_y = 1, 0
        self.advance(8)
        self.player.input_x = -1
        self.advance(16)
        self.assertTrue(all(cell.vx < 0 for cell in self.player.cells))
        self.assertTrue(all(math.isfinite(cell.x) and math.isfinite(cell.vx) for cell in self.player.cells))

    def test_release_and_arena_boundary(self) -> None:
        self.arrange(1)
        cell = self.player.cells[0]
        self.player.input_x = 1
        self.advance(10)
        speed_at_release = cell.vx
        self.player.input_x = 0
        self.advance(10)
        self.assertGreater(cell.vx, 1)
        self.assertLess(cell.vx, speed_at_release)
        self.advance(30)
        self.assertLess(abs(cell.vx), 1)
        cell.x = MAP_W - cell.radius - 2
        self.player.input_x = 1
        self.advance(20)
        self.assertLessEqual(cell.x, MAP_W - cell.radius)
        self.assertEqual(cell.vx, 0)

    def test_larger_cells_steer_and_settle_more_slowly(self) -> None:
        self.arrange(1, [100])
        self.player.input_x = 1
        self.world._move_player_cells(self.player, 1 / 30, 0)
        light_acceleration = self.player.cells[0].vx
        self.arrange(1, [400])
        self.world._move_player_cells(self.player, 1 / 30, 0)
        self.assertLess(self.player.cells[0].vx, light_acceleration)

        self.player.input_x = 0
        self.player.cells[0].vx = 120
        self.world._move_player_cells(self.player, 1 / 30, 0)
        heavy_release_speed = self.player.cells[0].vx
        self.arrange(1, [100])
        self.player.cells[0].vx = 120
        self.world._move_player_cells(self.player, 1 / 30, 0)
        self.assertGreater(heavy_release_speed, self.player.cells[0].vx)

    def test_small_cells_accelerate_and_run_substantially_faster(self) -> None:
        def movement_at_mass(mass: float) -> tuple[float, float]:
            self.arrange(1, [mass])
            self.player.input_x = 1
            self.world._move_player_cells(self.player, 1 / 30, 0)
            initial_velocity = self.player.cells[0].vx
            for tick in range(1, 91):
                self.world._move_player_cells(self.player, 1 / 30, tick * 1000 // 30)
            return initial_velocity, self.player.cells[0].vx

        small_acceleration, small_speed = movement_at_mass(25)
        large_acceleration, large_speed = movement_at_mass(300)
        self.assertGreater(small_acceleration, large_acceleration * 1.6)
        self.assertGreater(small_speed, large_speed * 2.5)

    def test_split_impulse_preserves_mass_score_and_settles_into_steering(self) -> None:
        self.arrange(1, [MAX_CELL_MASS])
        self.player.on_mass_gain()
        score = self.player.score
        self.player.input_x = 1
        self.world.tick(1 / 30)
        self.assertEqual(len(self.player.cells), 2)
        self.assertEqual(self.player.total_mass, MAX_CELL_MASS)
        self.assertEqual(self.player.score, score)
        self.assertTrue(all(cell.merge_at > self.world.elapsed_ms for cell in self.player.cells))
        self.advance(15)
        self.assertTrue(all(cell.split_impulse_x == 0 for cell in self.player.cells))
        self.assertTrue(all(cell.vx > 0 for cell in self.player.cells))

    def test_reverse_keeps_movement_and_magnet_equalizes_during_movement(self) -> None:
        self.arrange(4)
        self.player.inventory["reverse"] = True
        self.assertTrue(self.world.use_item("moving", "reverse"))
        self.player.input_x = 1
        before = {cell.id: cell.x for cell in self.player.cells}
        self.advance(10)
        self.assertTrue(all(cell.x > before[cell.id] for cell in self.player.cells))
        mass, score = self.player.total_mass, self.player.score
        self.player.inventory["magnet"] = True
        self.assertTrue(self.world.use_item("moving", "magnet"))
        self.assertEqual((self.player.total_mass, self.player.score), (mass, score))
        self.assertEqual(len(self.player.cells), 4)
        self.assertTrue(all(cell.mass == mass / 4 for cell in self.player.cells))
        self.player.active_effects.pop("reverse")
        self.player.inventory["magnet"] = True
        self.assertTrue(self.world.use_item("moving", "magnet"))
        self.assertEqual(len(self.player.cells), 1)
        merged_x = self.player.cells[0].x
        self.advance(2)
        self.assertEqual(len(self.player.cells), 1)
        center_x = sum(cell.x * cell.mass for cell in self.player.cells) / self.player.total_mass
        self.assertGreater(center_x, merged_x)

    def test_merge_waits_for_cooldown_even_with_cohesion(self) -> None:
        self.arrange(2)
        first, second = self.player.cells
        second.x, second.y = first.x + 5, first.y
        merge_at = int(self.world.elapsed_ms) + MERGE_COOLDOWN_MS
        first.merge_at = second.merge_at = merge_at
        self.world.tick(1 / 30)
        self.assertEqual(len(self.player.cells), 2)
        self.world.elapsed_ms = merge_at
        second.x, second.y = first.x + 5, first.y
        self.world.tick(1 / 30)
        self.assertEqual(len(self.player.cells), 1)
        self.assertEqual(self.player.total_mass, 200)

    def test_chasers_turn_gradually_and_shell_still_bounces(self) -> None:
        self.arrange(1)
        target = PacMan(self.world._next_id(), 800, 700, 64, owner_id="moving")
        self.world.npcs.append(target)
        ghost = Ghost(self.world._next_id(), 700, 700, 64)
        ghost.update(1 / 30, self.world)
        self.assertGreater(ghost.vx, 0)
        target.x = 600
        ghost.update(1 / 30, self.world)
        self.assertGreater(ghost.vx, -40)
        chomp = ChainChomp(self.world._next_id(), 700, 700, 64)
        chomp.update(1 / 30, self.world)
        self.assertGreater(chomp.vx, 0)
        shell = KoopaShell(self.world._next_id(), MAP_W - 18, 700, 64, vx=205, vy=0)
        shell.update(1 / 30, self.world)
        self.assertLess(shell.vx, 0)


class TickSchedulingTest(unittest.TestCase):
    def test_deadlines_stay_on_fixed_grid_after_work_and_overruns(self) -> None:
        interval = 1 / 30
        start = 10.0
        self.assertAlmostEqual(main._next_tick_deadline(start, start + 0.01, interval),
                               start + interval)
        self.assertAlmostEqual(main._next_tick_deadline(start, start + 0.04, interval),
                               start + 2 * interval)
        self.assertAlmostEqual(main._next_tick_deadline(start, start + 0.105, interval),
                               start + 4 * interval)


class PickupCommandTest(unittest.IsolatedAsyncioTestCase):
    def setUp(self) -> None:
        self.world = GameWorld()
        self.player = self.world.add_player("owner")
        self.world.start_match()
        self.world.foods.clear()
        self.world.pickups.clear()
        self.world._refill_food = lambda: None
        self.player.cells[0].x = self.player.cells[0].y = 500

    async def send_use_item(self, variant: str) -> None:
        class Socket:
            def __init__(self) -> None:
                self.messages = iter((
                    json.dumps({"type": "join", "role": "player", "sessionId": "owner"}),
                    json.dumps({"type": "use_item", "itemType": variant}),
                ))
                self.sent = []

            async def accept(self) -> None:
                pass

            async def receive_text(self) -> str:
                try:
                    return next(self.messages)
                except StopIteration:
                    raise WebSocketDisconnect(code=1000)

            async def send_json(self, message: dict) -> None:
                self.sent.append(message)

        socket = Socket()
        with patch.object(main, "world", self.world), patch.object(main, "connections", ConnectionManager()):
            await main.websocket_endpoint(socket)
        self.assertEqual([message["type"] for message in socket.sent[:2]], ["joined", "state"])
        self.assertFalse(any(message.get("code") == "item_unavailable" for message in socket.sent))

    async def check_personal_pickup(self, variant: str) -> None:
        if variant == "magnet":
            self.player.cells[0].merge_at = MERGE_COOLDOWN_MS + 30_000
            self.player.cells.append(Cell(self.world._next_id(), 650, 500, 100,
                                          owner_id="owner", merge_at=MERGE_COOLDOWN_MS + 30_000))
        pickup = Pickup(self.world._next_id(), 500, 500, 36, kind="powerup", variant=variant)
        self.world.pickups.append(pickup)
        initial_mass = self.player.total_mass
        initial_score = self.player.score
        initial_radius = self.world.effective_radius(self.player, self.player.cells[0])

        self.world.tick(0.03)
        self.assertNotIn(pickup, self.world.pickups)
        for _ in range(2):
            snapshot = self.world.to_snapshot()
            owner = next(player for player in snapshot["players"] if player["sessionId"] == "owner")
            self.assertTrue(self.player.inventory[variant])
            self.assertTrue(owner["inventory"][variant])
            self.assertEqual(owner["activeEffects"], {})
            self.assertFalse(owner["armedTotem"])
            self.assertEqual(self.player.active_effects, {})
            self.assertNotIn("owner", self.world.armed_totems)
            self.assertEqual(self.player.mushroom_scale, 1.0)
            self.assertEqual(self.world.effective_radius(self.player, self.player.cells[0]), initial_radius)
            self.assertEqual((self.player.total_mass, self.player.score), (initial_mass, initial_score))
            self.assertEqual(len(self.player.cells), 2 if variant == "magnet" else 1)
            self.assertEqual(EffectResolver.direction(self.player), 1)
            self.assertFalse(EffectResolver.skip_blocks(self.player))
            self.world.tick(1)

        await self.send_use_item(variant)
        self.assertFalse(self.player.inventory[variant])
        if variant == "mushroom":
            self.assertIn("mushroom", self.player.active_effects)
            self.assertGreater(self.player.mushroom_scale, 1.0)
        elif variant == "magnet":
            self.assertEqual(len(self.player.cells), 1)
            self.assertEqual(self.player.total_mass, initial_mass)
        elif variant == "reverse":
            self.assertIn("reverse", self.player.active_effects)
            self.assertEqual(EffectResolver.direction(self.player), 1)
        elif variant == "skip":
            self.assertIn("skip", self.player.active_effects)
            self.assertTrue(EffectResolver.skip_blocks(self.player))
        elif variant == "shooting_star":
            self.assertTrue(self.player.star_flying)
        if variant in ("mushroom", "reverse", "skip"):
            self.assertGreater(self.player.active_effects[variant], self.world.elapsed_ms)

    async def test_mushroom_pickup_waits_for_use_item(self) -> None:
        await self.check_personal_pickup("mushroom")

    async def test_magnet_pickup_waits_for_use_item(self) -> None:
        await self.check_personal_pickup("magnet")

    async def test_reverse_pickup_waits_for_use_item(self) -> None:
        await self.check_personal_pickup("reverse")

    async def test_skip_pickup_waits_for_use_item(self) -> None:
        await self.check_personal_pickup("skip")

    async def test_shooting_star_pickup_waits_for_use_item(self) -> None:
        await self.check_personal_pickup("shooting_star")

    async def test_totem_pickup_arms_without_use_item(self) -> None:
        pickup = Pickup(self.world._next_id(), 500, 500, 36, kind="powerup", variant="totem")
        self.world.pickups.append(pickup)
        self.world.tick(0.03)
        self.assertNotIn(pickup, self.world.pickups)
        self.assertIn("owner", self.world.armed_totems)
        owner = next(player for player in self.world.to_snapshot()["players"]
                     if player["sessionId"] == "owner")
        self.assertTrue(owner["armedTotem"])
        self.assertNotIn("totem", owner["inventory"])
        self.assertFalse(self.world.use_item("owner", "totem"))
        duplicate = Pickup(self.world._next_id(), 500, 500, 36,
                           kind="powerup", variant="totem")
        self.world.pickups.append(duplicate)
        self.world.tick(0.03)
        self.assertIn(duplicate, self.world.pickups)

    async def test_event_box_activates_on_pickup_without_use_item(self) -> None:
        pickup = Pickup(self.world._next_id(), 500, 500, 36, kind="event", variant="ghost")
        self.world.pickups.append(pickup)
        self.world.tick(0.03)
        self.assertNotIn(pickup, self.world.pickups)
        self.assertEqual(len(self.world.npcs), 1)
        self.assertIsInstance(self.world.npcs[0], Ghost)
        self.assertFalse(any(self.player.inventory.values()))


class RewardsTest(unittest.TestCase):
    def test_proportional_rounding_and_zero_score(self) -> None:
        with TemporaryDirectory() as directory:
            db = HistoryDB(Path(directory) / "arena.db")
            results = [{"player_name": str(i), "final_score": score, "max_mass": score, "rank": i + 1}
                       for i, score in enumerate((1, 2, 3))]
            db.save_match(started_at="a", ended_at="b", duration_sec=600, budget_vnd=5001, results=results)
            rewards = [row["reward_vnd"] for row in db.get_recent_matches()[0]["results"]]
            self.assertEqual(rewards, [1000, 2000, 2000])
            self.assertLessEqual(sum(rewards), 5001)
            self.assertEqual(split_rewards([0, 0, 0], 2000), [1000, 1000, 0])
            self.assertEqual(split_rewards([-5, 0, 5], 2001), [0, 0, 2000])

    def test_live_results_match_saved_history(self) -> None:
        with TemporaryDirectory() as directory:
            world = GameWorld()
            for session_id, score in (("a", 1), ("b", 2), ("c", 3)):
                player = world.add_player(session_id, session_id)
                player.score = score
            with patch.object(main, "world", world), patch.object(main, "total_budget", 5001):
                live = main._results()
            ranked = sorted(world.players.values(), key=lambda player: (-player.score, player.session_id))
            db = HistoryDB(Path(directory) / "arena.db")
            db.save_match(
                started_at="a", ended_at="b", duration_sec=600, budget_vnd=5001,
                results=[{"player_name": player.name, "final_score": player.score,
                          "max_mass": player.max_mass, "rank": rank}
                         for rank, player in enumerate(ranked, start=1)],
            )
            saved = db.get_recent_matches()[0]["results"]
            self.assertEqual([entry["giftVnd"] for entry in live["standings"]],
                             [row["reward_vnd"] for row in saved])


class FinalResultsCaptureTest(unittest.IsolatedAsyncioTestCase):
    async def test_live_results_keep_the_saved_final_scores_and_budget(self) -> None:
        with TemporaryDirectory() as directory:
            world = GameWorld()
            first = world.add_player("first", "First")
            second = world.add_player("second", "Second")
            world.start_match()
            first.score, second.score = 1, 3
            world.end_match()
            db = HistoryDB(Path(directory) / "arena.db")
            async def save_in_process(function, *args, **kwargs):
                return function(*args, **kwargs)

            with (patch.object(main, "world", world),
                  patch.object(main, "history_db", db),
                  patch.object(main, "total_budget", 3000),
                  patch.object(main, "match_started_at", datetime.now(timezone.utc)),
                  patch.object(main, "pending_history_saves", set()),
                  patch.object(main.asyncio, "to_thread", save_in_process)):
                live = main._save_ended_match()
                first.score = 999
                main.total_budget = 0
                await asyncio.gather(*main.pending_history_saves)
                saved = db.get_recent_matches()[0]
                self.assertIsNotNone(live)
                assert live is not None
                self.assertEqual(live["totalBudget"], saved["budget_vnd"])
                self.assertEqual([row["score"] for row in live["standings"]],
                                 [row["final_score"] for row in saved["results"]])
                self.assertEqual([row["giftVnd"] for row in live["standings"]],
                                 [row["reward_vnd"] for row in saved["results"]])


class ReconnectionTest(unittest.IsolatedAsyncioTestCase):
    async def test_replaced_socket_cannot_disconnect_reconnected_player(self) -> None:
        class Socket:
            closed = False

            async def close(self, code: int) -> None:
                self.closed = True

        manager = ConnectionManager()
        old = Socket()
        current = Socket()
        await manager.connect(old, "player", "same-session")
        await manager.connect(current, "player", "same-session")
        self.assertTrue(old.closed)
        self.assertIs(manager.players["same-session"], current)
        self.assertIsNone(manager.disconnect(old))
        self.assertIs(manager.players["same-session"], current)


if __name__ == "__main__":
    unittest.main()
