"""Harvest Pull attracts nearby food while active."""

from .base import PowerUp


class Magnet(PowerUp):
    def __init__(self) -> None:
        super().__init__("harvest_pull", 7_000)

    def activate(self, player, world) -> None:
        player.active_effect = self.type

    def on_expire(self, player) -> None:
        if player.active_effect == self.type:
            player.active_effect = None
