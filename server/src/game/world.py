"""Authoritative arena simulation and client snapshots."""

from __future__ import annotations

import math
import random
from typing import Literal

from ..config import (
    EAT_RATIO,
    FOOD_COUNT,
    MAP_H,
    MAP_W,
    MATCH_DURATION_SEC,
    MAX_CELLS_PER_PLAYER,
    MERGE_COOLDOWN_MS,
    PLAYER_COLORS,
    START_MASS,
)
from ..protocol import (
    CellSnapshot,
    FoodSnapshot,
    NpcSnapshot,
    PickupSnapshot,
    PlayerSnapshot,
    StateMessage,
)
from .entities.cell import Cell
from .entities.food import Food
from .entities.pickup import Pickup
from .items.base import PowerUp
from .items.magnet import Magnet
from .items.reverse import Reverse
from .items.skip import Skip
from .items.speed_boost import SpeedBoost
from .items.totem import Totem
from .npcs.base import Npc
from .npcs.chomper import Chomper
from .npcs.ghost import Ghost
from .npcs.orb import Orb
from .npcs.shell import Shell
from .player import Player


ITEMS: dict[str, type[PowerUp]] = {
    "ember_stride": SpeedBoost,
    "harvest_pull": Magnet,
    "mirror_twist": Reverse,
    "spring_skip": Skip,
    "dawn_totem": Totem,
}
EVENTS: dict[str, type[Npc]] = {
    "lantern_ghost": Ghost,
    "spinning_shell": Shell,
    "chomper": Chomper,
    "chained_orb": Orb,
}
PICKUP_INTERVAL_MS = 9_000
MAX_PICKUPS = 6
MAX_NPCS = 5
SHIELD_MS = 3_000


