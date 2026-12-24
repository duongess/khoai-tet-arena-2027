"""FastAPI entry point for local development and LAN static hosting."""

from pathlib import Path

from fastapi import FastAPI
from fastapi.staticfiles import StaticFiles

app = FastAPI(title="Tết Arena")

# Resolve from this file so the production command works from any directory.
WEB_OUT = Path(__file__).resolve().parents[2] / "web" / "out"

# Register future API and WebSocket routes above the root static mount.
# In two-terminal development, Next.js serves the pages before this build exists.
if WEB_OUT.is_dir():
    app.mount("/", StaticFiles(directory=WEB_OUT, html=True), name="web")
