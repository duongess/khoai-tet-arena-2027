"""Central rules for active item interactions and effective attributes."""

from __future__ import annotations

from .player import Player


class EffectResolver:
    """Derive gameplay rules from independent timed effects."""

    @staticmethod
    def has(player: Player, effect: str) -> bool:
        return effect in player.active_effects

    @classmethod
    def reversed(cls, player: Player) -> bool:
        return cls.has(player, "reverse")

    @classmethod
    def skip_blocks(cls, player: Player) -> bool:
        return cls.has(player, "skip")

    @classmethod
    def intangible(cls, player: Player) -> bool:
        return cls.skip_blocks(player) or player.star_flying

    @classmethod
    def direction(cls, player: Player) -> int:
        return 1

    @classmethod
    def size_scale(cls, player: Player) -> float:
        if not cls.has(player, "mushroom"):
            return 1.0
        return player.mushroom_scale

    @classmethod
    def food_delta(cls, player: Player, mass: float) -> float:
        return mass

    @classmethod
    def npc_delta(cls, player: Player, loss: float) -> float:
        return -loss

    @classmethod
    def assistance_delta(cls, player: Player, gain: float) -> float:
        return gain

    @classmethod
    def pvp_outcome(cls, attacker: Player, victim: Player) -> str:
        """Reverse modifies items only; ordinary PvP eating remains unchanged."""
        if cls.intangible(attacker) or cls.intangible(victim):
            return "blocked"
        return "consume"
