"""Chomper stores eaten food until it can return to its summoner."""

import math
from dataclasses import dataclass, field

from ...config import CHOMPER_HOME_RADIUS, CHOMPER_RETURN_MASS, MAP_H, MAP_W
from ..effects import EffectResolver
from .base import Npc, steer_toward


@dataclass(slots=True)
class PacMan(Npc):
    heading: float = 0.0
    vx: float = 0.0
    vy: float = 0.0
    home_x: float = field(init=False)
    home_y: float = field(init=False)

    def __post_init__(self) -> None:
        self.home_x = self.x
        self.home_y = self.y

    @property
    def kind(self) -> str:
        return "pacman"

    def recall(self, world) -> None:
        if self.state == "active":
            self.set_state("returning", world)

    def defeat(self, world) -> float:
        if self.state not in ("active", "returning"):
            return 0.0
        stolen = self.carried_mass
        self.carried_mass = 0.0
        self.set_state("defeated", world)
        self.emit("defeated", world)
        return stolen

    def update(self, dt, world) -> None:
        if self.state not in ("active", "returning"):
            self.vx = self.vy = 0.0
            return
        owner = world.players.get(self.owner_id) if self.owner_id else None
        if not owner or not owner.cells:
            self.set_state("fading", world)
            return
        if self.state == "returning":
            target = min(owner.cells, key=lambda cell: (self.distance_to(cell), cell.id))
            dx, dy = target.x - self.x, target.y - self.y
            distance = math.hypot(dx, dy)
            if not EffectResolver.skip_blocks(owner) and distance <= target.radius + self.radius:
                world.apply_mass_delta(owner, target, self.carried_mass)
                self.carried_mass = 0.0
                self.set_state("fading", world)
                self.emit("merged", world)
                return
            speed = min(310.0, distance / max(dt, 1e-6))
            self.vx, self.vy = dx / distance * speed, dy / distance * speed
            self.heading = math.atan2(self.vy, self.vx)
            self.x += self.vx * dt
            self.y += self.vy * dt
            return
        local_food = [food for food in world.foods
                      if math.hypot(food.x - self.home_x, food.y - self.home_y)
                      <= CHOMPER_HOME_RADIUS]
        if local_food:
            target = min(local_food, key=lambda food: (self.distance_to(food), food.id))
            self.vx, self.vy = steer_toward(self, target, self.vx, self.vy, 125.0, dt)
            if math.hypot(self.vx, self.vy) > 1:
                self.heading = math.atan2(self.vy, self.vx)
        else:
            self.heading += dt * 0.8
            self.vx, self.vy = math.cos(self.heading) * 125, math.sin(self.heading) * 125
            self.x += self.vx * dt
            self.y += self.vy * dt
        home_dx, home_dy = self.x - self.home_x, self.y - self.home_y
        home_distance = math.hypot(home_dx, home_dy)
        if home_distance > CHOMPER_HOME_RADIUS:
            self.x = self.home_x + home_dx / home_distance * CHOMPER_HOME_RADIUS
            self.y = self.home_y + home_dy / home_distance * CHOMPER_HOME_RADIUS
            self.vx = self.vy = 0.0
            self.heading = math.atan2(-home_dy, -home_dx)
        radius = self.radius
        if not radius <= self.x <= MAP_W - radius or not radius <= self.y <= MAP_H - radius:
            self.heading += math.pi
            self.x = max(radius, min(MAP_W - radius, self.x))
            self.y = max(radius, min(MAP_H - radius, self.y))
        eaten = [food for food in local_food
                 if self.distance_to(food) <= self.radius + food.radius]
        if eaten:
            eaten_ids = {food.id for food in eaten}
            world.foods = [food for food in world.foods if food.id not in eaten_ids]
            gain = sum(food.mass for food in eaten)
            self.mass += gain
            self.carried_mass += gain
            if self.mass >= CHOMPER_RETURN_MASS:
                self.recall(world)

    def on_hit_player(self, player, world) -> None:
        pass
