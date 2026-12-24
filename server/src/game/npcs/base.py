"""Moving event entities in the authoritative arena."""

from abc import abstractmethod
from dataclasses import dataclass, field
from typing import TYPE_CHECKING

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
