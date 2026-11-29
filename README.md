# CivicVerse

**Live demo:** https://csclub.uwaterloo.ca/~j49ni/civicverse/ (pick a sample role: Resident, Staff or Admin; no password).

A demo community portal for **St. Jacobs**, a community within the Township of Woolwich (Region of Waterloo, Ontario).
Residents explore a map of places, services and events, ask a grounded assistant, and report non-emergency problems.
Staff work those tickets in a console, and the resident's page updates live.

> **Demo portal - not sent to municipal authorities.** CivicVerse is an independent hackathon project. It is not an
> official Township of Woolwich service and does not speak for the Township. For emergencies call 9-1-1.

## Run it (one command)

```bash
./scripts/demo.sh     # same as dev.sh, plus a reset of the demo workspace: use this before judging
./scripts/dev.sh      # keeps existing demo tickets
```

Then open http://localhost:5175 and press **Start live demo** (or go straight to http://localhost:5175/live-demo).

This creates the Python 3.11 venv (`services/api/.venv`), installs dependencies, runs migrations, seeds the demo
workspace (idempotent), and starts:

- Web: http://localhost:5175 (Vite, proxies `/api` to the API)
- API: http://127.0.0.1:8103 (health: http://127.0.0.1:8103/healthz, OpenAPI docs: http://127.0.0.1:8103/docs)

Ctrl-C stops both. Requirements: Python 3.11-3.13 (set `PYTHON=/path/to/python3.11` if needed), Node 20+, pnpm.
Without a `.env`, the script copies `.env.example` and the assistant runs in rules-only mode.

**Demo logins:** the home page has one-click sample roles - *Resident A*, *Resident B*, *Staff*, *Admin* (also in
the "Sample role" menu in the header). They are labelled demo identities with no passwords; the server enforces each role.

The 2-minute demo path, click by click, is in [docs/demo.md](docs/demo.md).

**Live demo (one window, two sessions):** `/live-demo` shows the resident side and the staff side next to each
other. Each side is the real app in a same-origin iframe with its **own server session** (cookies `cv_session__left` /
`cv_session__right` plus their own CSRF cookies, selected by an `X-CV-Pane` header). The server validates a pane session
like any other session and also requires the stored scope to match the pane, a demo persona, and `DEMO_MODE`. A guide
strip says what to click next and advances only on real events reported by each side (API success, live update).
No private window or second browser profile is needed any more.

## Environment

Copy `.env.example` to `.env` (gitignored). Everything is optional.

| Variable | Default | Purpose |
|---|---|---|
| `DATABASE_URL` | SQLite at `var/civicverse.db` | Set a `postgresql+psycopg://` URL to use Postgres (the Compose stack does; see limits) |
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

**Latency and stall handling (measured on 2026-11-28).** Three things were added after live testing against the configured endpoint:

