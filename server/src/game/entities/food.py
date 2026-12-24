"""Ordinary arena food pellets."""

from dataclasses import dataclass
from typing import Literal

from .base import Entity


@dataclass(slots=True)
class Food(Entity):
    """A consumable pellet with a display color and origin flag."""

    color: str

    @property
    def entity_type(self) -> Literal["food"]:
        return "food"
