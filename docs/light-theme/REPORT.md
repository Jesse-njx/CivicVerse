# CivicVerse light theme: "Town hall in daylight"

Front-end only. No API, data, login or demo-flow changes.

## Token table (`apps/web/src/index.css`, `@theme`)

| Token | Value | Use |
| --- | --- | --- |
| `cream` | `#FAF6EE` | Page base (warm paper) |
| `paper` | `#FFFFFF` | Panels, cards, popovers |
| `sand` | `#F3ECDD` | Hover, neutral chips, bar tracks |
| `line` | `#E7DFCE` | Warm borders and dividers |
| `slate` | `#1E2B22` | Ink (13.7:1 on paper) |
| `ink-muted` | `#5A6B5E` | Secondary text (5.3:1 on paper, 4.8:1 on sand) |
| `forest` / `-600` / `-50` | `#1F5C3D` / `#17482F` / `#E8F1EA` | Primary buttons, active states, links (white on forest 7.9:1) |
| `gold` / `-700` / `-50` | `#E8A33D` / `#7A4E0C` / `#FBF0DA` | Sun accent, live ring, guide bar; `-700` is the only amber used for text (6.4:1) |
| `lake` / `-700` / `-50` | `#3D6A94` / `#2B5174` / `#E7EEF5` | Info notices, library pins |
| `alert` / `-50` | `#A8341C` / `#FBE9E4` | Errors, denied actions (5.6:1) |
| `sage`, `clay` | `#8FAE94`, `#C06A45` | Spare chart tints |
| Shadows | `rgb(94 70 28 / …)` | Warm brown shadows only, no grey-blue |

Status colours (one set for pills, queue rules, map pins, bars):

| Status | Dot / pin / bar | Pill background | Pill text | Contrast |
| --- | --- | --- | --- | --- |
| Submitted | `#B97A1E` | `#FBF0DA` | `#7A4E0C` | 6.4:1 |
| Acknowledged (slate-blue) | `#4A6FA5` | `#E8EEF7` | `#2F4F7F` | 7.1:1 |
| Assigned (violet-grey) | `#7A6C9E` | `#EEEBF5` | `#51457A` | 7.2:1 |
| In progress (teal-green) | `#1E8A7A` | `#DFF2EE` | `#0F5F53` | 6.5:1 |
| Resolved | `#2E8B4E` | `#E2F2E6` | `#1F5C3D` | 6.8:1 |
| Closed | `#7D857F` | `#EEEDE8` | `#4F5852` | 6.3:1 |

The prompt's Submitted pair (`#B97A1E` text on `#FBF0DA`) is only 3.2:1, so `#B97A1E` is the dot/pin/rule colour and the pill text is the darker `#7A4E0C`.

## Approach

- The app already routed nearly every colour through Tailwind 4 `@theme` tokens, so the theme is the token block in `index.css` plus a mechanical remap of the dark-only utilities (`bg-night*`, `text-cyan`, `text-white/NN`) to the semantic tokens (`bg-cream/paper/sand`, `text-forest`, `text-slate/ink-muted`).
- Staff console: the `dark-ui` scope is gone; queue, KPI cards, charts, audit and content tabs are white cards on paper.
- Maps: every map uses the existing offline light style (`localStyle(..., dark = false)`). It is built from the bundled town GeoJSON, so it has no online dependency and no dark fallback is needed. Ticket pins are saturated status colours with a white halo; the selected pin gets an ink outline.
- Live SSE arrivals: a new queue row slides in with a slight scale, an amber box-shadow ring pulses twice, and an amber `NEW` tag fades after 4 s. KPI chips still count up, with an amber ring.
- Live-demo guide bar: amber-on-paper (`gold-50` with a gold border), green progress fill, amber current step.
- Type: `h1` now uses Fraunces (it was only used on the home greeting before). Focus ring: 2px forest, offset 2px.
- Reduced motion (OS setting or in-app toggle) still collapses every animation; the `NEW` tag then shows statically until it expires.
- One small logic fix was needed for the tag to expire in development: `useLiveMarks` never cleared its marks under React StrictMode.

## Kept dark

- Nothing in the rendered UI. The `night`/`cyan` tokens and the dark branch of `localStyle()` remain in the code, unused, as the map fallback the prompt asked to keep.
- The phone bezel in the live demo is dark green-grey (`#2B3A30`) because it depicts a device frame; the screen inside is light.
- Photo credit captions keep white text on a translucent black strip so they stay readable over photographs.

## Checks

- `pnpm typecheck`, `pnpm lint`, `pnpm test` (12 tests), `pnpm e2e` (3 Playwright flows: guided live demo, staff dashboard and council report, resident-to-staff ticket loop) all pass.
- Live arrival verified with two browser contexts: resident submits, the staff queue row gets `row-live` (`cvslidein, cvamberring`) and the `NEW` tag. See `05-console-live-arrival.png`.

## Known, not part of this change

- `/services` logs a React warning about a nested `<a>` (a source link inside a card link). It predates the theme work.
