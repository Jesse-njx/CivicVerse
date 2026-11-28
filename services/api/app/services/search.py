"""Lexical search over PUBLISHED public records only.

SQLite: FTS5 (bm25) virtual table `search_fts`, rebuilt from `search_docs` whenever content is
seeded or published. Other databases: a simple token-match fallback over `search_docs`
(documented; Postgres full-text/trigram is not implemented).
Private issues are never indexed here.
"""
from __future__ import annotations

import re

from sqlalchemy import delete, select, text
from sqlalchemy.orm import Session

from ..db import is_sqlite
from ..models import Announcement, Business, Event, Place, SearchDoc, Service, Source

STOP = set("a an and are can do does find for from how i in is it me my near of on or the to what where which who "
           "with you your this that there any some get".split())

FTS_DDL = ("CREATE VIRTUAL TABLE IF NOT EXISTS search_fts USING fts5("
           "doc_id UNINDEXED, town_id UNINDEXED, title, body, category, tokenize='porter unicode61')")


def ensure_fts(db: Session) -> None:
    if is_sqlite(db.get_bind()):
        db.execute(text(FTS_DDL))


def tokens(q: str) -> list[str]:
    words = re.findall(r"[a-z0-9]+", (q or "").lower())
    return [w for w in words if w not in STOP and len(w) > 1][:12]


def reindex(db: Session, town_id: str) -> int:
    db.execute(delete(SearchDoc).where(SearchDoc.town_id == town_id))
    src = {s.id: s for s in db.scalars(select(Source).where(Source.town_id == town_id))}
    docs: list[SearchDoc] = []

    def add(rt, rid, title, body, cat, source_id, locale="en"):
        s = src.get(source_id)
        docs.append(SearchDoc(town_id=town_id, record_type=rt, record_id=rid, title=title[:300], body=body,
                              category=cat, locale=locale, source_url=s.url if s else None,
                              updated_at=s.retrieved_at if s else None))

    biz_place_ids = set(db.scalars(select(Business.place_id).where(Business.town_id == town_id)))
    for p in db.scalars(select(Place).where(Place.town_id == town_id, Place.status == "published")):
        if p.id in biz_place_ids:
            continue
        add("place", p.id, p.name, f"{p.description} {p.address or ''} {p.category.replace('_', ' ')}", p.category, p.source_id)
    for s in db.scalars(select(Service).where(Service.town_id == town_id, Service.status == "published")):
        b = s.body_json or {}
        body = " ".join([s.summary, " ".join(b.get("steps", [])), s.keywords, b.get("applies_to") or ""])
        add("service", s.id, s.title, body, s.category, s.source_id, s.locale)
    for e in db.scalars(select(Event).where(Event.town_id == town_id, Event.status == "published")):
        add("event", e.id, e.title, f"{e.description} event {e.category} {e.event_status}", e.category, e.source_id)
    for b, p in db.execute(select(Business, Place).join(Place, Place.id == Business.place_id)
                           .where(Business.town_id == town_id, Business.status == "published")):
        add("business", b.id, p.name, f"{p.description} {p.address or ''} {b.category} shop business", b.category, b.source_id)
    for a in db.scalars(select(Announcement).where(Announcement.town_id == town_id, Announcement.status == "published")):
        add("announcement", a.id, a.title, a.body, a.severity, a.source_id)
    db.add_all(docs)
    db.flush()
    if is_sqlite(db.get_bind()):
        ensure_fts(db)
        db.execute(text("DELETE FROM search_fts WHERE town_id = :t"), {"t": town_id})
        db.execute(text("INSERT INTO search_fts(doc_id, town_id, title, body, category) "
                        "SELECT id, town_id, title, body, category FROM search_docs WHERE town_id = :t"), {"t": town_id})
    return len(docs)


def search(db: Session, town_id: str, query: str, *, types: list[str] | None = None, limit: int = 10) -> list[dict]:
    toks = tokens(query)
    if not toks:
        return []
    limit = max(1, min(limit, 50))
    rows: list[tuple[SearchDoc, float, str]] = []
    if is_sqlite(db.get_bind()):
        match = " OR ".join(f'"{t}"*' for t in toks)
        res = db.execute(text(
            "SELECT doc_id, bm25(search_fts, 0, 0, 8.0, 1.0, 2.0) AS score, "
            "snippet(search_fts, 3, '', '', ' ... ', 18) AS snip FROM search_fts "
            "WHERE search_fts MATCH :m AND town_id = :t ORDER BY score LIMIT 200"), {"m": match, "t": town_id}).all()
        ids = [r[0] for r in res]
        docs = {d.rowid_: d for d in db.scalars(select(SearchDoc).where(SearchDoc.rowid_.in_(ids)))} if ids else {}
        for doc_id, score, snip in res:
            d = docs.get(doc_id)
            if d:
                rows.append((d, -float(score), snip))
    else:  # pragma: no cover - exercised only on Postgres
        for d in db.scalars(select(SearchDoc).where(SearchDoc.town_id == town_id)):
            hay_t, hay_b = d.title.lower(), d.body.lower()
            score = sum(4 * (t in hay_t) + (t in hay_b) for t in toks)
            if score:
                rows.append((d, float(score), d.body[:160]))
        rows.sort(key=lambda r: -r[1])
    out = []
    for d, score, snip in rows:
        if types and d.record_type not in types:
            continue
        out.append({"record_id": d.record_id, "record_type": d.record_type, "title": d.title, "category": d.category,
                    "excerpt": (snip or d.body[:160]).strip(), "source_url": d.source_url,
                    "updated_at": d.updated_at.isoformat() if d.updated_at else None, "score": round(score, 3)})
        if len(out) >= limit:
            break
    return out
