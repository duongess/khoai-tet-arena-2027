"""Regression checks for the authoritative gameplay contract."""

import json
import unittest
from tempfile import TemporaryDirectory
from pathlib import Path
from unittest.mock import patch

from fastapi import WebSocketDisconnect
from pydantic import TypeAdapter, ValidationError

from server.src import main
from server.src.config import AIRDROP_DELAY_MS, MAX_CELL_MASS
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
        self.assertEqual(set(ITEMS), {"mushroom", "magnet", "reverse", "skip", "totem"})
        self.assertEqual(set(EVENTS), {"ghost", "koopa_shell", "pacman", "chain_chomp", "ufo_airdrop"})

    def test_manual_actions_are_rejected_by_protocol(self) -> None:
        adapter = TypeAdapter(ClientMessage)
        for action in ("split", "eject"):
            with self.assertRaises(ValidationError):
                adapter.validate_python({"type": action})
        with self.assertRaises(ValidationError):
            adapter.validate_python({"type": "use_item"})
        with self.assertRaises(ValidationError):
            adapter.validate_python({"type": "use_item", "itemType": "unknown"})
        self.assertEqual(adapter.validate_python({"type": "use_item", "itemType": "reverse"}).item_type, "reverse")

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
        self.assertFalse(self.world.use_item("owner", "magnet"))
        self.assertTrue(self.owner.inventory["magnet"])
        self.assertFalse(self.world.use_item("owner", "skip"))
        self.assertFalse(self.world.use_item("missing", "reverse"))
        self.assertTrue(self.world.use_item("owner", "reverse"))
        self.assertFalse(self.owner.inventory["reverse"])
        self.assertTrue(self.owner.inventory["magnet"])
        self.world.end_match()
        self.assertFalse(self.world.use_item("owner", "magnet"))
        self.assertTrue(self.owner.inventory["magnet"])

    def test_three_effects_and_duplicate_refresh(self) -> None:
        for item in ("reverse", "skip", "mushroom"):
            self.assertTrue(self.activate(item))
        self.assertEqual(set(self.owner.active_effects), {"reverse", "skip", "mushroom"})
        original_scale = self.owner.mushroom_scale
        old_expiry = self.owner.active_effects["mushroom"]
        self.world.tick(1)
        self.assertTrue(self.activate("mushroom"))
        self.assertGreater(self.owner.active_effects["mushroom"], old_expiry)
        self.assertEqual(self.owner.mushroom_scale, original_scale)
        self.assertEqual(set(self.owner.active_effects), {"reverse", "skip", "mushroom"})
        self.world.tick(7.1)
        self.assertIn("reverse", self.owner.active_effects)
        self.assertIn("skip", self.owner.active_effects)
        self.assertIn("mushroom", self.owner.active_effects)
        self.world.tick(1)
        self.assertNotIn("mushroom", self.owner.active_effects)
        self.assertIn("reverse", self.owner.active_effects)
        self.assertIn("skip", self.owner.active_effects)
        self.world.tick(1.1)
        self.assertNotIn("reverse", self.owner.active_effects)
        self.assertNotIn("skip", self.owner.active_effects)
        self.assertNotIn("mushroom", self.owner.active_effects)
        self.assertEqual(self.owner.mushroom_scale, 1.0)

    def test_totem_armed_and_instant_magnet(self) -> None:
        self.assertTrue(self.activate("totem"))
        self.assertIn("owner", self.world.armed_totems)
        self.owner.inventory["totem"] = True
        self.assertFalse(self.world.use_item("owner", "totem"))
        self.assertTrue(self.owner.inventory["totem"])
        self.owner.cells.append(Cell(self.world._next_id(), 650, 500, 100, owner_id="owner"))
        self.assertTrue(self.activate("magnet"))
        self.assertEqual(len(self.owner.cells), 1)
        self.assertNotIn("magnet", self.owner.active_effects)
        self.assertFalse(self.owner.inventory["magnet"])

    def test_reverse_movement_and_food(self) -> None:
        self.assertTrue(self.activate("reverse"))
        self.owner.input_x = 1
        before = self.owner.cells[0].x
        self.world.tick(0.1)
        self.assertLess(self.owner.cells[0].x, before)
        food = Food(self.world._next_id(), self.owner.cells[0].x, self.owner.cells[0].y, 4, color="#fff")
        self.world.foods.append(food)
        mass = self.owner.total_mass
        self.owner.input_x = 0
        self.world.tick(0.03)
        self.assertEqual(self.owner.total_mass, mass - 4)

    def test_reverse_neutralizes_skip_then_skip_resumes(self) -> None:
        self.assertTrue(self.activate("skip"))
        food = Food(self.world._next_id(), 500, 500, 4, color="#fff")
        self.world.foods.append(food)
        self.world.tick(0.03)
        self.assertIn(food, self.world.foods)
        self.assertTrue(self.activate("reverse"))
        self.world.tick(0.03)
        self.assertNotIn(food, self.world.foods)
        self.owner.active_effects.pop("reverse")
        self.assertIn("skip", self.owner.active_effects)

    def test_mushroom_is_visual_and_reverse_inverts_it(self) -> None:
        self.assertTrue(self.activate("mushroom"))
        self.owner.mushroom_scale = 1.25
        actual = self.owner.total_mass
        score = self.owner.score
        normal = self.world.effective_radius(self.owner, self.owner.cells[0])
        self.assertTrue(self.activate("reverse"))
        reversed_radius = self.world.effective_radius(self.owner, self.owner.cells[0])
        self.assertLess(reversed_radius, normal)
        self.assertEqual((self.owner.total_mass, self.owner.score), (actual, score))

    def test_magnet_merge_and_next_gain_split(self) -> None:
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
        self.world.apply_mass_delta(self.owner, self.owner.cells[0], 4)
        self.world.tick(0.03)
        self.assertEqual(len(self.owner.cells), 2)

    def test_magnet_refuses_single_cell_and_reverse_pushes(self) -> None:
        self.assertFalse(self.activate("magnet"))
        self.assertTrue(self.owner.inventory["magnet"])
        self.owner.cells.append(Cell(self.world._next_id(), 550, 500, 100, owner_id="owner"))
        self.assertTrue(self.activate("reverse"))
        before = self.owner.cells[0].distance_to(self.owner.cells[1])
        self.assertTrue(self.activate("magnet"))
        self.assertEqual(len(self.owner.cells), 2)
        self.assertGreater(self.owner.cells[0].distance_to(self.owner.cells[1]), before)

    def test_totem_only_saves_final_cell_and_keeps_history(self) -> None:
        self.assertTrue(self.activate("totem"))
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

    def test_reverse_pvp_is_cooldown_limited(self) -> None:
        self.assertTrue(self.activate("reverse"))
        self.owner.cells[0].mass = 300
        self.owner.on_mass_gain()
        self.rival.cells[0].x, self.rival.cells[0].y = 500, 500
        self.world.tick(0.03)
        mass = self.owner.total_mass
        self.world.tick(0.03)
        self.assertEqual(self.owner.total_mass, mass)
        self.assertEqual(self.rival.total_mass, 100)

    def test_reverse_defender_gains_without_being_consumed(self) -> None:
        self.assertTrue(self.activate("reverse", self.rival))
        self.owner.cells[0].mass = 300
        self.owner.on_mass_gain()
        self.rival.cells[0].x, self.rival.cells[0].y = 500, 500
        self.world.tick(0.03)
        self.assertEqual(self.rival.total_mass, 200)
        self.assertEqual(self.owner.total_mass, 300)
        self.assertEqual(self.rival.score, 200)

    def test_both_reverse_uses_attacker_rule_once(self) -> None:
        self.assertTrue(self.activate("reverse"))
        self.assertTrue(self.activate("reverse", self.rival))
        self.owner.cells[0].mass = 300
        self.owner.on_mass_gain()
        self.rival.cells[0].x, self.rival.cells[0].y = 500, 500
        self.world.tick(0.03)
        self.assertEqual(self.owner.total_mass, 200)
        self.assertEqual(self.rival.total_mass, 100)

    def test_event_box_spawns_npc_and_respects_owner_limit(self) -> None:
        ghost = Pickup(self.world._next_id(), 500, 500, 36, kind="event", variant="ghost")
        shell = Pickup(self.world._next_id(), 500, 500, 36, kind="event", variant="koopa_shell")
        self.world.pickups = [ghost, shell]
        self.world.tick(0.03)
        self.assertEqual(len(self.world.npcs), 1)
        self.assertIsInstance(self.world.npcs[0], Ghost)
        self.assertIn(shell, self.world.pickups)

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
        self.assertIsNotNone(self.world.to_snapshot()["airdrop"])
        self.world.tick(AIRDROP_DELAY_MS / 1000)
        self.assertIsNone(self.world.airdrop)
        self.assertEqual(len(self.world.foods), 20)
        self.assertTrue(all(food.mass == 20 for food in self.world.foods))

    def test_npc_rules_and_reverse_damage(self) -> None:
        ghost = Ghost(self.world._next_id(), 500, 500, 64, owner_id="owner")
        mass = self.owner.total_mass
        ghost.on_hit_player(self.owner, self.world)
        self.assertEqual(self.owner.total_mass, mass)
        shell = KoopaShell(self.world._next_id(), 500, 500, 64, owner_id="owner", vx=0, vy=0)
        self.assertTrue(self.activate("reverse"))
        shell.on_hit_player(self.owner, self.world)
        self.assertGreater(self.owner.total_mass, mass)
        food = Food(self.world._next_id(), 500, 500, 4, color="#fff")
        self.world.foods = [food]
        pacman = PacMan(self.world._next_id(), 500, 500, 64, owner_id="owner")
        before = self.owner.total_mass
        pacman.update(0.03, self.world)
        self.assertLess(self.owner.total_mass, before)
        self.assertEqual(self.world.foods, [])

    def test_chain_chomp_uses_current_mass(self) -> None:
        self.owner.max_mass = self.owner.score = 1000
        self.rival.cells[0].mass = 250
        chomp = ChainChomp(self.world._next_id(), 650, 500, 64, owner_id="rival")
        chomp.update(0.1, self.world)
        self.assertGreater(chomp.x, 650)

    def test_snapshot_and_reconnection_keep_state(self) -> None:
        self.assertTrue(self.activate("reverse"))
        self.owner.inventory["reverse"] = True
        self.owner.inventory["skip"] = True
        self.assertTrue(self.activate("totem"))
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
            self.player.cells.append(Cell(self.world._next_id(), 650, 500, 100, owner_id="owner"))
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
            self.assertNotEqual(self.player.mushroom_scale, 1.0)
        elif variant == "magnet":
            self.assertEqual(len(self.player.cells), 1)
            self.assertEqual(self.player.total_mass, initial_mass)
        elif variant == "reverse":
            self.assertIn("reverse", self.player.active_effects)
            self.assertEqual(EffectResolver.direction(self.player), -1)
        elif variant == "skip":
            self.assertIn("skip", self.player.active_effects)
            self.assertTrue(EffectResolver.skip_blocks(self.player))
        else:
            self.assertIn("owner", self.world.armed_totems)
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

    async def test_totem_pickup_waits_for_use_item(self) -> None:
        await self.check_personal_pickup("totem")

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
            self.assertEqual(db._rewards([{**row, "final_score": 0} for row in results], 2000),
                             [1000, 1000, 0])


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
