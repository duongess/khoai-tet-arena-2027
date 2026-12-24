"""Common geometry for world entities."""

from abc import ABC, abstractmethod
from dataclasses import dataclass
from math import hypot, sqrt


@dataclass(slots=True)
class Entity(ABC):
    """Abstract position and mass shared by concrete world entities."""

    id: int
    x: float
    y: float
    mass: float

    @property
    @abstractmethod
    def entity_type(self) -> str:
        """Identify the concrete entity type."""

    @property
    def radius(self) -> float:
        """Return the visual radius derived from actual mass."""
        return sqrt(self.mass) * 2.2

    def distance_to(self, other: "Entity") -> float:
        """Return center-to-center distance to another entity."""
        return hypot(self.x - other.x, self.y - other.y)
