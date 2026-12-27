"""Persistent PIN and signed cookie sessions for the host controls."""

import hashlib
import hmac
import json
import os
import secrets
import time
from pathlib import Path

HOST_COOKIE_NAME = "host_token"
HOST_COOKIE_MAX_AGE = 30 * 24 * 60 * 60


class HostAuth:
    def __init__(self, configured_pin: str | None, path: Path):
        self.configured_pin = configured_pin
        self.path = path
        self.pin = ""
        self._key = b""
        self._revoked: set[str] = set()

    def ensure_ready(self) -> None:
        if self._key:
            return
        self.path.parent.mkdir(parents=True, exist_ok=True)
        try:
            settings = json.loads(self.path.read_text(encoding="utf-8"))
        except FileNotFoundError:
            settings = {"pin": f"{secrets.randbelow(10_000):04d}", "secret": secrets.token_hex(32)}
            try:
                fd = os.open(self.path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
            except FileExistsError:
                settings = json.loads(self.path.read_text(encoding="utf-8"))
            else:
                with os.fdopen(fd, "w", encoding="utf-8") as output:
                    json.dump(settings, output)
        if not isinstance(settings, dict):
            raise ValueError("Host auth file must contain a JSON object")
        saved_pin = settings.get("pin", settings.get("HOST_PIN"))
        if not isinstance(saved_pin, str) or not saved_pin:
            raise ValueError("Host auth file must contain a nonempty PIN")
        if "secret" not in settings:
            # Older local files may contain only HOST_PIN. Keep that PIN and
            # add a stable signing secret without replacing the file owner.
            settings["pin"] = saved_pin
            settings["secret"] = secrets.token_hex(32)
            self.path.chmod(0o600)
            with self.path.open("w", encoding="utf-8") as output:
                json.dump(settings, output)
                output.flush()
                os.fsync(output.fileno())
        pin = self.configured_pin if self.configured_pin is not None else settings["pin"]
        if not isinstance(pin, str) or not pin:
            raise ValueError("Host PIN must be a nonempty string")
        secret = bytes.fromhex(settings["secret"])
        if len(secret) != 32:
            raise ValueError("Host signing secret must be 32 bytes")
        self.pin = pin
        self._key = hmac.digest(secret, pin.encode("utf-8"), hashlib.sha256)

    def verify_pin(self, candidate: str) -> bool:
        self.ensure_ready()
        return secrets.compare_digest(candidate.encode("utf-8"), self.pin.encode("utf-8"))

    def issue_token(self) -> str:
        self.ensure_ready()
        payload = f"{secrets.token_urlsafe(18)}.{int(time.time()) + HOST_COOKIE_MAX_AGE}"
        signature = hmac.new(self._key, payload.encode("ascii"), hashlib.sha256).hexdigest()
        return f"{payload}.{signature}"

    def valid(self, token: str | None) -> bool:
        if not token or len(token) > 256 or token in self._revoked:
            return False
        self.ensure_ready()
        try:
            nonce, expiry_text, signature = token.split(".")
            expiry = int(expiry_text)
            if not nonce or expiry <= int(time.time()):
                return False
            payload = f"{nonce}.{expiry_text}"
            expected = hmac.new(self._key, payload.encode("ascii"), hashlib.sha256).hexdigest()
            return secrets.compare_digest(signature, expected)
        except (TypeError, ValueError, UnicodeEncodeError):
            return False

    def revoke(self, token: str | None) -> None:
        if self.valid(token):
            self._revoked.add(token)
