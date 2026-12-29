"""Moving event entities in the authoritative arena."""

from abc import abstractmethod
from dataclasses import dataclass, field
import math
from typing import TYPE_CHECKING

from ...config import NPC_ARRIVAL_RADIUS, NPC_STEERING_ACCELERATION
from ..entities.base import Entity

if TYPE_CHECKING:
    from ..player import Player
    from ..world import GameWorld


@dataclass(slots=True)
class Npc(Entity):
    owner_id: str | None = None
    age_ms: float = 0.0
    duration_ms: int = 40_000
    hit_at: dict[str, float] = field(default_factory=dict)
    state: str = "active"
    state_since_ms: float = 0.0
    carried_mass: float = 0.0
    event: str | None = None
    event_at_ms: float = 0.0
    event_x: float | None = None
    event_y: float | None = None
    impact_speed: float = 0.0

    def set_state(self, state: str, world: "GameWorld") -> None:
        self.state = state
        self.state_since_ms = world.elapsed_ms

    def emit(self, event: str, world: "GameWorld", x: float | None = None,
             y: float | None = None, speed: float = 0.0) -> None:
        self.event = event
        self.event_at_ms = world.elapsed_ms
        self.event_x = self.x if x is None else x
        self.event_y = self.y if y is None else y
        self.impact_speed = speed

    @property
    def entity_type(self) -> str:
        return "npc"

    @property
    @abstractmethod
    def kind(self) -> str:
        """Identify the geometric NPC variant."""

    @abstractmethod
    def update(self, dt: float, world: "GameWorld") -> None:
        """Advance position and any food interactions."""

    @abstractmethod
    def on_hit_player(self, player: "Player", world: "GameWorld") -> None:
        """Apply this NPC's contact effect."""


def steer_toward(npc: Npc, target: Entity, vx: float, vy: float,
                 speed: float, dt: float) -> tuple[float, float]:
    """Accelerate a chasing NPC without changing its target selection or contact rule."""
    dx, dy = target.x - npc.x, target.y - npc.y
    distance = math.hypot(dx, dy)
    if distance < 1e-6:
        return 0.0, 0.0
    desired_speed = speed * min(1.0, distance / NPC_ARRIVAL_RADIUS)
    target_vx = dx / distance * desired_speed
    target_vy = dy / distance * desired_speed
    change_x, change_y = target_vx - vx, target_vy - vy
    change = math.hypot(change_x, change_y)
    limit = NPC_STEERING_ACCELERATION * dt
    if change > limit:
        change_x *= limit / change
        change_y *= limit / change
    vx += change_x
    vy += change_y
    travel = math.hypot(vx, vy) * dt
    if travel > distance:
        scale = distance / travel
        npc.x += vx * dt * scale
        npc.y += vy * dt * scale
        return 0.0, 0.0
    npc.x += vx * dt
    npc.y += vy * dt
    return vx, vy
