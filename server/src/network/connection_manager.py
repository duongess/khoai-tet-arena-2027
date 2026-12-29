"""WebSocket ownership and broadcasts for players and displays."""

import asyncio
import json
from contextlib import suppress
from typing import Literal

from fastapi import WebSocket

Role = Literal["player", "tv", "host", "waiting"]


class ConnectionManager:
    """Track current sockets without making a session's game state ephemeral."""

    def __init__(self) -> None:
        self.players: dict[str, WebSocket] = {}
        self.waiting_players: dict[WebSocket, tuple[str, str | None]] = {}
        self.tv_displays: set[WebSocket] = set()
        self.host: WebSocket | None = None
        self._sessions: dict[WebSocket, tuple[Role, str]] = {}
        self._by_session: dict[str, WebSocket] = {}
        self._send_locks: dict[WebSocket, asyncio.Lock] = {}

    async def connect(self, websocket: WebSocket, role: Role, session_id: str) -> None:
        """Register a joined socket, replacing an older socket for its session."""
        self.disconnect(websocket)
        old_sockets = {self._by_session.get(session_id)}
        if role == "host":
            old_sockets.add(self.host)
        for old_socket in old_sockets - {None, websocket}:
            self.disconnect(old_socket)
            with suppress(Exception):
                await old_socket.close(code=1000)
        self._sessions[websocket] = (role, session_id)
        self._by_session[session_id] = websocket
        self._send_locks[websocket] = asyncio.Lock()
        if role == "player":
            self.players[session_id] = websocket
        elif role == "tv":
            self.tv_displays.add(websocket)
        elif role == "host":
            self.host = websocket

    async def wait_for_next_match(self, websocket: WebSocket, session_id: str,
                                  name: str | None) -> None:
        """Keep a late player socket ready for the next lobby without joining play."""
        await self.connect(websocket, "waiting", session_id)
        self.waiting_players[websocket] = (session_id, name)

    def disconnect(self, websocket: WebSocket) -> tuple[Role, str] | None:
        """Remove a socket only if it still owns its role or session."""
        registration = self._sessions.pop(websocket, None)
        self._send_locks.pop(websocket, None)
        self.waiting_players.pop(websocket, None)
        if registration is None:
            return None
        role, session_id = registration
        if self._by_session.get(session_id) is websocket:
            del self._by_session[session_id]
        if role == "player" and self.players.get(session_id) is websocket:
            del self.players[session_id]
        elif role == "tv":
            self.tv_displays.discard(websocket)
        elif role == "host" and self.host is websocket:
            self.host = None
        return registration

    def registration(self, websocket: WebSocket) -> tuple[Role, str] | None:
        return self._sessions.get(websocket)

    async def send(self, websocket: WebSocket, message: dict) -> bool:
        """Serialize sends to one socket and prune failed connections."""
        lock = self._send_locks.get(websocket)
        if lock is None:
            return False
        try:
            async with lock:
                await websocket.send_json(message)
            return True
        except Exception:
            self.disconnect(websocket)
            return False

    async def broadcast(self, message: dict) -> None:
        """Send a wire message to every current player, TV, and host."""
        recipients = [socket for socket, (role, _) in tuple(self._sessions.items())
                      if role != "waiting"]
        if not recipients:
            return
        payload = json.dumps(message, separators=(",", ":"), ensure_ascii=False)

        async def send_shared(websocket: WebSocket) -> None:
            lock = self._send_locks.get(websocket)
            if lock is None:
                return
            try:
                async with lock:
                    send_text = getattr(websocket, "send_text", None)
                    if send_text is None:
                        await websocket.send_json(message)
                    else:
                        await send_text(payload)
            except Exception:
                self.disconnect(websocket)

        await asyncio.gather(*(send_shared(socket) for socket in recipients))
