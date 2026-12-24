"""Chomper patrols a path and consumes food."""

import math
from dataclasses import dataclass

from ...config import MAP_H, MAP_W
from .base import Npc


@dataclass(slots=True)
class Chomper(Npc):
    heading: float = 0.0

    @property
    def kind(self) -> str:
        return "chomper"

    def update(self, dt, world) -> None:
        self.heading += dt * 0.8
        self.x += math.cos(self.heading) * 125 * dt
        self.y += math.sin(self.heading) * 125 * dt
        radius = self.radius
        if not radius <= self.x <= MAP_W - radius or not radius <= self.y <= MAP_H - radius:
            self.heading += math.pi
            self.x = max(radius, min(MAP_W - radius, self.x))
            self.y = max(radius, min(MAP_H - radius, self.y))
        eaten = [food for food in world.foods if self.distance_to(food) <= self.radius + food.radius]
        if not eaten:
            return
        eaten_ids = {food.id for food in eaten}
        world.foods = [food for food in world.foods if food.id not in eaten_ids]
        owner = world.players.get(self.owner_id) if self.owner_id else None
        if owner and owner.cells:
            owner.cells[0].mass += sum(food.mass for food in eaten) * 0.5
            owner.on_mass_gain()

    def on_hit_player(self, player, world) -> None:
        pass
