"""SQLAlchemy 2 models. Public records and private records (issues, attachments, notifications) are separate tables."""
from __future__ import annotations

import datetime as dt

from sqlalchemy import JSON, Boolean, Float, ForeignKey, Index, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from .db import Base, new_id, utcnow

ID = String(36)


class Town(Base):
    __tablename__ = "towns"
    id: Mapped[str] = mapped_column(ID, primary_key=True, default=new_id)
    slug: Mapped[str] = mapped_column(String(64), unique=True)
    name: Mapped[str] = mapped_column(String(120))
    parent_municipality: Mapped[str | None] = mapped_column(String(160))
    timezone: Mapped[str] = mapped_column(String(64), default="America/Toronto")
    bounds: Mapped[list] = mapped_column(JSON)  # [min_lon, min_lat, max_lon, max_lat]
    center: Mapped[list] = mapped_column(JSON)  # [lon, lat]
    branding_json: Mapped[dict] = mapped_column(JSON, default=dict)
    is_demo_workspace: Mapped[bool] = mapped_column(Boolean, default=True)
    demo_calendar_date: Mapped[str | None] = mapped_column(String(10))


class User(Base):
    __tablename__ = "users"
    id: Mapped[str] = mapped_column(ID, primary_key=True, default=new_id)
    display_name: Mapped[str] = mapped_column(String(120))
    persona: Mapped[str | None] = mapped_column(String(32), unique=True)
    is_demo: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[dt.datetime] = mapped_column(default=utcnow)


class TownMembership(Base):
    __tablename__ = "town_memberships"
    __table_args__ = (UniqueConstraint("user_id", "town_id"),)
    id: Mapped[str] = mapped_column(ID, primary_key=True, default=new_id)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    town_id: Mapped[str] = mapped_column(ForeignKey("towns.id", ondelete="CASCADE"))
    role: Mapped[str] = mapped_column(String(16))  # resident | staff | admin


class AuthSession(Base):
    __tablename__ = "sessions"
    id: Mapped[str] = mapped_column(ID, primary_key=True, default=new_id)
    token_hash: Mapped[str] = mapped_column(String(64), unique=True)
    csrf_hash: Mapped[str] = mapped_column(String(64))
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    created_at: Mapped[dt.datetime] = mapped_column(default=utcnow)
    expires_at: Mapped[dt.datetime] = mapped_column()
    revoked_at: Mapped[dt.datetime | None] = mapped_column()
    # "main" for the normal cv_session cookie; "pane:<name>" for a demo pane session (Live demo view),
    # which is only accepted from that pane's own cookie and only for demo users while DEMO_MODE is on.
    scope: Mapped[str] = mapped_column(String(32), default="main", server_default="main")


class Source(Base):
    __tablename__ = "sources"
    __table_args__ = (UniqueConstraint("town_id", "key"),)
    id: Mapped[str] = mapped_column(ID, primary_key=True, default=new_id)
    town_id: Mapped[str] = mapped_column(ForeignKey("towns.id", ondelete="CASCADE"))
    key: Mapped[str] = mapped_column(String(64))
    url: Mapped[str | None] = mapped_column(String(500))
    title: Mapped[str] = mapped_column(String(300))
    publisher: Mapped[str] = mapped_column(String(160))
    license: Mapped[str] = mapped_column(String(300))
    retrieved_at: Mapped[dt.datetime] = mapped_column()
    checksum: Mapped[str | None] = mapped_column(String(80))
    verification_status: Mapped[str] = mapped_column(String(32))  # verified | community_data | sample
    last_check_at: Mapped[dt.datetime | None] = mapped_column()
    last_check_result: Mapped[str | None] = mapped_column(String(200))


class PublishableMixin:
    status: Mapped[str] = mapped_column(String(16), default="published", index=True)  # draft|published|archived
    version: Mapped[int] = mapped_column(Integer, default=1)
    created_at: Mapped[dt.datetime] = mapped_column(default=utcnow)
    updated_at: Mapped[dt.datetime] = mapped_column(default=utcnow, onupdate=utcnow)


