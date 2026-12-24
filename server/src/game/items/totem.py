"""Dawn Totem saves its owner from one fatal loss."""

from .base import PowerUp


class Totem(PowerUp):
    def __init__(self) -> None:
        super().__init__("dawn_totem", 0)

    def activate(self, player, world) -> None:
        world.armed_totems.add(player.session_id)
        player.active_effect = self.type

    def on_expire(self, player) -> None:
        if player.active_effect == self.type:
            player.active_effect = None
