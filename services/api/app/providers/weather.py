"""Current weather for the town from Open-Meteo (keyless public API, CC BY 4.0).

Fetched on the server only, with a short timeout, a fixed host and fixed query (no user input reaches the
URL). Results are cached in-process for CACHE_SECONDS. If a refresh fails, the last good reading is served
marked "stale" for up to STALE_SECONDS; after that the endpoint reports "unavailable" with a reason.
The reading is real-time ("now"), not tied to the fixed demo calendar date.
"""
from __future__ import annotations

import threading
import time

import httpx

from ..db import utcnow

SOURCE = {"name": "Open-Meteo", "url": "https://open-meteo.com/", "license": "CC BY 4.0"}
ENDPOINT = "https://api.open-meteo.com/v1/forecast"
CACHE_SECONDS = 600
STALE_SECONDS = 3 * 3600
TIMEOUT = 4.0

# WMO weather interpretation codes (as documented by Open-Meteo).
WMO = {
    0: "Clear sky", 1: "Mainly clear", 2: "Partly cloudy", 3: "Overcast", 45: "Fog", 48: "Depositing rime fog",
    51: "Light drizzle", 53: "Drizzle", 55: "Dense drizzle", 56: "Freezing drizzle", 57: "Freezing drizzle",
    61: "Light rain", 63: "Rain", 65: "Heavy rain", 66: "Freezing rain", 67: "Freezing rain",
    71: "Light snow", 73: "Snow", 75: "Heavy snow", 77: "Snow grains", 80: "Rain showers", 81: "Rain showers",
    82: "Violent rain showers", 85: "Snow showers", 86: "Heavy snow showers", 95: "Thunderstorm",
    96: "Thunderstorm with hail", 99: "Thunderstorm with hail",
}

_lock = threading.Lock()
_cache: dict[str, tuple[float, dict]] = {}
_transport: httpx.BaseTransport | None = None


def set_transport(t: httpx.BaseTransport | None) -> None:
    """Tests inject an httpx.MockTransport; production uses the network."""
    global _transport
    _transport = t
    clear_cache()


def clear_cache() -> None:
    with _lock:
        _cache.clear()


def _fetch(lat: float, lon: float, tz: str) -> dict:
    params = {"latitude": f"{lat:.4f}", "longitude": f"{lon:.4f}", "timezone": tz,
              "current": "temperature_2m,apparent_temperature,weather_code,wind_speed_10m,precipitation,is_day",
              "wind_speed_unit": "kmh"}
    with httpx.Client(timeout=TIMEOUT, follow_redirects=False, transport=_transport,
                      headers={"User-Agent": "CivicVerse-demo/0.1 (town weather strip)"}) as c:
        r = c.get(ENDPOINT, params=params)
    r.raise_for_status()
    j = r.json()
    cur = j["current"]
    code = int(cur["weather_code"])
    return {
        "temperature_c": float(cur["temperature_2m"]),
        "feels_like_c": float(cur["apparent_temperature"]) if cur.get("apparent_temperature") is not None else None,
        "wind_kmh": float(cur["wind_speed_10m"]) if cur.get("wind_speed_10m") is not None else None,
        "precipitation_mm": float(cur["precipitation"]) if cur.get("precipitation") is not None else None,
        "weather_code": code,
        "condition": WMO.get(code, f"WMO code {code}"),
        "is_day": bool(cur.get("is_day", 1)),
        # Open-Meteo reports the observation time in the requested local timezone, without an offset.
        "observed_local": str(cur["time"]),
        "timezone": j.get("timezone", tz),
    }


def current(lat: float, lon: float, tz: str) -> dict:
    key = f"{lat:.3f},{lon:.3f}"
    now = time.monotonic()
    with _lock:
        hit = _cache.get(key)
    if hit and now - hit[0] < CACHE_SECONDS:
        return {**hit[1], "status": "live", "cached": True}
    try:
        data = _fetch(lat, lon, tz)
    except (httpx.HTTPError, KeyError, ValueError, TypeError) as exc:
        if hit and now - hit[0] < STALE_SECONDS:
            return {**hit[1], "status": "stale", "cached": True,
                    "reason": f"Refresh failed ({type(exc).__name__}); showing the last reading."}
        return {"status": "unavailable", "source": SOURCE, "reason": f"Weather service unavailable ({type(exc).__name__}).",
                "fetched_at": None}
    data = {**data, "source": SOURCE, "fetched_at": utcnow().isoformat(),
            "label": "Live weather now (not the fixed demo date)"}
    with _lock:
        _cache[key] = (now, data)
    return {**data, "status": "live", "cached": False}
