"""Public-data adapters.

FixtureProvider            bundled, verified snapshot in fixtures/ (default; works offline)
MunicipalOpenDataProvider  re-checks ALLOWLISTED official pages (fixed hosts only, no user URLs,
                           no redirects off-host, timeout, size cap) and compares checksums.
                           Changes are flagged for admin review; nothing is auto-published.
MunicipalTicketProvider    disabled: CivicVerse never sends tickets to a real municipality.
There is deliberately no arbitrary URL fetch, so SSRF via user input is not possible.
"""
from __future__ import annotations

import hashlib
import re
from html.parser import HTMLParser
from urllib.parse import urlparse

import httpx

ALLOWED_HOSTS = {"www.woolwich.ca", "www.regionofwaterloo.ca"}
MAX_BYTES = 2_000_000


class _Text(HTMLParser):
    SKIP = ("script", "style", "noscript", "svg", "nav", "header", "footer")

    def __init__(self):
        super().__init__()
        self.out: list[str] = []
        self.skip = 0

    def handle_starttag(self, tag, attrs):
        if tag in self.SKIP:
            self.skip += 1
        if tag in ("p", "li", "h1", "h2", "h3", "h4", "br", "div", "tr"):
            self.out.append("\n")

    def handle_endtag(self, tag):
        if tag in self.SKIP and self.skip:
            self.skip -= 1

    def handle_data(self, data):
        if not self.skip:
            self.out.append(data)


def extract_text(html: str) -> str:
    p = _Text()
    p.feed(html)
    txt = re.sub(r"\n\s*\n+", "\n", "".join(p.out))
    return "\n".join(line.strip() for line in txt.splitlines() if line.strip())


class MunicipalOpenDataProvider:
    def __init__(self, transport: httpx.BaseTransport | None = None, timeout: float = 12.0):
        self.transport = transport
        self.timeout = timeout

    @staticmethod
    def allowed(url: str | None) -> bool:
        if not url:
            return False
        u = urlparse(url)
        return u.scheme == "https" and u.hostname in ALLOWED_HOSTS and u.port in (None, 443)

    def check(self, url: str) -> dict:
        if not self.allowed(url):
            return {"result": "rejected", "detail": "host not allowlisted"}
        try:
            with httpx.Client(timeout=self.timeout, follow_redirects=False, transport=self.transport,
                              headers={"User-Agent": "CivicVerse-demo/0.1 (source freshness check)"}) as c:
                r = c.get(url)
        except httpx.HTTPError as exc:
            return {"result": "error", "detail": type(exc).__name__}
        if r.status_code in (301, 302, 303, 307, 308):
            loc = r.headers.get("location", "")
            return {"result": "redirect", "detail": "redirect not followed" + ("" if self.allowed(loc) else " (off-host)")}
        if r.status_code != 200:
            return {"result": "error", "detail": f"HTTP {r.status_code}"}
        body = r.content[:MAX_BYTES].decode("utf-8", "ignore")
        checksum = "sha256:" + hashlib.sha256(extract_text(body).encode()).hexdigest()
        return {"result": "ok", "checksum": checksum, "last_modified": r.headers.get("last-modified")}


class MunicipalTicketProvider:
    enabled = False

    def submit(self, *_a, **_k):  # pragma: no cover - intentionally disabled
        raise RuntimeError("Municipal ticket integration is disabled in this demo.")
