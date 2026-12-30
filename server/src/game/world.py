"""Authoritative arena simulation and client snapshots."""

from __future__ import annotations

import math
import random
from dataclasses import dataclass
from typing import Literal
from uuid import uuid4

from ..config import (
    AIRDROP_DELAY_MS, AIRDROP_FOOD_COUNT, AIRDROP_FOOD_MASS,
    AIRDROP_SHOWER_MS, AIRDROP_ZONE_RADIUS, EAT_RATIO,
    CELL_ACCELERATION, CELL_BASE_SPEED, CELL_COHESION_STRENGTH,
    CELL_DECELERATION, CELL_MASS_SPEED_EXPONENT, CELL_MAX_GROUP_SPREAD,
    CELL_SEPARATION_STRENGTH, CELL_SPLIT_IMPULSE_DURATION,
    CELL_SPLIT_IMPULSE_STRENGTH, CELL_STEERING_LIMIT_RATIO,
    CELL_VELOCITY_DAMPING,
    FOOD_COUNT, FOOD_TIERS, FOOD_TIER_MASSES, FOOD_TIER_WEIGHTS,
    MAP_H, MAP_W, MATCH_DURATION_SEC, MAGNET_DURATION_MS,
    MAX_CELL_MASS, MAX_CELLS_PER_PLAYER,
    MERGE_COOLDOWN_MS, MUSHROOM_DURATION_MS, MUSHROOM_GROW_SCALE,
    MUSHROOM_SHRINK_SCALE,
    SHELL_HIT_COOLDOWN_MS, SHELL_LAUNCH_SPEED,
    PLAYER_COLORS, REVERSE_DURATION_MS,
    SKIP_DURATION_MS, SPAWN_CANDIDATES, SPAWN_WALL_PADDING,
    STAR_BLAST_IMPULSE, STAR_BLAST_RADIUS, STAR_FLIGHT_SPEED,
    STAR_MIN_CELL_MASS, STAR_TRAIL_MASS_PER_UNIT,
    STAR_VORTEX_DURATION_MS, STAR_VORTEX_RADIUS,
    STAR_VORTEX_SPEED,
    START_MASS, TOTEM_RESCUE_MASS, TOTEM_SHIELD_MS,
    GameSettings,
)
from ..protocol import (
    AirdropSnapshot, CellSnapshot, EffectSnapshot, FoodSnapshot, NpcSnapshot, PickupSnapshot,
    PlayerSnapshot, StateMessage,
)
from .effects import EffectResolver
from .entities.cell import Cell
from .entities.food import Food
from .entities.pickup import Pickup
from .npcs.base import Npc
from .npcs.chain_chomp import ChainChomp
from .npcs.ghost import Ghost
from .npcs.koopa_shell import KoopaShell
from .npcs.pacman import PacMan
from .player import POWER_UP_TYPES, Player, empty_inventory

ITEMS = POWER_UP_TYPES
TIMED_ITEMS = {"mushroom": MUSHROOM_DURATION_MS, "magnet": MAGNET_DURATION_MS,
               "reverse": REVERSE_DURATION_MS, "skip": SKIP_DURATION_MS,
               "vortex": STAR_VORTEX_DURATION_MS}
PERSONAL_PICKUPS = (*ITEMS, "totem")
EVENTS: dict[str, type[Npc] | None] = {
    "ghost": Ghost, "koopa_shell": KoopaShell, "pacman": PacMan,
    "chain_chomp": ChainChomp, "ufo_airdrop": None,
}
PREMATCH_COUNTDOWN_SEC = 10


@dataclass(slots=True)
class PendingAirdrop:
    x: float
    y: float
    due_ms: float
    spawned_count: int = 0


