"""Chained Orb circles a fixed anchor point."""

import math
from dataclasses import dataclass

from .base import Npc


@dataclass(slots=True)
class Orb(Npc):
    anchor_x: float = 0.0
    anchor_y: float = 0.0
    orbit_radius: float = 90.0
    angle: float = 0.0

    @property
    def kind(self) -> str:
        return "chained_orb"

    def update(self, dt, world) -> None:
        self.angle += dt * 1.8
        self.x = self.anchor_x + math.cos(self.angle) * self.orbit_radius
        self.y = self.anchor_y + math.sin(self.angle) * self.orbit_radius

    def on_hit_player(self, player, world) -> None:
        world.damage_player(player, 0.20)
