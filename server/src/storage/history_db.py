"""SQLite storage for completed arena matches."""

from __future__ import annotations

import sqlite3
from contextlib import contextmanager
from datetime import datetime
from pathlib import Path
from typing import Iterator, Mapping, Sequence


DEFAULT_DB_PATH = Path(__file__).resolve().parents[3] / "data" / "arena.db"


class HistoryDB:
    """Save complete matches atomically and read the newest results."""

    def __init__(self, path: str | Path = DEFAULT_DB_PATH) -> None:
        self.path = Path(path)
        self.path.parent.mkdir(parents=True, exist_ok=True)
        with self._connect() as connection:
            connection.executescript(
                """
                CREATE TABLE IF NOT EXISTS matches (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    started_at TEXT NOT NULL,
                    ended_at TEXT NOT NULL,
                    duration_sec INTEGER NOT NULL,
                    budget_vnd INTEGER NOT NULL
                );

                CREATE TABLE IF NOT EXISTS match_results (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    match_id INTEGER NOT NULL REFERENCES matches(id),
                    player_name TEXT NOT NULL,
                    final_score REAL NOT NULL,
                    max_mass REAL NOT NULL,
                    rank INTEGER NOT NULL,
                    reward_vnd INTEGER NOT NULL
                );

                CREATE INDEX IF NOT EXISTS match_results_match_id_idx
                    ON match_results(match_id);
                """
            )

    @contextmanager
    def _connect(self) -> Iterator[sqlite3.Connection]:
        connection = sqlite3.connect(self.path)
        try:
            connection.row_factory = sqlite3.Row
            connection.execute("PRAGMA foreign_keys = ON")
            with connection:
                yield connection
        finally:
            connection.close()

    @staticmethod
    def _rewards(results: Sequence[Mapping[str, object]], budget_vnd: int) -> list[int]:
        """Allocate whole 1,000 VND units by largest fractional remainder."""
        rewards = [0] * len(results)
        units = max(budget_vnd, 0) // 1000
        if not results or not units:
            return rewards
        weights = [max(float(result["final_score"]), 0.0) for result in results]
        total = sum(weights)
        if total == 0:
            weights = [1.0] * len(results)
            total = float(len(results))
        exact = [units * weight / total for weight in weights]
        whole = [int(amount) for amount in exact]
        for index in sorted(range(len(results)), key=lambda i: (-(exact[i] - whole[i]), i))[: units - sum(whole)]:
            whole[index] += 1
        return [amount * 1000 for amount in whole]

    def save_match(
        self,
        *,
        started_at: str | datetime,
        ended_at: str | datetime,
        duration_sec: int,
        budget_vnd: int,
        results: Sequence[Mapping[str, object]],
    ) -> int:
        """Insert one match and all of its ranked results in one transaction."""
        rewards = self._rewards(results, budget_vnd)
        started = started_at.isoformat() if isinstance(started_at, datetime) else started_at
        ended = ended_at.isoformat() if isinstance(ended_at, datetime) else ended_at
        with self._connect() as connection:
            cursor = connection.execute(
                "INSERT INTO matches (started_at, ended_at, duration_sec, budget_vnd) VALUES (?, ?, ?, ?)",
                (started, ended, duration_sec, budget_vnd),
            )
            match_id = cursor.lastrowid
            assert match_id is not None
            connection.executemany(
                """INSERT INTO match_results
                   (match_id, player_name, final_score, max_mass, rank, reward_vnd)
                   VALUES (?, ?, ?, ?, ?, ?)""",
                [
                    (
                        match_id,
                        result["player_name"],
                        result["final_score"],
                        result["max_mass"],
                        result["rank"],
                        reward,
                    )
                    for result, reward in zip(results, rewards)
                ],
            )
        return match_id

    def get_recent_matches(self, limit: int = 20) -> list[dict]:
        """Return newest matches with their results in rank order."""
        with self._connect() as connection:
            matches = connection.execute(
                "SELECT * FROM matches ORDER BY ended_at DESC, id DESC LIMIT ?",
                (max(int(limit), 0),),
            ).fetchall()
            return [
                {
                    **dict(match),
                    "results": [
                        dict(result)
                        for result in connection.execute(
                            """SELECT id, match_id, player_name, final_score, max_mass, rank, reward_vnd
                               FROM match_results WHERE match_id = ? ORDER BY rank, id""",
                            (match["id"],),
                        )
                    ],
                }
                for match in matches
            ]
