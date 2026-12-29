"""Player identity, owned cells, and score bookkeeping."""

from dataclasses import dataclass, field

from .entities.cell import Cell

POWER_UP_TYPES = ("mushroom", "magnet", "skip", "reverse", "shooting_star")


def empty_inventory() -> dict[str, bool]:
    return {item: False for item in POWER_UP_TYPES}


@dataclass(slots=True)
class Player:
    """Keep a player's live state and protected score history."""

    session_id: str
    name: str
    color: str
    ready: bool = False
    is_connected: bool = True
    is_bot: bool = False
    cells: list[Cell] = field(default_factory=list)
    input_x: float = 0.0
    input_y: float = 0.0
    max_mass: float = 0.0
    score: float = 0.0
    inventory: dict[str, bool] = field(default_factory=empty_inventory)
    active_effects: dict[str, float] = field(default_factory=dict)
    mushroom_scale: float = 1.0
    magnet_ratios: tuple[float, ...] = ()
    star_flying: bool = False
    star_dx: float = 0.0
    star_dy: float = 0.0
    star_landed_at_ms: float = -1_000.0

    @property
    def total_mass(self) -> float:
        """Sum the actual mass of all owned cells."""
        return sum(cell.mass for cell in self.cells)

    def on_mass_gain(self) -> None:
        """Record the new mass peak and raise score to current mass."""
        mass = self.total_mass
        self.max_mass = max(self.max_mass, mass)
        self.score = max(self.score, mass)

    def on_pvp_loss(self, loss: float) -> None:
        """Deduct PvP loss without crossing half the peak mass."""
        self.score = max(int(self.max_mass / 2), self.score - loss)

    def respawn(self, cell_id: int, x: float, y: float, start_mass: float) -> None:
        """Replace eliminated cells with one fresh cell, retaining score history."""
        self.cells = [Cell(cell_id, x, y, start_mass, owner_id=self.session_id)]
        self.on_mass_gain()