class GameWorld:
    """Own all mutable match state; callers mutate it on the event loop."""

    def __init__(self) -> None:
        self.phase: Literal["lobby", "playing", "ended"] = "lobby"
        self.players: dict[str, Player] = {}
        self.foods: list[Food] = []
        self.pickups: list[Pickup] = []
        self.npcs: list[Npc] = []
        self.time_left = float(MATCH_DURATION_SEC)
        self.next_entity_id = 1
        self.pair_cooldowns: dict[tuple[int, int], int] = {}
        self.elapsed_ms = 0.0
        self.next_pickup_at_ms = float(PICKUP_INTERVAL_MS)
        self.active_items: dict[str, tuple[PowerUp, float]] = {}
        self.armed_totems: set[str] = set()
        self.reversed_until: dict[str, float] = {}
        self.stunned_until: dict[str, float] = {}
        self.shielded_until: dict[str, float] = {}
        self._refill_food()

    def _next_id(self) -> int:
        entity_id = self.next_entity_id
        self.next_entity_id += 1
        return entity_id

    @staticmethod
    def _clamp(cell: Cell) -> None:
        radius = cell.radius
        cell.x = max(radius, min(MAP_W - radius, cell.x))
        cell.y = max(radius, min(MAP_H - radius, cell.y))

    def _spawn_player(self, player: Player) -> None:
        radius = math.sqrt(START_MASS) * 2.2
        player.respawn(
            self._next_id(),
            random.uniform(radius, MAP_W - radius),
            random.uniform(radius, MAP_H - radius),
            START_MASS,
        )

    def add_player(self, session_id: str, name: str | None = None) -> Player:
        """Restore an existing session or add a player with a fresh cell."""
        if session_id in self.players:
            player = self.players[session_id]
            player.is_connected = True
            return player
        player = Player(
            session_id=session_id,
            name=(name or "Player").strip()[:32] or "Player",
            color=PLAYER_COLORS[len(self.players) % len(PLAYER_COLORS)],
        )
        self.players[session_id] = player
        self._spawn_player(player)
        return player

    def start_match(self, duration_sec: int = MATCH_DURATION_SEC) -> None:
        """Begin a fresh match with the already joined players."""
        self.phase = "playing"
        self.time_left = float(duration_sec)
        self.elapsed_ms = 0.0
        self.next_pickup_at_ms = float(PICKUP_INTERVAL_MS)
        self.pair_cooldowns.clear()
        self.active_items.clear()
        self.armed_totems.clear()
        self.reversed_until.clear()
        self.stunned_until.clear()
        self.shielded_until.clear()
        self.foods.clear()
        self.pickups.clear()
        self.npcs.clear()
        self._refill_food()
        for player in self.players.values():
            player.cells.clear()
            player.input_x = player.input_y = 0.0
            player.max_mass = player.score = 0.0
            player.held_item = player.active_effect = None
            self._spawn_player(player)
        for _ in range(3):
            self._spawn_pickup()

    def end_match(self) -> None:
        """Freeze simulation at the current standings."""
        if self.phase == "playing":
            self.phase = "ended"

    def _refill_food(self) -> None:
        missing = FOOD_COUNT - sum(not food.from_eject for food in self.foods)
        for _ in range(max(missing, 0)):
            self.foods.append(
                Food(
                    self._next_id(),
                    random.uniform(8, MAP_W - 8),
                    random.uniform(8, MAP_H - 8),
                    4,
                    color=random.choice(PLAYER_COLORS),
                )
            )

    def _spawn_pickup(self) -> None:
        if len(self.pickups) >= MAX_PICKUPS:
            return
        kind = "event" if random.random() < 0.3 else "powerup"
        variant = random.choice(tuple(EVENTS if kind == "event" else ITEMS))
        self.pickups.append(Pickup(
            self._next_id(), random.uniform(100, MAP_W - 100),
            random.uniform(100, MAP_H - 100), 36, kind=kind, variant=variant,
        ))

    def _spawn_event(self, variant: str, owner: Player, pickup: Pickup) -> bool:
        if len(self.npcs) >= MAX_NPCS or any(npc.owner_id == owner.session_id for npc in self.npcs):
            return False
        npc_type = EVENTS.get(variant)
        if npc_type is None:
            return False
        npc = npc_type(self._next_id(), pickup.x, pickup.y, 64, owner_id=owner.session_id)
        if isinstance(npc, Orb):
            npc.anchor_x, npc.anchor_y = pickup.x, pickup.y
        self.npcs.append(npc)
        return True

    def use_item(self, session_id: str) -> bool:
        """Activate the held item when its owner has no active power-up."""
        player = self.players.get(session_id)
        if self.phase != "playing" or player is None or not player.held_item or session_id in self.active_items:
            return False
        item_type = ITEMS.get(player.held_item)
        if item_type is None:
            return False
        item = item_type()
        player.held_item = None
        item.activate(player, self)
        self.active_items[session_id] = (item, self.elapsed_ms + item.duration_ms if item.duration_ms else float("inf"))
        return True

    def _save_with_totem(self, player: Player) -> bool:
        if player.session_id not in self.armed_totems:
            return False
        self.armed_totems.remove(player.session_id)
        item, _ = self.active_items.pop(player.session_id, (None, 0))
        if item:
            item.on_expire(player)
        self._spawn_player(player)
        self.shielded_until[player.session_id] = self.elapsed_ms + SHIELD_MS
        return True

    def damage_player(self, player: Player, fraction: float) -> None:
        """Apply NPC mass damage while keeping the PvP score floor intact."""
        if not player.cells or self.shielded_until.get(player.session_id, 0) > self.elapsed_ms:
            return
        cell = max(player.cells, key=lambda entry: entry.mass)
        loss = max(1.0, player.total_mass * fraction)
        if len(player.cells) == 1 and cell.mass - loss < 20:
            if not self._save_with_totem(player):
                player.on_pvp_loss(cell.mass)
                self._spawn_player(player)
            return
        loss = min(loss, cell.mass - 20)
        if loss > 0:
            cell.mass -= loss
            player.on_pvp_loss(loss)

    def _tick_items_and_npcs(self, dt: float) -> None:
        for session_id, (item, expiry) in tuple(self.active_items.items()):
            if self.elapsed_ms >= expiry:
                item.on_expire(self.players[session_id])
                del self.active_items[session_id]
        while self.elapsed_ms >= self.next_pickup_at_ms:
            self._spawn_pickup()
            self.next_pickup_at_ms += PICKUP_INTERVAL_MS

        for npc in tuple(self.npcs):
            npc.age_ms += dt * 1000
            if npc.age_ms >= npc.duration_ms:
                self.npcs.remove(npc)
                continue
            npc.update(dt, self)
            if isinstance(npc, Chomper):
                continue
            for player in self.players.values():
                if not any(cell.distance_to(npc) <= cell.radius + npc.radius for cell in player.cells):
                    continue
                if npc.hit_at.get(player.session_id, -float("inf")) + 3_000 > self.elapsed_ms:
                    continue
                npc.hit_at[player.session_id] = self.elapsed_ms
                npc.on_hit_player(player, self)

        for pickup in tuple(self.pickups):
            for player in self.players.values():
                if not any(cell.distance_to(pickup) <= cell.radius + pickup.radius for cell in player.cells):
                    continue
                if pickup.kind == "powerup":
                    if player.held_item:
                        continue
                    player.held_item = pickup.variant
                else:
                    if not self._spawn_event(pickup.variant, player, pickup):
                        continue
                self.pickups.remove(pickup)
                break

        for session_id, (item, _) in self.active_items.items():
            if not isinstance(item, Magnet):
                continue
            player = self.players[session_id]
            for food in self.foods:
                if not player.cells:
                    break
                cell = min(player.cells, key=lambda own: own.distance_to(food))
                distance = cell.distance_to(food)
                if 0 < distance <= 260:
                    step = min(distance, 300 * dt)
                    food.x += (cell.x - food.x) / distance * step
                    food.y += (cell.y - food.y) / distance * step

    def tick(self, dt: float) -> None:
        """Advance movement, collisions, score, respawns, and match time."""
        if self.phase != "playing" or dt <= 0:
            return
        dt = min(dt, self.time_left)
        self.elapsed_ms += dt * 1000
        now_ms = int(self.elapsed_ms)
        self.time_left = max(0.0, self.time_left - dt)

        self._tick_items_and_npcs(dt)

        damping = math.exp(-8 * dt)
        for player in self.players.values():
            stunned = self.stunned_until.get(player.session_id, 0) > self.elapsed_ms
            reversed_input = self.reversed_until.get(player.session_id, 0) > self.elapsed_ms
            direction = 0 if stunned else (-1 if reversed_input else 1)
            boost = 1.6 if isinstance(self.active_items.get(player.session_id, (None, 0))[0], SpeedBoost) else 1
            for cell in player.cells:
                speed = 230 * boost * (START_MASS / max(cell.mass, 1)) ** 0.25
                target_vx, target_vy = player.input_x * direction * speed, player.input_y * direction * speed
                cell.vx = target_vx + (cell.vx - target_vx) * damping
                cell.vy = target_vy + (cell.vy - target_vy) * damping
                cell.x += cell.vx * dt
                cell.y += cell.vy * dt
                before_x, before_y = cell.x, cell.y
                self._clamp(cell)
                if cell.x != before_x:
                    cell.vx = 0.0
                if cell.y != before_y:
                    cell.vy = 0.0

        for player in self.players.values():
            self._resolve_own_cells(player, now_ms)

        gained: set[str] = set()
        remaining_food: list[Food] = []
        for food in self.foods:
            eater = next(
                (
                    player
                    for player in self.players.values()
                    if any(cell.distance_to(food) <= cell.radius for cell in player.cells)
                ),
                None,
            )
            if eater is None:
                remaining_food.append(food)
                continue
            cell = min(
                (cell for cell in eater.cells if cell.distance_to(food) <= cell.radius),
                key=lambda cell: cell.distance_to(food),
            )
            cell.mass += food.mass
            gained.add(eater.session_id)
        self.foods = remaining_food

        cells = sorted(
            ((player, cell) for player in self.players.values() for cell in player.cells),
            key=lambda pair: pair[1].mass,
            reverse=True,
        )
        for attacker, large in cells:
            if large not in attacker.cells:
                continue
            for victim, small in cells:
                if victim is attacker or small not in victim.cells:
                    continue
                if large.mass < small.mass * EAT_RATIO:
                    continue
                if large.distance_to(small) > large.radius - small.radius * 0.5:
                    continue
                if self.shielded_until.get(victim.session_id, 0) > self.elapsed_ms:
                    continue
                if len(victim.cells) == 1 and self._save_with_totem(victim):
                    continue
                victim.cells.remove(small)
                victim.on_pvp_loss(small.mass)
                large.mass += small.mass
                gained.add(attacker.session_id)

        for session_id in gained:
            self.players[session_id].on_mass_gain()
        for player in self.players.values():
            if not player.cells:
                self._spawn_player(player)
        self._refill_food()
        live_ids = {cell.id for player in self.players.values() for cell in player.cells}
        self.pair_cooldowns = {
            pair: expiry
            for pair, expiry in self.pair_cooldowns.items()
            if expiry > now_ms and pair[0] in live_ids and pair[1] in live_ids
        }
        if self.time_left == 0:
            self.end_match()

    def _resolve_own_cells(self, player: Player, now_ms: int) -> None:
        original_cells = tuple(player.cells)
        for index, first in enumerate(original_cells):
            if first not in player.cells:
                continue
            for second in original_cells[index + 1 :]:
                if second not in player.cells:
                    continue
                distance = first.distance_to(second)
                combined_radius = first.radius + second.radius
                if distance >= combined_radius:
                    continue
                pair = tuple(sorted((first.id, second.id)))
                if now_ms >= max(first.merge_at, second.merge_at, self.pair_cooldowns.get(pair, 0)):
                    first.mass += second.mass
                    first.vx = (first.vx + second.vx) / 2
                    first.vy = (first.vy + second.vy) / 2
                    player.cells.remove(second)
                    self._clamp(first)
                    continue
                dx, dy = first.x - second.x, first.y - second.y
                if distance == 0:
                    dx, dy, distance = 1.0, 0.0, 1.0
                overlap = (combined_radius - distance) / 2
                first.x += dx / distance * overlap
                first.y += dy / distance * overlap
                second.x -= dx / distance * overlap
                second.y -= dy / distance * overlap
                self._clamp(first)
                self._clamp(second)

    def split(self, session_id: str) -> None:
        """Split eligible cells and prevent their immediate remerge."""
        player = self.players.get(session_id)
        if self.phase != "playing" or player is None:
            return
        magnitude = math.hypot(player.input_x, player.input_y)
        dx, dy = (player.input_x / magnitude, player.input_y / magnitude) if magnitude else (1.0, 0.0)
        merge_at = int(self.elapsed_ms) + MERGE_COOLDOWN_MS
        for cell in tuple(player.cells):
            if len(player.cells) >= MAX_CELLS_PER_PLAYER or cell.mass < 40:
                break
            half = cell.mass / 2
            cell.mass = half
            cell.merge_at = merge_at
            new_cell = Cell(
                self._next_id(), cell.x + dx * cell.radius * 1.5, cell.y + dy * cell.radius * 1.5,
                half, owner_id=session_id, vx=cell.vx + dx * 300, vy=cell.vy + dy * 300,
                merge_at=merge_at,
            )
            self._clamp(cell)
            self._clamp(new_cell)
            player.cells.append(new_cell)
            self.pair_cooldowns[tuple(sorted((cell.id, new_cell.id)))] = merge_at

    def eject(self, session_id: str) -> None:
        """Turn owned mass into food and apply the score loss rule."""
        player = self.players.get(session_id)
        if self.phase != "playing" or player is None:
            return
        magnitude = math.hypot(player.input_x, player.input_y)
        dx, dy = (player.input_x / magnitude, player.input_y / magnitude) if magnitude else (1.0, 0.0)
        for cell in player.cells:
            if cell.mass <= 30:
                continue
            cell.mass -= 10
            player.on_pvp_loss(10)
            food_radius = math.sqrt(10) * 2.2
            distance = cell.radius + food_radius + 4
            self.foods.append(
                Food(
                    self._next_id(),
                    max(food_radius, min(MAP_W - food_radius, cell.x + dx * distance)),
                    max(food_radius, min(MAP_H - food_radius, cell.y + dy * distance)),
                    10, color=player.color, from_eject=True,
                )
            )

    def to_snapshot(self) -> dict:
        """Return the compact, camelCase wire representation of world state."""
        snapshot = StateMessage(
            phase=self.phase,
            time_left=round(self.time_left, 3),
            foods=[
                FoodSnapshot(
                    id=food.id, x=round(food.x, 2), y=round(food.y, 2),
                    mass=food.mass, color=food.color, from_eject=food.from_eject,
                )
                for food in self.foods
            ],
            pickups=[
                PickupSnapshot(
                    id=pickup.id, x=round(pickup.x, 2), y=round(pickup.y, 2),
                    mass=pickup.mass, kind=pickup.kind, variant=pickup.variant,
                )
                for pickup in self.pickups
            ],
            npcs=[
                NpcSnapshot(
                    id=npc.id, x=round(npc.x, 2), y=round(npc.y, 2),
                    kind=npc.kind, owner_id=getattr(npc, "owner_id", None),
                    anchor_x=round(npc.anchor_x, 2) if isinstance(npc, Orb) else None,
                    anchor_y=round(npc.anchor_y, 2) if isinstance(npc, Orb) else None,
                )
                for npc in self.npcs
            ],
            players=[
                PlayerSnapshot(
                    session_id=player.session_id,
                    name=player.name,
                    color=player.color,
                    is_connected=player.is_connected,
                    cells=[
                        CellSnapshot(
                            id=cell.id, x=round(cell.x, 2), y=round(cell.y, 2),
                            mass=round(cell.mass, 2), owner_id=cell.owner_id,
                            vx=round(cell.vx, 2), vy=round(cell.vy, 2),
                            merge_at=cell.merge_at,
                        )
                        for cell in player.cells
                    ],
                    max_mass=round(player.max_mass, 2),
                    score=round(player.score, 2),
                    held_item=player.held_item,
                    active_effect=(
                        "shield" if self.shielded_until.get(player.session_id, 0) > self.elapsed_ms
                        else "stunned" if self.stunned_until.get(player.session_id, 0) > self.elapsed_ms
                        else "reversed" if self.reversed_until.get(player.session_id, 0) > self.elapsed_ms
                        else player.active_effect
                    ),
                )
                for player in self.players.values()
            ],
        )
        return snapshot.model_dump(mode="json", by_alias=True)
