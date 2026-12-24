"""Typed JSON messages exchanged over the game WebSocket."""

from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator
from pydantic.alias_generators import to_camel


class WireModel(BaseModel):
    """Use camelCase JSON keys while keeping Python attributes in snake_case."""

    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True, allow_inf_nan=False)


class JoinMessage(WireModel):
    """Register a player, TV, or host connection."""

    type: Literal["join"] = "join"
    role: Literal["player", "tv", "host"]
    name: str | None = None
    session_id: str | None = None


class InputMessage(WireModel):
    """Send a normalized movement vector."""

    type: Literal["input"] = "input"
    x: float = Field(ge=-1, le=1)
    y: float = Field(ge=-1, le=1)

    @model_validator(mode="after")
    def validate_magnitude(self) -> "InputMessage":
        """Reject vectors outside the unit circle."""
        if self.x * self.x + self.y * self.y > 1:
            raise ValueError("input vector magnitude must not exceed 1")
        return self


class SplitMessage(WireModel):
    """Request a split of eligible cells."""

    type: Literal["split"] = "split"


class EjectMessage(WireModel):
    """Request a mass ejection."""

    type: Literal["eject"] = "eject"


class UseItemMessage(WireModel):
    """Activate the player's held item."""

    type: Literal["use_item"] = "use_item"


class HostStartMessage(WireModel):
    """Start a match with optional host overrides."""

    type: Literal["host:start"] = "host:start"
    duration_sec: int | None = Field(default=None, gt=0)
    budget: int | None = Field(default=None, ge=0)


class HostEndMessage(WireModel):
    """End the current match."""

    type: Literal["host:end"] = "host:end"


class HostConfigMessage(WireModel):
    """Update host-controlled match settings."""

    type: Literal["host:config"] = "host:config"
    duration_sec: int | None = Field(default=None, gt=0)
    budget: int | None = Field(default=None, ge=0)


ClientMessage = Annotated[
    JoinMessage
    | InputMessage
    | SplitMessage
    | EjectMessage
    | UseItemMessage
    | HostStartMessage
    | HostEndMessage
    | HostConfigMessage,
    Field(discriminator="type"),
]


class EntitySnapshot(WireModel):
    """Position and actual mass shared by visible entities."""

    id: int
    x: float
    y: float
    mass: float


class CellSnapshot(EntitySnapshot):
    """Cell state visible to arena clients."""

    owner_id: str
    vx: float
    vy: float
    merge_at: int


class FoodSnapshot(EntitySnapshot):
    """Food color and whether a player ejected it."""

    color: str
    from_eject: bool


class PickupSnapshot(EntitySnapshot):
    """Collectible category in a state snapshot."""

    kind: Literal["powerup", "event"]
    variant: str = ""


class NpcSnapshot(WireModel):
    """Visible NPC identity and position."""

    id: int
    x: float
    y: float
    kind: str
    owner_id: str | None = None
    anchor_x: float | None = None
    anchor_y: float | None = None


class PlayerSnapshot(WireModel):
    """Player identity, cells, inventory, and score."""

    session_id: str
    name: str
    color: str
    is_connected: bool
    cells: list[CellSnapshot]
    max_mass: float
    score: float
    held_item: str | None
    active_effect: str | None


class AirdropSnapshot(WireModel):
    """Announced airdrop location and remaining countdown."""

    x: float
    y: float
    time_left: float


class JoinedMessage(WireModel):
    """Confirm the connection's session and map dimensions."""

    type: Literal["joined"] = "joined"
    session_id: str
    role: Literal["player", "tv", "host"]
    map_w: int
    map_h: int


class StateMessage(WireModel):
    """Periodic authoritative world snapshot."""

    type: Literal["state"] = "state"
    phase: str
    time_left: float
    foods: list[FoodSnapshot]
    pickups: list[PickupSnapshot]
    npcs: list[NpcSnapshot]
    players: list[PlayerSnapshot]
    airdrop: AirdropSnapshot | None = None


class StandingSnapshot(WireModel):
    """One player's final score and reconciled gift amount."""

    session_id: str
    name: str
    score: float
    gift_vnd: int


class ResultsMessage(WireModel):
    """Frozen final standings and gift budget."""

    type: Literal["results"] = "results"
    standings: list[StandingSnapshot]
    total_budget: int


class ErrorMessage(WireModel):
    """Report a rejected message or invalid match state."""

    type: Literal["error"] = "error"
    code: str
    message: str


ServerMessage = Annotated[
    JoinedMessage | StateMessage | ResultsMessage | ErrorMessage,
    Field(discriminator="type"),
]
