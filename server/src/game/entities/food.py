"""Ordinary arena food pellets."""

from dataclasses import dataclass
from typing import Literal

from ...config import FOOD_TIER_MIN_CELL_MASS
from .base import Entity

FoodTier = Literal["small", "medium", "large"]


@dataclass(slots=True)
class Food(Entity):
    """A consumable pellet with a lower-bound cell size tier."""

    color: str
    tier: FoodTier = "small"

    @property
    def min_cell_mass(self) -> int:
        return FOOD_TIER_MIN_CELL_MASS[self.tier]

    def can_be_eaten_by(self, cell_mass: float) -> bool:
        return cell_mass >= self.min_cell_mass

    @property
    def entity_type(self) -> Literal["food"]:
        return "food"
