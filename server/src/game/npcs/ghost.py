"""Pac-Man Ghost hunts players other than its summoner."""

import math

from ...config import GHOST_DAMAGE_FRACTION
from .base import Npc


class Ghost(Npc):
    @property
    def kind(self) -> str:
        return "ghost"

    def update(self, dt, world) -> None:
        targets = [cell for player in world.players.values() if player.session_id != self.owner_id for cell in player.cells]
        if not targets:
            return
        target = min(targets, key=lambda cell: (self.distance_to(cell), cell.id))
        dx, dy = target.x - self.x, target.y - self.y
        distance = math.hypot(dx, dy)
        if distance:
            step = min(distance, 145 * dt)
            self.x += dx / distance * step
            self.y += dy / distance * step

    def on_hit_player(self, player, world) -> None:
        if player.session_id != self.owner_id:
            world.damage_player(player, GHOST_DAMAGE_FRACTION)
