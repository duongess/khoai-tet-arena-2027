"""Typed JSON messages exchanged over the game WebSocket."""

from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator
from pydantic.alias_generators import to_camel

from .config import PLAYER_COLORS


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


class ReadyMessage(WireModel):
    """Set a player's lobby identity and readiness together."""

    type: Literal["ready"] = "ready"
    name: str = Field(min_length=1, max_length=32)
    color: str
    ready: bool = Field(strict=True)

    @model_validator(mode="after")
    def validate_profile(self) -> "ReadyMessage":
        self.name = self.name.strip()
        self.color = self.color.upper()
        if not self.name:
            raise ValueError("name must not be blank")
        if self.color not in PLAYER_COLORS:
            raise ValueError("color must come from the 25-color palette")
        return self


class UseItemMessage(WireModel):
    """Activate one owned personal power-up."""

    type: Literal["use_item"] = "use_item"
    item_type: Literal["mushroom", "magnet", "skip", "reverse", "shooting_star"]


class RecallNpcMessage(WireModel):
    """Recall one owned active Chomper during play."""

    type: Literal["recall_npc"] = "recall_npc"
    npc_id: int = Field(ge=1)


class HostStartMessage(WireModel):
    """Start a match with optional host overrides."""

    type: Literal["host:start"] = "host:start"
    duration_sec: int | None = Field(default=None, gt=0)
    budget: int | None = Field(default=None, ge=0)


class HostEndMessage(WireModel):
    """End the current match."""

    type: Literal["host:end"] = "host:end"


class HostResetMessage(WireModel):
    """Return an ended match to the lobby without disconnecting players."""

    type: Literal["host:reset"] = "host:reset"


class HostConfigMessage(WireModel):
    """Update host-controlled match settings."""

    type: Literal["host:config"] = "host:config"
    duration_sec: int | None = Field(default=None, gt=0)
    budget: int | None = Field(default=None, ge=0)
    bot_count: int | None = Field(default=None, ge=0, le=6)


ClientMessage = Annotated[
    JoinMessage
    | ReadyMessage
    | InputMessage
    | UseItemMessage
    | RecallNpcMessage
    | HostStartMessage
    | HostEndMessage
    | HostResetMessage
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
    effective_radius: float


class FoodSnapshot(EntitySnapshot):
    """Food display color and authoritative size eligibility."""

    color: str
    tier: Literal["small", "medium", "large"] = "small"
    min_cell_mass: int = 0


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
    state: str = "active"
    state_since_ms: float = 0.0
    carried_mass: float = 0.0
    mass: float = 64.0
    vx: float = 0.0
    vy: float = 0.0
    event: str | None = None
    event_at_ms: float = 0.0
    event_x: float | None = None
    event_y: float | None = None
    impact_speed: float = 0.0
    anchor_x: float | None = None
    anchor_y: float | None = None


class EffectSnapshot(WireModel):
    """Authoritative effect deadline and full duration in match time."""

    expires_at_ms: float
    duration_ms: int


class PlayerSnapshot(WireModel):
    """Player identity, cells, inventory, and score."""

    session_id: str
    name: str
    color: str
    is_connected: bool
    is_bot: bool = False
    ready: bool = False
    cells: list[CellSnapshot]
    max_mass: float
    score: float
    inventory: dict[str, bool]
    active_effects: dict[str, EffectSnapshot]
    armed_totem: bool
    shield_time_left: float
    star_flying: bool = False
    star_landed_at_ms: float = -1_000.0


class AirdropSnapshot(WireModel):
    """Announced airdrop location and remaining countdown."""

    x: float
    y: float
    radius: float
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
    bot_count: int = 0
    share_url: str = ""
    time_left: float
    countdown_left: float = 0
    world_time_ms: float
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
    reward_vnd: int
    wish: str
    is_bot: bool = False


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
