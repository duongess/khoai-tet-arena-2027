"""Lantern Ghost steals from one opposing Chomper and returns it."""

import math
from dataclasses import dataclass

from ...config import GHOST_SPEED
from ..effects import EffectResolver
from .base import Npc, steer_toward
from .pacman import PacMan


@dataclass(slots=True)
class Ghost(Npc):
    vx: float = 0.0
    vy: float = 0.0

    @property
    def kind(self) -> str:
        return "ghost"

    def update(self, dt, world) -> None:
        if self.state == "fading":
            self.vx = self.vy = 0.0
            return
        owner = world.players.get(self.owner_id) if self.owner_id else None
        if self.state == "returning":
            if not owner or not owner.cells:
                self.set_state("fading", world)
                self.emit("faded", world)
                return
            target = min(owner.cells, key=lambda cell: (self.distance_to(cell), cell.id))
            self.vx, self.vy = steer_toward(self, target, self.vx, self.vy, GHOST_SPEED * 1.6, dt)
            if (not EffectResolver.skip_blocks(owner) and
                self.distance_to(target) <= self.radius + target.radius):
                world.apply_mass_delta(owner, target, self.carried_mass)
                self.carried_mass = 0.0
                self.set_state("fading", world)
                self.emit("returned", world)
            return
        targets = [npc for npc in world.npcs if isinstance(npc, PacMan)
                   and npc.owner_id != self.owner_id and npc.state in ("active", "returning")]
        if targets:
            target = min(targets, key=lambda npc: (self.distance_to(npc), npc.id))
            self.vx, self.vy = steer_toward(self, target, self.vx, self.vy, GHOST_SPEED, dt)
            if self.distance_to(target) <= self.radius + target.radius:
                self.carried_mass = target.defeat(world)
                self.set_state("returning", world)
                self.emit("stole", world)
            return
        # An empty arena still has a bounded moving escort path until expiry.
        if owner and owner.cells:
            target = min(owner.cells, key=lambda cell: (self.distance_to(cell), cell.id))
            angle = world.elapsed_ms / 1100 + self.id
            orbit_x = target.x + math.cos(angle) * (target.radius + 70)
            orbit_y = target.y + math.sin(angle) * (target.radius + 70)
            dx, dy = orbit_x - self.x, orbit_y - self.y
            distance = math.hypot(dx, dy)
            speed = min(GHOST_SPEED, distance / max(dt, 1e-6))
            self.vx = dx / distance * speed if distance else 0.0
            self.vy = dy / distance * speed if distance else 0.0
            self.x += self.vx * dt
            self.y += self.vy * dt
        else:
            self.set_state("fading", world)
            self.emit("faded", world)

    def on_hit_player(self, player, world) -> None:
        pass
