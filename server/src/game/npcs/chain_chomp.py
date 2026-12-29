"""Chained Orb hunts the player with the largest current actual mass."""

from dataclasses import dataclass

from ...config import CHAIN_CHOMP_DAMAGE_FRACTION, CHAIN_CHOMP_SPEED
from .base import Npc, steer_toward


@dataclass(slots=True)
class ChainChomp(Npc):
    vx: float = 0.0
    vy: float = 0.0
    anchor_x: float = 0.0
    anchor_y: float = 0.0

    def __post_init__(self) -> None:
        """Keep the visual chain fixed at the event's spawn coordinate."""
        self.anchor_x = self.x
        self.anchor_y = self.y

    @property
    def kind(self) -> str:
        return "chain_chomp"

    def update(self, dt, world) -> None:
        candidates = [player for player in world.players.values() if player.cells]
        if not candidates:
            self.vx = self.vy = 0.0
            return
        leader = min(candidates, key=lambda player: (-player.total_mass, player.session_id))
        target = min(leader.cells, key=lambda cell: (self.distance_to(cell), cell.id))
        self.vx, self.vy = steer_toward(self, target, self.vx, self.vy, CHAIN_CHOMP_SPEED, dt)

    def on_hit_player(self, player, world) -> None:
        candidates = [candidate for candidate in world.players.values() if candidate.cells]
        leader = min(candidates, key=lambda candidate: (-candidate.total_mass, candidate.session_id)) if candidates else None
        if player is leader:
            world.damage_player(player, CHAIN_CHOMP_DAMAGE_FRACTION)