class Place(PublishableMixin, Base):
    __tablename__ = "places"
    __table_args__ = (UniqueConstraint("source_id", "external_id"), Index("ix_places_geo", "town_id", "lat", "lon"))
    id: Mapped[str] = mapped_column(ID, primary_key=True, default=new_id)
    town_id: Mapped[str] = mapped_column(ForeignKey("towns.id", ondelete="CASCADE"), index=True)
    category: Mapped[str] = mapped_column(String(32), index=True)
    name: Mapped[str] = mapped_column(String(200))
    description: Mapped[str] = mapped_column(Text, default="")
    lat: Mapped[float | None] = mapped_column(Float)
    lon: Mapped[float | None] = mapped_column(Float)
    address: Mapped[str | None] = mapped_column(String(300))
    phone: Mapped[str | None] = mapped_column(String(120))
    website: Mapped[str | None] = mapped_column(String(500))
    accessibility_json: Mapped[dict | None] = mapped_column(JSON)
    hours_json: Mapped[dict | None] = mapped_column(JSON)
    photo_json: Mapped[dict | None] = mapped_column(JSON)
    landmark: Mapped[bool] = mapped_column(Boolean, default=False)
    osm_id: Mapped[str | None] = mapped_column(String(40))
    source_id: Mapped[str] = mapped_column(ForeignKey("sources.id"))
    external_id: Mapped[str] = mapped_column(String(120))


class Service(PublishableMixin, Base):
    __tablename__ = "services"
    __table_args__ = (UniqueConstraint("source_id", "external_id", "locale"),)
    id: Mapped[str] = mapped_column(ID, primary_key=True, default=new_id)
    town_id: Mapped[str] = mapped_column(ForeignKey("towns.id", ondelete="CASCADE"), index=True)
    category: Mapped[str] = mapped_column(String(32), index=True)
    title: Mapped[str] = mapped_column(String(200))
    summary: Mapped[str] = mapped_column(Text)
    body_json: Mapped[dict] = mapped_column(JSON)  # steps, contacts, fees, applies_to
    keywords: Mapped[str] = mapped_column(String(500), default="")
    official_url: Mapped[str | None] = mapped_column(String(500))
    place_id: Mapped[str | None] = mapped_column(ForeignKey("places.id"))
    locale: Mapped[str] = mapped_column(String(8), default="en")
    source_id: Mapped[str] = mapped_column(ForeignKey("sources.id"))
    external_id: Mapped[str] = mapped_column(String(120))


class Event(PublishableMixin, Base):
    __tablename__ = "events"
    __table_args__ = (UniqueConstraint("source_id", "external_id"), Index("ix_events_time", "town_id", "start_at"))
    id: Mapped[str] = mapped_column(ID, primary_key=True, default=new_id)
    town_id: Mapped[str] = mapped_column(ForeignKey("towns.id", ondelete="CASCADE"))
    title: Mapped[str] = mapped_column(String(200))
    description: Mapped[str] = mapped_column(Text, default="")
    kind: Mapped[str] = mapped_column(String(24))  # listed_official | sample
    category: Mapped[str] = mapped_column(String(32))
    venue_id: Mapped[str | None] = mapped_column(ForeignKey("places.id"))
    start_at: Mapped[dt.datetime] = mapped_column()
    end_at: Mapped[dt.datetime | None] = mapped_column()
    timezone: Mapped[str] = mapped_column(String(64), default="America/Toronto")
    organizer: Mapped[str | None] = mapped_column(String(200))
    registration_url: Mapped[str | None] = mapped_column(String(500))
    event_status: Mapped[str] = mapped_column(String(16), default="scheduled")  # scheduled|updated|cancelled
    accessibility_note: Mapped[str | None] = mapped_column(String(300))
    source_id: Mapped[str] = mapped_column(ForeignKey("sources.id"))
    external_id: Mapped[str] = mapped_column(String(120))


class Business(PublishableMixin, Base):
    __tablename__ = "businesses"
    __table_args__ = (UniqueConstraint("source_id", "external_id"),)
    id: Mapped[str] = mapped_column(ID, primary_key=True, default=new_id)
    town_id: Mapped[str] = mapped_column(ForeignKey("towns.id", ondelete="CASCADE"), index=True)
    place_id: Mapped[str] = mapped_column(ForeignKey("places.id", ondelete="CASCADE"))
    category: Mapped[str] = mapped_column(String(32))
    website: Mapped[str | None] = mapped_column(String(500))
    source_id: Mapped[str] = mapped_column(ForeignKey("sources.id"))
    external_id: Mapped[str] = mapped_column(String(120))


class Announcement(PublishableMixin, Base):
    __tablename__ = "announcements"
    __table_args__ = (UniqueConstraint("source_id", "external_id"),)
    id: Mapped[str] = mapped_column(ID, primary_key=True, default=new_id)
    town_id: Mapped[str] = mapped_column(ForeignKey("towns.id", ondelete="CASCADE"), index=True)
    title: Mapped[str] = mapped_column(String(200))
    body: Mapped[str] = mapped_column(Text)
    severity: Mapped[str] = mapped_column(String(16), default="info")  # info|advisory
    starts_at: Mapped[dt.datetime | None] = mapped_column()
    expires_at: Mapped[dt.datetime | None] = mapped_column()
    published_at: Mapped[dt.datetime | None] = mapped_column()
    source_id: Mapped[str] = mapped_column(ForeignKey("sources.id"))
    external_id: Mapped[str] = mapped_column(String(120))


