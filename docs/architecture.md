# Architecture

## Overview

Two processes, one database:

- **Web** (`apps/web`): Vite 6, React 19, TypeScript 5.8, Tailwind v4, TanStack Query 5, Zustand, React Router 7,
  React Hook Form + Zod, MapLibre GL 5. In development Vite serves on port 5175 and proxies `/api` to the API, so the
  browser only ever talks to one origin.
- **API** (`services/api`): FastAPI on port 8103, SQLAlchemy 2 + Alembic, Pydantic 2, Pillow, httpx.
- **Storage:** SQLite in WAL mode (`var/civicverse.db`) with an FTS5 table for search, plus a private upload
  directory (`var/uploads`). `DATABASE_URL` can point at Postgres, where search falls back to token matching. The
  Postgres path was not verified.

## Backend modules (`services/api/app`)

| Area | Files | Notes |
|---|---|---|
| Config | `config.py` | Pydantic settings from `.env`. `ai_configured` requires live mode plus URL, key and model. |
| Data | `db.py`, `models.py`, `alembic/` | UTC datetime type, UUID ids. Tables: towns, users, memberships, sessions, sources, places, services, events, businesses, announcements, search docs, issues, attachments, transitions, notifications, jobs, job events, audit log, idempotency records. |
| Errors | `errors.py` | RFC 9457 Problem Details with a stable `code` and the request id. |
| Security | `security/sessions.py`, `deps.py`, `ratelimit.py` | Server-side sessions (only the SHA-256 of the token is stored), HttpOnly `cv_session` cookie, double-submit CSRF (`cv_csrf` cookie, `X-CSRF-Token` header, hash checked against the session), Origin allowlist on writes, in-memory rate limits. |
| Public | `routers/public.py`, `common.py` | Town, base map GeoJSON, places, services, events (Toronto time, demo calendar ranges, `.ics`), businesses, announcements, sources, and an aggregated issue heatmap (cells with at least 3 tickets). Responses carry ETags. |
| Tickets | `services/issues.py`, `state_machine.py`, `routers/issues.py`, `routers/admin.py` | See below. |
| Uploads | `services/uploads.py` | Magic-byte sniffing (JPEG/PNG/WebP only), size and pixel limits, Pillow decode and re-encode (drops EXIF/GPS), stored under random names. Served only to the owner and staff of the town, `Cache-Control: private, no-store`. |
| Search | `services/search.py` | FTS5 bm25 over published places, services, events and businesses. Rebuilt on seed and on publish. |
| Concierge | `services/concierge.py`, `routers/assist.py` | Emergency regex returns a static 9-1-1 notice first. Default answers come from rules over search results. Optional LLM mode must answer through a `respond` tool; citations are checked against the retrieved records and actions against a whitelist, or the rules answer is used instead. |
| Classification | `services/classify.py` | Keyword rules, optional LLM `suggest_triage` tool. Suggestions are stored separately from the resident's chosen category. |
| AI provider | `providers/ai.py` | `ChainProvider`: primary OpenAI-compatible client (12 s, no retries) → optional fallback client, once, on timeout/5xx/429/402/network errors → callers use rules. HTTP 402 makes that provider fail fast for 10 minutes. Results carry the model id the provider reported and the failed attempts, which the API returns as `answered_by`, `ai_attempts` and `ai_note`. Each client also has a concurrency semaphore, per-session quota, circuit breaker and usage counters. |
| Jobs | `jobs/executor.py`, `providers/data.py` | Bounded thread pool. The "source freshness check" job fetches allowlisted official pages (https only, two hosts, no redirects) and compares checksums. Orphaned jobs are failed at startup. |
| Live | `services/broker.py`, `GET /api/v1/me/events` | In-process SSE broker. Per-user and per-town-staff queues, Last-Event-ID replay from the notifications table, 15 s heartbeat, connection caps. |
| Ops | `routers/health.py`, `routers/demo.py`, `main.py` | `/healthz`, `/readyz` (DB check), `/api/v1/capabilities`, JSON logs with request ids, security headers, `no-store` on private routes, and `/api/v1/demo/reset` (staff/admin of the demo workspace only). |

## The ticket loop

```
resident POST /api/v1/issues ──┐            staff POST /admin/issues/{id}/transition | assign | priority
  (Idempotency-Key)            │              (expected_version, Idempotency-Key on transitions)
                               ▼                                   ▼
               ONE DB transaction: UPDATE issues SET version=v+1 WHERE id=? AND version=v
                               + issue_transitions row (seq, actor, old -> new, reason)
                               + notifications row for the owner
                               + audit_log row (action, actor, request id)
                               ▼ commit
               broker.publish -> SSE "notification" to the owner, "town" event to that town's staff
                               ▼
               browser invalidates TanStack queries -> re-reads the issue from the API
```

- States: `submitted → acknowledged → assigned → in_progress → resolved → closed`. `assigned` is reachable only
  through `/assign` with a staff member of the same town. Closing from `submitted` or `acknowledged`, and reopening
  `resolved`/`closed` back to `acknowledged`, need a reason. Reopening clears the assignee.
- An update whose `expected_version` is stale returns `409 version_conflict` with `current_version`. Illegal moves
  return `409 illegal_transition` with the allowed next states. Denials are audited.
- Residents see only their own tickets (`404` otherwise). Staff see only their own town's.
- SSE events carry ids and status only. The client always re-reads authoritative data. If SSE fails three times the
  client polls every 3 s and retries SSE after 30 s.

## Frontend structure (`apps/web/src`)

- `lib/api.ts`: same-origin fetch wrapper (CSRF header on writes, Idempotency-Key, Problem Details → `ApiError`),
  XHR upload with progress, shared types.
- `state/chat.ts`: concierge conversation store shared by the drawer and the full page. It requests the rules answer first, shows it, then runs the optional model request in the background, so navigation never cancels or waits on it.
- `lib/live.ts`: one `EventSource` per signed-in tab, query invalidation, toasts, polling fallback.
- `lib/session.ts`, `lib/queries.ts`, `lib/format.ts` (Toronto time), `lib/i18n.ts` (interface strings, EN/FR).
- `components/TownMap.tsx`: MapLibre wrapper. Variants: hero (3D intro), explore, admin (dark, tickets and density),
  picker (draggable pin). The local style is drawn from the bundled OSM GeoJSON, or OpenFreeMap tiles with automatic
  fallback. Shows a text fallback without WebGL. Every map has an equivalent list.
- Pages: Home, Explore, Services, Events, Businesses, Report (3-step wizard), Requests (list and detail with live
  timeline), Assistant, Admin (queue, map, ticket panel, audit, content publishing, demo reset).

## Seeding and determinism

`manage.py seed` is idempotent. All seeded ids are UUIDv5 derived from stable keys, seeded tickets have fixed
timestamps and references `SJ-SAMP01` to `SJ-SAMP07`, and the demo calendar is fixed (demo "today" is Friday
2026-11-27). `POST /api/v1/demo/reset` deletes all tickets (with their uploads, transitions and notifications), jobs,
idempotency records, admin-created content and the audit rows of the demo workspace, re-runs the seed, and then
writes one `demo.reset` audit row naming who reset it. A reset therefore gives the same data as a fresh start, and
signed-in sessions survive it. The reset refuses to run on any town not flagged as the demo workspace.