- `AI_REASONING_EFFORT` (default `low`) is sent to the primary provider. With the configured model, tool-selection calls took a median of 2.8 s with the provider's default reasoning and 0.8 s with `low`, with the same tool chosen in every test case. If a provider rejects the parameter, it is dropped and the request is retried once.
- `AI_BACKUP_MODEL` (optional) names a second model on the primary endpoint and key. It is tried last and reported as the fallback, with the model id the provider returns. It covers an unknown model id (HTTP 404) and model-specific errors; it does not help when the whole endpoint stalls. On the configured platform the backup id was answered by the same underlying model (the response reported the primary's model id), so here it only protects against a retired or mistyped model id.
- The endpoint sometimes stalls for one to three minutes for every model behind the key (single requests of 40 to 90 s were observed). A timeout therefore pauses that endpoint for 45 s, and a background probe (`AI_HEALTH_PROBE_SECONDS`, default 20, `0` = off) sends a one-token request and pauses the endpoint as soon as it stops answering within 5 s. While paused, requests are answered at once by the next tier and labelled as such; a probe that answers lifts the pause. `GET /api/v1/capabilities` shows the last probe result under `ai.endpoint_probe`.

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
infra/               docker-compose with Postgres and the production web build
```

## Tests

```bash
cd services/api && .venv/bin/pytest -q && .venv/bin/ruff check .      # backend: 61 tests
cd apps/web && pnpm typecheck && pnpm lint && pnpm test && pnpm build  # frontend: 12 unit tests
cd apps/web && pnpm e2e          # ticket loop, guided Live demo, dashboard + report (needs dev.sh running, or starts it)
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

## New in v2

- Guided **Live demo** at `/live-demo` (see above); also on phones, with a Resident / Staff switcher.
- Home is an operator console: greeting, four KPI cards with a caption saying how each is computed, the map, and a
  role-aware **Needs attention** list (staff: rule-based ticket exceptions; residents: own requests; everyone:
  notices in effect and changed events). Every row opens a detail page.
- Staff console **Dashboard** tab: open / acknowledged / in progress / resolved, median time to acknowledge and to
  resolve from the transition log (shown only from 3 tickets), needs-attention rules, bar charts by status and
  category, map of open tickets.
- **Council report** (`/admin/report`, staff/admin): one printable weekly page from the database, print stylesheet,
  download as a standalone `.html`.
- **Weather now** from Open-Meteo (keyless, CC BY 4.0), fetched by the API, cached 10 min, served as "last reading"
  for up to 3 h if a refresh fails, then labelled unavailable. It is real-time and is labelled as not belonging to the
  fixed demo date.
- Report wizard tuned for 375 px phones with a **Take a photo** button (`capture="environment"`).
- Concierge answers carry an "Answered by" bar (rules engine or the model id the provider reported) and the panel
  states what the assistant can and cannot do.

## Known limits

- The assistant always answers from rules first. The model answer is opt-in (checkbox) and arrives later. In testing
  the primary model took about 95 s once and 11 s once; with the 12 s limit, slow answers fall through to the
  fallback and then to rules. The configured fallback key answered HTTP 402 (no credit) in the coordinator's test,
  so in practice the fallback currently ends in rules; no fallback answer has been observed.
- The model is text-only: photos are never analysed. Category suggestions come from the description.
- SQLite is the database the automated tests use. The Docker Compose stack (`docker compose -f infra/docker-compose.yml up --build`, then http://localhost:5175) runs on Postgres and serves the production web build; it was built and run on 2026-11-28: demo sign-in, demo data load and a live AI call were checked by hand against the stack; the automated tests still run on SQLite only.
- Geo queries are straight-line (haversine + bounding box), not routing.
- 3D building heights are illustrative except the three OSM buildings that carry a mapped height. The 3D toggle on
  Explore extrudes the bundled OSM footprints; events are not pinned on the Explore map (they are on the Events page map).
- Weather is the only live external feed. Its observation time is real "now", while events use the fixed demo date.
- French covers the interface only; official service text stays in English.

## Serving under a path prefix

The live demo runs behind a reverse proxy at a path prefix (`/~user/app/`). Build the web app with
`VITE_BASE_PATH=/~user/app/` and serve it with `vite preview`: assets, routes and API calls then carry the prefix
(`apps/web/src/lib/basePath.ts`). With the default `/` nothing changes.

## Visual identity: SMALL TOWN, GOLDEN HOUR

The front end was rebuilt around one idea: the town itself is the interface. No API or data changed.

- **Palette** - cream `#FAF6EE`, forest green, deep slate `#1E2B22`, late-sun gold `#F2A63A`; the staff console keeps a night theme lit in amber `#F5B95F`.
- **3D town** (`apps/web/src/scene/town.ts`, `components/TownDiorama.tsx`) - a low-poly diorama generated at runtime from the existing OpenStreetMap basemap endpoint (`/api/v1/towns/st-jacobs/basemap.geojson`): extruded buildings with hip roofs, road ribbons, river, trees, a sun you can drag from morning to dusk. Published places are amber pins, service requests are coloured markers that drop in live. On wide screens, scrolling flies the camera through four stops. three.js is lazy-loaded; without WebGL (or with `?webgl=0`) the aerial photograph and the MapLibre map stand in.
- **Gesture mode** (opt-in, top-right of the model) - open palm orbits, pinch zooms. Hand tracking runs entirely in the browser with MediaPipe Tasks Vision; the WASM runtime and model are vendored under `apps/web/public/vendor/mediapipe/`, and no camera frame leaves the device.
- **Motion** - GSAP ScrollTrigger drives the flight; live events animate where they land (pin drop, queue row slide-in, town-pulse ticker, request lifecycle path). Everything honours `prefers-reduced-motion`, and under 1024px the page is a plain stacked layout.

Third-party additions: three.js (MIT), GSAP (GreenSock standard licence), @mediapipe/tasks-vision and the hand landmarker model (Apache-2.0).
