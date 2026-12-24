"""Ember Stride, a temporary movement boost."""

from .base import PowerUp


class SpeedBoost(PowerUp):
    def __init__(self) -> None:
        super().__init__("ember_stride", 8_000)

    def activate(self, player, world) -> None:
        player.active_effect = self.type

    def on_expire(self, player) -> None:
        if player.active_effect == self.type:
            player.active_effect = None
