"""Timed, activatable arena power-ups."""

from abc import ABC, abstractmethod
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from ..player import Player
    from ..world import GameWorld


class PowerUp(ABC):
    def __init__(self, type: str, duration_ms: int) -> None:
        self.type = type
        self.duration_ms = duration_ms

    @abstractmethod
    def activate(self, player: "Player", world: "GameWorld") -> None:
        """Apply the power-up to the current match."""

    @abstractmethod
    def on_expire(self, player: "Player") -> None:
        """Clear effects owned by the activating player."""
