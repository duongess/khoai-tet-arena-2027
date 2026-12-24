"""Gameplay checks for item, event, and protected score interactions."""

import math
import unittest

from server.src.config import MAP_W
from server.src.game.entities.food import Food
from server.src.game.entities.pickup import Pickup
from server.src.game.npcs.chomper import Chomper
from server.src.game.npcs.ghost import Ghost
from server.src.game.npcs.orb import Orb
from server.src.game.npcs.shell import Shell
from server.src.game.world import GameWorld


class PowerUpsAndNpcsTest(unittest.TestCase):
    def setUp(self) -> None:
        self.world = GameWorld()
        self.owner = self.world.add_player("owner")
        self.rival = self.world.add_player("rival")
        self.world.start_match()
        self.world.foods.clear()
        self.world.pickups.clear()
        self.owner.cells[0].x, self.owner.cells[0].y = 500, 500
        self.rival.cells[0].x, self.rival.cells[0].y = 700, 500

    def activate(self, variant: str) -> None:
        self.owner.held_item = variant
        self.assertTrue(self.world.use_item(self.owner.session_id))

    def test_speed_boost_expires(self) -> None:
        self.activate("ember_stride")
        self.owner.input_x = 1
        self.world.tick(0.1)
        self.assertGreater(self.owner.cells[0].x, 515)
        self.world.tick(8)
        self.assertIsNone(self.owner.active_effect)

    def test_magnet_collects_food_without_direct_contact(self) -> None:
        self.activate("harvest_pull")
        food = Food(self.world._next_id(), 650, 500, 4, color="#fff")
        self.world.foods.append(food)
        self.world.tick(0.5)
        self.assertNotIn(food, self.world.foods)
        self.assertGreater(self.owner.total_mass, 100)

    def test_reverse_changes_nearby_rival_direction(self) -> None:
        self.activate("mirror_twist")
        self.rival.input_x = 1
        before = self.rival.cells[0].x
        self.world.tick(0.1)
        self.assertLess(self.rival.cells[0].x, before)

    def test_skip_stuns_and_pushes_without_changing_score(self) -> None:
        self.rival.max_mass = 300
        self.rival.score = 160
        before = self.rival.cells[0].x
        self.activate("spring_skip")
        self.assertGreater(self.rival.cells[0].x, before)
        self.assertGreater(self.world.stunned_until[self.rival.session_id], self.world.elapsed_ms)
        self.assertEqual(self.rival.score, 160)
        self.world.tick(0.1)
        self.assertGreaterEqual(self.rival.score, int(self.rival.max_mass / 2))

    def test_totem_owner_fatal_hit_preserves_score_floor(self) -> None:
        self.owner.max_mass = 300
        self.owner.score = 170
        self.owner.cells[0].mass = 40
        self.rival.cells[0].mass = 220
        self.activate("dawn_totem")
        self.rival.cells[0].x = self.owner.cells[0].x
        self.rival.cells[0].y = self.owner.cells[0].y
        self.world.tick(0.03)
        self.assertNotIn(self.owner.session_id, self.world.armed_totems)
        self.assertGreater(self.world.shielded_until[self.owner.session_id], self.world.elapsed_ms)
        self.assertEqual(self.owner.total_mass, 100)
        self.assertGreaterEqual(self.owner.score, int(self.owner.max_mass / 2))
        score = self.owner.score
        self.world.damage_player(self.owner, 0.2)
        self.assertEqual(self.owner.score, score)

    def test_event_pickup_spawns_npc_and_periodic_pickups(self) -> None:
        pickup = Pickup(self.world._next_id(), 500, 500, 36, kind="event", variant="chained_orb")
        self.world.pickups.append(pickup)
        self.world.tick(0.03)
        self.assertEqual(len(self.world.npcs), 1)
        self.assertIsInstance(self.world.npcs[0], Orb)
        snapshot = self.world.to_snapshot()["npcs"][0]
        self.assertEqual(snapshot["anchorX"], 500)
        self.world.tick(9)
        self.assertGreaterEqual(len(self.world.pickups), 1)

    def test_powerup_pickup_fills_inventory_and_activates(self) -> None:
        pickup = Pickup(self.world._next_id(), 500, 500, 36, kind="powerup", variant="ember_stride")
        self.world.pickups.append(pickup)
        self.world.tick(0.03)
        self.assertEqual(self.owner.held_item, "ember_stride")
        self.assertNotIn(pickup, self.world.pickups)
        self.assertTrue(self.world.use_item(self.owner.session_id))
        self.assertEqual(self.owner.active_effect, "ember_stride")
        self.assertFalse(self.world.use_item(self.owner.session_id))

    def test_npc_damage_stops_at_score_floor(self) -> None:
        self.owner.max_mass = 300
        self.owner.score = 170
        for _ in range(20):
            self.world.damage_player(self.owner, 0.2)
        self.assertGreaterEqual(self.owner.score, 150)

    def test_npc_collision_ticks_apply_damage_with_cooldown(self) -> None:
        self.owner.max_mass = 300
        self.owner.score = 170
        shell = Shell(self.world._next_id(), 500, 500, 64, vx=0, vy=0)
        self.world.npcs.append(shell)
        self.world.tick(0.03)
        damaged_mass = self.owner.total_mass
        self.assertLess(damaged_mass, 100)
        self.assertGreaterEqual(self.owner.score, 150)
        self.world.tick(0.03)
        self.assertEqual(self.owner.total_mass, damaged_mass)

    def test_npc_motion_and_food_consumption(self) -> None:
        ghost = Ghost(self.world._next_id(), 300, 500, 64)
        self.owner.score = 200
        ghost.update(0.1, self.world)
        self.assertGreater(ghost.x, 300)

        shell = Shell(self.world._next_id(), MAP_W - 18, 500, 64)
        shell.update(0.1, self.world)
        self.assertLess(shell.vx, 0)

        orb = Orb(self.world._next_id(), 0, 0, 64, anchor_x=500, anchor_y=500)
        orb.update(math.pi / 1.8, self.world)
        self.assertAlmostEqual(math.hypot(orb.x - 500, orb.y - 500), orb.orbit_radius)

        chomper = Chomper(self.world._next_id(), 500, 500, 64, owner_id=self.owner.session_id)
        food = Food(self.world._next_id(), 500, 500, 4, color="#fff")
        self.world.foods.append(food)
        before = self.owner.total_mass
        chomper.update(0.03, self.world)
        self.assertNotIn(food, self.world.foods)
        self.assertEqual(self.owner.total_mass, before + 2)


if __name__ == "__main__":
    unittest.main()
