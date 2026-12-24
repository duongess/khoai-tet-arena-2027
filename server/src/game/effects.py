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
        return cls.has(player, "skip") and not cls.reversed(player)

    @classmethod
    def direction(cls, player: Player) -> int:
        return -1 if cls.reversed(player) else 1

    @classmethod
    def size_scale(cls, player: Player) -> float:
        if not cls.has(player, "mushroom"):
            return 1.0
        scale = player.mushroom_scale
        return 1 / scale if cls.reversed(player) else scale

    @classmethod
    def food_delta(cls, player: Player, mass: float) -> float:
        return -mass if cls.reversed(player) else mass

    @classmethod
    def npc_delta(cls, player: Player, loss: float) -> float:
        return loss if cls.reversed(player) else -loss

    @classmethod
    def assistance_delta(cls, player: Player, gain: float) -> float:
        return -gain if cls.reversed(player) else gain

    @classmethod
    def pvp_outcome(cls, attacker: Player, victim: Player) -> str:
        """Resolve protection first, then one directional Reverse response."""
        if cls.skip_blocks(attacker) or cls.skip_blocks(victim):
            return "blocked"
        if cls.reversed(attacker):
            return "attacker_loses"
        if cls.reversed(victim):
            return "victim_gains"
        return "consume"
