# ToC Production Game

A 2026 remake of the *Production Simulation Game* (`psg 1.exe`, Argenta Ltd, 2003) as a static web page. The simulation rules, data and scoring are unchanged; the interface and the coach are new. The look follows a red / black / white control-room mock-up (`1.png`): white operation tiles on black, a small red chip for the machine sitting on an operation, grey empty slots, red dashed outline when a machine is starved, and a thin red progress bar along the top of a tile while it sets up or processes. Dark and light modes are both supported; the Queen's University Belfast AMIC logo sits in the header.

## Run it

Open `index.html` in a browser (double-click it). No server or build step is needed. Fonts load from Google Fonts when online and fall back to system fonts offline.

- **Space** starts / pauses, **1–6** sets the pace (sim-minutes per real second: 1, 2, 5, 10, ~30, ~60).
- Click a **machine** on the left, an **operation tile** or an **op code** under a group header to assign work. Group headers collapse on click. "Assign now" starts the chosen operation (asks before overriding a busy machine, exactly as the original did); "Add to queue" lines it up afterwards.
- Click a **raw material** at the bottom to buy.
- Products at the top ship automatically while demand remains.
- The **Coach** panel on the right lists tips under *Top Tips* when play is going badly (High / Med / Good pills) and keeps an event log. It does not name the constraint until the player has found it: the card reads "Constraint not yet identified" until one group has been the busiest by a clear margin for a full day, or until the first Weekly Report. Until then tips talk about symptoms, not "the constraint". Settings has a spoiler switch to name it from the start. Tips never change the simulation. The Weekly Report ends with a debrief.
- **Settings** changes cash, length, expenses, prices, demands and material costs, and can import / export the original `.dat` format.

## Files

| File | Role |
|---|---|
| `index.html` | page shell and dialogs |
| `theme.css` | colour tokens (dark and light), layout, plant diagram and dialog styles |
| `data.js` | scenario numbers from `config_a.dat`, plant structure and routing transcribed from the exe |
| `engine.js` | deterministic simulation, no DOM |
| `coach.js` | read-only tip rules and weekly debrief |
| `ui.js` | rendering, dialogs, timer, theme |
| `test/engine.test.js` | headless tests: `node test/engine.test.js` |

Only the A plant is enabled. The V plant data is transcribed in `data.js` (`enabled: false`) for a later build.

## Mechanics (verified against the original exe on 4 Nov 2026)

- 1 tick = 1 minute; a day is 480 minutes (clock 00:00–08:00), a week 5 days. Days 1–4 end with a pause; day 5 deducts weekly expenses and shows the Weekly Report. After the last week the game stops.
- Machine states: idle, setting up, waiting for material, processing. Transitions chain within a tick, so a 120-minute set-up plus 3 × 4-minute units finishes at exactly minute 132. A machine remembers the operation it was last set up for.
- An operation with two inputs (B2, D5) is an assembly and consumes one unit of each.
- Shipping happens every minute while demand remains; unmet demand carries into the next week (`required = demand + unmet`).
- **Material cost** of a unit is the sum of the root raw material costs in its bill of materials (T3 = Alloy 2 + Alloy 3 + Alloy 1 = £95). Weekly "Material Costs" = shipped units × that cost, so Throughput = Sales − material of goods sold. Inventory values every buffer the same way.
- ROI = cumulative profit ÷ ((20,000 + opening inventory) + (20,000 + inventory)) ÷ 2 × 100.
- Utilisation is cumulative: available minutes = weeks elapsed × 2,400 × machines; waiting counts as idle.

The golden test (`T9`) reproduces the exe's Weekly Report figures for a scripted week: sales £480, material £190, inventory £3,050, ROI −46.60 %, and all utilisation percentages, then week 2 at −94.46 %.

## Developer hooks

Append to the URL: `#play` opens the game directly; `#demo=300` also loads a sample set-up and runs 300 minutes; `#demo=300,assign` / `,buy` / `,settings` open a dialog; `,light` forces light mode. `?theme=light` or `dark` overrides the saved theme.
