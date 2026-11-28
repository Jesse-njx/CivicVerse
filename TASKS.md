# TASKS

Status of every feature in this build. "Verified" means covered by an automated test or walked through in headless
Chrome. Nothing here is connected to the Township of Woolwich.

## Real (runs against the database / real code paths)

| Feature | Status | How verified |
|---|---|---|
| Ticket loop: create, acknowledge, assign, start, resolve, close, reopen | Done | pytest (state machine, 409s, idempotency, one-transaction rows), Playwright two-context E2E |
| Optimistic locking (`409 version_conflict`) and Idempotency-Key | Done | pytest |
| Notifications table + SSE live updates with Last-Event-ID replay, polling fallback | Done | pytest with a real uvicorn server, E2E (resident page updates without reload) |
| Server-side sessions, CSRF, Origin check, sample-role switcher enforced by the API | Done | pytest, E2E |
| Photo upload: magic bytes, limits, Pillow re-encode, EXIF stripped, private download | Done | pytest, E2E (sample photo upload) |
| Audit log (per ticket and per town), denials audited | Done | pytest, E2E checks the audit panel |
| Staff console: queue, dark map with ticket pins and density layer, KPIs from the DB, live feed, ticket panel, audit view | Done | E2E, screenshots |
| Admin content: create draft announcement, preview and confirm publish/unpublish (admin only) | Done | pytest (permissions, confirm required); UI checked in screenshots only |
| Demo reset limited to the demo workspace | Done | pytest |
| Public pages: home with 3D miniature, explore (map + list, categories, search, distance sort), services, events (today / weekend / calendar, `.ics`), businesses | Done | pytest for APIs, screenshots at 3 sizes |
| Search: SQLite FTS5 bm25 over published records | Done | pytest |
| Concierge: rule-based grounded answers with citations, map highlight, report draft, emergency 9-1-1 notice | Done | pytest, headless walk-through |
| Concierge live LLM mode, opt-in per question, shown after the instant rules answer with an elapsed timer | Done | Live: one call answered by the primary in 11.3 s (reported model `spur-glm-5-3`); an earlier call took about 95 s. Validation tested with fakes |
| Fallback chain: primary (12 s, no retries) → fallback once → rules; 402 skipped quietly for 10 min; answer labelled with the reported model | Done | pytest `test_ai_fallback.py` (5 tests, MockTransport). The live fallback path was not exercised: the fallback key returned 402 in the coordinator's test |
| Category suggestion: keyword rules instantly, optional LLM in the background (never blocks Submit) | Done | pytest |
| Official source check button (admin console → Content) | Done | Runs the allowlisted page check job with live progress; not covered by E2E (needs internet) |
| Source freshness job (allowlisted official pages, checksum compare) | Done | pytest with mocked transport |
| Health: `/healthz`, `/readyz`, `/api/v1/capabilities`, Problem Details errors, request ids | Done | pytest |
| Accessibility: text size, high contrast, reduced motion, keyboard focus rings, skip link, list equivalents for maps, 390 px layout | Done | screenshots at 390 px, no horizontal scroll on 9 routes; no screen-reader audit was run |
| Voice: browser speech synthesis (read aloud) and speech recognition with a consent step | Done, not verified | Needs a real browser with a microphone; not exercised in headless tests |

| Live demo view: resident + staff side by side in one browser profile, per-pane server sessions | Done | pytest `test_pane_sessions.py` (10 tests: separate sessions, cookie flags, per-pane CSRF, scope mismatch both ways, unknown pane, DEMO_MODE and demo-user only, logout per pane, IDOR between panes); Playwright `live-demo.spec.ts` |
| Guided demo coach advancing on real events, dismissible, restartable, reset from the guide | Done | Playwright `live-demo.spec.ts`, screenshots at 1440 and 375 px |
| Home operator console: greeting, 4 KPI cards with "how computed" captions, needs-attention list per role | Done | pytest (`/towns/{slug}/summary` aggregate only), screenshots |
| Staff dashboard: KPIs, medians from the transition log (min 3), attention rules, charts, open-ticket map | Done | pytest `test_insights.py`, Playwright |
| Weekly council report, print stylesheet, .html download | Done | pytest (staff only, from DB), Playwright (download) ; printed PDF not checked by hand |
| Weather now (Open-Meteo, server-side, cached, stale/unavailable labels) | Done | pytest with MockTransport; one live call verified during the build |
| Report wizard at 375 px with camera capture input | Done | screenshots at 375 px, no horizontal scroll; camera capture not tried on a real phone |
| Concierge "Answered by" bar and can / cannot panel | Done | headless screenshot of a rules answer |

## Seeded or sample (fixed, labelled in the UI)

- 7 sample events on a fixed demo calendar (demo "today" Fri 27 Nov 2026, demo weekend 28-29 Nov 2026), one of
  them cancelled and one updated. Labelled "Sample (fictional)".
- 1 sample announcement ("Front Street" notice). The winter parking ban announcement is real and sourced.
- 7 seeded tickets `SJ-SAMP01`-`SJ-SAMP07` owned by Blair (sample resident B), with fixed timestamps. KPIs such as
  "median time to acknowledge" include them and say so.
- 5 sample people: Alex, Blair, Sam, Pat, Avery (all labelled "sample").
- The report wizard's sample photo is a licensed photo of a street light in Rotterdam, labelled as such.

## Stubbed or not done

| Item | State |
|---|---|
| Sending reports to the Township | Not done on purpose. `MunicipalTicketProvider` is disabled. The UI says "Demo portal - not sent to municipal authorities". |
| Photo analysis (vision) | Not available: the configured model is text-only. `/api/v1/capabilities` reports `vision.available = false`. |
| Scenario Studio | Not built. |
| French | Interface strings only (menus, headings). Service text stays in English, as the UI says. |
| Postgres / docker-compose | Built and run on 2026-11-28 (sample-role sign-in and a live concierge answer checked by hand). The automated tests still run on SQLite only. |
| Real authentication | Sample roles only (`DEMO_MODE`). No passwords, no OIDC. |
| Email/SMS notifications | Not built. In-app and live updates only. |
| Vector search, PostGIS routing | Not built. Distances are straight-line and labelled that way. |
| Content Security Policy | Set on the web app (Vite dev and preview) and the API. The dev policy allows inline scripts for Vite's React refresh; the preview/production policy does not. |
