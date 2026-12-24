"""Neutral and player-ejected food pellets."""

from dataclasses import dataclass
from typing import Literal

from .base import Entity


@dataclass(slots=True)
class Food(Entity):
    """A consumable pellet with a display color and origin flag."""

    color: str
    from_eject: bool = False

    @property
    def entity_type(self) -> Literal["food"]:
        return "food"
