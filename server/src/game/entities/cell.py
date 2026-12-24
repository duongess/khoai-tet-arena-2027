"""Player-controlled arena cells."""

from dataclasses import dataclass
from typing import Literal

from .base import Entity


@dataclass(slots=True)
class Cell(Entity):
    """A cell owned by one player, with velocity and merge timing."""

    owner_id: str
    vx: float = 0.0
    vy: float = 0.0
    merge_at: int = 0
    split_exempt: bool = False
    split_impulse_x: float = 0.0
    split_impulse_y: float = 0.0
    split_impulse_until_ms: float = 0.0

    @property
    def entity_type(self) -> Literal["cell"]:
        return "cell"
