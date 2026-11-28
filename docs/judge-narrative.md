# CivicVerse: how to explain the design to judges

Companion to `pitch-script.md`. That file says what to do on stage. This one says how to describe each design choice so a judge hears a decision, not a feature.

Every explanation follows one pattern: **the constraint, the choice, the proof on screen.** Say the constraint in the user's words, the choice in one sentence, then point at something the judge can see.

## The thesis

> A big city has an app for everything. A small town has a phone number and a poster. CivicVerse gives a town of a couple of thousand people the front door a city gets.

Check before saying: St. Jacobs' population. Use a census figure and say "about".

## The hook (the non-obvious point)

> People do not stop reporting problems because reporting is hard. They stop because nothing comes back. The broken part of civic software is not the form. It is the silence after it.

Say it just before pressing Submit. Then take your hands off the keyboard and let the resident's page change by itself. That moment is the pitch.

## Design choices, and how to say them

| Choice | Say this | Point at |
|---|---|---|
| Resident and staff work on the same record | "There is no inbox between them. It is one ticket, seen from two sides." | Both sides showing the same ID |
| Status moves through fixed steps the server enforces | "Staff cannot jump from new to resolved. The order is the accountability." | Acknowledge, Assign, Start work, Mark resolved |
| The resident's page updates live | "I am not refreshing. The server tells this page what happened." | The untouched resident view changing |
| Every fact shows its source; sample content is labelled as sample | "If it is real, it says where from. If it is ours, it says sample. Nothing is in between." | Source line on a place; the Sample tag on an event |
| The concierge answers only from published records and cites them | "It is a librarian, not an oracle. No record, no answer." | The cited cards and the map highlight |
| The concierge can search, highlight and prefill; it cannot submit | "It can fill in the form. It cannot press the button. You do." | The prefilled draft waiting for confirmation |
| Category is suggested from the description and can be changed | "A suggestion you can overrule, never a decision you have to undo." | The category chip |
| Photos are re-encoded to strip location data; the public map shows counts, not reports | "Your neighbours see that the town is being looked after. They do not see your photo or your street." | The public map |
| A fixed notice says to call 911; the AI never judges urgency | "We decided the one thing software should never guess is whether you are in danger." | The notice on the report screen |
| The demo says it is not connected to the township | "We would rather lose a point for honesty than gain one for implying a partnership we do not have." | The demo notice |

## The line that carries the product

> You report it. You watch it get fixed.

For the AI boundary, in the style that won this host's last event: **"The assistant finds and fills. People submit and decide."**

## Who does what

| Automatic | Suggested | Needs a person |
|---|---|---|
| Live status updates to the resident, audit log entry on every staff action, photo metadata removal | Report category, concierge answers with citations, a prefilled report draft | Submitting a report, every status change, assignment, anything published |

## Rubric walk (say one sentence per item while clicking)

| Item | Sentence |
|---|---|
| Dashboard | "Today in St. Jacobs: what is open, what is on, and the map." |
| Client and admin dashboards | "Two products on one set of records: the resident portal, and the staff console. The server decides who sees what." |
| Detail pages | "Every place, event and ticket opens to its own page with its history." |
| Automation | "Nobody notified the resident. The status change did." |
| AI | "Ask in plain words, get cards you can check, and a map that points." |
| Mobile | "Reporting is a phone task. This is the same flow at phone width." |
| Real data | "Places and businesses are OpenStreetMap. Four events are real Township listings; seven are labelled samples." |
| Setup | "One command, seeded, the same town every time." |

The v2 additions are listed at the end.

## At the table (Saturday preliminary assessment)

Judges come to the table, so there is no stage and no slides. Have the resident and staff views side by side before they arrive. Order: one sentence, file the streetlight report, work it through the four staff steps, hands off while the resident side changes. Then stop and let them click. Ask them one question back: "Which part would you want to see break?" It signals confidence and tells you what they care about.

## Close with a pilot, not a vision

> "Next step is small. Thirty days with one township department, say roads: reports come in here, staff work them here, and we measure one number, the time from report to first acknowledgement."

Do not claim a relationship with Woolwich Township. Say "we would like to".

## Words to use and words to avoid

Use: front door, one record, acknowledged, cited, labelled sample, demo portal.
Avoid: smart city, platform, official, real-time data from the township, AI-powered. The first two sound like every other entry; the rest are not true.

## If a judge pushes

| Push | Answer |
|---|---|
| "This is just a 311 app." | "A 311 app is a form. This is the form, the town it belongs to, and the answer coming back, in one place. For a small town that is the difference between one site to maintain and five." |
| "Why would staff adopt it?" | "Because it gives them a queue and a history instead of voicemail. The steps are four buttons." |
| "Most of the events are fake." | "Seven of eleven are samples and each one says so on its card. We chose to label them instead of scraping pages we had no right to republish." |
| "Does the AI see my photo?" | "No. Our model reads text only, so the suggestion comes from your sentence, and the app says so." |

## v2 additions (fill in after audit)

Audited on 2026-11-28: 61 backend tests, 12 unit tests, 3 Playwright tests pass on the v2 branch.

| Addition | Say this | Point at |
|---|---|---|
| Live demo view: resident and staff side by side on one screen | "Two people, two real sessions, one screen. The left side cannot do what the right side does, and the server is what stops it." | The "own session" label on each side |
| Each side has its own session cookie and its own CSRF token, valid only for demo users | "We did not fake the second user. We gave the demo its own scoped sessions and tested that one side's token is refused on the other." | Mention only if a judge asks how |
| Guided demo advances on real events and shows measured times | "The guide moves when the server says something happened, not on a timer. That number is how long the staff side took to receive the report." | The "What just happened" line and the finish card |
| Staff dashboard medians appear only from three tickets | "Below three tickets a median is noise, so the card says not enough data instead of showing a number." | The median card |
| Needs-attention list is fixed rules, no AI | "Triage is rules a clerk can read: not acknowledged, high priority, accessibility, nothing for 72 hours." | The list |
| Weather is live and labelled "now" | "The demo calendar is frozen on a Friday. The weather is not, so it says now, with its time and source." | The Today strip |
| Council report | "The same records, as the page a councillor would actually read. Generating it leaves an audit entry." | Print or download |
| Phone reporting with the camera | "Take a photo, drop a pin, one sentence." | The wizard at phone width |
| Stall handling | "We measured our model provider stalling for a minute at a time. So the server checks it every twenty seconds. If it is not answering, your request goes straight to the rules and the label says so. You do not watch a spinner." | The Answered by bar |
| Reasoning turned down | "Picking a tool is not a reasoning task. We turned the model's hidden reasoning down: the median reply went from 2.8 seconds to 0.8, with the same tool picked in every test case." | Only if a judge asks about speed |

New demo path: Start live demo, Sign in both sides, then follow the strip. The private-window setup is no longer needed.

Do not say the 3D town view is new or that events appear on it; it is a camera tilt with extruded OpenStreetMap buildings and existed in v1. The greeting uses the real time of day while the event calendar uses the fixed demo date.
