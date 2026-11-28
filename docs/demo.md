# Demo path (about 2 minutes)

Everything below was walked through in headless Chrome against `./scripts/dev.sh`. Steps 5-10 are also the automated
Playwright test `apps/web/e2e/ticket-loop.spec.ts`.

## Guided Live demo (recommended, one window)

1. Run `./scripts/demo.sh` (resets the demo workspace) and open http://localhost:5175.
2. Press **Start live demo**. The page shows the resident side (left) and the staff side (right), each with its own
   server session. On a phone the two sides are tabs; the guide switches to the side the next step needs.
3. Follow the guide strip. It advances only on real events:

| # | Side | Click | Advances when |
|---|---|---|---|
| 1 | Both | **Sign in both sides** (Resident A left, Staff right) | both sides report their signed-in persona |
| 2 | Left | **Use the sample street-light photo** (phone: **Take a photo**) | the upload API returned the re-encoded photo |
| 3 | Left | **Next: location** → **Pin at map centre** → **Next: details** | the wizard reached step 3 |
| 4 | Left | Type the sentence (guide has **Copy a sentence**), **Suggest a category**, tick both boxes, **Submit request** | the create API returned a reference |
| 5 | Left | **Track this request** | the left side opened `/requests/<id>` |
| 6 | Right | Click the new reference at the top of the queue (it arrived live) | the staff ticket panel loaded it |
| 7 | Right | **Acknowledge** | transition API succeeded |
| 8 | Right | **Assign…** → **Confirm assignment** | assign API succeeded |
| 9 | Right | **Start work** | transition API succeeded |
| 10 | Right | **Mark resolved** | transition API succeeded |
| 11 | Left | Hands off: status becomes **Resolved** | the left side received the live update |

The finish card lists the recorded times. **Run again** restarts; **Reset demo data** (top right, runs as the staff
side, with confirmation) restores the seed. The guide can be hidden (X) and shown again (**Show guide**).
This path is the Playwright test `apps/web/e2e/live-demo.spec.ts`.

## Manual two-window path (v1, still works)

1. Run `./scripts/dev.sh` and wait for "CivicVerse is starting".
2. Open two browser windows side by side. The right one must have its own cookies: use a private/incognito window
   or a second browser profile. Two tabs in the same window share one session and will not work.
3. Right window: open http://localhost:5175, click **Staff** under "Try the demo with a sample role". It opens the
   Operations console. Click **Reset demo**, then **Reset**, to return the workspace to its seeded state.
4. Left window: open http://localhost:5175 and stay signed out for now.

## Click by click

| # | Window | Action | What to point at |
|---|---|---|---|
| 1 | Left | Home page loads with the 3D miniature of the village. | "Illustrative miniature" note: heights are estimates unless mapped in OSM. |
| 2 | Left | Click the **St. Jacobs Schoolhouse Theatre** chip under the map (or its pin). | Card with Commons photo credit and the "OpenStreetMap community data" source line. |
| 3 | Left | Click **Ask a question** (bottom right), then the suggestion **What can I do this weekend?** | Answer is labelled "Rule-based · from published records". Cards marked **Sample (fictional)** sit beside the real Township Winter Market listing. |
| 4 | Left | Click **Show on map**. | Explore opens with the four venues ringed in gold and everything else dimmed. |
| 5 | Left | Click **Report** in the header. Pick **Resident A**. | Sample roles, no passwords. |
| 6 | Left | **Use the sample street-light photo**. | Real upload: the server re-encodes it and strips EXIF. Caption says it is a Rotterdam sample photo, CC BY-SA. |
| 7 | Left | **Next: location**, then **Pin at map centre** (or tap the map). **Next: details**. | Keyboard-friendly pin; "near ..." uses the nearest mapped place. |
| 8 | Left | Type: *The street light outside the theatre on King Street has been out for three nights.* Click **Suggest a category**. | Suggestion "Street light" from keyword rules. The radio is preselected and can be changed. |
| 9 | Left | Tick both boxes and press **Submit request**. | Reference like `SJ-7K2QXD`. Right window: toast "New report ... in the staff queue" and the ticket at the top of the queue, no reload. |
| 10 | Left | Click **Track this request**. Leave this window alone from now on. | Status "Submitted", timeline, private photo. |
| 11 | Right | Open **Queue & map**, click the new ticket in the queue. Then **Acknowledge** → **Assign…** → **Confirm assignment** → **Start work** → **Mark resolved**. | Each click is a real API call with optimistic locking. The state machine only offers legal next steps. |
| 12 | Left | Watch the status badge and timeline change to **Resolved** without touching the window. | Server-sent events push only the ticket ID and status. The page then re-reads the ticket from the API. |
| 13 | Right | In the ticket panel, open **Audit record (from the API)** and click **Raw JSON**. Or open the **Audit log** tab. | Append-only audit rows with actor, action and request id. Transition rows are in the same JSON. |

Optional extras if there is time:

- Sign the left window in as **Resident B** (header "Sample role" menu) and open the same `/requests/<id>` URL:
  "Request not found". The server returns 404, not the ticket.
- Ask the concierge "my house is on fire": it returns the static 9-1-1 notice and makes no model call.
- Health and capabilities: http://127.0.0.1:8103/healthz, http://127.0.0.1:8103/readyz,
  http://127.0.0.1:8103/api/v1/capabilities (states that photo analysis is unavailable because the model is text-only).

## If something stalls

- No live update in the right window: the header shows "Live" when the SSE stream is connected. If it falls back to
  "Polling", updates still arrive within 3 seconds.
- Map blank: the page works without WebGL. Use **List view** on Explore. The report wizard's **Pin at map centre**
  still places a pin at the village centre.
- Anything else: **Reset demo** in the staff console restores the seeded state (demo workspace only).

## Notes for the pitch script

- The staff sequence is Acknowledge → Assign → Start work → Mark resolved. "Resolved" cannot be reached directly from
  "Assigned"; the server enforces this order.
- The concierge always shows a rule-based answer first. Ticking "Also ask the AI model" adds a model answer below it
  when it arrives, with a seconds counter while it waits; the badge names the model the provider reported. If the
  primary is slow (12 s limit) the fallback is tried, then the note says the rules answer stands. Do not say DeepSeek
  answered unless the badge says so.
- Businesses are OpenStreetMap community data, not sample content. Events are a mix: four Township listings and seven
  labelled sample events.
