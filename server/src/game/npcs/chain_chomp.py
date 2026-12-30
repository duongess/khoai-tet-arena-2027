"""Chained Orb telegraphs a blast on the largest individual cell."""

import math
from dataclasses import dataclass

from ...config import CHAIN_CHOMP_SPEED, ORB_BLAST_RADIUS, ORB_MASS_LOSS, ORB_TELEGRAPH_MS
from ..effects import EffectResolver
from .base import Npc, steer_toward


@dataclass(slots=True)
class ChainChomp(Npc):
    vx: float = 0.0
    vy: float = 0.0
    anchor_x: float = 0.0
    anchor_y: float = 0.0
    target_cell_id: int | None = None

    def __post_init__(self) -> None:
        """Keep the visual chain fixed at the event's spawn coordinate."""
        self.anchor_x = self.x
        self.anchor_y = self.y

    @property
    def kind(self) -> str:
        return "chain_chomp"

    def update(self, dt, world) -> None:
        if self.state == "exploded":
            self.vx = self.vy = 0.0
            return
        if self.state == "telegraph":
            if world.elapsed_ms - self.state_since_ms >= ORB_TELEGRAPH_MS:
                self.explode(world)
            return
        cells = [cell for player in world.players.values() if not EffectResolver.intangible(player)
                 for cell in player.cells]
        if not cells:
            self.vx = self.vy = 0.0
            return
        target = min(cells, key=lambda cell: (-cell.mass, cell.id))
        self.vx, self.vy = steer_toward(self, target, self.vx, self.vy, CHAIN_CHOMP_SPEED, dt)

    def on_hit_player(self, player, world) -> None:
        pass

    def on_hit_cell(self, cell, world) -> None:
        if self.state != "active":
            return
        cells = [entry for player in world.players.values() if not EffectResolver.intangible(player)
                 for entry in player.cells]
        if cells and cell is min(cells, key=lambda entry: (-entry.mass, entry.id)):
            self.target_cell_id = cell.id
            self.vx = self.vy = 0.0
            self.set_state("telegraph", world)
            self.emit("warning", world)

    def explode(self, world) -> None:
        if self.state != "telegraph":
            return
        # Snapshot the struck cells so a last-cell respawn cannot be hit again
        # by the same explosion.
        targets = [(player, cell, math.hypot(cell.x - self.x, cell.y - self.y))
                   for player in world.players.values() if not EffectResolver.intangible(player)
                   for cell in tuple(player.cells)]
        for player, cell, distance in targets:
            if distance < ORB_BLAST_RADIUS:
                world.damage_cell_exact(player, cell,
                                        ORB_MASS_LOSS * (1 - distance / ORB_BLAST_RADIUS))
        self.set_state("exploded", world)
        self.emit("exploded", world)
