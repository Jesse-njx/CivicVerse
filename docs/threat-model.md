# Threat model

Scope: the CivicVerse demo as shipped (SQLite, single API process, sample roles). This lists the main risks, what the
code does about each, and what is still open. Test names refer to `services/api/tests/`.

## Assets

- Residents' reports: description, location, photo. These are personal data even when the reporter is a sample persona.
- Staff powers: changing ticket state, publishing public content, resetting the demo.
- The AI API key and its credit budget.
- Trust in published facts (a portal that invents fees or hours does harm).

## Threats and mitigations

| Threat | Mitigation | Evidence |
|---|---|---|
| A resident reads another resident's ticket or photo (IDOR) | Every read checks ownership or staff membership of that town, and returns 404 for others. Attachments are served through the same check and never from a public path. | `test_idor_between_residents`, `test_exif_is_stripped_and_attachment_private`, E2E step with Resident B |
| A resident escalates to staff | Roles live in `town_memberships` on the server. Demo login accepts only a fixed persona enum. Every admin route calls `require_role`. Denials are audited. | `test_role_cannot_be_invented`, `test_staff_cannot_cross_town`, `test_only_admin_can_publish_content` |
| Cross-site request forgery | Session cookie is HttpOnly and SameSite=Lax. Writes need `X-CSRF-Token` equal to the `cv_csrf` cookie, its hash must match the session, and the Origin must be on the allowlist. | `test_auth_required_and_csrf_and_origin` |
| Session theft or fixation | Random 256-bit tokens. Only their SHA-256 is stored. A new session is created on every login and deleted on logout. 12 h TTL. `COOKIE_SECURE` for HTTPS deployments. | `test_session_cookie_flags_and_logout` |
| Lost updates or double submits | Optimistic locking (`version`) returns 409 with the current version. Idempotency keys are bound to user, route and body hash. Transition, notification and audit rows are written in one transaction. | `test_version_conflict_409_and_idempotency`, `test_full_ticket_loop_with_ai_disabled_and_consistency` |
| Illegal workflow jumps | Server-side state machine. Reasons required for early close and reopen. | `test_illegal_transitions_and_reason_rules`, `test_reopen_rule` |
| Malicious uploads (polyglots, decompression bombs, EXIF GPS leaks) | Magic-byte check (JPEG/PNG/WebP only, extension and client MIME ignored), 8 MB and 24 MP limits, Pillow decode and re-encode, EXIF dropped, random object keys outside the web root, `nosniff`, private no-store caching. | `test_rejects_wrong_types_and_spoofing`, `test_size_and_pixel_limits`, `test_exif_is_stripped_and_attachment_private` |
| Stored XSS via descriptions or content | React escapes all text. Server strips control characters and caps lengths. No HTML rendering of user content. The web app sends a Content-Security-Policy (self-only scripts in preview/production, `frame-ancestors 'none'`, MapLibre `blob:` workers, OpenFreeMap as the only external host); the API sends `default-src 'none'`. Both send `nosniff`, `X-Frame-Options: DENY`, a strict referrer policy and a Permissions-Policy. | `test_input_validation` |
| Prompt injection through the concierge | The model only sees retrieved published records. Output must come through a tool call. Citations must match retrieved record ids. Actions must be on a whitelist. The concierge can never submit, publish or change data. Drafts open the report form for the resident to review. Invalid output falls back to rules. | `test_prompt_injection_cannot_publish_or_cite_fake_sources`, `test_valid_citations_and_whitelisted_action_pass_validation` |
| Unsafe AI advice in an emergency | Emergency phrases return a fixed 9-1-1 notice before any model call. A notice on every page says the portal is a demo. | `test_emergency_static_notice_no_model_call` |
| AI key leakage or runaway cost | Both keys (primary and fallback) are read only by the API from `.env` (gitignored, mode 600) and are never logged or sent to the browser. Per-session quota, concurrency cap, 12 s interactive timeout with no retries, circuit breaker, 10-minute skip after HTTP 402. Live AI is opt-in per request. | `test_openai_adapter_retries_429_then_succeeds_and_respects_quota`; manual scan of `dist/` and the repo found no copy of the key |
| Unpublished or internal content leaking | Public queries filter on `status = published`. The search index only contains published rows. A draft internal note in the fixtures is checked never to appear. | `test_unpublished_never_leaks` |
| Location privacy on public maps | The public heatmap aggregates to grid cells and hides cells with fewer than 3 tickets. Exact ticket locations are staff-only. | `test_public_records_carry_sources_and_no_pii`, `test_metrics_and_heatmap_staff_only` |
| SSRF through the import job | Fetches only https URLs on `www.woolwich.ca` and `www.regionofwaterloo.ca`, with redirects disabled, a 12 s timeout and a 2 MB cap. Admin only. | `test_import_job_rejects_non_allowlisted_and_is_admin_only` |
| Live stream abuse | SSE requires a session. Events go only to the owner and that town's staff. Per-user and global connection caps. | `test_sse_routes_only_to_owner_and_staff`, `test_sse_requires_auth_and_replays_after_last_event_id` |
| Demo reset used destructively | Staff/admin only. Refuses any town that is not flagged as the demo workspace. Audited. Can be disabled with `DEMO_MODE=false`. | `test_demo_reset_only_demo_workspace_and_privileged` |
| Impersonating the Township | Persistent banner and footer say the portal is an independent demo. The report form needs an explicit acknowledgement. Official facts link out to the official page. | UI |

## Known gaps (not fixed)

- Rate limits and the SSE broker are in-process memory. They reset on restart and do not work across several API processes.
- Demo login has no password by design. A real deployment would need real authentication (for example OIDC) and
  would turn `DEMO_MODE` off.
- The demo reset deletes the demo workspace's audit rows (then records who reset it). Any non-demo town would need an
  audit log that cannot be deleted.
- No malware scanning of uploads beyond decode and re-encode. No content moderation of descriptions.
- The development CSP allows inline scripts (Vite's React-refresh preamble). Use `vite preview` or a production server for the strict policy.
- The CSP is set by the Vite server; a production deployment behind another server must send the same headers.
- Postgres, TLS, backups and log shipping are not set up or verified.

## v2: Live demo pane sessions

- `/live-demo` frames the app twice (same origin only). The web CSP changed from `frame-ancestors 'none'` to
  `'self'` (plus `frame-src 'self'`), and `X-Frame-Options` from `DENY` to `SAMEORIGIN`. Other sites still cannot frame it.
- Each pane has its own HttpOnly `cv_session__<pane>` cookie and a `cv_csrf__<pane>` double-submit cookie. The pane is
  named by the `X-CV-Pane` header; safe GETs may also use `?pane=` (EventSource and `<img>` cannot set headers).
  Unsafe requests ignore `?pane=`, so a cross-site form cannot pick a pane, and CSRF + Origin checks still apply.
- Only `left` and `right` exist (anything else is a 400). A pane session is stored with scope `pane:<name>` and is only
  accepted from that pane's cookie; main tokens are not accepted in pane cookies and vice versa. Pane sessions require
  a demo user and `DEMO_MODE=true`; with demo mode off, pane requests get 403.
- Authorisation is unchanged: pane sessions go through the same `get_ctx` and role checks (tests cover IDOR between panes).
