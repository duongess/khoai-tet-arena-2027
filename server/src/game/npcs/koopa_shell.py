"""Bouncing Spinning Shell event."""

from dataclasses import dataclass

from ...config import KOOPA_SHELL_DAMAGE_FRACTION, MAP_H, MAP_W
from .base import Npc


@dataclass(slots=True)
class KoopaShell(Npc):
    vx: float = 205.0
    vy: float = 155.0

    @property
    def kind(self) -> str:
        return "koopa_shell"

    def update(self, dt, world) -> None:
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
        world.damage_player(player, KOOPA_SHELL_DAMAGE_FRACTION)
