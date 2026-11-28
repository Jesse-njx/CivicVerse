# CivicVerse

A demo community portal for **St. Jacobs**, a community within the Township of Woolwich (Region of Waterloo, Ontario).
Residents explore a map of places, services and events, ask a grounded assistant, and report non-emergency problems.
Staff work those tickets in a console, and the resident's page updates live.

> **Demo portal - not sent to municipal authorities.** CivicVerse is an independent hackathon project. It is not an
> official Township of Woolwich service and does not speak for the Township. For emergencies call 9-1-1.

## Run it (one command)

```bash
./scripts/dev.sh
```

This creates the Python 3.11 venv (`services/api/.venv`), installs dependencies, runs migrations, seeds the demo
workspace (idempotent), and starts:

- Web: http://localhost:5175 (Vite, proxies `/api` to the API)
- API: http://127.0.0.1:8103 (health: http://127.0.0.1:8103/healthz, OpenAPI docs: http://127.0.0.1:8103/docs)

Ctrl-C stops both. Requirements: Python 3.11-3.13 (set `PYTHON=/path/to/python3.11` if needed), Node 20+, pnpm.
Without a `.env`, the script copies `.env.example` and the assistant runs in rules-only mode.

**Demo logins:** the home page has one-click sample roles - *Resident A*, *Resident B*, *Staff*, *Admin* (also in
the "Sample role" menu in the header). They are labelled demo identities with no passwords; the server enforces each role.

The 2-minute demo path, click by click, is in [docs/demo.md](docs/demo.md).

## Environment

Copy `.env.example` to `.env` (gitignored). Everything is optional.

| Variable | Default | Purpose |
|---|---|---|
| `DATABASE_URL` | SQLite at `var/civicverse.db` | Set a `postgresql+psycopg://` URL to use Postgres (not verified, see limits) |
| `PUBLIC_APP_ORIGIN`, `EXTRA_ALLOWED_ORIGINS` | `http://localhost:5175`, `http://127.0.0.1:5175` | Origin allowlist for state-changing requests |
| `COOKIE_SECURE` | `false` | Set `true` behind HTTPS |
| `DEMO_MODE` | `true` | Enables sample-role login and the demo reset |
| `AI_MODE` | `disabled` | `live` uses an OpenAI-compatible endpoint |
| `AI_BASE_URL`, `AI_MODEL`, `AI_API_KEY` | empty | Server-side only; the key never reaches the browser |
| `AI_TIMEOUT_SECONDS`, `AI_MAX_REQUESTS_PER_SESSION` | `40`, `25` | Budget and quota controls |
| `AI_INTERACTIVE_TIMEOUT_SECONDS` | `12` | Per-provider timeout for the concierge and category suggestions (no retries) |
| `AI_FALLBACK_BASE_URL`, `AI_FALLBACK_MODEL`, `AI_FALLBACK_API_KEY` | empty | Optional second OpenAI-compatible provider, tried once when the primary times out, errors (5xx), is rate-limited (429), has no credit (402) or cannot be reached |

**AI call chain.** Every model call (concierge, category suggestion) goes: primary model (12 s, no retries) →
fallback model, once (12 s) → deterministic rules. A provider that answers HTTP 402 is skipped for 10 minutes. Each
answer says who produced it, using the model id the provider *reports* in its response (which can differ from the
id requested). The rule-based answer is always requested first and shown immediately; the model answer arrives
afterwards with a visible elapsed-seconds timer and never blocks typing, navigation or Submit.
`/api/v1/capabilities` reports whether a fallback is configured from settings only, without calling it.

## Architecture

```
 Browser (React 19 + Vite, port 5175)                    FastAPI (port 8103)
 ┌───────────────────────────────────────┐   /api/*    ┌──────────────────────────────────────────┐
 │ Home · Explore · Services · Events    │ ──proxy──▶ │ public routers (ETag, sources)           │
 │ Report wizard · My Requests           │             │ auth: hashed server sessions + CSRF      │
 │ Assistant (speech in/out, consent)    │             │ issues: state machine, optimistic lock,  │
 │ Staff console (map, queue, audit)     │ ◀──SSE───── │   idempotency, notifications, audit      │
 │ MapLibre: offline OSM style or        │             │ uploads: magic bytes, Pillow re-encode   │
 │   OpenFreeMap tiles (keyless)         │             │ concierge: rules + optional LLM, cited   │
 └───────────────────────────────────────┘             │ jobs: bounded thread pool (source check) │
                                                       └──────────────┬───────────────────────────┘
                                                                      │ SQLAlchemy + Alembic
                                                       SQLite (WAL, FTS5 search)  ·  var/uploads (private)
```

More detail: [docs/architecture.md](docs/architecture.md). Security notes: [docs/threat-model.md](docs/threat-model.md).
Asset and data credits: [docs/assets.md](docs/assets.md). Status of every feature: [TASKS.md](TASKS.md).

Layout:

```
apps/web/            React app, Vitest unit tests, Playwright E2E (e2e/), screenshot script (scripts/)
services/api/        FastAPI app (app/), Alembic migrations, pytest suite (tests/), manage.py
fixtures/            St. Jacobs data: sources, places, services, events, announcements, photos, OSM GeoJSON
scripts/dev.sh       the one-command start;  scripts/build_geojson.py rebuilds the map extract
docs/                architecture, threat model, demo script, asset credits, screenshots
infra/               optional docker-compose with Postgres (not verified)
```

## Tests

```bash
cd services/api && .venv/bin/pytest -q && .venv/bin/ruff check .      # backend: 45 tests
cd apps/web && pnpm typecheck && pnpm lint && pnpm test && pnpm build  # frontend: 10 unit tests
cd apps/web && pnpm e2e          # two-browser-context ticket loop (needs ./scripts/dev.sh running, or starts it)
cd apps/web && pnpm screenshots  # headless screenshots into docs/screenshots/
```

Backend tests need no network: the AI provider is faked or driven through `httpx.MockTransport`.
Playwright uses its bundled Chromium if installed, otherwise the local Google Chrome in headless mode with a throwaway profile.

## What is real and what is sample

- **Real and verified:** service summaries, the winter parking ban and four Township event listings link to woolwich.ca or
  regionofwaterloo.ca, with the date we checked them. Places, buildings, roads and businesses come from OpenStreetMap
  (ODbL). Photos are Wikimedia Commons images under CC licences, credited on each image and in docs/assets.md.
- **Sample (fictional, labelled "Sample"):** seven demo events on a fixed demo calendar (demo "today" is Friday
  27 Nov 2026, demo weekend 28-29 Nov 2026), one announcement, and seven seeded tickets owned by sample Resident B.
- **Real behaviour, demo data:** the ticket loop, sessions, roles, notifications, live updates, audit log, uploads
  and metrics all run against the database. Nothing is sent to the Township.

## Known limits

- The assistant always answers from rules first. The model answer is opt-in (checkbox) and arrives later. In testing
  the primary model took about 95 s once and 11 s once; with the 12 s limit, slow answers fall through to the
  fallback and then to rules. The configured fallback key answered HTTP 402 (no credit) in the coordinator's test,
  so in practice the fallback currently ends in rules; no fallback answer has been observed.
- The model is text-only: photos are never analysed. Category suggestions come from the description.
- SQLite is the verified database. The Postgres compose file is provided but was not run.
- Geo queries are straight-line (haversine + bounding box), not routing.
- 3D building heights are illustrative except the three OSM buildings that carry a mapped height.
- French covers the interface only; official service text stays in English.
