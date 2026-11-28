"""Test fixtures: each test session uses a temporary SQLite file migrated with Alembic and seeded.

Differences from production: SQLite instead of Postgres; AI provider disabled unless a test
injects a fake one. No test needs the network.
"""
from __future__ import annotations

import os
import tempfile
from pathlib import Path

import pytest

_tmp = tempfile.mkdtemp(prefix="cv-test-")
os.environ["DATABASE_URL"] = f"sqlite:///{_tmp}/test.db"
os.environ["UPLOAD_DIR"] = f"{_tmp}/uploads"
os.environ["AI_MODE"] = "disabled"
os.environ["AI_API_KEY"] = ""
os.environ["PUBLIC_APP_ORIGIN"] = "http://localhost:5175"

from alembic.config import Config  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from alembic import command  # noqa: E402
from app.config import get_settings  # noqa: E402

get_settings.cache_clear()

import httpx  # noqa: E402

from app.db import session_factory  # noqa: E402
from app.main import app  # noqa: E402
from app.providers import ai as ai_mod  # noqa: E402
from app.providers import weather as weather_mod  # noqa: E402
from app.security import ratelimit  # noqa: E402
from app.services import seed as seed_mod  # noqa: E402

API_DIR = Path(__file__).resolve().parents[1]
ORIGIN = "http://localhost:5175"


@pytest.fixture(scope="session", autouse=True)
def _db():
    cfg = Config(str(API_DIR / "alembic.ini"))
    cfg.set_main_option("script_location", str(API_DIR / "alembic"))
    command.upgrade(cfg, "head")
    db = session_factory()()
    seed_mod.seed(db)
    db.close()
    yield


@pytest.fixture(autouse=True)
def _reset_state():
    ratelimit.reset()
    ai_mod.set_provider(ai_mod.DisabledProvider())
    # No test reaches the network: weather calls fail unless a test injects its own transport.
    weather_mod.set_transport(httpx.MockTransport(lambda r: httpx.Response(503)))
    db = session_factory()()
    seed_mod.reset_demo(db)
    db.commit()
    db.close()
    yield
    ai_mod.set_provider(None)


def make_client(persona: str | None = None) -> TestClient:
    c = TestClient(app, headers={"origin": ORIGIN})
    if persona:
        r = c.post("/api/v1/auth/demo-login", json={"persona": persona})
        assert r.status_code == 200, r.text
        c.headers["x-csrf-token"] = c.cookies.get("cv_csrf")
    return c


@pytest.fixture
def client():
    return make_client


def new_issue(c: TestClient, **over) -> dict:
    body = {"town_id": "st-jacobs", "description": "Street light out on King Street North near the bakery",
            "category": "lighting", "location": {"lat": 43.5395, "lon": -80.5533}, "consent_ack": True}
    body.update(over)
    r = c.post("/api/v1/issues", json=body)
    assert r.status_code == 201, r.text
    return r.json()


def staff_id(c: TestClient, name: str = "Sam") -> str:
    return next(x["id"] for x in c.get("/api/v1/admin/staff").json()["items"] if name in x["display_name"])
