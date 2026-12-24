"""Lantern Ghost pursues the nearest leading player."""

import math

from .base import Npc


class Ghost(Npc):
    @property
    def kind(self) -> str:
        return "lantern_ghost"

    def update(self, dt, world) -> None:
        leaders = [player for player in world.players.values() if player.cells]
        if not leaders:
            return
        peak = max(player.score for player in leaders)
        leader_cells = [cell for player in leaders if player.score == peak for cell in player.cells]
        target = min(leader_cells, key=self.distance_to)
        dx, dy = target.x - self.x, target.y - self.y
        distance = math.hypot(dx, dy)
        if distance:
            step = min(distance, 145 * dt)
            self.x += dx / distance * step
            self.y += dy / distance * step

    def on_hit_player(self, player, world) -> None:
        world.damage_player(player, 0.10)
