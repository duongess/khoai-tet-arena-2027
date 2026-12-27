"""Host PIN, cookie, and WebSocket authorization checks."""

import json
import unittest
from http.cookies import SimpleCookie
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
from unittest.mock import patch

from fastapi import HTTPException, WebSocketDisconnect
from fastapi.responses import Response

from server.src import main
from server.src.game.world import GameWorld
from server.src.host_auth import HOST_COOKIE_NAME, HostAuth
from server.src.network.connection_manager import ConnectionManager


class FakeSocket:
    def __init__(self, messages, token=None):
        self.messages = iter(messages)
        self.cookies = {HOST_COOKIE_NAME: token} if token else {}
        self.sent = []

    async def accept(self):
        pass

    async def receive_text(self):
        try:
            return json.dumps(next(self.messages))
        except StopIteration:
            raise WebSocketDisconnect()

    async def send_json(self, message):
        self.sent.append(message)


class HostCookieTest(unittest.TestCase):
    def test_legacy_pin_file_is_upgraded_without_changing_pin(self):
        with TemporaryDirectory() as directory:
            path = Path(directory) / "host.json"
            path.write_text(json.dumps({"HOST_PIN": "2468"}), encoding="utf-8")
            auth = HostAuth(None, path)
            token = auth.issue_token()
            self.assertEqual(auth.pin, "2468")
            self.assertEqual(path.stat().st_mode & 0o777, 0o600)
            self.assertTrue(HostAuth(None, path).valid(token))
            self.assertEqual(json.loads(path.read_text(encoding="utf-8"))["HOST_PIN"], "2468")

    def test_unset_pin_is_generated_and_kept_with_secret(self):
        with TemporaryDirectory() as directory:
            path = Path(directory) / "host.json"
            first = HostAuth(None, path)
            token = first.issue_token()
            self.assertRegex(first.pin, r"^\d{4}$")
            self.assertEqual(path.stat().st_mode & 0o777, 0o600)
            restarted = HostAuth(None, path)
            self.assertEqual(restarted.pin, "")
            self.assertTrue(restarted.valid(token))
            self.assertEqual(restarted.pin, first.pin)

    def test_login_persists_across_restart_and_logout_revokes(self):
        with TemporaryDirectory() as directory:
            path = Path(directory) / "host.json"
            first = HostAuth("2468", path)
            with patch.object(main, "host_auth", first):
                with self.assertRaises(HTTPException) as incorrect:
                    main.authenticate_host(main.HostPinRequest(pin="0000"), Response())
                self.assertEqual(incorrect.exception.status_code, 401)
                response = Response()
                main.authenticate_host(main.HostPinRequest(pin="2468"), response)
                cookie = SimpleCookie()
                cookie.load(response.headers["set-cookie"])
                token = cookie[HOST_COOKIE_NAME].value
                self.assertEqual(cookie[HOST_COOKIE_NAME]["httponly"], True)
                self.assertEqual(cookie[HOST_COOKIE_NAME]["samesite"].lower(), "lax")
                self.assertEqual(cookie[HOST_COOKIE_NAME]["path"], "/")
                self.assertEqual(cookie[HOST_COOKIE_NAME]["max-age"], str(30 * 24 * 60 * 60))
                self.assertFalse(cookie[HOST_COOKIE_NAME]["secure"])
                self.assertTrue(main.get_host_session(SimpleNamespace(cookies={HOST_COOKIE_NAME: token}))["authenticated"])
                with self.assertRaises(HTTPException) as missing:
                    main.get_host_session(SimpleNamespace(cookies={}))
                self.assertEqual(missing.exception.status_code, 401)

            restarted = HostAuth("2468", path)
            self.assertTrue(restarted.valid(token))
            self.assertFalse(HostAuth("1234", path).valid(token))
            with patch.object(main, "host_auth", restarted):
                logout_response = Response()
                main.logout_host(SimpleNamespace(cookies={HOST_COOKIE_NAME: token}), logout_response)
                self.assertFalse(restarted.valid(token))
                with self.assertRaises(HTTPException):
                    main.get_host_session(SimpleNamespace(cookies={HOST_COOKIE_NAME: token}))
                self.assertIn("Max-Age=0", logout_response.headers["set-cookie"])


class HostSocketTest(unittest.IsolatedAsyncioTestCase):
    async def test_host_commands_require_cookie_and_tv_cannot_reset(self):
        with TemporaryDirectory() as directory:
            auth = HostAuth("2468", Path(directory) / "host.json")
            world = GameWorld()
            manager = ConnectionManager()
            without_cookie = FakeSocket([
                {"type": "join", "role": "host"},
                {"type": "host:config", "botCount": 2},
                {"type": "host:start"},
            ])
            with patch.object(main, "host_auth", auth), patch.object(main, "world", world), patch.object(main, "connections", manager):
                await main.websocket_endpoint(without_cookie)
                self.assertEqual(world.phase, "lobby")
                self.assertEqual(world.bot_count, 0)
                self.assertEqual(without_cookie.sent[0]["code"], "unauthorized")

                tv = FakeSocket([{"type": "join", "role": "tv"}, {"type": "host:reset"}])
                world.phase = "ended"
                await main.websocket_endpoint(tv)
                self.assertEqual(world.phase, "ended")
                self.assertEqual(tv.sent[-1]["code"], "forbidden")

                token = auth.issue_token()
                host = FakeSocket([
                    {"type": "join", "role": "host"},
                    {"type": "host:reset"},
                ], token)
                await main.websocket_endpoint(host)
                self.assertEqual(world.phase, "lobby")
                self.assertEqual(host.sent[0]["type"], "joined")

    async def test_logout_blocks_an_already_joined_host_socket(self):
        with TemporaryDirectory() as directory:
            auth = HostAuth("2468", Path(directory) / "host.json")
            token = auth.issue_token()
            world = GameWorld()
            manager = ConnectionManager()
            class LoggingOutSocket(FakeSocket):
                async def receive_text(self):
                    message = await super().receive_text()
                    if json.loads(message)["type"] == "host:start":
                        auth.revoke(token)
                    return message

            host = LoggingOutSocket([
                {"type": "join", "role": "host"},
                {"type": "host:start"},
                {"type": "host:config", "botCount": 2},
                {"type": "host:end"},
                {"type": "host:reset"},
            ], token)
            with patch.object(main, "host_auth", auth), patch.object(main, "world", world), patch.object(main, "connections", manager):
                await main.websocket_endpoint(host)
            self.assertEqual(world.phase, "lobby")
            self.assertEqual(world.bot_count, 0)
            self.assertEqual([message["code"] for message in host.sent if message["type"] == "error"],
                             ["unauthorized"] * 4)


if __name__ == "__main__":
    unittest.main()
