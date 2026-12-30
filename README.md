# Psychrometric Studio

A web-hosted psychrometric chart, process-analysis, and thermal-comfort tool.
Draw an air-handling system, solve it, check it against ASHRAE 55 comfort, and
count a year of real weather against the result.

Everything is computed in the browser. No account, no upload, and nothing kept
after the tab closes.

**Open the tool: [psychrometric.peasestudio.com](https://psychrometric.peasestudio.com/)**

Part of [Pease Studio](https://peasestudio.com/): free, lightweight tools for
building performance.

![Psychrometric Studio. A five-stage cooling system is listed on the left, drawn on the psychrometric chart in the middle with the winter and summer comfort zones shaded, and its state points and duties are tabulated on the right.](docs/screenshots/overview.png)

> **For engineering analysis and education.** All results must be reviewed and
> independently verified by a qualified engineer before being used for design,
> procurement, or construction.

**Version 0.1.**

---

## What it does

### The chart

A live psychrometric chart in **IP or SI**, with every line family — saturation,
relative humidity, wet bulb, enthalpy, specific volume, dew point — drawn from
computed properties rather than from a background image, so it stays correct at
any site pressure. Scroll to zoom, drag to pan, hover anywhere for a full
readout of the air at that point. An optional SHR protractor is available for
reading process slopes off the chart directly.

Site pressure can be taken as standard, derived from elevation, or entered
outright. Loading a weather file sets it from the station's elevation.

### Systems

Build a chain of equipment and the tool solves it stage by stage, each one
taking the leaving state of the one before it. **Seventeen equipment types**:

| | |
|---|---|
| **Air** | entering air, mixing box, fan, room / zone |
| **Coils** | cooling, heating |
| **Humidification** | steam, adiabatic |
| **Energy recovery** | sensible wheel, enthalpy wheel, plate exchanger, run-around coil, wrap-around pre-cool and reheat |
| **Evaporative** | direct, indirect |
| **Dehumidification** | desiccant wheel |

Cooling coils report apparatus dew point, bypass factor, and sensible heat
ratio. Recovery devices and mixing boxes couple to other airstreams by
reference, so a wheel exchanges with the stream it actually serves. Duties are
accounted per stage and totalled, and the tool states plainly whether the energy
balance closes.

![The cooling coil selected. Its leaving conditions, capacity and sensible heat ratio are edited in the list on the left, and its process line is highlighted on the chart.](docs/screenshots/cooling-coil.png)

### Two operating cases

A system reads differently in summer and winter. A project holds **two operating
cases on the same air handler**, reached by the turned corner at the top-left of
the chart. Each carries its own equipment chain, its own chart view, and its own
weather filter; the site, the occupants, and the weather file are shared. Saving
a project saves both.

### Thermal comfort

ASHRAE Standard 55-2023, evaluated live: **PMV and PPD** with the standard's own
SET-based correction, or the **adaptive model** with an exponentially weighted
running mean of outdoor temperature. Comfort zones are drawn on the chart as
polygons — a winter zone and a summer zone together — and rebuilt whenever any
input changes.

### Weather

Import an **EPW** file, or paste a Climate.OneBuilding archive URL and the tool
fetches it. All 8,760 hours can be drawn as a scatter or as a density map, and
filtered by month and hour of day — occupied hours, cooling season, heating
season, or any set you choose.

**Hours-in-zone** counts how much of the year falls inside the comfort zone, and
where the rest of it sits: warmer, cooler, more humid, drier.

**Design days** are read from the `.ddy` in the same archive: heating 99.6%,
and the three ASHRAE cooling conditions — dry bulb, dehumidification, and
enthalpy. They plot on the chart and can be applied to an outdoor-air intake
directly.

### Teaching layer

The tool explains itself as you use it. A **component reference** follows what
is selected and explains what that equipment does and what to check about it.
**Thirty chart concepts** are defined once and reused as both tooltip and
reference entry, and every underlined term anywhere in the interface opens its
entry. **Live design checks** flag a system that will not work as drawn, and a
**guided walkthrough** builds a cooling coil selection in eight steps.

Both starter systems close their own loop: the air leaving the room is exactly
the air the mixing box declares is coming back. A test fails if either stops
doing so — an opening example that contradicts itself teaches the wrong thing on
first contact.

### Getting work out

Project files (JSON), share links that carry the whole project in the URL, CSV
of state points and duties, **PNG** and **SVG** of the chart, and a **PDF
report** — a page per operating case, each with the chart as vector, its state
points, its loads and its totals, under a footer that names the release, the
calculation basis, the site pressure and the unit system.

The report is a record of a design rather than a picture of one, so it never
carries the weather overlay: the overlay argues for a design in front of an
audience, and on a document that goes into a submittal it is decoration over the
lines somebody has to read.

Everything on that list is produced in the browser. Nothing is uploaded.

---

## What it is built on

### Calculations

| | |
|---|---|
| Moist-air properties | [PsychroLib](https://github.com/psychrometrics/psychrolib) 2.5.0, following the ASHRAE Handbook — Fundamentals. Cite as [Meyer & Thevenard 2019](https://doi.org/10.21105/joss.01137) and [the 2.5.0 release](https://doi.org/10.5281/zenodo.3748874) |
| Thermal comfort | [jsthermalcomfort](https://github.com/FedericoTartarini/jsthermalcomfort) 1.4.0, the JavaScript port of `pythermalcomfort` |
| Weather archives | [fflate](https://github.com/101arrowz/fflate) 0.8.3 |
| Interface | [React](https://react.dev) 19 |

All four are MIT. PsychroLib is **vendored rather than installed**, and CI
checks its SHA-256 against a recorded value, so the calculation basis stamped on
an export cannot drift from the code that produced it — see
[ADR 0001](docs/adr/0001-vendor-psychrolib.md).

Every process model is closed-form or a bounded iteration; nothing is
interpolated from a table, and nothing is fitted. Where results knowingly
diverge from the printed ASHRAE tables, the divergence is documented in
[docs/calculation-reference.md](docs/calculation-reference.md) — read §3 before
reporting a discrepancy as a bug.

### Standards

- **ASHRAE Handbook — Fundamentals** — moist-air property relations
- **ASHRAE Standard 55-2023** — thermal comfort, PMV/PPD and adaptive
- **EnergyPlus weather format (EPW)** and `SizingPeriod:DesignDay` from IDF

ASHRAE standards are copyrighted. This project implements published equations
and reproduces neither the tables nor the text of any standard.

### Shape of the thing

A single-page application with no backend for anything that calculates. The one
server-side route is `/api/weather`, which relays weather archives from
Climate.OneBuilding because that host sends no CORS header; it validates the
host against a single-entry allowlist before fetching anything.

The PDF report is drawn client-side by jsPDF, with svg2pdf.js carrying the
chart across as vector rather than as a picture of one. The split inside it is
the same discipline a rendering service would have needed: `io/report.ts`
computes and formats every number, `io/pdf.ts` only positions it. A layout that
re-derived duties from state points would drift from the chart on screen, and
the report would be the thing that was wrong.

Those three libraries are about 155 kB gzipped, so they load on the first click
rather than on every visit. That is the one feature that needs the network after
first load; everything else keeps working offline.

The project file format is defined by
[a JSON Schema](shared/schema/project.schema.json), which is authoritative, and
carries a migration path: files written by older versions open and are upgraded.
It stores what the user **declared**, never what the solver worked out — so
reopening a project at a different site pressure re-solves rather than carrying
yesterday's answers forward under today's assumptions.

The test suite covers the engine, including a reference gate against published
ASHRAE values.

---

## Layout

```
web/       Vite + TypeScript front end — owns every interactive calculation
  src/psych/     unit-aware state engine over PsychroLib
  src/chart/     scales, line families, SVG renderer, process overlay
  src/processes/ process models, chain solver, duty accounting
  src/comfort/   ASHRAE 55 PMV/PPD, comfort polygon, adaptive model
  src/weather/   EPW and DDY parsing, density binning, hours-in-zone
  src/education/ equipment and concept content, live design checks, walkthrough
  src/icons/     equipment SVGs and the build-time generator
  src/io/        project files, share links, CSV, SVG/PNG export, PDF report
  src/config/    branding and legal text (single source of truth)
  src/types/     project file types, mirroring the JSON Schema
  worker/        the Cloudflare Worker entry point and weather relay
  vendor/        vendored PsychroLib + provenance
  tests/         engine validation, including the ASHRAE reference gate
shared/schema/   project.schema.json — authoritative project file format
docs/            calculation reference and architecture decisions
scripts/         vendoring and verification
```

New to the codebase? Read [CLAUDE.md](CLAUDE.md) — it is the orientation.
[BACKLOG.md](BACKLOG.md) is what is open.

## Getting started

You need Node 22. The application lives in `web/`.

```bash
cd web && npm install
```

Start the dev server, on <http://localhost:5183>:

```bash
cd web && npm run dev
```

Run the validation gate:

```bash
cd web && npm test
```

Type check and lint:

```bash
cd web && npm run typecheck && npm run lint
```

Verify the vendored calculation basis has not drifted:

```bash
cd web && npm run verify:vendor
```

Serve the production shape locally — the built site and the weather relay
together, in the real Workers runtime:

```bash
cd web && npm run preview:worker
```

## Deploying

Cloudflare Workers, via Workers Builds: root directory `web`, build
`npm run build`, deploy `npx wrangler deploy`. `wrangler.jsonc` declares the
static assets and the Worker entry point.

Run `npm run preview:worker` before deploying. A green build is not evidence
that the deployed shape works — twice it has not been, and that command is what
closes the gap.

There is nothing to configure for the report — it runs in the browser like
every other export. Full instructions and the content security policy are in
[docs/deploying.md](docs/deploying.md).

## Contributing

Bug reports, corrections to the engineering, and pull requests are welcome.

- **Report a problem or suggest something** by opening an
  [issue](https://github.com/patpease/psychrometric-studio/issues). For a number
  that looks wrong, include the inputs, the unit system, the site pressure and
  the value you expected with its source. A share link or a saved project file
  carries all the inputs at once.
- **Before a large change**, open an issue first so the approach can be agreed.
- **To send a change**, fork the repository, branch from `main`, and open a pull
  request that says what changed and why. Run the checks CI runs first:

  ```bash
  cd web && npm run lint && npm run typecheck && npm test && npm run build
  ```

- **For anything visible**, look at it in the browser in both themes, in IP and
  SI, and at phone width. A green suite does not prove the page works.
- **Commit the generated files.** `npm run build` rewrites the icon module and
  the third-party notices, and CI fails if they are out of date.

Contributions are accepted under the project's [MIT licence](LICENSE).

### Design notes worth reading first

- **[docs/calculation-reference.md](docs/calculation-reference.md)** — what is
  computed, and where it knowingly diverges from the printed ASHRAE tables.
- **[ADR 0001](docs/adr/0001-vendor-psychrolib.md)** — why PsychroLib is
  vendored rather than installed from npm.
- **[ADR 0002](docs/adr/0002-dual-instance-unit-systems.md)** — why there are
  two PsychroLib instances and why nothing may call `SetUnitSystem`.
- **[docs/weather-data.md](docs/weather-data.md)** — where weather files come
  from, how to cite them, and why there is no direct-download button.
- **[ADR 0003](docs/adr/0003-umd-interop.md)** — why a green test suite is not
  evidence that the browser works, and what was done about it.
- **[ADR 0004](docs/adr/0004-export-styling.md)** — why exports inline computed
  styles, and the two ways of getting that wrong that produce a valid file.

Six rules that the tests enforce and that are easy to break by accident:

1. **Never import `vendor/psychrolib.js` directly.** Go through
   `src/psych/psychrolib.ts` and `lib(units)`.
2. **Store canonical, convert at the edge.** Humidity ratio lives in lb/lb or
   kg/kg; enthalpy in Btu/lb or **J/kg**. Display conversion belongs in
   `units.ts` and nowhere else.
3. **Do not assert precision finer than `CONVERGENCE_TOLERANCE`.** Wet-bulb
   values are iterative and good to ±0.001 °C. Tighter assertions fail for
   reasons that have nothing to do with your change.
4. **Enthalpy is not comparable across unit systems.** The IP and SI datums
   differ (0 °F vs 0 °C). Only enthalpy *differences* convert. See
   [calculation-reference §5](docs/calculation-reference.md).
5. **The report lays out; it does not calculate.** Every number in a report is
   computed and formatted in `io/report.ts`; `io/pdf.ts` only positions it.
6. **A design check must stay silent on a good design.** Rules in
   `src/education/checks.ts` are tested against the systems the tool opens with,
   in *both* unit systems. A rule that fires there has taught the user to ignore
   every rule. Thresholds are declared in kelvin and converted; never compare a
   Fahrenheit delta against a Celsius limit.

### Editing the content

Equipment entries live in `src/education/equipment.ts`, chart concepts in
`concepts.ts`, and the walkthrough in `walkthrough.ts` — all plain TypeScript,
no application code involved. A concept's `summary` is its tooltip *and* the
first line of its panel entry, so there is one definition of each term rather
than two that can drift.

The systems a new project opens with are in `src/ui/starters.ts`, and
`tests/starter.test.ts` checks that both still close their loop.

### Adding an icon

Drop the SVG into `src/icons/svg/` and run `npm run build:icons`. It must be a
`0 0 48 48` canvas; the generator enforces that and replaces the `#0B2B28`
outline with `currentColor` so it works in both themes. Map it to a stage type
in `src/icons/map.ts`. A mapped name with no artwork renders as a dashed
placeholder and must be listed in `PENDING_ICONS`, which is how the tests tell
a deliberate gap from a typo.

## Weather data

Weather files come from [Climate.OneBuilding.org](https://climate.onebuilding.org/).
Cite the TMYx data set as:

> Lawrie, Linda K, Drury B Crawley. 2026. *Development of Global Typical
> Meteorological Years (TMYx)*.

## Licensing

Psychrometric Studio is **MIT** — see [LICENSE](LICENSE).

The libraries that ship in the bundle are all MIT. Their copyright and
permission notices are collected into
[THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md) and served by the application
at `/third-party-notices.txt`, because a minified bundle strips comments and the
deployed page is the distribution most people will ever see. The file is
**generated** — run `npm run build:notices` after changing a runtime dependency
rather than editing it.

Branding is **Pease Studio**, confined to `web/src/config/branding.ts` and the
image assets under `web/public/brand/`. Swapping or genericising the identity is
a change to that one file and those files.
