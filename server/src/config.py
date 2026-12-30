"""Shared defaults for the authoritative game server."""

import math
import os
import json
from pathlib import Path
from uuid import uuid4

from pydantic import BaseModel, ConfigDict, Field, model_validator

HOST_PIN = os.environ.get("HOST_PIN") or None

MAP_W = 3600
MAP_H = 2400
TICK_RATE = 30
FOOD_COUNT = 600
FOOD_TIERS = ("small", "medium", "large")
FOOD_TIER_WEIGHTS = (80, 14, 6)
FOOD_TIER_MASSES = {"small": 4, "medium": 16, "large": 36}
FOOD_TIER_MIN_CELL_MASS = {"small": 0, "medium": 140, "large": 260}
START_MASS = 100
SPAWN_CANDIDATES = 50
SPAWN_WALL_PADDING = 48
MAX_CELLS_PER_PLAYER = 8
MAX_CELL_MASS = 400
MERGE_COOLDOWN_MS = 10_000
# Movement units are world units per second (or per second squared for acceleration).
# These flat values are intended to map directly to a future JSON balance file.
CELL_BASE_SPEED = 230.0
CELL_MASS_SPEED_EXPONENT = 0.4
CELL_ACCELERATION = 850.0
CELL_DECELERATION = 360.0
CELL_VELOCITY_DAMPING = 0.9
CELL_SEPARATION_STRENGTH = 320.0
CELL_COHESION_STRENGTH = 135.0
CELL_MAX_GROUP_SPREAD = 220.0
CELL_SPLIT_IMPULSE_STRENGTH = 180.0
CELL_SPLIT_IMPULSE_DURATION = 0.30
CELL_STEERING_LIMIT_RATIO = 0.55
NPC_STEERING_ACCELERATION = 700.0
NPC_ARRIVAL_RADIUS = 48.0
GHOST_SPEED = 145.0
CHAIN_CHOMP_SPEED = 160.0
EAT_RATIO = 1.15
MATCH_DURATION_SEC = 600
BUDGET_VND = 1_000_000
MUSHROOM_DURATION_MS = 40_000
MAGNET_DURATION_MS = 40_000
MUSHROOM_GROW_SCALE = 1.25
MUSHROOM_SHRINK_SCALE = 0.8
REVERSE_DURATION_MS = 10_000
SKIP_DURATION_MS = 10_000
STAR_FLIGHT_SPEED = 900.0
STAR_TRAIL_MASS_PER_UNIT = 0.012
STAR_MIN_CELL_MASS = 20.0
STAR_BLAST_RADIUS = 300.0
STAR_BLAST_IMPULSE = 360.0
STAR_VORTEX_DURATION_MS = REVERSE_DURATION_MS
STAR_VORTEX_RADIUS = 420.0
STAR_VORTEX_SPEED = 620.0
TOTEM_SHIELD_MS = 3_000
TOTEM_RESCUE_MASS = START_MASS
SHELL_HIT_COOLDOWN_MS = 500
SHELL_LAUNCH_SPEED = 2_200.0
SHELL_MIN_IMPACT_SPEED = 120.0
SHELL_MAX_LOSS_FRACTION = 0.15
SHELL_FULL_DAMAGE_SPEED = 700.0
SHELL_SPLIT_SPEED = 700.0
SHELL_TRIPLE_SPLIT_SPEED = 1_200.0
SHELL_MIN_CHILD_MASS = 20.0
CHOMPER_HOME_RADIUS = 640.0
ORB_TELEGRAPH_MS = 700
ORB_MASS_LOSS = 200.0
ORB_BLAST_RADIUS = 320.0
# Keep the worst-case NPC work bounded on the authoritative 30 Hz tick.
MAX_NPCS = 16
MAX_NPCS_PER_OWNER = 4
AIRDROP_DELAY_MS = 20_000
AIRDROP_SHOWER_MS = 5_000
AIRDROP_ZONE_RADIUS = 90.0 * math.sqrt(10)
AIRDROP_FOOD_COUNT = 50
AIRDROP_FOOD_MASS = 20

PLAYER_COLORS = (
    "#B4232F", "#8F1D5C", "#6C2A8B", "#4937A5", "#2648A2",
    "#17628F", "#087A82", "#16765A", "#3C762A", "#637219",
    "#8A6812", "#A45513", "#A83C19", "#9B2F43", "#7B3B68",
    "#5B458B", "#3B5597", "#26708A", "#398071", "#587B45",
    "#806B33", "#9B5638", "#894A55", "#694E76", "#4D607C",
)


class GameSettings(BaseModel):
    """Host-editable values; pickup and event groups are independent."""

    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    budget_vnd: int = Field(default=BUDGET_VND, alias="budgetVnd", ge=0)
    personal_items: dict[str, int] = Field(default_factory=lambda: {
        "mushroom": 1, "magnet": 1, "skip": 1, "reverse": 1,
        "shooting_star": 1, "totem": 1,
    }, alias="personalItems")
    personal_item_interval_sec: int = Field(default=9, alias="personalItemIntervalSec", ge=0, le=3600)
    max_personal_items: int = Field(default=6, alias="maxPersonalItems", ge=0)
    event_box_interval_sec: int = Field(default=36, alias="eventBoxIntervalSec", ge=0, le=3600)
    max_event_boxes: int = Field(default=3, alias="maxEventBoxes", ge=1)
    event_box_contents: dict[str, int] = Field(default_factory=lambda: {
        "ghost": 1, "chain_chomp": 1, "koopa_shell": 1, "pacman": 1, "airdrop": 1,
    }, alias="eventBoxContents")
    max_npcs: int = Field(default=MAX_NPCS, alias="maxNpcs", ge=2, le=MAX_NPCS)
    max_npcs_per_owner: int = Field(default=MAX_NPCS_PER_OWNER, alias="maxNpcsPerOwner",
                                    ge=1, le=MAX_NPCS_PER_OWNER)

    @model_validator(mode="after")
    def validate_weights(self) -> "GameSettings":
        if self.max_npcs_per_owner > self.max_npcs:
            raise ValueError("maxNpcsPerOwner cannot exceed maxNpcs")
        for name, weights, expected in (
            ("personalItems", self.personal_items,
             {"mushroom", "magnet", "skip", "reverse", "shooting_star", "totem"}),
            ("eventBoxContents", self.event_box_contents,
             {"ghost", "chain_chomp", "koopa_shell", "pacman", "airdrop"}),
        ):
            if set(weights) != expected or not all(type(weight) is int and 0 <= weight <= 1000
                                                    for weight in weights.values()) or not any(weights.values()):
                raise ValueError(f"{name} requires every supported item, weights from 0 to 1000, and a positive total")
        return self


def load_game_settings(path: Path) -> GameSettings:
    try:
        values = json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return GameSettings()
    if isinstance(values, dict):
        legacy_airdrop_interval = values.pop("airdropIntervalSec", None)
        contents = values.get("eventBoxContents")
        if isinstance(contents, dict) and "airdrop" not in contents:
            values["eventBoxContents"] = {**contents, "airdrop": 0 if legacy_airdrop_interval == 0 else 1}
    return GameSettings.model_validate(values)


def save_game_settings(path: Path, settings: GameSettings) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_name(f"{path.name}.{uuid4().hex}.tmp")
    try:
        temporary.write_text(json.dumps(settings.model_dump(by_alias=True), indent=2) + "\n",
                             encoding="utf-8")
        temporary.replace(path)
    finally:
        temporary.unlink(missing_ok=True)
