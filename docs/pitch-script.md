# CivicVerse — Pitch and Demo Video Script

Status: reconciled with the audited build on 2026-11-28 (see "Audit result"). Deck: https://claude.ai/artifact/L2s1yuVMcZrjX6oYyWg1en

Track 4, "Smalltown Big Portal". Format assumed from the event site: 2 min live pitch + 3 min Q&A; YouTube demo video of about 2 min (aim for 1:55).

## One sentence (say it first, rehearse it out loud)

> CivicVerse is one portal for a small town: find anything, report a problem, and watch it get fixed.

## The line judges should repeat

> You report it. You watch it get fixed.

## Live pitch — 2:00

Before you start: run `./scripts/demo.sh`, open http://localhost:5175/live-demo and press **Sign in both sides**. One window shows the resident (left) and staff (right), each with its own server session. The guide strip shows the next click. (The old two-window setup with a private window still works.)

| Time | What you say | What is on screen |
|---|---|---|
| 0:00–0:10 | The one sentence above. | Deck: cover |
| 0:10–0:25 | "In a small town the library hours are on one site, the market is on a poster, and reporting a broken streetlight means a phone call and then silence. Here is St. Jacobs, in one place." | Deck: problem, then switch to product |
| 0:25–1:25 | Live demo (below) | Product, Live demo view (one window, two sessions) |
| 1:25–1:45 | "That was not a success message drawn by the browser. Residents and staff share the same records. The server enforces the order of steps and who can see what. Real facts show their source, and sample content says it is sample." | Deck: what is real |
| 1:45–2:00 | "A portal earns trust when it answers back. You report it, and you watch it get fixed. GLM-5.3 from Spur is the opt-in model behind the concierge." | Deck: close |

### Live demo — 60 seconds

1. Click a landmark on the town map. "Details, with the source."
2. Ask the concierge: "What can I do this weekend?" "Cited cards, highlighted on the map." Say whether the cards shown are Township listings or labelled samples. The answer comes from rules unless you tick the model option.
3. Report a broken streetlight: sample photo, pin, one sentence. "It suggests a category. I can change it."
4. Submit. Point right. "Staff already have it."
5. In the staff window: Acknowledge, Assign, Start work, Mark resolved.
6. Hands off the keyboard. "I'm not touching the left window." It changes to resolved.

If anything stalls: say "let me try that again" once, then play the recorded backup.

## Demo video — 1:55 (filming deferred)

Nothing here has been recorded. Record only after the audit signs off the demo path.

| Time | Voiceover | Shot to capture |
|---|---|---|
| 0:00–0:12 | The problem, as in the live pitch. | [FILM] Homepage hero opening on the town |
| 0:12–0:30 | "One map, one search." | [FILM] Explore page, clicking a landmark, source line visible |
| 0:30–0:50 | "Ask a question, get cited answers." | [FILM] Concierge question, cards, map highlight |
| 0:50–1:15 | "Report a problem in three steps." | [FILM] Report wizard: photo, pin, description, demo notice visible |
| 1:15–1:40 | "Staff get it immediately. The resident sees every step." | [FILM] Live demo view: both sides, guide strip, status changing on both |
| 1:40–1:55 | "You report it. You watch it get fixed." | [FILM] My Requests timeline, then logo and repo URL |

Also capture one still of the two windows side by side for the deck's demo slide.

## Q&A — 3:00

| Question | Answer |
|---|---|
| Who exactly is this for? | Residents and visitors of a small community first. Township staff second, through their own console. |
| Which part did you build this weekend? | All of it: portal, map, ticket workflow, staff console and concierge, written with AI coding agents. Map data is OpenStreetMap; photo credits are in docs/assets.md. |
| What breaks first at scale? | Content upkeep. Keeping hours and events current needs a feed from the township, which we do not have. |
| Is it connected to the township? | No. The report screen says it is a demo portal and nothing is sent to municipal authorities. |
| What about emergencies? | A fixed notice says to call 911. The AI never assesses risk. |
| What about privacy? | Photos are re-encoded to strip location data. Only the reporter and staff can see a report; the public map shows aggregates only. |
| Does the AI read the photo? | No. Our model reads text only, so the category suggestion comes from the description. |
| Can the AI submit or publish anything? | No. It can search, highlight, and prefill a draft. Submitting needs the resident's own confirmation. |
| Why St. Jacobs? | It is a small community near the event. We do not claim any relationship with Woolwich Township. |

Volunteer one weakness before being asked: seven of the eleven events are labelled samples, and business details are only as current as OpenStreetMap.

## Submission text (draft)

**Title:** CivicVerse — one portal for a small town

**Description:** CivicVerse gives a small town a single front door. Residents and visitors explore a map of places, services and events, ask a concierge that answers only from published records and cites them, and report non-emergency problems with a photo and a pin. Staff work the same tickets in their own console through an enforced sequence of steps, and the resident's page updates live as the status changes. Permissions are enforced on the server and every staff action is logged. The demo town is St. Jacobs, a community in Woolwich Township, Ontario; the portal is a demo and is not connected to the township.

## Audit result (2026-11-28)

Reproduced by the auditing session: 45 backend tests (including resident-to-resident access denial, illegal status transitions and the model fallback chain), 10 unit tests, typecheck and the two-window Playwright test pass; staff endpoints return 401 without a session; capabilities report vision as unavailable. Facts to keep straight on stage: businesses and places are OpenStreetMap community data; events are 4 real Township listings and 7 labelled samples; the demo clock is fixed at Fri 27 Nov 2026; the sample report photo is a CC BY-SA street light photographed in Rotterdam (docs/assets.md). Not verified: Docker path, voice input.

## Confirm before recording

- [ ] The Live demo loop works after a reset, three times in a row (automated: e2e/live-demo.spec.ts)
- [x] Resident B cannot open resident A's report (covered by test_idor_between_residents)
- [ ] The concierge answer cites real record IDs and highlights the map
- [x] Sample events are visibly labelled as samples
- [x] The demo notice is on the report screen
- [ ] Limits slide matches README limits
- [ ] Demo login buttons (Admin, Staff, Resident) work
