"""Chain Chomp hunts the player with the largest current actual mass."""

import math

from ...config import CHAIN_CHOMP_DAMAGE_FRACTION
from .base import Npc


class ChainChomp(Npc):
    @property
    def kind(self) -> str:
        return "chain_chomp"

    def update(self, dt, world) -> None:
        candidates = [player for player in world.players.values() if player.cells]
        if not candidates:
            return
        leader = min(candidates, key=lambda player: (-player.total_mass, player.session_id))
        target = min(leader.cells, key=lambda cell: (self.distance_to(cell), cell.id))
        dx, dy = target.x - self.x, target.y - self.y
        distance = math.hypot(dx, dy)
        if distance:
            step = min(distance, 160 * dt)
            self.x += dx / distance * step
            self.y += dy / distance * step

    def on_hit_player(self, player, world) -> None:
        candidates = [candidate for candidate in world.players.values() if candidate.cells]
        leader = min(candidates, key=lambda candidate: (-candidate.total_mass, candidate.session_id)) if candidates else None
        if player is leader:
            world.damage_player(player, CHAIN_CHOMP_DAMAGE_FRACTION)
