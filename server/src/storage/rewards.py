"""Shared final-score reward allocation for live results and match history."""

from math import isfinite
from typing import Sequence


def split_rewards(scores: Sequence[float], budget_vnd: int) -> list[int]:
    """Allocate the available 1,000 VND units by largest remainder.

    Equal final scores keep input order when their fractional remainders tie.
    """
    units = max(budget_vnd, 0) // 1_000
    if not scores or not units:
        return [0] * len(scores)

    weights = [max(value, 0.0) if isfinite(value) else 0.0
               for value in (float(score) for score in scores)]
    total = sum(weights)
    if total == 0:
        weights = [1.0] * len(scores)
        total = float(len(scores))

    exact = [units * weight / total for weight in weights]
    whole = [int(amount) for amount in exact]
    remaining = units - sum(whole)
    for index in sorted(range(len(scores)), key=lambda i: (-(exact[i] - whole[i]), i))[:remaining]:
        whole[index] += 1
    return [amount * 1_000 for amount in whole]
