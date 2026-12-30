"""Bouncing Spinning Shell event."""

import math
from dataclasses import dataclass

from ...config import (
    MAP_H, MAP_W, MAX_CELLS_PER_PLAYER, SHELL_FULL_DAMAGE_SPEED,
    SHELL_HIT_COOLDOWN_MS, SHELL_MAX_LOSS_FRACTION, SHELL_MIN_CHILD_MASS,
    SHELL_MIN_IMPACT_SPEED, SHELL_SPLIT_SPEED, SHELL_TRIPLE_SPLIT_SPEED,
)
from ..effects import EffectResolver
from ..entities.food import Food
from .base import Npc


@dataclass(slots=True)
class KoopaShell(Npc):
    vx: float = 205.0
    vy: float = 155.0
    owner_grace_until_ms: float = 0.0
    last_impact_ms: float = -1.0

    @property
    def kind(self) -> str:
        return "koopa_shell"

    def update(self, dt, world) -> None:
        self.x += self.vx * dt
        self.y += self.vy * dt
        radius = self.radius
        retention = math.sqrt(0.9)
        if self.x < radius or self.x > MAP_W - radius:
            self.x = max(radius, min(MAP_W - radius, self.x))
            self.vx *= -retention
            self.vy *= retention
        if self.y < radius or self.y > MAP_H - radius:
            self.y = max(radius, min(MAP_H - radius, self.y))
            self.vx *= retention
            self.vy *= -retention

    def on_hit_player(self, player, world) -> None:
        pass

    def on_hit_cell(self, player, cell, world) -> None:
        if EffectResolver.intangible(player):
            return
        if self.last_impact_ms == world.elapsed_ms:
            return
        if player.session_id == self.owner_id and world.elapsed_ms < self.owner_grace_until_ms:
            return
        key = str(cell.id)
        if self.hit_at.get(key, -float("inf")) + SHELL_HIT_COOLDOWN_MS > world.elapsed_ms:
            return
        dx, dy = cell.x - self.x, cell.y - self.y
        distance = math.hypot(dx, dy)
        if distance < 1e-6:
            distance = math.hypot(self.vx, self.vy) or 1.0
            nx, ny = self.vx / distance, self.vy / distance
        else:
            nx, ny = dx / distance, dy / distance
        closing = (self.vx - cell.vx) * nx + (self.vy - cell.vy) * ny
        if closing <= 0:
            return
        self.hit_at[key] = world.elapsed_ms
        self.last_impact_ms = world.elapsed_ms
        impulse = min(260.0, closing * 0.85)
        cell.vx += nx * impulse
        cell.vy += ny * impulse
        self.vx -= 1.5 * closing * nx
        self.vy -= 1.5 * closing * ny
        self.emit("impact", world, self.x + nx * self.radius,
                  self.y + ny * self.radius, closing)
        if closing < SHELL_MIN_IMPACT_SPEED:
            return
        speed_scale = min(1.0, (closing - SHELL_MIN_IMPACT_SPEED) /
                          (SHELL_FULL_DAMAGE_SPEED - SHELL_MIN_IMPACT_SPEED))
        loss = cell.mass * SHELL_MAX_LOSS_FRACTION * speed_scale
        rescue = len(player.cells) == 1 and player.session_id in world.armed_totems
        delta = EffectResolver.npc_delta(player, loss)
        world.apply_mass_delta(player, cell, delta)
        if delta >= 0 or (rescue and cell not in player.cells):
            return
        count = max(1, min(6, math.ceil(loss / 4)))
        for index in range(count):
            angle = math.atan2(-ny, -nx) + (index - (count - 1) / 2) * 0.42
            distance = self.radius + 13 + index * 3
            x = max(8, min(MAP_W - 8, self.x + math.cos(angle) * distance))
            y = max(8, min(MAP_H - 8, self.y + math.sin(angle) * distance))
            world.foods.append(Food(world._next_id(), x, y, loss / count,
                                    color="#E5A66D"))
        if (cell in player.cells and "magnet" not in player.active_effects and
            closing >= SHELL_SPLIT_SPEED):
            desired = 3 if closing >= SHELL_TRIPLE_SPLIT_SPEED else 2
            child_count = min(desired, MAX_CELLS_PER_PLAYER - len(player.cells) + 1,
                              int(cell.mass // SHELL_MIN_CHILD_MASS))
            if child_count >= 2:
                world.split_cell_on_impact(player, cell, child_count, nx, ny)
