"""Spring Skip briefly stuns and knocks away the nearest rival."""

import math

from .base import PowerUp


class Skip(PowerUp):
    def __init__(self) -> None:
        super().__init__("spring_skip", 1_500)

    def activate(self, player, world) -> None:
        player.active_effect = self.type
        if not player.cells:
            return
        candidates = [
            (min(a.distance_to(b) for a in player.cells for b in rival.cells), rival)
            for rival in world.players.values() if rival is not player and rival.cells
        ]
        if not candidates:
            return
        distance, rival = min(candidates, key=lambda pair: (pair[0], pair[1].session_id))
        if distance > 380:
            return
        world.stunned_until[rival.session_id] = max(world.stunned_until.get(rival.session_id, 0), world.elapsed_ms + self.duration_ms)
        for cell in rival.cells:
            source = min(player.cells, key=lambda own: own.distance_to(cell))
            dx, dy = cell.x - source.x, cell.y - source.y
            length = math.hypot(dx, dy) or 1
            cell.x += dx / length * 30
            cell.y += dy / length * 30
            cell.vx += dx / length * 260
            cell.vy += dy / length * 260
            world._clamp(cell)

    def on_expire(self, player) -> None:
        if player.active_effect == self.type:
            player.active_effect = None
