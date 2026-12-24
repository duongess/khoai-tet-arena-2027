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
from .player import Player


class GameWorld:
    """Own all mutable match state; callers mutate it on the event loop."""

    def __init__(self) -> None:
        self.phase: Literal["lobby", "playing", "ended"] = "lobby"
        self.players: dict[str, Player] = {}
        self.foods: list[Food] = []
        self.pickups: list[Pickup] = []
        self.npcs: list[object] = []
        self.time_left = float(MATCH_DURATION_SEC)
        self.next_entity_id = 1
        self.pair_cooldowns: dict[tuple[int, int], int] = {}
        self.elapsed_ms = 0.0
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
        self.pair_cooldowns.clear()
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

    def tick(self, dt: float) -> None:
        """Advance movement, collisions, score, respawns, and match time."""
        if self.phase != "playing" or dt <= 0:
            return
        dt = min(dt, self.time_left)
        self.elapsed_ms += dt * 1000
        now_ms = int(self.elapsed_ms)
        self.time_left = max(0.0, self.time_left - dt)

        damping = math.exp(-8 * dt)
        for player in self.players.values():
            for cell in player.cells:
                speed = 230 * (START_MASS / max(cell.mass, 1)) ** 0.25
                cell.vx = player.input_x * speed + (cell.vx - player.input_x * speed) * damping
                cell.vy = player.input_y * speed + (cell.vy - player.input_y * speed) * damping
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
                    mass=pickup.mass, kind=pickup.kind,
                )
                for pickup in self.pickups
            ],
            npcs=[
                NpcSnapshot(
                    id=npc.id, x=round(npc.x, 2), y=round(npc.y, 2),
                    kind=npc.kind, owner_id=getattr(npc, "owner_id", None),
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
                    active_effect=player.active_effect,
                )
                for player in self.players.values()
            ],
        )
        return snapshot.model_dump(mode="json", by_alias=True)
