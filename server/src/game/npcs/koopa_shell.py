"""Bouncing Spinning Shell event."""

import math
from dataclasses import dataclass

from ...config import MAP_H, MAP_W, SHELL_HIT_COOLDOWN_MS, SHELL_MAX_MASS_LOSS, SHELL_MIN_IMPACT_SPEED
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
        speed = math.hypot(self.vx, self.vy)
        if speed > 250:
            next_speed = max(250.0, speed * math.exp(-0.9 * dt))
            self.vx *= next_speed / speed
            self.vy *= next_speed / speed
        self.x += self.vx * dt
        self.y += self.vy * dt
        radius = self.radius
        if self.x < radius or self.x > MAP_W - radius:
            self.x = max(radius, min(MAP_W - radius, self.x))
            self.vx *= -1
        if self.y < radius or self.y > MAP_H - radius:
            self.y = max(radius, min(MAP_H - radius, self.y))
            self.vy *= -1

    def on_hit_player(self, player, world) -> None:
        pass

    def on_hit_cell(self, player, cell, world) -> None:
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
        loss = min(SHELL_MAX_MASS_LOSS, max(0.0, cell.mass - 20.0),
                   (closing - SHELL_MIN_IMPACT_SPEED) * 0.10)
        delta = EffectResolver.npc_delta(player, loss)
        world.apply_mass_delta(player, cell, delta)
        if delta >= 0:
            return
        count = max(1, min(6, math.ceil(loss / 4)))
        for index in range(count):
            angle = math.atan2(-ny, -nx) + (index - (count - 1) / 2) * 0.42
            distance = self.radius + 13 + index * 3
            x = max(8, min(MAP_W - 8, self.x + math.cos(angle) * distance))
            y = max(8, min(MAP_H - 8, self.y + math.sin(angle) * distance))
            world.foods.append(Food(world._next_id(), x, y, loss / count,
                                    color="#E5A66D"))