class GameWorld:
    """Own all mutable match state on the event loop."""

    def __init__(self, settings: GameSettings | None = None) -> None:
        self.settings = settings or GameSettings()
        self.phase: Literal["lobby", "countdown", "playing", "ended"] = "lobby"
        self.match_id = uuid4().hex
        self.roster_player_ids: set[str] = set()
        self.players: dict[str, Player] = {}
        self.bot_count = 0
        self.foods: list[Food] = []
        self._food_snapshots: dict[int, tuple[tuple[float, float, float, str, str], FoodSnapshot]] = {}
        self.pickups: list[Pickup] = []
        self.npcs: list[Npc] = []
        self.airdrop: PendingAirdrop | None = None
        self.time_left = float(MATCH_DURATION_SEC)
        self.countdown_left = 0.0
        self.next_entity_id = 1
        self.elapsed_ms = 0.0
        self.next_pickup_at_ms = self._personal_pickup_deadline()
        self.next_event_box_at_ms = self._event_box_deadline()
        self.pair_cooldowns: dict[tuple[int, int], int] = {}
        self.armed_totems: set[str] = set()
        self.shielded_until: dict[str, float] = {}
        self._refill_food()

    def _next_id(self) -> int:
        entity_id = self.next_entity_id
        self.next_entity_id += 1
        return entity_id

    def _event_box_deadline(self) -> float:
        return self.elapsed_ms + self.settings.event_box_interval_sec * 1000 if self.settings.event_box_interval_sec else math.inf

    def _personal_pickup_deadline(self) -> float:
        return self.elapsed_ms + self.settings.personal_item_interval_sec * 1000 if self.settings.personal_item_interval_sec else math.inf

    def apply_settings(self, settings: GameSettings) -> None:
        """Apply saved rates and reschedule both pickup types."""
        self.settings = settings
        self.next_pickup_at_ms = self._personal_pickup_deadline()
        self.next_event_box_at_ms = self._event_box_deadline()

    @staticmethod
    def _clamp(cell: Cell, radius: float | None = None) -> None:
        radius = cell.radius if radius is None else radius
        cell.x = max(radius, min(MAP_W - radius, cell.x))
        cell.y = max(radius, min(MAP_H - radius, cell.y))

    def _find_safe_spawn_position(self, exclude_player_id: str,
                                  mass: float = START_MASS) -> tuple[float, float]:
        """Choose the sampled point farthest from its nearest opposing cell."""
        radius = math.sqrt(mass) * 2.2
        margin = radius + SPAWN_WALL_PADDING
        low_x, high_x = min(margin, MAP_W / 2), max(MAP_W - margin, MAP_W / 2)
        low_y, high_y = min(margin, MAP_H / 2), max(MAP_H - margin, MAP_H / 2)
        other_cells = [cell for player in self.players.values()
                       if player.session_id != exclude_player_id for cell in player.cells]
        best_position = (MAP_W / 2, MAP_H / 2)
        best_distance = -1.0
        for _ in range(SPAWN_CANDIDATES):
            candidate = (random.uniform(low_x, high_x), random.uniform(low_y, high_y))
            if not other_cells:
                return candidate
            nearest = min(math.hypot(candidate[0] - cell.x, candidate[1] - cell.y)
                          for cell in other_cells)
            if nearest > best_distance:
                best_position, best_distance = candidate, nearest
        return best_position

    def _spawn_player(self, player: Player, mass: float = START_MASS) -> None:
        if player.star_flying:
            self._land_star(player, blast=False)
        player.active_effects.pop("magnet", None)
        player.magnet_ratios = ()
        x, y = self._find_safe_spawn_position(player.session_id, mass)
        player.respawn(self._next_id(), x, y, mass)

    def unique_display_name(self, session_id: str, requested: str | None) -> str:
        """Reserve a readable name across joined players, including reconnectable sessions."""
        base = " ".join((requested or "Player").split())[:32] or "Player"
        taken = {" ".join(player.name.split()).casefold()
                 for other_id, player in self.players.items() if other_id != session_id}
        if base.casefold() not in taken:
            return base
        suffix_number = 2
        while True:
            suffix = f" ({suffix_number})"
            candidate = base[:32 - len(suffix)].rstrip() + suffix
            if candidate.casefold() not in taken:
                return candidate
            suffix_number += 1

    def add_player(self, session_id: str, name: str | None = None) -> Player:
        if session_id in self.players:
            player = self.players[session_id]
            player.is_connected = True
            return player
        player = Player(session_id=session_id, name=self.unique_display_name(session_id, name),
                        color=PLAYER_COLORS[len(self.players) % len(PLAYER_COLORS)])
        self.players[session_id] = player
        self._spawn_player(player)
        return player

    def set_bot_count(self, count: int) -> None:
        """Set the number of bots to create for the next round."""
        if not 0 <= count <= 6:
            raise ValueError("bot count must be between 0 and 6")
        self.bot_count = count

    def _add_bots(self) -> None:
        color_offset = len(self.players)
        for number in range(1, self.bot_count + 1):
            session_id = f"bot:{number}"
            bot = Player(session_id=session_id, name=self.unique_display_name(session_id, f"Bot {number}"),
                         color=PLAYER_COLORS[(color_offset + number - 1) % len(PLAYER_COLORS)],
                         is_bot=True)
            self.players[session_id] = bot
            self._spawn_player(bot)

    def reset_to_lobby(self) -> None:
        """Discard round state while retaining connected human sessions."""
        self.phase = "lobby"
        self.match_id = uuid4().hex
        self.roster_player_ids.clear()
        self.time_left = float(MATCH_DURATION_SEC)
        self.countdown_left = 0.0
        self.elapsed_ms = 0.0
        self.next_pickup_at_ms = self._personal_pickup_deadline()
        self.next_event_box_at_ms = self._event_box_deadline()
        self.pair_cooldowns.clear()
        self.armed_totems.clear()
        self.shielded_until.clear()
        self.airdrop = None
        self.foods.clear()
        self._food_snapshots.clear()
        self.pickups.clear()
        self.npcs.clear()
        self.players = {session_id: player for session_id, player in self.players.items()
                        if not player.is_bot and player.is_connected}
        for player in self.players.values():
            player.ready = False
            player.cells.clear()
            player.input_x = player.input_y = 0.0
            player.max_mass = player.score = 0.0
            player.inventory = empty_inventory()
            player.active_effects.clear()
            player.mushroom_scale = 1.0
            player.magnet_ratios = ()
            player.star_flying = False
            player.star_dx = player.star_dy = 0.0
            player.star_landed_at_ms = -1_000.0
        for player in self.players.values():
            self._spawn_player(player)
        self._refill_food()

    def start_match(self, duration_sec: int = MATCH_DURATION_SEC,
                    countdown_sec: int = 0) -> None:
        if self.phase == "ended":
            self.reset_to_lobby()
        self.players = {session_id: player for session_id, player in self.players.items()
                        if not player.is_bot and player.is_connected}
        self.roster_player_ids = set(self.players)
        self.phase = "countdown" if countdown_sec > 0 else "playing"
        self.time_left = float(duration_sec)
        self.countdown_left = float(countdown_sec)
        self.elapsed_ms = 0.0
        self.next_pickup_at_ms = self._personal_pickup_deadline()
        self.next_event_box_at_ms = self._event_box_deadline()
        self.pair_cooldowns.clear()
        self.armed_totems.clear()
        self.shielded_until.clear()
        self.airdrop = None
        self.foods.clear()
        self._food_snapshots.clear()
        self.pickups.clear()
        self.npcs.clear()
        self._refill_food()
        for player in self.players.values():
            player.cells.clear()
            player.input_x = player.input_y = 0.0
            player.max_mass = player.score = 0.0
            player.inventory = empty_inventory()
            player.active_effects.clear()
            player.mushroom_scale = 1.0
            player.magnet_ratios = ()
            player.star_flying = False
            player.star_dx = player.star_dy = 0.0
            player.star_landed_at_ms = -1_000.0
        for player in self.players.values():
            self._spawn_player(player)
        self._add_bots()
        for _ in range(3):
            self._spawn_pickup()
        if self.settings.event_box_interval_sec:
            self._spawn_pickup("event")

    def _steer_bots(self) -> None:
        """Choose a nearby collectible, with mild threat and wall avoidance."""
        for bot in (player for player in self.players.values() if player.is_bot and player.cells):
            x = sum(cell.x * cell.mass for cell in bot.cells) / bot.total_mass
            y = sum(cell.y * cell.mass for cell in bot.cells) / bot.total_mass
            targets = [*self.foods, *self.pickups]
            target = min(targets, key=lambda item: ((item.x - x) ** 2 + (item.y - y) ** 2)
                         * (0.5 if isinstance(item, Pickup) else 1.0)) if targets else None
            dx = (target.x - x) if target else MAP_W / 2 - x
            dy = (target.y - y) if target else MAP_H / 2 - y
            length = math.hypot(dx, dy) or 1.0
            steer_x, steer_y = dx / length, dy / length
            bot_radius = max(cell.radius for cell in bot.cells)
            bot_largest_mass = max(cell.mass for cell in bot.cells)
            for rival in self.players.values():
                if rival is bot:
                    continue
                for cell in rival.cells:
                    distance = math.hypot(x - cell.x, y - cell.y)
                    if cell.mass > bot_largest_mass * EAT_RATIO and 0 < distance < 300:
                        strength = 1.4 * (1 - distance / 300)
                        steer_x += (x - cell.x) / distance * strength
                        steer_y += (y - cell.y) / distance * strength
            margin = bot_radius + 120
            steer_x += 1.8 * max(0.0, (margin - x) / margin)
            steer_x -= 1.8 * max(0.0, (x - (MAP_W - margin)) / margin)
            steer_y += 1.8 * max(0.0, (margin - y) / margin)
            steer_y -= 1.8 * max(0.0, (y - (MAP_H - margin)) / margin)
            magnitude = math.hypot(steer_x, steer_y) or 1.0
            bot.input_x, bot.input_y = steer_x / magnitude, steer_y / magnitude

    def end_match(self) -> None:
        if self.phase == "playing":
            self.phase = "ended"

    def _refill_food(self) -> None:
        for _ in range(max(FOOD_COUNT - len(self.foods), 0)):
            tier = random.choices(FOOD_TIERS, weights=FOOD_TIER_WEIGHTS, k=1)[0]
            mass = FOOD_TIER_MASSES[tier]
            radius = math.sqrt(mass) * 2.2
            self.foods.append(Food(self._next_id(), random.uniform(radius, MAP_W - radius),
                                   random.uniform(radius, MAP_H - radius), mass,
                                   color=random.choice(PLAYER_COLORS), tier=tier))

    def _spawn_pickup(self, kind: str = "powerup") -> None:
        if kind == "event":
            if sum(
                    pickup.kind == "event" and pickup.variant == "event_box"
                    for pickup in self.pickups) >= self.settings.max_event_boxes:
                return
        elif (not self.settings.personal_item_interval_sec or sum(
                pickup.kind == "powerup" for pickup in self.pickups) >= self.settings.max_personal_items):
            return
        variant = ("event_box" if kind == "event" else random.choices(
            tuple(self.settings.personal_items), weights=tuple(self.settings.personal_items.values()), k=1)[0])
        self.pickups.append(Pickup(self._next_id(), random.uniform(100, MAP_W - 100),
                                   random.uniform(100, MAP_H - 100), 36,
                                   kind=kind, variant=variant))

    def _start_airdrop(self) -> bool:
        if self.airdrop is not None:
            return False
        margin = AIRDROP_ZONE_RADIUS + math.sqrt(AIRDROP_FOOD_MASS) * 2.2
        active_cells = [cell for player in self.players.values() for cell in player.cells]
        best_position = (MAP_W / 2, MAP_H / 2)
        best_distance = -1.0
        for _ in range(SPAWN_CANDIDATES):
            candidate = (random.uniform(margin, MAP_W - margin),
                         random.uniform(margin, MAP_H - margin))
            if not active_cells:
                best_position = candidate
                break
            nearest = min(math.hypot(candidate[0] - cell.x, candidate[1] - cell.y)
                          for cell in active_cells)
            if nearest > best_distance:
                best_position, best_distance = candidate, nearest
        self.airdrop = PendingAirdrop(*best_position, self.elapsed_ms + AIRDROP_DELAY_MS)
        return True

    def _spawn_event(self, variant: str, owner: Player, pickup: Pickup) -> bool:
        if variant == "event_box":
            variant = random.choices(tuple(self.settings.event_box_contents),
                                     weights=tuple(self.settings.event_box_contents.values()), k=1)[0]
        # Legacy explicit Airdrop pickups still activate without consuming an NPC slot.
        if variant in ("airdrop", "ufo_airdrop"):
            return self._start_airdrop()
        if len(self.npcs) >= self.settings.max_npcs:
            return False
        if sum(npc.owner_id == owner.session_id for npc in self.npcs) >= self.settings.max_npcs_per_owner:
            return False
        npc_type = EVENTS.get(variant)
        if npc_type is None:
            return False
        npc = npc_type(self._next_id(), pickup.x, pickup.y, 64,
                       owner_id=owner.session_id)
        if isinstance(npc, KoopaShell):
            source = min(owner.cells, key=lambda cell: cell.distance_to(pickup))
            dx, dy = source.vx, source.vy
            if math.hypot(dx, dy) < 1:
                dx, dy = owner.input_x, owner.input_y
            if math.hypot(dx, dy) < 1e-6:
                dx, dy = pickup.x - source.x, pickup.y - source.y
            if math.hypot(dx, dy) < 1e-6:
                angle = npc.id * 2.399963229728653
                dx, dy = math.cos(angle), math.sin(angle)
            length = math.hypot(dx, dy)
            npc.vx, npc.vy = SHELL_LAUNCH_SPEED * dx / length, SHELL_LAUNCH_SPEED * dy / length
            npc.owner_grace_until_ms = self.elapsed_ms + SHELL_HIT_COOLDOWN_MS
        self.npcs.append(npc)
        return True

    def recall_npc(self, session_id: str, npc_id: int) -> bool:
        if self.phase != "playing":
            return False
        npc = next((npc for npc in self.npcs if npc.id == npc_id and
                    npc.owner_id == session_id and isinstance(npc, PacMan) and
                    npc.state == "active"), None)
        if npc is None:
            return False
        npc.recall(self)
        return True

    def use_item(self, session_id: str, item: str) -> bool:
        player = self.players.get(session_id)
        if self.phase != "playing" or player is None or item not in ITEMS:
            return False
        if item == "shooting_star" and player.star_flying:
            self._land_star(player)
            return True
        active_name = "vortex" if item == "shooting_star" else item
        if active_name in player.active_effects:
            self._end_effect(player, active_name)
            return True
        if not player.inventory[item]:
            return False
        if item == "magnet":
            if not player.cells:
                return False
            if EffectResolver.reversed(player):
                self._reverse_magnet(player)
            else:
                self._magnet_merge(player)
        elif item == "shooting_star":
            if EffectResolver.reversed(player):
                player.active_effects["vortex"] = self.elapsed_ms + TIMED_ITEMS["vortex"]
            else:
                self._launch_star(player)
        else:
            duration = TIMED_ITEMS[item]
            if item == "mushroom":
                player.mushroom_scale = (MUSHROOM_SHRINK_SCALE if EffectResolver.reversed(player)
                                         else MUSHROOM_GROW_SCALE)
            if item == "reverse" and EffectResolver.skip_blocks(player):
                player.active_effects.pop("skip", None)
            # An active press was handled above as cancellation.
            player.active_effects[item] = self.elapsed_ms + duration
        player.inventory[item] = False
        return True

    def _magnet_merge(self, player: Player) -> None:
        player.magnet_ratios = tuple(cell.mass / player.total_mass for cell in player.cells)
        player.active_effects["magnet"] = self.elapsed_ms + MAGNET_DURATION_MS
        primary = max(player.cells, key=lambda cell: (cell.mass, -cell.id))
        mass = player.total_mass
        primary.mass = mass
        primary.vx = primary.vy = 0.0
        primary.merge_at = 0
        player.cells = [primary]
        self._clamp(primary, self.effective_radius(player, primary))

    def _restore_magnet(self, player: Player) -> None:
        ratios = player.magnet_ratios
        player.magnet_ratios = ()
        if not ratios or not player.cells:
            return
        primary = player.cells[0]
        total = player.total_mass
        count = len(ratios)
        center_x, center_y = primary.x, primary.y
        spread = math.sqrt(max(total / count, 1)) * 2.2 * max(1.5, count / 2)
        restored: list[Cell] = []
        for index, ratio in enumerate(ratios):
            angle = 2 * math.pi * index / count
            cell = primary if index == 0 else Cell(self._next_id(), center_x, center_y, 1,
                                                   owner_id=player.session_id)
            cell.mass = total * ratio if index < count - 1 else total - sum(c.mass for c in restored)
            cell.x = center_x + math.cos(angle) * spread if count > 1 else center_x
            cell.y = center_y + math.sin(angle) * spread if count > 1 else center_y
            cell.vx = cell.vy = 0.0
            cell.merge_at = int(self.elapsed_ms) + MERGE_COOLDOWN_MS
            self._clamp(cell, self.effective_radius(player, cell))
            restored.append(cell)
        player.cells = restored

    def _end_effect(self, player: Player, effect: str) -> None:
        player.active_effects.pop(effect, None)
        if effect == "mushroom":
            player.mushroom_scale = 1.0
        elif effect == "magnet":
            self._restore_magnet(player)

    def _reverse_magnet(self, player: Player) -> None:
        """Equalize existing cells, or split one cell into two equal cells."""
        total_mass = player.total_mass
        center_x = sum(cell.x * cell.mass for cell in player.cells) / total_mass
        center_y = sum(cell.y * cell.mass for cell in player.cells) / total_mass
        if len(player.cells) == 1:
            original = player.cells[0]
            player.cells.append(Cell(self._next_id(), original.x, original.y, original.mass,
                                     owner_id=player.session_id))
        count = len(player.cells)
        mass = total_mass / count
        radius = math.sqrt(mass) * 2.2
        spread = radius * max(1.1, count / 2)
        for index, cell in enumerate(player.cells):
            angle = 2 * math.pi * index / count
            cell.mass = mass
            cell.x = center_x + math.cos(angle) * spread
            cell.y = center_y + math.sin(angle) * spread
            cell.vx = cell.vy = 0.0
            cell.merge_at = int(self.elapsed_ms) + MERGE_COOLDOWN_MS
            self._clamp(cell, self.effective_radius(player, cell))

    def _launch_star(self, player: Player) -> None:
        dx, dy = player.input_x, player.input_y
        if math.hypot(dx, dy) < 1e-6:
            dx = sum(cell.vx * cell.mass for cell in player.cells)
            dy = sum(cell.vy * cell.mass for cell in player.cells)
        length = math.hypot(dx, dy)
        player.star_dx, player.star_dy = ((dx / length, dy / length) if length else (1.0, 0.0))
        player.star_flying = True

    def _land_star(self, player: Player, blast: bool = True) -> None:
        if not player.star_flying:
            return
        player.star_flying = False
        player.star_dx = player.star_dy = 0.0
        player.star_landed_at_ms = self.elapsed_ms
        for cell in player.cells:
            cell.vx = cell.vy = 0.0
        if not blast or not player.cells:
            return
        total = player.total_mass
        x = sum(cell.x * cell.mass for cell in player.cells) / total
        y = sum(cell.y * cell.mass for cell in player.cells) / total
        for rival in self.players.values():
            if rival is player or EffectResolver.intangible(rival):
                continue
            for cell in rival.cells:
                dx, dy = cell.x - x, cell.y - y
                distance = math.hypot(dx, dy)
                if distance >= STAR_BLAST_RADIUS + cell.radius:
                    continue
                if distance < 1e-6:
                    angle = cell.id * 2.399963229728653
                    dx, dy, distance = math.cos(angle), math.sin(angle), 1.0
                strength = max(0.0, 1 - distance / (STAR_BLAST_RADIUS + cell.radius))
                impulse = STAR_BLAST_IMPULSE * strength
                cell.vx += dx / distance * impulse
                cell.vy += dy / distance * impulse
                cell.x += dx / distance * impulse / 30
                cell.y += dy / distance * impulse / 30
                self._clamp(cell)
        for food in self.foods:
            dx, dy = food.x - x, food.y - y
            distance = math.hypot(dx, dy)
            if distance >= STAR_BLAST_RADIUS:
                continue
            if distance < 1e-6:
                angle = food.id * 2.399963229728653
                dx, dy, distance = math.cos(angle), math.sin(angle), 1.0
            push = 90 * (1 - distance / STAR_BLAST_RADIUS)
            food.x = max(food.radius, min(MAP_W - food.radius, food.x + dx / distance * push))
            food.y = max(food.radius, min(MAP_H - food.radius, food.y + dy / distance * push))

    def _apply_vortices(self, dt: float) -> None:
        for owner in self.players.values():
            if ("vortex" not in owner.active_effects or not owner.cells or
                EffectResolver.intangible(owner)):
                continue
            total = owner.total_mass
            center_x = sum(cell.x * cell.mass for cell in owner.cells) / total
            center_y = sum(cell.y * cell.mass for cell in owner.cells) / total
            targets = [*self.foods, *self.pickups]
            targets.extend(cell for player in self.players.values()
                           if player is not owner and not EffectResolver.intangible(player)
                           for cell in player.cells)
            for target in targets:
                dx, dy = center_x - target.x, center_y - target.y
                distance = math.hypot(dx, dy)
                if not 1e-6 < distance < STAR_VORTEX_RADIUS:
                    continue
                step = min(distance, STAR_VORTEX_SPEED * dt *
                           (0.35 + 0.65 * (1 - distance / STAR_VORTEX_RADIUS)))
                target.x += dx / distance * step
                target.y += dy / distance * step
                if isinstance(target, Cell):
                    self._clamp(target)

    def _save_with_totem(self, player: Player) -> bool:
        if player.session_id not in self.armed_totems:
            return False
        self.armed_totems.remove(player.session_id)
        self._spawn_player(player, TOTEM_RESCUE_MASS)
        self.shielded_until[player.session_id] = self.elapsed_ms + TOTEM_SHIELD_MS
        return True

    def apply_mass_delta(self, player: Player, cell: Cell, delta: float) -> None:
        """Apply actual mass and its protected score rule in one place."""
        if cell not in player.cells or not delta:
            return
        if delta > 0:
            cell.mass += delta
            player.on_mass_gain()
            return
        loss = min(-delta, cell.mass)
        if cell.mass - loss < 20:
            if len(player.cells) == 1 and self._save_with_totem(player):
                return
            loss = cell.mass
            player.cells.remove(cell)
        else:
            cell.mass -= loss
        player.on_pvp_loss(loss)
        if not player.cells:
            self._spawn_player(player)

    def damage_player(self, player: Player, fraction: float) -> None:
        if (not player.cells or EffectResolver.intangible(player) or
            self.shielded_until.get(player.session_id, 0) > self.elapsed_ms):
            return
        cell = max(player.cells, key=lambda entry: entry.mass)
        amount = max(1.0, player.total_mass * fraction)
        self.apply_mass_delta(player, cell, EffectResolver.npc_delta(player, amount))

    def damage_cell_exact(self, player: Player, cell: Cell, amount: float) -> None:
        """Blast one chosen cell without rerouting damage to a different cell."""
        if (cell not in player.cells or EffectResolver.intangible(player) or
            self.shielded_until.get(player.session_id, 0) > self.elapsed_ms):
            return
        loss = min(cell.mass, amount)
        cell.mass -= loss
        if cell.mass <= 0:
            if len(player.cells) == 1 and self._save_with_totem(player):
                return
            player.cells.remove(cell)
        player.on_pvp_loss(loss)
        if not player.cells:
            self._spawn_player(player)

    def _tick_events(self, dt: float) -> None:
        for player in self.players.values():
            for effect, expiry in tuple(player.active_effects.items()):
                if self.elapsed_ms >= expiry:
                    self._end_effect(player, effect)
        while self.elapsed_ms >= self.next_pickup_at_ms:
            self._spawn_pickup()
            self.next_pickup_at_ms += self.settings.personal_item_interval_sec * 1000
        if self.elapsed_ms >= self.next_event_box_at_ms:
            self._spawn_pickup("event")
            self.next_event_box_at_ms = self._event_box_deadline()
        if self.airdrop and self.elapsed_ms >= self.airdrop.due_ms:
            drop = self.airdrop
            elapsed = self.elapsed_ms - drop.due_ms
            target_count = min(AIRDROP_FOOD_COUNT, max(1, math.ceil(
                elapsed / AIRDROP_SHOWER_MS * AIRDROP_FOOD_COUNT)))
            for _ in range(target_count - drop.spawned_count):
                angle = random.uniform(0, 2 * math.pi)
                distance = AIRDROP_ZONE_RADIUS * math.sqrt(random.random())
                self.foods.append(Food(self._next_id(),
                                       drop.x + math.cos(angle) * distance,
                                       drop.y + math.sin(angle) * distance,
                                       AIRDROP_FOOD_MASS, color="#f9c74f"))
            drop.spawned_count = target_count
            if drop.spawned_count == AIRDROP_FOOD_COUNT:
                self.airdrop = None
        for npc in tuple(self.npcs):
            npc.age_ms += dt * 1000
            if npc.state in ("defeated", "fading", "exploded"):
                if self.elapsed_ms - npc.state_since_ms >= 650:
                    self.npcs.remove(npc)
                continue
            if npc.age_ms >= npc.duration_ms and not isinstance(npc, PacMan):
                if isinstance(npc, Ghost) and npc.state == "active":
                    npc.set_state("fading", self)
                    npc.emit("faded", self)
                elif npc.age_ms >= npc.duration_ms + 10_000:
                    self.npcs.remove(npc)
                    continue
            npc.update(dt, self)
        for pickup in tuple(self.pickups):
            for player in self.players.values():
                if EffectResolver.intangible(player):
                    continue
                if not any(cell.distance_to(pickup) <= self.effective_radius(player, cell) + pickup.radius
                           for cell in player.cells):
                    continue
                if pickup.kind == "powerup":
                    if pickup.variant == "totem":
                        if player.session_id in self.armed_totems:
                            continue
                        self.armed_totems.add(player.session_id)
                    elif pickup.variant not in ITEMS or player.inventory[pickup.variant]:
                        continue
                    else:
                        player.inventory[pickup.variant] = True
                elif not self._spawn_event(pickup.variant, player, pickup):
                    continue
                self.pickups.remove(pickup)
                break

    def tick(self, dt: float) -> None:
        if self.phase == "countdown" and dt > 0:
            self.countdown_left = max(0.0, self.countdown_left - dt)
            if self.countdown_left <= 1e-6:
                self.countdown_left = 0.0
                self.phase = "playing"
            return
        if self.phase != "playing" or dt <= 0:
            return
        dt = min(dt, self.time_left)
        self.elapsed_ms += dt * 1000
        now_ms = int(self.elapsed_ms)
        self.time_left = max(0.0, self.time_left - dt)
        self._steer_bots()
        self._tick_events(dt)
        self._apply_vortices(dt)
        for player in self.players.values():
            self._move_player_cells(player, dt, now_ms)
        for player in self.players.values():
            self._resolve_own_cells(player, now_ms)
        self._resolve_npc_contacts()
        # Index cell centers once. A cell can gain mass while food is consumed,
        # so cover its largest possible reach for this pass, then apply the
        # unchanged eligibility and exact-distance checks in player/cell order.
        food_grid: dict[tuple[int, int], list[tuple[Player, Cell]]] = {}
        total_food_mass = sum(max(food.mass, 0) for food in self.foods)
        max_food_radius = max((food.radius for food in self.foods), default=0.0)
        grid_size = 256
        for player in self.players.values():
            if EffectResolver.intangible(player):
                continue
            scale = EffectResolver.size_scale(player)
            for cell in player.cells:
                reach = math.sqrt(max(cell.mass, 0) + total_food_mass) * 2.2 * scale + max_food_radius
                for gx in range(math.floor((cell.x - reach) / grid_size),
                                math.floor((cell.x + reach) / grid_size) + 1):
                    for gy in range(math.floor((cell.y - reach) / grid_size),
                                    math.floor((cell.y + reach) / grid_size) + 1):
                        food_grid.setdefault((gx, gy), []).append((player, cell))
        remaining_food: list[Food] = []
        for food in self.foods:
            candidates = ((player, cell) for player, cell in
                          food_grid.get((math.floor(food.x / grid_size),
                                         math.floor(food.y / grid_size)), ())
                          if food.can_be_eaten_by(cell.mass)
                          and cell.distance_to(food) <= self.effective_radius(player, cell) + food.radius)
            eater = next(candidates, None)
            if eater is None:
                remaining_food.append(food)
            else:
                player, cell = eater
                self.apply_mass_delta(player, cell, EffectResolver.food_delta(player, food.mass))
        self.foods = remaining_food
        cells = sorted(((player, cell) for player in self.players.values() for cell in player.cells),
                       key=lambda pair: (-pair[1].mass, pair[1].id))
        live_cell_ids = {player.session_id: {cell.id for cell in player.cells}
                         for player in self.players.values()}
        for attacker, large in cells:
            if large.id not in live_cell_ids[attacker.session_id]:
                continue
            if EffectResolver.intangible(attacker):
                continue
            for victim, small in cells:
                if victim is attacker or small.id not in live_cell_ids[victim.session_id]:
                    continue
                if EffectResolver.intangible(victim):
                    continue
                large_radius = self.effective_radius(attacker, large)
                small_radius = self.effective_radius(victim, small)
                if large_radius < small_radius * math.sqrt(EAT_RATIO):
                    continue
                if large.distance_to(small) > large_radius + small_radius:
                    continue
                if self.shielded_until.get(victim.session_id, 0) > self.elapsed_ms:
                    continue
                outcome = EffectResolver.pvp_outcome(attacker, victim)
                if outcome == "blocked":
                    continue
                if len(victim.cells) == 1 and self._save_with_totem(victim):
                    live_cell_ids[victim.session_id] = {cell.id for cell in victim.cells}
                    continue
                victim.cells.remove(small)
                live_cell_ids[victim.session_id].remove(small.id)
                victim.on_pvp_loss(small.mass)
                self.apply_mass_delta(attacker, large, small.mass)
        for player in self.players.values():
            if not player.cells:
                self._spawn_player(player)
            self._auto_split(player, now_ms)
        for _ in range(64):
            changed = False
            for player in self.players.values():
                changed |= self._resolve_own_cells(player, now_ms)
            changed |= self._resolve_opposing_cells()
            changed |= self._resolve_npc_contacts()
            if not changed:
                break
        self._refill_food()
        live_ids = {cell.id for player in self.players.values() for cell in player.cells}
        self.pair_cooldowns = {pair: expiry for pair, expiry in self.pair_cooldowns.items()
                               if expiry > now_ms and pair[0] in live_ids and pair[1] in live_ids}
        if self.time_left == 0:
            self.end_match()

    @staticmethod
    def effective_radius(player: Player, cell: Cell) -> float:
        return cell.radius * EffectResolver.size_scale(player)

    @staticmethod
    def _can_merge(first: Cell, second: Cell, now_ms: int, pair_expiry: int) -> bool:
        return (now_ms >= max(first.merge_at, second.merge_at, pair_expiry)
                and first.mass + second.mass < MAX_CELL_MASS)

    def _move_player_cells(self, player: Player, dt: float, now_ms: int) -> None:
        """Steer each owned cell independently before resolving eligible merges."""
        cells = player.cells
        if not cells:
            return
        if player.star_flying:
            landed = False
            for cell in cells:
                cell.vx = player.star_dx * STAR_FLIGHT_SPEED
                cell.vy = player.star_dy * STAR_FLIGHT_SPEED
                before_x, before_y = cell.x, cell.y
                cell.x += cell.vx * dt
                cell.y += cell.vy * dt
                old_x, old_y = cell.x, cell.y
                self._clamp(cell, self.effective_radius(player, cell))
                landed |= cell.x != old_x or cell.y != old_y
                distance = math.hypot(cell.x - before_x, cell.y - before_y)
                loss = min(max(0.0, cell.mass - STAR_MIN_CELL_MASS),
                           distance * STAR_TRAIL_MASS_PER_UNIT)
                if loss:
                    cell.mass -= loss
                    player.on_pvp_loss(loss)
            if landed:
                self._land_star(player)
            return
        total_mass = player.total_mass
        center_x = sum(cell.x * cell.mass for cell in cells) / total_mass
        center_y = sum(cell.y * cell.mass for cell in cells) / total_mass
        forces = {cell.id: [0.0, 0.0] for cell in cells}
        for index, first in enumerate(cells):
            if EffectResolver.skip_blocks(player):
                break
            for second in cells[index + 1:]:
                pair = tuple(sorted((first.id, second.id)))
                if self._can_merge(first, second, now_ms, self.pair_cooldowns.get(pair, 0)):
                    continue
                dx, dy = first.x - second.x, first.y - second.y
                distance = math.hypot(dx, dy)
                combined_radius = self.effective_radius(player, first) + self.effective_radius(player, second)
                overlap = combined_radius - distance
                if overlap <= 0:
                    continue
                if distance < 1e-6:
                    angle = (first.id * 13 + second.id * 7) * 2.399963229728653
                    dx, dy, distance = math.cos(angle), math.sin(angle), 1.0
                push = CELL_SEPARATION_STRENGTH * overlap / combined_radius
                first_share = second.mass / (first.mass + second.mass)
                second_share = first.mass / (first.mass + second.mass)
                forces[first.id][0] += dx / distance * push * first_share
                forces[first.id][1] += dy / distance * push * first_share
                forces[second.id][0] -= dx / distance * push * second_share
                forces[second.id][1] -= dy / distance * push * second_share

        direction = 1
        moving = math.hypot(player.input_x, player.input_y) > 1e-6
        for cell in cells:
            speed = CELL_BASE_SPEED * (START_MASS / max(cell.mass, 1)) ** CELL_MASS_SPEED_EXPONENT
            # Widen acceleration and release response with the speed contrast.
            inertia = min(1.8, max(0.65, (max(cell.mass, 1) / START_MASS) ** 0.25))
            dx, dy = center_x - cell.x, center_y - cell.y
            distance = math.hypot(dx, dy)
            if distance > 1e-6 and len(cells) > 1:
                spread = max(CELL_MAX_GROUP_SPREAD, 1.0)
                pull = CELL_COHESION_STRENGTH * (
                    min(distance / spread, 1.0) + 2 * min(max(distance - spread, 0.0) / spread, 1.0)
                )
                forces[cell.id][0] += dx / distance * pull
                forces[cell.id][1] += dy / distance * pull
            steer_x, steer_y = forces[cell.id]
            steer_size = math.hypot(steer_x, steer_y)
            steer_limit = speed * CELL_STEERING_LIMIT_RATIO
            if steer_size > steer_limit:
                steer_x *= steer_limit / steer_size
                steer_y *= steer_limit / steer_size
            impulse_fraction = max(0.0, min(1.0, (cell.split_impulse_until_ms - now_ms)
                                            / max(CELL_SPLIT_IMPULSE_DURATION * 1000, 1.0)))
            if impulse_fraction == 0:
                cell.split_impulse_x = cell.split_impulse_y = 0.0
            target_vx = (player.input_x * direction * speed + steer_x
                         + cell.split_impulse_x * impulse_fraction)
            target_vy = (player.input_y * direction * speed + steer_y
                         + cell.split_impulse_y * impulse_fraction)
            if not moving:
                decay = math.exp(-CELL_VELOCITY_DAMPING * dt / inertia)
                cell.vx *= decay
                cell.vy *= decay
            delta_x, delta_y = target_vx - cell.vx, target_vy - cell.vy
            delta_size = math.hypot(delta_x, delta_y)
            max_delta = (CELL_ACCELERATION if moving else CELL_DECELERATION) * dt / inertia
            if delta_size > max_delta:
                delta_x *= max_delta / delta_size
                delta_y *= max_delta / delta_size
            cell.vx += delta_x
            cell.vy += delta_y
            cell.x += cell.vx * dt
            cell.y += cell.vy * dt
            before_x, before_y = cell.x, cell.y
            self._clamp(cell, self.effective_radius(player, cell))
            if cell.x != before_x:
                cell.vx = 0.0
            if cell.y != before_y:
                cell.vy = 0.0

    def _auto_split(self, player: Player, now_ms: int) -> None:
        """Split each cell at most once per tick; excess mass may wait for the next tick."""
        if "magnet" in player.active_effects:
            return
        magnitude = math.hypot(player.input_x, player.input_y)
        direction = 1
        dx, dy = ((player.input_x * direction / magnitude, player.input_y * direction / magnitude)
                  if magnitude else (1.0, 0.0))
        for cell in tuple(player.cells):
            if len(player.cells) >= MAX_CELLS_PER_PLAYER:
                break
            if cell.mass < MAX_CELL_MASS:
                continue
            half = cell.mass / 2
            cell.mass = half
            merge_at = now_ms + MERGE_COOLDOWN_MS
            cell.merge_at = merge_at
            center_x, center_y = cell.x, cell.y
            offset = cell.radius
            cell.x = center_x - dx * offset
            cell.y = center_y - dy * offset
            impulse_until = self.elapsed_ms + CELL_SPLIT_IMPULSE_DURATION * 1000
            cell.split_impulse_x = -dx * CELL_SPLIT_IMPULSE_STRENGTH
            cell.split_impulse_y = -dy * CELL_SPLIT_IMPULSE_STRENGTH
            cell.split_impulse_until_ms = impulse_until
            new_cell = Cell(self._next_id(), center_x + dx * offset,
                            center_y + dy * offset, half,
                            owner_id=player.session_id, vx=cell.vx,
                            vy=cell.vy, merge_at=merge_at,
                            split_impulse_x=dx * CELL_SPLIT_IMPULSE_STRENGTH,
                            split_impulse_y=dy * CELL_SPLIT_IMPULSE_STRENGTH,
                            split_impulse_until_ms=impulse_until)
            self._clamp(cell)
            self._clamp(new_cell)
            player.cells.append(new_cell)
            self.pair_cooldowns[tuple(sorted((cell.id, new_cell.id)))] = merge_at

    def split_cell_on_impact(self, player: Player, cell: Cell, count: int,
                             nx: float, ny: float) -> None:
        """Split one surviving Shell victim with the normal cooldown and impulse."""
        mass = cell.mass / count
        center_x, center_y = cell.x, cell.y
        merge_at = int(self.elapsed_ms) + MERGE_COOLDOWN_MS
        impulse_until = self.elapsed_ms + CELL_SPLIT_IMPULSE_DURATION * 1000
        offset = math.sqrt(mass) * 2.2 * 1.3 * self.effective_radius(player, cell) / cell.radius
        heading = math.atan2(ny, nx)
        children = [cell]
        for _ in range(count - 1):
            children.append(Cell(self._next_id(), center_x, center_y, mass,
                                 owner_id=player.session_id, vx=cell.vx, vy=cell.vy))
        for index, child in enumerate(children):
            angle = heading + index * 2 * math.pi / count
            dx, dy = math.cos(angle), math.sin(angle)
            child.mass = mass
            child.x = center_x + dx * offset
            child.y = center_y + dy * offset
            child.merge_at = merge_at
            child.split_impulse_x = dx * CELL_SPLIT_IMPULSE_STRENGTH
            child.split_impulse_y = dy * CELL_SPLIT_IMPULSE_STRENGTH
            child.split_impulse_until_ms = impulse_until
            self._clamp(child, self.effective_radius(player, child))
        player.cells.extend(children[1:])
        for index, first in enumerate(children):
            for second in children[index + 1:]:
                self.pair_cooldowns[tuple(sorted((first.id, second.id)))] = merge_at

    def _resolve_own_cells(self, player: Player, now_ms: int) -> bool:
        if EffectResolver.intangible(player):
            return False
        changed = False
        original = tuple(player.cells)
        live_ids = {cell.id for cell in original}
        radii = {cell.id: self.effective_radius(player, cell) for cell in original}
        for index, first in enumerate(original):
            if first.id not in live_ids:
                continue
            for second in original[index + 1:]:
                if second.id not in live_ids:
                    continue
                combined_radius = radii[first.id] + radii[second.id]
                if abs(first.x - second.x) >= combined_radius or abs(first.y - second.y) >= combined_radius:
                    continue
                distance = first.distance_to(second)
                if distance >= combined_radius:
                    continue
                pair = tuple(sorted((first.id, second.id)))
                can_merge = self._can_merge(first, second, now_ms, self.pair_cooldowns.get(pair, 0))
                if can_merge:
                    total = first.mass + second.mass
                    first.x = (first.x * first.mass + second.x * second.mass) / total
                    first.y = (first.y * first.mass + second.y * second.mass) / total
                    first.mass = total
                    first.vx = (first.vx * (total - second.mass) + second.vx * second.mass) / total
                    first.vy = (first.vy * (total - second.mass) + second.vy * second.mass) / total
                    player.cells.remove(second)
                    live_ids.remove(second.id)
                    radii[first.id] = self.effective_radius(player, first)
                    self._clamp(first)
                    changed = True
                    continue
                changed |= self._separate_pair(first, second, combined_radius)
        return changed

    def _separate_pair(self, first: Cell, second: Cell | Npc,
                       combined_radius: float) -> bool:
        """Project overlapping bodies to contact and cancel inward cell velocity."""
        dx, dy = first.x - second.x, first.y - second.y
        distance = math.hypot(dx, dy)
        if distance < 1e-6:
            angle = (first.id * 13 + second.id * 7) * 2.399963229728653
            nx, ny = math.cos(angle), math.sin(angle)
            distance = 0.0
        else:
            nx, ny = dx / distance, dy / distance
        penetration = combined_radius - distance
        if penetration <= 1e-6:
            return False
        first_share = second.mass / (first.mass + second.mass) if isinstance(second, Cell) else 1.0
        second_share = 1.0 - first_share
        first.x += nx * penetration * first_share
        first.y += ny * penetration * first_share
        second.x -= nx * penetration * second_share
        second.y -= ny * penetration * second_share
        self._clamp(first)
        if isinstance(second, Cell):
            self._clamp(second)
        # A wall can consume one body's displacement. Give the remaining gap
        # to the other body so the pair still ends at its boundary.
        remaining = combined_radius - first.distance_to(second)
        if remaining > 1e-6:
            old_x, old_y = first.x, first.y
            first.x += nx * remaining
            first.y += ny * remaining
            self._clamp(first)
            remaining -= math.hypot(first.x - old_x, first.y - old_y)
            if remaining > 1e-6 and isinstance(second, Cell):
                second.x -= nx * remaining
                second.y -= ny * remaining
                self._clamp(second)
        second_vx = second.vx if isinstance(second, Cell) else getattr(second, "vx", 0.0)
        second_vy = second.vy if isinstance(second, Cell) else getattr(second, "vy", 0.0)
        inward = (first.vx - second_vx) * nx + (first.vy - second_vy) * ny
        if inward < 0:
            first.vx -= nx * inward * first_share
            first.vy -= ny * inward * first_share
            if isinstance(second, Cell):
                second.vx += nx * inward * second_share
                second.vy += ny * inward * second_share
        return True

    def _resolve_opposing_cells(self) -> bool:
        changed = False
        entries = [(player, cell, self.effective_radius(player, cell),
                    EffectResolver.intangible(player))
                   for player in self.players.values() for cell in player.cells]
        for index, (first_player, first, first_radius, first_skips) in enumerate(entries):
            if first_skips:
                continue
            for second_player, second, second_radius, second_skips in entries[index + 1:]:
                if first_player is second_player:
                    continue
                if second_skips:
                    continue
                combined_radius = first_radius + second_radius
                if (abs(first.x - second.x) >= combined_radius or
                    abs(first.y - second.y) >= combined_radius or
                    first.distance_to(second) >= combined_radius):
                    continue
                changed |= self._separate_pair(first, second, combined_radius)
        return changed

    def _resolve_npc_contacts(self) -> bool:
        changed = False
        for npc in self.npcs:
            if isinstance(npc, (Ghost, PacMan)) or npc.state != "active":
                continue
            for player in self.players.values():
                if EffectResolver.intangible(player):
                    continue
                if (isinstance(npc, KoopaShell) and player.session_id == npc.owner_id and
                    self.elapsed_ms < npc.owner_grace_until_ms):
                    continue
                for cell in tuple(player.cells):
                    radius = self.effective_radius(player, cell) + npc.radius
                    if cell.distance_to(npc) > radius:
                        continue
                    if isinstance(npc, ChainChomp):
                        npc.on_hit_cell(cell, self)
                    elif isinstance(npc, KoopaShell):
                        npc.on_hit_cell(player, cell, self)
                    if cell in player.cells:
                        changed |= self._separate_pair(cell, npc, radius)
        return changed

    def to_snapshot(self) -> dict:
        visible_foods: list[FoodSnapshot] = []
        if self.phase != "lobby":
            for food in self.foods:
                state = (food.x, food.y, food.mass, food.color, food.tier)
                cached = self._food_snapshots.get(food.id)
                if cached is None or cached[0] != state:
                    cached = (state, FoodSnapshot(id=food.id, x=round(food.x, 2),
                                                  y=round(food.y, 2), mass=food.mass,
                                                  color=food.color, tier=food.tier,
                                                  min_cell_mass=food.min_cell_mass))
                    self._food_snapshots[food.id] = cached
                visible_foods.append(cached[1])
            if len(self._food_snapshots) > 2 * len(self.foods):
                live_ids = {food.id for food in self.foods}
                self._food_snapshots = {food_id: cached for food_id, cached in self._food_snapshots.items()
                                        if food_id in live_ids}
        snapshot = StateMessage(
            phase=self.phase, bot_count=self.bot_count, time_left=round(self.time_left, 3),
            countdown_left=round(self.countdown_left, 3),
            world_time_ms=round(self.elapsed_ms, 2),
            foods=visible_foods,
            pickups=[PickupSnapshot(id=p.id, x=round(p.x, 2), y=round(p.y, 2),
                                    mass=p.mass, kind=p.kind, variant=p.variant) for p in self.pickups] if self.phase != "lobby" else [],
            npcs=[NpcSnapshot(id=n.id, x=round(n.x, 2), y=round(n.y, 2),
                              kind=n.kind, owner_id=n.owner_id,
                              state=n.state, state_since_ms=n.state_since_ms,
                              carried_mass=round(n.carried_mass, 2),
                              vx=round(getattr(n, "vx", 0.0), 2),
                              vy=round(getattr(n, "vy", 0.0), 2),
                              mass=round(n.mass, 2), event=n.event,
                              event_at_ms=n.event_at_ms,
                              event_x=n.event_x, event_y=n.event_y,
                              impact_speed=round(n.impact_speed, 2),
                              anchor_x=n.anchor_x if isinstance(n, ChainChomp) else None,
                              anchor_y=n.anchor_y if isinstance(n, ChainChomp) else None) for n in self.npcs],
            players=[PlayerSnapshot(
                session_id=p.session_id, name=p.name, color=p.color, is_connected=p.is_connected,
                is_bot=p.is_bot, ready=p.ready,
                cells=[CellSnapshot(id=c.id, x=round(c.x, 2), y=round(c.y, 2), mass=round(c.mass, 2),
                                    owner_id=c.owner_id, vx=round(c.vx, 2), vy=round(c.vy, 2),
                                    merge_at=c.merge_at, effective_radius=round(self.effective_radius(p, c), 2))
                       for c in p.cells] if self.phase != "lobby" else [],
                max_mass=round(p.max_mass, 2), score=round(p.score, 2), inventory=p.inventory.copy(),
                active_effects={name: EffectSnapshot(expires_at_ms=round(expiry, 2),
                                                     duration_ms=TIMED_ITEMS[name])
                                for name, expiry in p.active_effects.items()},
                armed_totem=p.session_id in self.armed_totems,
                shield_time_left=round(max(0, self.shielded_until.get(p.session_id, 0) - self.elapsed_ms) / 1000, 2),
                star_flying=p.star_flying, star_landed_at_ms=p.star_landed_at_ms,
            ) for p in self.players.values()],
            airdrop=AirdropSnapshot(x=round(self.airdrop.x, 2), y=round(self.airdrop.y, 2),
                                    radius=round(AIRDROP_ZONE_RADIUS, 2),
                                    time_left=round(max(0, self.airdrop.due_ms - self.elapsed_ms) / 1000, 2))
            if self.airdrop and self.elapsed_ms < self.airdrop.due_ms else None,
        )
        return snapshot.model_dump(mode="json", by_alias=True)
