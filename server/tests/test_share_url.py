"""Persistent phone invite URL and host-only write checks."""

import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
from unittest.mock import patch

from fastapi import HTTPException

from server.src import main
from server.src.host_auth import HOST_COOKIE_NAME, HostAuth


class RecordingConnections:
    def __init__(self):
        self.messages = []

    async def broadcast(self, message):
        self.messages.append(message)


class ShareUrlTest(unittest.IsolatedAsyncioTestCase):
    async def test_public_get_and_host_only_put_persist_and_broadcast(self):
        with TemporaryDirectory() as directory:
            path = Path(directory) / "share_url.txt"
            auth = HostAuth("2468", Path(directory) / "host.json")
            connections = RecordingConnections()
            with (patch.object(main, "SHARE_URL_PATH", path),
                  patch.object(main, "share_url", ""),
                  patch.object(main, "host_auth", auth),
                  patch.object(main, "connections", connections)):
                self.assertEqual(main.get_share_url(), {"url": ""})
                with self.assertRaises(HTTPException) as denied:
                    await main.put_share_url(main.ShareUrlRequest(url="https://arena.test/"),
                                             SimpleNamespace(cookies={}))
                self.assertEqual(denied.exception.status_code, 401)
                self.assertFalse(path.exists())

                request = SimpleNamespace(cookies={HOST_COOKIE_NAME: auth.issue_token()})
                for invalid in ("", "ftp://arena.test/", "http://", "https://arena.test/" + "a" * 2049):
                    with self.subTest(invalid=invalid), self.assertRaises(HTTPException) as rejected:
                        await main.put_share_url(main.ShareUrlRequest(url=invalid), request)
                    self.assertEqual(rejected.exception.status_code, 422)
                self.assertFalse(path.exists())

                url = "http://192.168.1.20:8000/"
                self.assertEqual(await main.put_share_url(main.ShareUrlRequest(url=url), request), {"url": url})
                self.assertEqual(main.get_share_url(), {"url": url})
                self.assertEqual(path.read_text(encoding="utf-8"), url + "\n")
                self.assertEqual(main._load_share_url(), url)
                self.assertEqual(connections.messages[-1]["shareUrl"], url)
                self.assertEqual(connections.messages[-1]["type"], "state")

    def test_routes_precede_static_mount(self):
        routes = main.app.router.routes
        methods = {method for route in routes if route.path == "/api/share-url"
                   for method in route.methods}
        self.assertEqual(methods, {"GET", "PUT"})
        static = next((index for index, route in enumerate(routes) if route.path == "/"), None)
        if static is not None:
            self.assertLess(next(index for index, route in enumerate(routes)
                                 if route.path == "/api/share-url"), static)


if __name__ == "__main__":
    unittest.main()
