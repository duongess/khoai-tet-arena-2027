"""Pac-Man Ghost hunts players other than its summoner."""

from dataclasses import dataclass

from ...config import GHOST_DAMAGE_FRACTION, GHOST_SPEED
from .base import Npc, steer_toward


@dataclass(slots=True)
class Ghost(Npc):
    vx: float = 0.0
    vy: float = 0.0

    @property
    def kind(self) -> str:
        return "ghost"

    def update(self, dt, world) -> None:
        targets = [cell for player in world.players.values() if player.session_id != self.owner_id for cell in player.cells]
        if not targets:
            self.vx = self.vy = 0.0
            return
        target = min(targets, key=lambda cell: (self.distance_to(cell), cell.id))
        self.vx, self.vy = steer_toward(self, target, self.vx, self.vy, GHOST_SPEED, dt)

    def on_hit_player(self, player, world) -> None:
        if player.session_id != self.owner_id:
            world.damage_player(player, GHOST_DAMAGE_FRACTION)