class SearchDoc(Base):
    """Denormalised index of PUBLISHED public records only (rebuilt on publish/seed)."""

    __tablename__ = "search_docs"
    __table_args__ = (UniqueConstraint("record_type", "record_id"),)
    rowid_: Mapped[int] = mapped_column("id", Integer, primary_key=True, autoincrement=True)
    town_id: Mapped[str] = mapped_column(ForeignKey("towns.id", ondelete="CASCADE"), index=True)
    record_type: Mapped[str] = mapped_column(String(16))  # place|service|event|business|announcement
    record_id: Mapped[str] = mapped_column(ID)
    title: Mapped[str] = mapped_column(String(300))
    body: Mapped[str] = mapped_column(Text)
    category: Mapped[str] = mapped_column(String(32))
    locale: Mapped[str] = mapped_column(String(8), default="en")
    source_url: Mapped[str | None] = mapped_column(String(500))
    updated_at: Mapped[dt.datetime] = mapped_column()


class Issue(Base):
    __tablename__ = "issues"
    __table_args__ = (
        Index("ix_issues_owner_status", "owner_id", "status"),
        Index("ix_issues_town_status", "town_id", "status", "created_at"),
    )
    id: Mapped[str] = mapped_column(ID, primary_key=True, default=new_id)
    town_id: Mapped[str] = mapped_column(ForeignKey("towns.id", ondelete="CASCADE"))
    owner_id: Mapped[str] = mapped_column(ForeignKey("users.id"))
    public_ref: Mapped[str] = mapped_column(String(24), unique=True)
    category: Mapped[str] = mapped_column(String(24))
    suggested_category: Mapped[str | None] = mapped_column(String(24))
    suggestion_json: Mapped[dict | None] = mapped_column(JSON)
    description: Mapped[str] = mapped_column(Text)
    lat: Mapped[float] = mapped_column(Float)
    lon: Mapped[float] = mapped_column(Float)
    location_source: Mapped[str] = mapped_column(String(16), default="pin")  # pin | gps
    status: Mapped[str] = mapped_column(String(16), default="submitted")
    priority: Mapped[str | None] = mapped_column(String(16))
    suggested_priority: Mapped[str | None] = mapped_column(String(16))
    assigned_staff_id: Mapped[str | None] = mapped_column(ForeignKey("users.id"))
    version: Mapped[int] = mapped_column(Integer, default=1)
    created_at: Mapped[dt.datetime] = mapped_column(default=utcnow)
    updated_at: Mapped[dt.datetime] = mapped_column(default=utcnow)


class IssueAttachment(Base):
    __tablename__ = "issue_attachments"
    id: Mapped[str] = mapped_column(ID, primary_key=True, default=new_id)
    issue_id: Mapped[str | None] = mapped_column(ForeignKey("issues.id", ondelete="CASCADE"), index=True)
    uploaded_by: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)
    town_id: Mapped[str] = mapped_column(ForeignKey("towns.id", ondelete="CASCADE"))
    object_key: Mapped[str] = mapped_column(String(80))
    sha256: Mapped[str] = mapped_column(String(64))
    mime: Mapped[str] = mapped_column(String(32))
    size: Mapped[int] = mapped_column(Integer)
    width: Mapped[int] = mapped_column(Integer)
    height: Mapped[int] = mapped_column(Integer)
    redaction_status: Mapped[str] = mapped_column(String(32), default="exif_stripped")
    created_at: Mapped[dt.datetime] = mapped_column(default=utcnow)


class IssueTransition(Base):
    __tablename__ = "issue_transitions"
    id: Mapped[str] = mapped_column(ID, primary_key=True, default=new_id)
    issue_id: Mapped[str] = mapped_column(ForeignKey("issues.id", ondelete="CASCADE"), index=True)
    kind: Mapped[str] = mapped_column(String(16), default="status")  # status | assign | note
    old_state: Mapped[str | None] = mapped_column(String(16))
    new_state: Mapped[str] = mapped_column(String(16))
    actor_id: Mapped[str] = mapped_column(ForeignKey("users.id"))
    reason: Mapped[str | None] = mapped_column(String(500))
    seq: Mapped[int] = mapped_column(Integer, default=0)
    ts: Mapped[dt.datetime] = mapped_column(default=utcnow)


