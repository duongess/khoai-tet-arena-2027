"""Mirror Twist reverses the controls of nearby rivals."""

from .base import PowerUp


class Reverse(PowerUp):
    def __init__(self) -> None:
        super().__init__("mirror_twist", 6_000)

    def activate(self, player, world) -> None:
        player.active_effect = self.type
        expiry = world.elapsed_ms + self.duration_ms
        for rival in world.players.values():
            if rival is player or not rival.cells:
                continue
            if any(a.distance_to(b) <= 320 for a in player.cells for b in rival.cells):
                world.reversed_until[rival.session_id] = max(world.reversed_until.get(rival.session_id, 0), expiry)

    def on_expire(self, player) -> None:
        if player.active_effect == self.type:
            player.active_effect = None
