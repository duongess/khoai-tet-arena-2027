"""Collectible power-ups and instant events."""

from dataclasses import dataclass
from typing import Literal

from .base import Entity


@dataclass(slots=True)
class Pickup(Entity):
    """A collectible classified as a power-up or event."""

    kind: Literal["powerup", "event"]
    variant: str = ""

    @property
    def entity_type(self) -> Literal["pickup"]:
        return "pickup"