class Notification(Base):
    __tablename__ = "notifications"
    __table_args__ = (Index("ix_notifications_user", "user_id", "created_at"),)
    id: Mapped[str] = mapped_column(ID, primary_key=True, default=new_id)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    issue_id: Mapped[str] = mapped_column(ForeignKey("issues.id", ondelete="CASCADE"))
    kind: Mapped[str] = mapped_column(String(32))
    payload_json: Mapped[dict] = mapped_column(JSON)
    read_at: Mapped[dt.datetime | None] = mapped_column()
    created_at: Mapped[dt.datetime] = mapped_column(default=utcnow)


class ImportRun(Base):
    __tablename__ = "import_runs"
    id: Mapped[str] = mapped_column(ID, primary_key=True, default=new_id)
    town_id: Mapped[str] = mapped_column(ForeignKey("towns.id", ondelete="CASCADE"))
    source_key: Mapped[str] = mapped_column(String(64))
    job_id: Mapped[str | None] = mapped_column(ForeignKey("jobs.id"))
    status: Mapped[str] = mapped_column(String(16))
    stats_json: Mapped[dict | None] = mapped_column(JSON)
    started_at: Mapped[dt.datetime] = mapped_column(default=utcnow)
    finished_at: Mapped[dt.datetime | None] = mapped_column()


class Job(Base):
    __tablename__ = "jobs"
    id: Mapped[str] = mapped_column(ID, primary_key=True, default=new_id)
    town_id: Mapped[str] = mapped_column(ForeignKey("towns.id", ondelete="CASCADE"))
    kind: Mapped[str] = mapped_column(String(32))
    status: Mapped[str] = mapped_column(String(16), default="queued")  # queued|running|succeeded|failed|cancelled
    progress: Mapped[int] = mapped_column(Integer, default=0)
    params_json: Mapped[dict] = mapped_column(JSON, default=dict)
    result_json: Mapped[dict | None] = mapped_column(JSON)
    error: Mapped[str | None] = mapped_column(String(500))
    created_by: Mapped[str] = mapped_column(ForeignKey("users.id"))
    cancel_requested: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[dt.datetime] = mapped_column(default=utcnow)
    updated_at: Mapped[dt.datetime] = mapped_column(default=utcnow)


class JobEvent(Base):
    __tablename__ = "job_events"
    __table_args__ = (UniqueConstraint("job_id", "seq"),)
    id: Mapped[str] = mapped_column(ID, primary_key=True, default=new_id)
    job_id: Mapped[str] = mapped_column(ForeignKey("jobs.id", ondelete="CASCADE"))
    seq: Mapped[int] = mapped_column(Integer)
    stage: Mapped[str] = mapped_column(String(32))
    status: Mapped[str] = mapped_column(String(16))
    progress: Mapped[int] = mapped_column(Integer)
    message: Mapped[str] = mapped_column(String(300))
    ts: Mapped[dt.datetime] = mapped_column(default=utcnow)


class AuditLog(Base):
    __tablename__ = "audit_logs"
    __table_args__ = (Index("ix_audit_town_ts", "town_id", "ts"),)
    id: Mapped[str] = mapped_column(ID, primary_key=True, default=new_id)
    town_id: Mapped[str | None] = mapped_column(ForeignKey("towns.id", ondelete="CASCADE"))
    actor_id: Mapped[str | None] = mapped_column(ForeignKey("users.id"))
    action: Mapped[str] = mapped_column(String(64))
    resource_type: Mapped[str] = mapped_column(String(32))
    resource_id: Mapped[str | None] = mapped_column(String(64))
    result: Mapped[str] = mapped_column(String(16), default="ok")
    request_id: Mapped[str | None] = mapped_column(String(64))
    meta_json: Mapped[dict | None] = mapped_column(JSON)  # never sensitive payloads
    ts: Mapped[dt.datetime] = mapped_column(default=utcnow)


class IdempotencyRecord(Base):
    __tablename__ = "idempotency_records"
    __table_args__ = (UniqueConstraint("user_id", "route", "key"),)
    id: Mapped[str] = mapped_column(ID, primary_key=True, default=new_id)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    route: Mapped[str] = mapped_column(String(120))
    key: Mapped[str] = mapped_column(String(120))
    body_hash: Mapped[str] = mapped_column(String(64))
    status_code: Mapped[int] = mapped_column(Integer)
    response_json: Mapped[dict] = mapped_column(JSON)
    created_at: Mapped[dt.datetime] = mapped_column(default=utcnow)
