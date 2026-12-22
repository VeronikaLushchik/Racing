# Race Telemetry: Project Guide for Interviews

[Українська версія](project-guide.uk.md)

This guide explains the whole project and **why each choice was made**, on both sides of it:
- **racing**: what each concept means (grip, balance, slip, trail braking, degradation, undercut…),
  why it matters for lap time, and how the app measures it;
- **development**: why each technology, pattern and number was chosen, and what was considered
  instead.

Section 2 is a racing primer for readers who do not race. Sections 3–5 are the software. Sections
6–12 go through every model with its formulas and constants. Sections 13–16 are trade-offs,
testing, limits and short answers to likely interview questions.

File paths point to the code, so every number here can be checked. Constants are quoted as they
are in the code at the time of writing.

---

## Contents

1. [Pitch](#1-pitch)
2. [Racing basics](#2-racing-basics)
3. [Architecture](#3-architecture)
4. [Technology choices](#4-technology-choices)
5. [How the relay and the UI work inside](#5-how-the-relay-and-the-ui-work-inside)
6. [Data sources](#6-data-sources)
7. [From frames to laps](#7-from-frames-to-laps)
8. [Lap comparison and driving analysis](#8-lap-comparison-and-driving-analysis)
9. [Strategy](#9-strategy)
10. [Vehicle dynamics and the setup advisor](#10-vehicle-dynamics-and-the-setup-advisor)
11. [Session report and PDF](#11-session-report-and-pdf)
12. [Car profiles](#12-car-profiles)
13. [Engineering decisions and trade-offs](#13-engineering-decisions-and-trade-offs)
14. [Testing and how the work was done](#14-testing-and-how-the-work-was-done)
15. [Known limits](#15-known-limits)
16. [Quick answers](#16-quick-answers)

---

## 1. Pitch

**30 seconds.** A real-time telemetry dashboard for sim racing. A Node relay receives
Gran Turismo 7 packets from a PS5 over UDP, decrypts them (Salsa20), normalises them and streams
them over WebSocket to a React app at 60 Hz. On top of the raw channels it runs a race engineer's
toolbox: lap comparison with a ghost lap, a Kalman filter for tyre degradation, a Monte Carlo pit
stop simulation, a vehicle model (bicycle model, understeer gradient, Magic Formula tyre fit) that
gives setup advice, and a PDF debrief after the session. It also replays real Formula 1 races from
the OpenF1 API, imports recorded files, and has a physics-based demo race.

**What makes it interesting technically**
- Binary protocol work: a reverse-engineered packet layout, a stream cipher, and offsets that were
  checked against data.
- Signal processing on noisy 60 Hz data: derived G-forces, distance integration, resampling onto
  a distance grid, robust statistics.
- Real estimation models instead of averages: a Kalman filter with an RTS smoother, Monte Carlo
  with common random numbers, least squares with an analytic solution.
- Performance: a ring buffer and canvas/ECharts so a 64× replay does not stall the page.

---

## 2. Racing basics

Everything the app measures comes from a few ideas of vehicle dynamics and race craft. This
section explains each one in plain words, says why it matters for lap time, and names the part of
the app that uses it. If an interviewer is not a racing person, this is the section to use.

### 2.1 Grip and the friction circle

A tyre can give only a limited total force. It can spend that force on braking, on accelerating
or on turning, but the **sum** (as a vector) cannot exceed the limit:

$$\sqrt{a_x^2 + a_y^2} \le \mu g$$

Drawn on a plot of longitudinal against lateral G, the limit is a circle (in reality closer to an
ellipse), the **friction circle**. A fast driver stays on the edge of that circle all the time:
braking hard in a straight line, then trading braking for turning as the car enters the corner,
then trading turning for acceleration on the way out.

- **Why it matters**: lap time is mostly how much of the circle the driver uses. Points inside the
  circle are grip left unused.
- **In the app**: the G-G diagram on the Driver page plots exactly this. The demo physics uses the
  circle to build its speed profile. The session report uses mean lateral G in corners as "grip
  used".

### 2.2 Downforce and aero

Wings and the floor push the car down in proportion to $v^2$. More load on the tyres means more
grip, so a GT3 car can corner much faster at 250 km/h than its grip at 80 km/h would suggest.
Drag also grows with $v^2$, which limits top speed.

- **Why it matters**: the balance between front and rear downforce changes how the car behaves in
  fast corners, while springs and anti-roll bars change it at every speed. This is how the setup
  advisor tells **mechanical** balance from **aero** balance (section 10.1).
- **In the app**: `AERO_GRIP` in the demo, the aero platform (ride height drop at 200 km/h) in the
  dynamics model, the slow/fast split of the understeer gradient.

### 2.3 Understeer and oversteer (balance)

- **Understeer**: the front tyres reach their limit first. The car turns less than the driver
  asks, so the driver adds more steering, and the car "pushes" wide.
- **Oversteer**: the rear tyres reach their limit first. The car turns more than asked, the rear
  steps out, and the driver has to counter-steer.
- **Neutral**: both axles reach the limit together. This is the fastest but hardest to drive.

Balance is different in each **phase** of a corner:
- **entry** (braking and turning in): weight moves to the front, the rear is light, so the car
  tends to oversteer;
- **mid-corner** (steady, coasting or light throttle): the car's natural balance;
- **exit** (accelerating): weight moves to the rear; a rear-wheel-drive car may oversteer from
  wheelspin, or understeer because the front is light.

- **Why it matters**: each phase has its own setup fixes. An entry problem is fixed with brake
  balance and the braking differential; an exit problem with the power differential and traction.
  Mixing them up makes the car worse.
- **In the app**: the balance ratio per phase and the understeer gradient (section 10.1).

### 2.4 Slip angle and slip ratio

A rubber tyre does not roll exactly where it points. To produce a side force it has to run at a
small angle to its direction of travel, the **slip angle** α. Side force grows with α up to a
peak (about 6–10° for a racing slick) and then falls: past the peak the tyre slides.

In the same way, to brake or accelerate the tyre has to turn a little slower or faster than the
road, the **slip ratio** $(v_{wheel} - v)/v$. Longitudinal grip peaks at about 5–10 % slip. Much
beyond that is **locking** (braking) or **wheelspin** (accelerating).

- **Why it matters**: a tyre past its peak gives less grip and overheats. Locking flat-spots a tyre;
  wheelspin wastes the exit.
- **In the app**: `LOCK_SLIP = 15 %` for locking and `SPIN_SLIP = 10 %` for wheelspin, the Magic Formula fit of slip angle
  against friction, the rear slip angle for the "rear steps out" finding.

### 2.5 Body slip angle (β)

The angle between where the car points and where it travels. Small and steady in a well-driven
corner; growing quickly when the rear lets go.

- **In the app**: derived from GT7's orientation quaternion and velocity (section 6.1).

### 2.6 Weight transfer

Braking moves load to the front axle, accelerating to the rear, cornering to the outside wheels.
The total load is the same; only its distribution changes. Because tyre grip grows less than
linearly with load, the axle that takes more of the transfer loses grip overall.

- **Why it matters**: setup tools (springs, anti-roll bars, dampers) decide which axle takes more of
  the lateral transfer. Stiffer front = more transfer at the front = more understeer. That is why
  the advisor suggests a softer front anti-roll bar for understeer.
- **In the app**: roll and pitch per G from suspension heights, LLTD (lateral load transfer
  distribution) from tyre loads.

### 2.7 Racing line, apex, braking point

- **Racing line**: the path that lets the car carry the most speed through a sequence of corners.
  Usually outside → inside (apex) → outside, which makes the radius as large as possible.
- **Apex**: the point closest to the inside of the corner. In speed data it is (close to) the
  **lowest speed** of the corner. This is why the app finds corners as speed minima: it works
  without track maps or corner lists for any source.
- **Braking point**: where the driver starts braking. Later braking gains time only if the car
  still makes the apex speed.
- **Exit speed**: speed at the end of the corner. It matters most before a long straight, because
  the gain is carried along the whole straight.

- **In the app**: the ghost lap compares brake point, apex speed, throttle point and exit speed
  corner by corner (section 8.1). The racing line page shows each lap's lateral position on the
  road (section 8.4).

### 2.8 Trail braking

Keeping some brake pressure after turning in and easing it off towards the apex. The front tyres
stay loaded (weight transfer), so the front grips better and the car rotates. The braking zone
also gets shorter, because braking continues into the corner.

- **Too little**: braking finishes in a straight line, then the car coasts to the apex. Time lost.
- **Too much or too late**: the front is overloaded, the car cannot rotate, or the light rear snaps.
- **Abrupt release**: the load jumps from front to rear, and the car becomes unsettled.

- **In the app**: section 8.2.

### 2.9 Coasting and pedal overlap

**Coasting** is time with neither pedal pressed. On a race car it is nearly always time lost: the
car is neither slowing for the corner nor accelerating. **Overlap** is both pedals at once; outside
some specific techniques it wastes energy and heats the brakes. The report flags coasting over 6 %
and overlap over 2 % of the lap. Overlap counts only in runs of 0.5 s or more: OpenF1's 4 Hz on/off
brake, resampled onto 2 m, shows both pedals for one sample gap at every braking zone.

### 2.10 Tyres: temperature window, pressure, wear, compounds

- **Temperature window**: rubber grips best in a range (GT3 slicks about 80–105 °C). Cold tyres are
  hard and slide; overheated tyres go greasy and wear quickly.
- **Pressure**: set cold, it rises as the tyre heats. Too high shrinks the contact patch (less grip);
  too low lets the tyre flex and overheat. Teams target a **hot** pressure (GT3 ~26.5–28 psi).
- **Wear**: the tread thins and grip falls. Near the end of its life a tyre can fall off a
  **cliff**: grip drops quickly instead of gradually.
- **Compounds**: soft = more grip, faster wear; hard = less grip, longer life. Choosing between them
  is a trade between pace and the number of stops.
- **Warm-up**: new tyres from the pits are cold, so the out-lap is slower.

- **In the app**: tyre trends and laps left in the window (section 9.2), compound choice (9.5),
  pressure advice (10.2), the warm-up loss in every strategy model.

### 2.11 Tyre degradation and fuel effect

Over a stint two things change the lap time in opposite directions:
- **fuel burns off**: the car gets lighter and faster (about 0.03 s per litre for a GT3);
- **tyres degrade**: the car gets slower by some tenths per lap.

To measure degradation, the fuel effect is taken out first. Otherwise a car that loses 0.05 s/lap
to tyres and gains 0.08 s/lap from fuel would look like it is improving.

- **In the app**: fuel correction (9.1) and the Kalman filter (9.2).

### 2.12 Pit stop, pit loss, undercut and overcut

- **Pit loss**: time lost by driving through the pit lane and stopping, compared with staying on
  track. For GT3 about 22 s.
- **Undercut**: stopping before the rival. On fresh tyres you lap faster than the rival on worn ones;
  if you gain more than the gap before they stop, you come out ahead.
- **Overcut**: staying out longer, when your tyres are still good or the out-lap on new tyres is slow
  (cold tyres, traffic).
- **Clear air**: rejoining with space around you. Following a car closely costs downforce (dirty
  air) and time.
- **Safety car / VSC**: the field is slowed. A stop under a safety car costs about half the usual
  loss, because everyone is slow. This is why teams react to safety cars instantly.

- **In the app**: rejoin prediction, undercut gain and probability (9.3), the Monte Carlo (9.4).

### 2.13 Driver aids: ABS, TC, stability control

- **ABS** releases the brake on a wheel that is about to lock.
- **TC** (traction control) cuts power when the driven wheels spin.
- **Stability control** (ASM in GT7) brakes single wheels to stop a slide.

They make the car easier but slower when they work often: the stop gets longer, the exit weaker.
Frequent intervention also **hides** the problem they catch, so the advisor reports the aid
instead of a lock-up and suggests fixing the car so the aid works less.

### 2.14 Gears and revs

A car accelerates best near the rpm of peak **power**, not peak torque. Shifting too early drops
the engine below that band; hitting the **rev limiter** wastes time with no power. On the exit of a
slow corner, a gear too high leaves the engine **lugging** at low rpm. Gearing too short means the
car hits the limiter in top gear before the end of the longest straight.

- **In the app**: section 8.3. GT7 sends the shift-light rpm and the limiter, so the app knows the
  intended shift point.

### 2.15 Consistency, ideal lap and the 107 % rule

- **Consistency**: a driver who laps within a tenth every lap is easier to strategise for and
  usually closer to their potential. The app measures lap time spread, brake point spread and apex
  speed spread.
- **Ideal lap**: what the best lap would be if each corner were driven as well as the best time
  through it in the session. The gap between the best and the ideal lap shows how much is left.
- **107 % rule**: in F1 a car must qualify within 107 % of pole. The app uses the same ratio to
  separate race pace from laps spoiled by traffic, mistakes or pit stops.

### 2.16 Setup parameters the advisor talks about

| Setting | What it does | Typical use |
|---|---|---|
| Anti-roll bar (front/rear) | Stiffens the axle in roll; that axle takes more lateral load transfer | Softer front or stiffer rear against understeer |
| Springs | Body control in roll and pitch, aero platform | Stiffer for aero cars; softer for bumpy tracks |
| Ride height | Lower = more downforce from the floor, but may bottom out | Raise if the floor touches |
| Dampers (bump/rebound) | How fast load moves between wheels | Firmer front bump for a sharper turn-in |
| Brake balance | Share of braking on the front axle | Forward against rear snaps on entry; rearward against entry understeer and front locking |
| Differential (LSD) | Locks the driven wheels together under power or braking | Less power lock against exit understeer; more braking lock for entry stability |
| Wing angle | Downforce against drag | More rear wing against high-speed oversteer |
| Camber, toe | Tyre contact in corners, straight-line stability | Not advised: GT7 gives no tyre-zone temperatures |
| Tyre pressure | Contact patch and tyre temperature | Bring the hot pressure into the window |
| TC level | How much the traction control cuts | Lower when the car has found traction |

---

## 3. Architecture

```mermaid
flowchart LR
  PS5[PS5 / GT7] -- UDP 33740, Salsa20 --> R
  R -- heartbeat UDP 33739 --> PS5
  F1[OpenF1 REST] -- cached JSON --> R
  Files[CSV / RTLG / packets.bin] -- POST /api/imports --> R
  R[Node relay<br/>sources → normaliser → lap tracker] -- WebSocket JSON, 60 Hz --> UI
  R -- ndjson.gz --> Disk[(data/sessions)]
  UI[React UI<br/>ring buffer → lap records → models] -- POST HTML --> PDF[Puppeteer PDF]
```

**Packages** (npm workspaces):

| Package | Role |
|---|---|
| `packages/shared` | Protocol types (`TTelemetryFrame`, `TLapSummary`, `TServerMessage`) and constants. Both sides compile against it, so a protocol change fails the build. |
| `packages/relay` | Node 20. Sources (GT7, OpenF1, demo, replay, file import), lap tracker, recorder, HTTP + WebSocket server, PDF renderer. |
| `packages/ui` | React + Vite. Telemetry store, lap recorder, all analysis models (`engines/racingMath`), pages. |

**Why a relay at all?** A browser cannot open a UDP socket, and GT7 only talks UDP. The relay
also hides the differences between sources: every source produces the same normalised
`TTelemetryFrame`, so the UI never knows whether the data came from a PS5, OpenF1 or a file.

**Key numbers**

| Constant | Value | Where | Why |
|---|---|---|---|
| `RELAY_FRAME_HZ` | 60 | shared/protocolConstants.ts | GT7 sends 60 packets/s; the UI renders at screen rate. |
| `RELAY_DEFAULT_PORT` | 8787 | shared | HTTP + WS on one port. |
| `FRAME_BATCH_MS` | 16 | relay/server/relayServer.ts | Frames are sent in batches of about one screen refresh. At 64× replay that is ~64 frames per message instead of 3,840 messages a second. |
| `MAX_CLIENT_BUFFER` | 8 MB | relayServer.ts | Back-pressure: if a browser falls this far behind, frames to it are dropped instead of the relay running out of memory. It used to be 256 KB, and at 16× it dropped frames silently. This was the root cause of "impossible" numbers in the first PDF review. |
| `BUFFER_SECONDS × BUFFER_HZ` | 120 s × 60 Hz | ui/modules/telemetry/telemetryStore.ts | Ring buffer for the live traces: fixed memory, O(1) push. |
| `META_NOTIFY_MS` | 200 | telemetryStore.ts | React subscribers to session metadata are notified at most 5 times a second. |
| `MAX_LAP_RECORDS` | 80 | telemetryStore.ts | Laps kept in memory. |
| `LAP_GRID_STEP_M` | 2 m | ui/modules/telemetry/lapRecorder.ts | Every lap is resampled onto a 2 m grid, so laps are compared point by point. 2 m at 300 km/h is 24 ms, finer than the 60 Hz sampling (1.4 m at 300 km/h ≈ 1 sample). |
| `MAX_FRAME_GAP_MS` | 1500 | lapRecorder.ts | A lap with a hole over 1.5 s in its frames is not recorded. Interpolating across the hole invents data. |
| `MAX_SESSIONS` | 10 | lapArchive.ts | Sessions kept in IndexedDB, so laps survive a page reload. |
| `REPLAY_MAX_RATE` | 64 | relay/sources/replay | A 20-lap race replays in about half a minute. |
| `MAX_UPLOAD_BYTES` | 512 MB | relay/server/multipartBody.ts | Upload limit. |

---

## 4. Technology choices

Every library in the project, why it is there, and what was considered instead. The project rule is
**no new dependency without the owner's approval**: each one is attack surface, bundle size and
upgrade work. That is why several small things (Salsa20, the multipart parser, the Kalman filter,
the normal CDF, the RNG) are written by hand.

### 4.1 Language and build

| Choice | Why | Considered instead |
|---|---|---|
| **TypeScript everywhere** (relay, UI, shared types) | One protocol type is checked on both ends; a renamed field breaks the build instead of the dashboard. Strict mode catches `null` channels (a source may not send a channel). | Plain JS (no protocol safety). |
| **TypeScript 4.9.5, pinned** | Matches the owner's reference project and its tooling; 5.x was proposed and rejected to stay consistent with it. Nothing in the project needs 5.x features. | TS 5.x. |
| **npm workspaces**: `shared`, `relay`, `ui` | One repo, one install, and `shared` is built first so both sides import the same types. No extra tool to learn. | Separate repos (types drift); Nx/Turborepo (too much for three packages). |
| **Vite 5** for the UI | Instant dev server with native ES modules, fast HMR, simple config. A small custom plugin imports the XML translations. | Create React App (unmaintained), Webpack (slow, heavy config). |
| **Node 20+** for the relay | Native `node:test`, stable `fetch` for OpenF1, `zlib` streams, `dgram` for UDP. | Deno/Bun (less common, Puppeteer support). |
| **Prettier 3 with tabs**, no `@format` pragma | The owner's code style. Formatting is not argued about in review. | ESLint formatting rules. |

### 4.2 Relay

| Choice | Why | Considered instead |
|---|---|---|
| **`ws`** for WebSocket | The standard, fast, tiny Node WebSocket library with back-pressure info (`bufferedAmount`). | Socket.IO: adds its own protocol, fallbacks and reconnection we do not need, and a bigger client. |
| **Plain `http`** server, no framework | Only a handful of endpoints (`/api/imports`, `/api/report/pdf`, status). A framework would add more code than it saves. | Express/Fastify. |
| **Own multipart parser** (`multipartBody.ts`, ~50 lines) | Uploads are a few files; one function covers it with a 512 MB limit. | multer/busboy (dependencies). |
| **Own Salsa20** | 80 lines, tested against pycryptodome output, no native build. The key is public, so this is obfuscation, not security. | libsodium bindings. |
| **NDJSON + gzip** for recordings | One JSON message per line can be streamed, appended and replayed line by line; gzip shrinks it ~10×. The format is the same messages the browser receives, so replay is trivial. | SQLite (dependency), a custom binary format (harder to debug). |
| **Puppeteer 24.x** for the PDF | The owner asked for it, as in their reference project. Chrome prints the same HTML the app shows, so the report and the PDF never diverge. 25.x needs Node ≥ 22.12, so 24 is pinned. | jsPDF/pdfmake (re-implementing the layout), the browser print dialog (the owner wanted a direct download). |

### 4.3 UI

| Choice | Why | Considered instead |
|---|---|---|
| **React 18** | Familiar, `useSyncExternalStore` for an external store, concurrent-safe. | Svelte/Solid (team familiarity). |
| **External telemetry store + `useSyncExternalStore`** (not Redux, not React state) | 60 frames a second must not go through React. Frames go into a typed-array ring buffer; components subscribe to **throttled** views (timing numbers at 10 Hz, charts and the G-G diagram at 15 Hz; each polls the store and redraws only when its frame version changed). React only re-renders what changed, at the rate a person can read. | Redux (every frame an action, far too slow), Context with state (re-renders the tree 60×/s). |
| **react-query v3** for HTTP | Caching, loading and error states for the relay's REST calls (imports list, upload, PDF as a mutation). v3 matches the owner's reference project. | Hand-written `useEffect` fetches. |
| **react-router v5** | Matches the reference project. Routes are generated from one `pagesConfig`. | v6 (different API from the reference). |
| **ECharts 5** for trace charts | Handles tens of thousands of points with canvas rendering, has zoom, linked tooltips, mark lines; one library for all charts. Approved by the owner. | Recharts (SVG, slows down past a few thousand points), Chart.js (weaker zoom and linking), a hand-written canvas (it was the first version and became too much code). |
| **Canvas for the G-G diagram** | Thousands of dots redrawn live with fading; a chart library adds nothing here. | ECharts scatter. |
| **SCSS modules**, `snake_case` classes, `data-is-*` state attributes | Scoped styles with no runtime cost. State in data attributes (`data-is-active`) keeps class names static. This is the owner's style. | CSS-in-JS (runtime cost), Tailwind (different style). |
| **XML translations** (en, uk) with generated key types | Same format as the reference project. A script generates a TypeScript union of keys, so a missing translation key is a compile error. | i18next JSON (dependency). |
| **IndexedDB** for laps, **localStorage** for settings | Lap records are typed arrays of several MB: IndexedDB stores them efficiently and asynchronously. Small settings (car profile, setup sheets, track library, report details) fit localStorage. | Server-side storage (the app works offline from the relay). |
| **`node --test`** + compiled TypeScript | No test framework dependency; tests run against the compiled output, the same code that runs. | Jest/Vitest (dependencies, transform config). |

---

## 5. How the relay and the UI work inside

### 5.1 Relay

- **One active source** (`RelayHub`). Starting a source stops the previous one. Every source
  implements the same small interface (`start`, `stop`) and writes to the same **sink**
  (`session`, `frame`, `lap`, `field`, `weather`, `status`). That is the **adapter pattern**: adding
  a game means writing one source, and nothing downstream changes.
- **Fan-out**: the hub broadcasts every message to every connected browser, so a tablet next to the
  wheel and a laptop can watch the same session.
- **Throttle to 60 Hz** for GT7 and F1 (`MIN_FRAME_GAP_MS = 1000/60 − 2`): the browser gets at
  most one frame per screen refresh. The 2 ms slack stops a frame that arrives at 16.5 ms from
  being dropped. The recorder still writes **every** frame before the throttle. Replay and the demo
  are not throttled: at 64× every frame is needed to build complete lap records, and batching
  keeps that affordable.
- **Batching**: frames for each client are collected for up to 16 ms and sent as one `frames`
  message. Fewer, larger messages mean far less per-message overhead in the browser.
- **Back-pressure**: before sending, the relay checks the socket's `bufferedAmount`. Over 8 MB, the
  client is too slow (a background tab), and frames to it are dropped, never queued without limit.
- **Recording**: live sessions (GT7, demo) are written to `data/sessions/<id>.ndjson.gz` through a
  gzip stream. The gzip is finalised when the source stops; a file read before that is incomplete.
- **Replay** reads a recording and plays it back on its own clock, at 1–64×. Because the recording
  holds exactly the messages the browser saw, replay needs no special code in the UI.
- **Session messages** describe capabilities (which channels exist, whether it is live, whether a
  field and weather exist), so the UI hides panels the source cannot fill.

### 5.2 UI data flow

1. `telemetrySocket.ts` keeps a WebSocket open. On a drop it reconnects with **exponential backoff**
   (500 ms, doubling, capped at 5 s), so a restarted relay is picked up without a reload and a dead
   one is not hammered.
2. Every message goes into the **telemetry store** (`telemetryStore.ts`), a plain class outside
   React.
3. Frames go into the **ring buffer**: one `Float64Array` per channel, 120 s × 60 Hz. Pushing never
   allocates memory, so the garbage collector never pauses the render loop.
4. The **lap recorder** collects the frames of the current lap. When the lap ends it is resampled
   onto the 2 m grid (typed arrays) and stored as a **lap record**, then saved to IndexedDB.
5. Low-frequency state (session, laps, field, weather) is **meta**: an immutable object replaced on
   change, read with `useSyncExternalStore`. Notifications are coalesced to at most 5 per second.
6. The models (`engines/racingMath`) are **pure functions** of lap records. They run in `useMemo`
   when the laps change, not per frame. The setup evidence (which does need every frame) is
   collected by a class and summarised once a second through a ref.

### 5.3 Pages

Pages are cut by **who reads them**, and each stacks its sections instead of hiding them in tabs,
so the main screen needs no scrolling on a 1280 px display.

| Page | For | What is on it |
|---|---|---|
| Data source | everyone | Pick GT7 / F1 race / demo / replay, start and stop, playback speed |
| Upload data | analyst | Drop CSV, recorder files or relay recordings; past uploads |
| Driver | the driver, live | Timing and delta, trace charts, G-G diagram, track map, car health |
| Car | engineer | Setup advisor, vehicle model, tyres, setup sheet |
| Analyst | engineer after the session | Lap comparison and ghost lap, racing line, strategy, session report and PDF export |

### 5.4 Why the models live in the UI

- They read the lap records the browser already has; nothing has to be sent back to the relay.
- They depend on choices the driver makes in the UI (car profile, race length, compound, manual
  weather) and must update instantly when those change.
- They are pure functions, so they are trivial to unit-test with synthetic laps.
- The relay stays a thin, reliable data pipe that must never fall behind a 60 Hz stream.

### 5.5 Security

- The relay listens on the local network. Uploads are limited to 512 MB.
- The PDF endpoint takes JSON with HTML, and the page is printed with **JavaScript disabled**;
  requests other than `data:` URLs and the font host are blocked. A malicious upload cannot make
  the relay's Chrome fetch internal URLs (SSRF) or run scripts.
- No secrets: GT7's key is public, OpenF1 needs none.

---

## 6. Data sources

### 6.1 Gran Turismo 7 (PS5 over UDP)

**Protocol** (`relay/src/sources/gt7/`)
- The relay sends a one-byte heartbeat to the console on UDP **33739** every **10 s**
  (`GT7_HEARTBEAT_INTERVAL_MS`). The console answers with packets on **33740** at about 60 Hz.
  If no heartbeat arrives, the console stops sending.
- The heartbeat byte selects the packet variant: `A` = 0x128 bytes (296), `B` = 0x13C (316, adds
  steering angle and body accelerations), `~` = 0x158. We use `B`.
- **Encryption: Salsa20.** The key is the first 32 bytes of the ASCII string
  `"Simulator Interface Packet GT7 ver 0.0"`. The nonce is built from a 4-byte value `iv1` at
  offset 0x40 of the packet: `iv2 = iv1 XOR 0xDEADBEAF` (A) or `0xDEADBEEF` (B), and
  nonce = `[iv2, iv1]` (two little-endian u32). After decryption the first 4 bytes must be the
  magic `0x47375330` ("0S7G"), and this is how we know the decryption worked.
- Salsa20 is implemented in `salsa20.ts` (about 80 lines). It is tested against a reference
  keystream from pycryptodome, including block boundaries, so there is no crypto dependency.
- The offsets (`GT7_OFFSETS`) come from community reverse engineering. GT7 publishes no spec.
  The rarely used fields (quaternion, road plane, clutch, aid flags) are marked as unverified on
  a real PS5.
- `packetId` repeats are dropped (the same packet can arrive twice).
- `GT7_SILENCE_TIMEOUT_MS = 2000`: silence for 2 s means the stream is lost.

**What GT7 does *not* send, and how it is derived** (`gt7Normalizer.ts`):

| Channel | Formula | Why |
|---|---|---|
| Lap distance | Trapezoid integration of speed: $s \mathrel{+}= \frac{v_k + v_{k-1}}{2}\,\Delta t$, reset when the lap counter changes. Only for $0 < \Delta t < 0.5$ s. | GT7 has no lap distance. The trapezoid is exact for constant acceleration. The 0.5 s limit stops a pause from adding a jump. |
| Longitudinal G | $g_{long} = \frac{v_k - v_{k-1}}{\Delta t\, g}$, smoothed with an EMA $\alpha = 0.25$ | GT7 packet A has no accelerometer. Differentiation amplifies noise, so it is smoothed. |
| Lateral G | $g_{lat} = \frac{v\,\omega_y}{g}$ (speed × yaw rate), EMA $\alpha = 0.25$ | For a car on a circle $a_y = v^2/R = v\,\omega$. |
| Yaw rate | $\omega_y \cdot 180/\pi$ | Directly from the gyro. |
| Steering | $-\theta_{wheel} / (\pi/4)$, clamped to ±1 | Packet B gives the wheel angle in radians. $\pi/4$ as full lock is an assumption (`STEER_FULL_LOCK_RAD`). |
| Wheel speed | $\lvert\text{rps}\rvert \cdot r_{tyre} \cdot 3.6$ | Used for locking and wheelspin. |
| Body slip $\beta$, roll, pitch, road grade, road bank | From the orientation quaternion (see below) | |
| Boost | `turboBoost − 1` | GT7 sends 1 + boost. |
| Gear | 15 → 0 (neutral) | 15 means "no gear". |

$g = 9.81$ m/s².

The **EMA** (exponential moving average) is $y_k = y_{k-1} + \alpha (x_k - y_{k-1})$. With
$\alpha = 0.25$ at 60 Hz the time constant is about 4 samples (≈ 60 ms). That removes the noise
of differentiation without delaying a braking point visibly.

**Attitude from the quaternion** (`Gt7Attitude`). GT7 sends $x, y, z$ of a unit quaternion, so
$w = \sqrt{1 - x^2 - y^2 - z^2}$. A vector is rotated by
$t = 2(q \times v)$, $v' = v + w\,t + q \times t$.

The community docs disagree about which body axis points forward. So the code **learns it from
the data**. It rotates four candidate axes, and at speed above 8 m/s it accumulates the cosine
between each axis and the velocity. The axis most aligned with travel wins. A wrong guess in the
docs therefore cannot rotate every angle by 90°.

With forward $f$ and right $r = (-f_z, f_x)$ in the horizontal plane:

$$\beta = \operatorname{atan2}(v \cdot r,\ v \cdot f),\qquad
\text{roll} = \operatorname{atan2}(u \cdot r,\ u_y),\qquad
\text{pitch} = \arcsin(f_y)$$

where $u$ is the rotated "up" axis. The road grade and bank come from the road normal $n$:
$\operatorname{atan2}(-n\cdot f, n_y)$ and $\operatorname{atan2}(n \cdot r, n_y)$. $\beta$ is
positive when the car travels to the right of its nose. It is only reported above 8 m/s and
after 30 samples, because at low speed the angle is meaningless.

**Lap times.** GT7 sends `lastLapMs`, the game's official time of the lap just finished. The lap
tracker uses it in preference to its own clock. That matters: the clock of the receiving
computer jitters by a frame or more, and the official time is what the driver saw on screen. The
recorder's `packets.bin` keeps the raw packets, so an imported GT7 session runs through the very
same pipeline and gets the same lap times (PR #28: a 1:30.979 lap was missing because the
frames-only import used the recorder's clock).

**Track length learning** (`gt7Source.ts`). GT7 does not send the track. The length is taken as
the mean of two consecutive valid laps whose distances agree within **3 %**. One lap alone could
have been joined midway, and a restart is not a lap. **`TRACK_CHANGE_SHARE = 0.15`**: two full
laps in a row more than 15 % off the learnt length means a different track, so a new session
starts. A different `carCode` also starts a new session, because GT7 sends no event when you leave
a race.

### 6.2 Real Formula 1 (OpenF1)

`relay/src/sources/openf1/`. Historical data from api.openf1.org (free, no key). One driver's race
is downloaded once, cached in `data/f1/cache`, and replayed as if live.

- `MIN_REQUEST_GAP_MS = 400`, `MAX_RETRIES = 3`: one request at a time, because the free tier is
  rate-limited.
- Car data arrives at about 3.7 Hz and location at about 4 Hz, so channels are **linearly
  interpolated** to the frame time.
- Location units are 1/10 m (`LOCATION_SCALE = 0.1`).
- F1 publishes no G-forces, so they are derived:
  - longitudinal: $g_{long} = \frac{v(t+0.3) - v(t-0.3)}{0.6\,g}$ (centred difference over 0.6 s);
  - lateral: heading change over ±250 ms, $\omega = \Delta\psi / 0.5$, $g_{lat} = -v\,\omega / g$,
    clamped to ±6 G. The heading difference is wrapped into $(-\pi, \pi]$.
- Brake is on/off only (0 or 100). DRS codes 10/12/14 = open, 8 = eligible.
- Race control messages give the safety car, VSC and red flag. The strategy model uses them.

### 6.3 Demo race (physics simulation)

`relay/src/sources/mock/`. A GT3 sprint race on a fictional 3.8 km circuit with 9 rivals,
weather that changes, and a chequered flag. It exists so the whole app can be shown without a
PS5, and the data has the **shapes** of real driving, so every model has something real to find.

**Point-mass car with a friction circle** (`mockTrack.ts`):

| Formula | Meaning |
|---|---|
| $a_{grip}(v) = \mu g (1 + k_{aero} v^2)$ | Radius of the friction circle. `BASE_MU = 1.5` (warm slicks), `AERO_GRIP = 7·10⁻⁵`, which gives about +40 % grip at 270 km/h. |
| $v_{corner} = \sqrt{\dfrac{\mu g}{\lvert\kappa\rvert - \mu g k_{aero}}}$ | Fastest speed through curvature $\kappa$. From $v^2\kappa = \mu g (1 + k v^2)$. If the denominator ≤ 0, aero makes the corner flat out. |
| $a_{engine} = P/m / \max(v, 4)$ | Power-limited acceleration, `POWER_TO_MASS = 290` W/kg (≈ 500 hp, 1300 kg). |
| $a_{drag} = 0.15 + 0.00052 v^2$ | Rolling resistance + aerodynamic drag. |
| $\text{share} = \sqrt{1 - (v^2\kappa / a_{grip})^2}$ | Friction circle: what the corner leaves for braking or acceleration. |
| traction $= a_{grip} \cdot 0.62 \cdot \text{share}$ | `TRACTION_SHARE = 0.62`, the weight on the driven rear wheels. |

The speed profile is computed per metre: first the corner limit, then a **forward pass**
$v_i = \min(v_i, \sqrt{v_{i-1}^2 + 2a})$ for acceleration, and a **backward pass** for braking.
This is the standard quasi-steady-state lap time simulation (QSS). Because of the friction circle,
the driver naturally trails the brake into the apex and squeezes the throttle out.

- **Tyres** (`mockCar.ts`): temperature approaches a target that depends on load, slip, speed and
  wear. Grip $= \max(0.6,\ 1 - 5\cdot10^{-5}(T - 90)^2) \cdot (1 - 0.1w - 0.2\max(0, w - 0.6))$:
  a parabola around the optimal 90 °C, plus a wear penalty that steepens after 60 % wear (the
  "cliff"). Fresh tyres from the pits are at 48 °C (no blankets in GT3 sprints).
- **Fuel**: `BURN_PER_M = 0.00092` L/m at full throttle (×(0.22 + 0.78·throttle)).
  `FUEL_MASS_SHARE = 0.74/1300` (0.74 kg/L): a full tank costs about 0.03 s per litre, which
  matches the strategy model's constant.
- **Driver** (`mockDriver.ts`): seeded (mulberry32), with habits a coach would spot (brakes
  early in some corners, overdrives others) and Gaussian lap noise (Box–Muller).
- **Field**: 9 rivals with their own pace and pit laps. **Weather**: heat first, then clouds cool
  the track.

### 6.4 File import

`relay/src/sources/fileImport/`, page **Upload data**.
- **Recorder files**: `session.json` describes the channels (key, type, scale, unit). `frames.bin`
  has an "RTLG" 24-byte header (magic, u16 version, u16 frame size, f64 start time) and then
  fixed-size little-endian frames. For GT7, `packets.bin` ("RTRW") holds the raw 296-byte packets
  and gives the official lap times.
- **CSV/TSV**: column names are matched to channels (MoTeC, SimHub, Second Monitor and others).
- Missing channels are derived the same way as for GT7. A missing lap distance is integrated
  from speed. A missing position is estimated (an import note says so). The map is mirrored when
  the coordinate system is left-handed.
- GT7 restarts its lap counter on every restart, so imported laps are **renumbered** to stay
  unique.

**Interview questions**
- *Why implement Salsa20 yourself?* It is 80 lines, has a reference test, and avoids a native
  dependency. It is not security-critical: the key is public, so the cipher only obfuscates.
- *How do you know the offsets are right?* Magic check after decryption, the fake console
  (`tools/fakeGt7Console.ts`) for tests, and physical consistency (speed vs wheel speeds, lateral G
  vs yaw rate). The unverified fields are marked as such.
- *Why integrate speed for distance and not use positions?* Positions are 3D and include the
  racing line, so their arc length differs lap to lap. Speed integration with a later correction
  to the track length (below) is simpler and stable.

---

## 7. From frames to laps

### 7.1 Lap tracker (relay)

`relay/src/pipeline/lapTracker.ts`. When the lap number changes, the previous lap is closed.

- **Lap time** = the source's official time (`lastLapMs`) when it has one, else the frame clock.
- **Sectors**: the track is split into 3 equal parts by distance, and the lap time at each
  boundary is recorded. (Real sector lines are not in GT7 data.)
- **Validity**: with a known track length, the lap started before 5 % of the length and ended
  after 90 %, with no pit stop and no track-limit flag. Without a length, $t \ge 20$ s and
  distance ≥ 400 m.
- `MIN_LAP_MS = 20000`: no circuit is lapped faster (the shortest ovals take about 20 s).
  `MIN_LAP_M = 400`: no circuit is shorter. A shorter "lap" is a restart, a return to the pits,
  or a counter jump. If it counted, it would become the best lap and every real lap would look
  slow next to it.

**Why this way.** GT7 has no sector lines, so the sectors are equal thirds by distance. They are the same on every lap, and that is all a comparison needs. Lap validity is checked twice. The relay checks with what it knows live. The UI applies stricter checks (coverage, teleport) once the full lap record exists. A wrong "best lap" spoils every comparison after it, so it is worth filtering twice.

### 7.2 Lap quality in the UI

`ui/engines/racingMath/lapQuality.ts`. A second filter on completed lap records:
- The reference length is the track length, else the **median** distance of laps over 20 s
  (median, because a cut lap or a lap through the pit lane would pull the mean).
- A lap must cover `FULL_LAP_SHARE = 0.9` of it.
- **Teleport check**: if the average speed $\frac{s}{t}\cdot 3.6$ exceeds the top speed seen in
  the lap by more than 5 % (`TELEPORT_MARGIN = 1.05`), the car was moved (reset, rewind). It is
  physically impossible to average more than your top speed.

### 7.3 Resampling by distance

`distanceResampling.ts`. Time-based samples are put on a distance grid
$s_i = i \cdot 2$ m by **linear interpolation**:
$y(s) = y_j + (y_{j+1} - y_j)\frac{s - s_j}{s_{j+1} - s_j}$. Points before the first sample take
the first value, so laps that start a few metres after the line still line up.

**Why distance and not time?** Two laps are compared at the same place on the track, not at the
same time since the start. At time $t$ the faster car is further ahead, so a time comparison
compares different corners.

**Distance correction** (`lapDistanceScale`). Integrated distance drifts a few metres per lap, so
two laps drift apart towards the line. Each lap is stretched to the track length:
$k = L_{track} / (s_{last} + v_{last}\cdot t_{tail})$, where the tail is the time between the last
sample and the official lap time. If $\lvert k - 1\rvert > 5\%$ (`MAX_LAP_LENGTH_ERROR`) the lap
is left alone, because such a gap is a cut or bad data, not drift.

### 7.4 Live delta

`deltaModel.ts`. The reference lap is kept as a trace (distance → elapsed time). At the current
distance, the reference time is found by **binary search** plus linear interpolation, in
O(log n):

$$\Delta = \frac{t_{now} - t_{ref}(s)}{1000}\ \text{s}\qquad (+\ \text{slower},\ -\ \text{faster})$$

Distances are kept strictly increasing so the search is valid.

---

## 8. Lap comparison and driving analysis

### 8.1 Ghost lap and corners

`ghostLapModel.ts`. **Corners** are local minima of speed (after a 3-point smoothing) that are at
least `MIN_SPEED_DROP_KMH = 12` below the fastest point since the previous corner, and at least
half of that below the fastest point before the next. Minima closer than `MIN_CORNER_GAP_M = 120`
are one corner, so a chicane stays one.

For each corner, both laps are measured: brake point (brake > 0.1, searched up to 400 m before the
apex), minimum speed within ±40 m, full-throttle point (≥ 0.9), and exit speed 100 m after the
apex. The single most telling difference becomes the insight. Thresholds for "different": brake
5 m, speed 2 km/h, throttle 10 m, time 0.1 s. Below these, the difference is noise at 60 Hz and a
2 m grid. If the inputs are the same and only the time differs, the insight is "grip, traffic or
a tow, not technique".

**Time gain map** (`trackMapModel.ts`): the rate of time gained or lost per 100 m over a centred
window, coloured on a diverging scale. The colour range ignores the top 2 % as outliers.

**Why this way.** Speed minima find corners for any source without a track database: the apex is where the car is slowest. 12 km/h leaves out lifts on straights and kinks taken flat. 120 m keeps the two minima of a chicane as one decision. The four measures are the four things a driver controls in a corner: when to brake, how much speed to carry, when to get back to full throttle, and the result (exit speed). So every insight names something the driver can change.

### 8.2 Trail braking

`trailBrakingModel.ts`. Trail braking means carrying some brake past turn-in and easing it off
towards the apex. The front tyres stay loaded, so the car turns in better and the braking zone is
shorter. For each braked corner on the best clean lap:

| Measure | Constant | Meaning |
|---|---|---|
| Release point before the apex | `STRAIGHT_RELEASE_M = 20` | Released 20 m or more before the apex with little turning: straight-line braking. |
| Share of the braking distance while turning ($g_{lat} \ge 0.3$) | `MIN_TRAIL_SHARE = 0.15` | Under 15 %: no trail braking. |
| Brake held past the apex | `OVER_TRAIL_M = 8` | Over-trailing: the car cannot rotate. |
| Release from half pressure to off | `ABRUPT_RELEASE_M = 6` | Shorter than 6 m: a step off the pedal, which unsettles the car. |

Other constants: brake on at 0.05, brake gaps under 6 m are one braking, search 350 m before and
40 m after the apex, a peak under 0.25 is a dab.

**Why this way.** Each corner of the best lap is shown next to the lap that drove that corner fastest. The driver is compared with themselves, on the same car and track, so the advice is something they have already shown they can do.

### 8.3 Gear shifts

`gearShiftModel.ts`. Full-throttle upshifts only (throttle ≥ 0.9), because a part-throttle shift
is a choice, not a mistake.
- **Early**: revs before the shift < 90 % of the shift point (`EARLY_RATIO = 0.9`).
- **On the limiter**: revs ≥ 98.5 % of the limiter (`LIMITER_RATIO = 0.985`).
- **Gearing too short**: on the limiter in top gear for over 40 m.
- **Gear too high on exit**: full throttle within 80 m after the apex below 55 % of the shift
  point (`LUGGING_RATIO`).
- The shift point is GT7's `rpmAlertMin` (shift light) when sent; otherwise 94 % of the highest
  revs seen. Limiter findings run only when the source gives the limiter, because otherwise they
  are guesses.

**Why this way.** Only full-throttle upshifts are judged, because short-shifting at part throttle (in the wet, to save fuel or tyres) is a choice. 94 % of the highest revs as a fallback shift point: shift lights usually come on a few hundred rpm before the limiter.

### 8.4 Racing line and road

`racingLineModel.ts`. No source sends track limits, so the **road is estimated from the laps**:
the centre is the mean path of the clean laps on the shared distance grid. At each point the
half-width is the spread of the laps plus a 1.5 m margin, clamped to 6–10 m (12–20 m roads).
A lap more than 12 m from the centre anywhere (pit lane, off track) does not shape the road. One
lap more than 2.5× further out than the typical lap cannot widen it. The width is smoothed over
60 m.

Each lap's line is its **signed lateral offset** along the right-hand normal
($+$ right, $-$ left). For the map, a 12 m road on a 4 km track is about 3 px, so it is widened to
about 24 px, and each lap keeps the same **share** of the road width, so the line stays readable.
In tight corners the widening is held back (inner edge at most 80 % of the corner radius), so the
edge does not fold over itself.

**Why this way.** No source gives track limits, but the laps themselves show where the road is, and that is accurate where it matters: where the driver drives. The signed offset turns a 2D line into one number per metre, so two laps can be compared as "0.8 m further left at turn-in".

---

## 9. Strategy

### 9.1 Fuel correction

A heavier car is slower. Before comparing laps from different points of a stint, the fuel effect
is removed:

$$t_{corr} = t_{lap} - \bar F \cdot c_{fuel},\qquad \bar F = \frac{F_{start} + F_{end}}{2}$$

`FUEL_EFFECT_S_PER_L = 0.03` s/L for GT3. This is the usual rule of thumb (~0.03–0.035 s per kg
for GT cars, 0.74 kg/L). F1 uses 0.025, road cars 0.04 (`carProfiles.ts`). Without this, fuel
burn-off (the car gets faster) would hide the tyre degradation (the car gets slower).

### 9.2 Tyre degradation: Kalman filter

`kalmanTrendModel.ts`, `tyreDegradationModel.ts`.

**Model: local linear trend.** The state is $x = [\text{level}, \text{rate}]^T$, where the level is
the fuel-corrected lap time and the rate is the time lost per lap of tyre age.

$$x_k = F x_{k-1} + w,\quad F = \begin{bmatrix}1 & 1\\ 0 & 1\end{bmatrix},\quad
w \sim \mathcal N(0, Q),\quad Q = \operatorname{diag}(q_{level}, q_{rate})$$

$$z_k = H x_k + v,\quad H = [1\ 0],\quad v \sim \mathcal N(0, R)$$

**Predict:** $\hat x^- = F\hat x$, $P^- = FPF^T + Q$.
**Update:** $S = HP^-H^T + R$, $K = P^-H^T/S$, $\hat x = \hat x^- + K(z - H\hat x^-)$,
$P = (I - KH)P^-$.

With a 2×2 state everything is written out by hand. The covariance is stored as
$[p_{00}, p_{01}, p_{11}]$ because it is symmetric.

**Why Kalman and not a straight-line fit?**
- It updates lap by lap (online).
- It gives an **uncertainty** of the rate, which the Monte Carlo and the undercut probability
  need.
- The rate can **drift** ($q_{rate} > 0$), so a tyre cliff shows up as a rising rate. A single
  line would average it away.
- Laps without a measurement (pit lap, invalid lap) only predict, and the tyre age still counts.

**Constants**

| Constant | Value | Why |
|---|---|---|
| `LEVEL_DRIFT_S` | 0.02 s | How far the corrected pace may wander per lap on its own (rubber on the track, wind). $q_{level} = 0.02^2$. |
| `RATE_DRIFT_S` | 0.01 s/lap | How fast the degradation rate may change. This lets a cliff appear. $q_{rate} = 0.01^2$. |
| `PRIOR_RATE_S` | 0.5 s/lap | Prior σ of the rate: wide on purpose, so the data decides. |
| Prior level variance | $R + 1$ | Start from the first lap, with about 1 s of uncertainty. |
| `DEFAULT_NOISE_S` | 0.2 s | Lap noise until it can be measured. |
| `MIN_NOISE_S` | 0.05 s | A game timer and a driver are not more precise than this. Stops the filter from becoming overconfident. |
| `OUTLIER_SIGMAS` | 3 | Innovation gate. |
| `CLIFF_RATE_S` | 0.08 s/lap | Rate rise over the stint that counts as the tyres falling off. |
| `MIN_FIT_LAPS` | 3 | Fewer laps cannot separate level and rate. |
| `BAND_SIGMAS` | 2 | Forecast band ≈ 95 %. |

**Outlier gate with fading memory.** A lap whose normalised innovation $\nu^2/S > 3^2$ is an
outlier (traffic, a mistake) and is skipped. But if the **next** lap also misses on the same
side, the car really changed (a cliff, a new track state). That lap is accepted, and the
covariance is inflated by $\lambda = \nu^2/S$ (a fading-memory filter), so the filter trusts it
enough to catch up. Without this the filter would reject every lap after a real change.

**Measurement noise from the data** (`differenceSigma`). For a straight line plus white noise
$\sigma^2$:
- first differences $z_k - z_{k-1}$ have variance $2\sigma^2$ (one outlier spoils two of them, a
  change of rate shifts half of them);
- second differences $z_{k+1} - 2z_k + z_{k-1}$ cancel the rate and have variance $6\sigma^2$ (a
  change of rate spoils one, an outlier three).

Each uses the robust **MAD** scaled to σ, $\hat\sigma = 1.4826 \cdot \operatorname{median}\lvert x
- \operatorname{median}(x)\rvert$ (1.4826 = $1/\Phi^{-1}(0.75)$ makes MAD equal to σ for a normal
distribution). The smaller of $\hat\sigma_1/\sqrt2$ and $\hat\sigma_2/\sqrt6$ is taken, so
neither a slow lap nor a cliff inflates the noise.

**RTS smoother.** After the forward pass a Rauch–Tung–Striebel smoother runs backwards:
$C_k = P_k F^T (P^-_{k+1})^{-1}$, $\hat x^s_k = \hat x_k + C_k(\hat x^s_{k+1} - \hat x^-_{k+1})$,
$P^s_k = P_k + C_k(P^s_{k+1} - P^-_{k+1})C_k^T$. Early laps then benefit from later ones; the
plotted trend is the smoothed one. The forecast starts from the **filtered** final state, which
is the same as the smoothed one at the last step.

**Forecast.** $k$ laps ahead: project with no measurements, add back the fuel expected mid-lap,
band $= \pm 2\sqrt{P_{00} + R}$.

**Stint detection.** A stint starts after a pit lap that changed tyres: the compound changed, or
the mean wear dropped by more than `FRESH_WEAR_DROP = 0.02`. A refuel or a drive-through leaves
the wear where it was, so the stint goes on. The out-lap ages the tyres but is not used for the
fit (it is a warm-up lap).

**Tyre temperature and wear trends**: OLS over the last 5 laps, and laps until the value leaves
the window: $(\text{limit} - \text{current})/\text{slope}$.

### 9.3 Pit window and undercut

`pitWindowModel.ts`.
- **Rejoin**: if I stop now, my gap to the leader grows by the pit loss and everyone else keeps
  theirs. The neighbours after the stop decide the position. **Clear air** = both neighbours at
  least `CLEAR_AIR_S = 1.5` s away (the dirty air effect fades at about that gap).
- **Undercut gain** from stopping now instead of $n$ laps later: each of those laps the old tyres
  are $a$ laps older than the new ones, so
  $$\text{gain} = n \cdot d \cdot a - w$$
  with $d$ the degradation rate and $w$ the out-lap warm-up loss (`WARM_UP_LOSS_S = 1` s for GT3).
- **Laps needed to pass the car ahead**: $\lceil (\text{interval} + w)/(d\,a) \rceil$.
- **Probability of a successful undercut.** The gain is linear in $d$, and the filter gives
  $d \sim \mathcal N(\mu, \sigma^2)$, so the gain is normal too:
  $$P = \Phi\!\left(\frac{n\,a\,\mu - w - \text{interval}}{n\,a\,\sigma}\right)$$
  $\Phi$ is computed with **Abramowitz–Stegun 7.1.26** for erf (error < 1.5·10⁻⁷), so no library
  is needed.
- `DEFAULT_PIT_LOSS_S = 22` s: a typical GT3 pit-lane loss (drive-through time minus the time on
  track for the same distance). F1 uses 21, road cars 25.

### 9.4 Monte Carlo pit stop simulation

`strategySimulationModel.ts`. Which lap to stop on, and the risk of each choice.

**One run** draws what we are unsure about:
- pace and rate from the Kalman estimate $\mathcal N([p, d], P)$, using the **Cholesky factor**
  $L$ of $P$: $l_{00} = \sqrt{P_{00}}$, $l_{10} = P_{01}/l_{00}$,
  $l_{11} = \sqrt{P_{11} - l_{10}^2}$, then $[p, d] = \mu + L z$, $z \sim \mathcal N(0, I)$.
  This keeps the correlation between pace and rate. $d$ is clamped at 0 (tyres do not get
  better with age);
- lap noise $\varepsilon_j \sim \mathcal N(0, \sigma^2)$;
- safety cars: each green lap starts one with probability $\lambda$ (`safetyCarChance`), lasting
  2–4 laps.

**Lap cost.** On the old tyres (age $a$): $p + d\,j + \varepsilon_j$. After a stop at the end of
lap $k$: $p + d(j - k - a) + \varepsilon_j$, plus the warm-up on lap $k+1$. A safety-car lap costs
$1.4p$ whatever the tyres (`SC_LAP_FACTOR`). A stop costs the pit loss, or **half** of it under a
safety car (`SC_PIT_FACTOR = 0.5`), because the field is slow anyway. This is why teams stop under
a safety car.

**Common random numbers.** Every stop option in a run uses the **same draws**. The difference
between two options then does not include noise they share, and the comparison converges with
far fewer runs. `SIMULATION_RUNS = 1000`.

**Output** per option: mean time against the best, P10/P90 of the difference to the best option
**in the same run** (the risk of choosing it), and the share of runs in which it won.

**Fuel**: the burn is the same for every stop lap, so it cancels out. Fuel decides which options
exist: a stop later than the fuel lasts, or no stop when the race is longer, is not an option.

**RNG**: mulberry32, seeded, so the same inputs give the same answer (and tests are
deterministic). Normals by **Box–Muller**: $z = \sqrt{-2\ln u_1}\cos(2\pi u_2)$.

A safety car or VSC that is **on track now** is a fact, not a chance: its laps are neutralised in
every run (2 laps for SC, 1 for VSC).

### 9.5 Tyre choice

`tyreChoiceModel.ts`. Which compounds and how many stops. A stint of $n$ laps on fresh tyres:

$$\text{cost} = n\,p_c + d_c \frac{n(n-1)}{2}$$

(the sum of $p + d\cdot i$ for $i = 0 \dots n-1$). Every plan with 0–2 stops, any compound per
stint and any split of the race is costed; stints longer than the tyre life are not allowed.
Each stop costs pit loss + warm-up. Plans that differ only in stint order cost the same, so only
one is kept.

- A driven compound is measured: OLS on fuel-corrected time vs tyre age gives $p$ and $d$; laps
  more than 2 % off the median are dropped (traffic). The line needs 4 clean laps over 3+ tyre ages;
  $d$ is capped at 1 % of the lap and $p$ stays within 2 % of the fastest lap driven (two laps of a
  drying race once gave a fresh medium 22 s under the best lap). Life = laps until the wear trend reaches the
  wear limit.
- A compound nobody drove is estimated from one that was (`COMPOUND_TRAITS`): soft −0.8 % pace
  and 1.5× wear, hard +0.7 % pace and 0.65× wear, relative to a medium. These are typical
  relations, not data for a specific tyre.
- F1 dry races must use two compounds.
- Fastest compound over one lap = the qualifying choice.

**Why this way.** With at most 2 stops, 3 compounds and a race of a few dozen laps there are about ten thousand plans. Trying all of them is exact and takes milliseconds, so no optimisation heuristic is needed. More than 2 stops never pays with a 22 s pit loss in a sprint race. The stint cost is closed-form (arithmetic series), so each plan costs O(stints).

### 9.6 Weather

`weatherModel.ts`. Track temperature trend: OLS over the last 20 minutes (at least 5 minutes of
data), in °C per 10 minutes. Thresholds: hot track ≥ 45 °C (tyres overheat), cold ≤ 20 °C (slow
warm-up), trend ≥ 1 °C/10 min worth mentioning, wind ≥ 6 m/s (moves braking points, upsets fast
corners). GT7 sends no weather, so the driver can enter it.

**Why this way.** These are rules of thumb an engineer says out loud, not a model. Weather data is sparse (OpenF1 sends a row a minute, GT7 none), so a trend over 20 minutes is the most it can support.

---

## 10. Vehicle dynamics and the setup advisor

`setupAdvisorModel.ts`, `vehicleDynamicsModel.ts`. The models grow with the data: no steering (GT7) →
**motion** level (body slip, roll, pitch only, no balance figure); steering + lateral
G → **steady-state bicycle model**; + yaw rate → **dynamic model**; + slip angles and tyre loads →
**tyre model**.

### 10.1 Steady-state bicycle model and the understeer gradient

In a steady corner the steering a car needs is

$$\delta = L\kappa + K a_y,\qquad \kappa = \frac{a_y}{v^2}$$

the geometric part $L\kappa$ (Ackermann) plus the **understeer gradient** $K$ times lateral
acceleration. GT7 gives the steering wheel angle, not the road-wheel angle, and the steering ratio
is unknown. So we fit, over all steady cornering samples, without an intercept:

$$\delta = c_1 \kappa + c_2 a_y$$

$\kappa$ and $a_y$ differ by $v^2$, so corners at different speeds tell the two terms apart.
$c_1$ = wheelbase × steering ratio, $c_2$ = extra steering per G. The ratio cancels:

$$K = \frac{L\,c_2}{c_1}\ \text{rad/G}\quad(\times 180/\pi\ \text{for °/G})$$

- $K > 0$ understeer. **Characteristic speed** $v_{ch} = \sqrt{Lg/K}$: there the car needs twice
  the geometric lock.
- $K < 0$ oversteer. **Critical speed** $v_{cr} = \sqrt{-Lg/K}$: above it the car is unstable.

**Mechanical vs aero balance.** $c_2$ is fitted separately for slow (< 110 km/h) and fast
(> 160 km/h) corners, with $c_1$ shared. Springs and anti-roll bars act at every speed, wings grow
with $v^2$. So a gradient that changes with speed by more than `AERO_GRADIENT_DEG = 0.5` °/G
points at the wings. The least squares solution with the band terms eliminated:

$$c_{2,b} = \frac{\Sigma a\delta_b - c_1 \Sigma\kappa a_b}{\Sigma a^2_b},\qquad
c_1 = \frac{\Sigma\kappa\delta - \sum_b \Sigma\kappa a_b \Sigma a\delta_b / \Sigma a^2_b}
{\Sigma\kappa^2 - \sum_b (\Sigma\kappa a_b)^2 / \Sigma a^2_b}$$

Only sums are stored, so the fit is O(1) per frame.

**Balance ratio per phase** (entry = brake > 0.05, exit = throttle > 0.5, mid = the rest). The
median $\delta/\kappa$ in hard corners ($g_{lat} > 0.5$) divided by the median in gentle ones
(0.15–0.45 G, where $K a_y$ is small) is the neutral reference. Ratio ≥ 1.15 = understeer,
≤ 0.88 = oversteer (asymmetric, because oversteer is more dangerous and is caught earlier).
Counter-steer in more than 4 % of corner samples = the rear is stepping out. This ratio also
cancels the sign convention of the source.

Samples on roads with bank > 3° or grade > 4° are skipped: there part of gravity shows as lateral
G.

### 10.2 Other findings

| Finding | Measure | Constant |
|---|---|---|
| Locking / wheelspin | Slip ratio $(v_{wheel} - v)/v$ below −15 % under braking (`LOCK_SLIP`) or above +10 % on power (`SPIN_SLIP`), in more than 5 % of samples | A tyre brakes hardest at 8–15 % slip, which is where ABS holds it, so a locking wheel is past that. The first limit, 6 %, read every hard stop of a real GT7 session as locking (GT7 sends no ABS flag). |
| Aids | ABS active in > 10 % of hard braking, TC in > 8 % of throttle, stability control in > 4 % of corners | An aid that works this often hides the problem and costs time. Slip held by the aid does not count as locking. |
| Bottoming | Above 120 km/h, share of samples within 1.5 mm of the lowest height > 5 % | Bump stops show as a pile of samples at the lowest height; a suspension that just moves a lot spreads evenly. |
| Tyre balance | Front-rear temperature gap > 8 °C | The hotter axle slides more. |
| Tyre pressure | Hot pressure outside the window (GT3 183–193 kPa), one step = 5 kPa | Over the window the contact patch shrinks; under it the tyre squirms and overheats. |

**Confidence**: low if samples < 2× the minimum or strength < 1.3; high if samples ≥ 5× and
strength ≥ 2. Strength = how far past the threshold (for example (ratio − 1)/(1.15 − 1)).

**Clash resolution** (`resolveClashes`). Two findings can want opposite changes (a snapping rear
on entry wants brake balance forward, a push on entry wants it rearward). A stability finding (a
loose rear) wins over a push; otherwise the stronger one wins. The loser drops the clashing
changes, names the finding it yields to, and drops one confidence level. If the rear snaps *and*
the car pushes on entry, that usually means the turn-in is too abrupt (a line issue), so both drop
the brake balance and braking diff changes (`separateMixedEntry`).

### 10.3 Dynamic model (yaw rate)

Between samples the yaw rate moves towards what the steering asks for: $\dot r = (g\delta - r)/\tau$.
The **yaw response time τ** per speed band is a lazy car on turn-in if τ > 0.2 s
(`LAZY_TAU_S`). It is estimated by **cross-correlation** of the steering rate with the yaw
response at lags ±36 samples (±0.6 s). For a first-order lag the impulse response is
$h(j) = (1 - a)a^j$, $a = e^{-\Delta t/\tau}$, and the cross-correlation is $h * R$ (R = input
autocorrelation). τ is the value whose predicted curve fits best (a grid over τ, scale solved in
closed form). A speed-dependent gain only scales the curve, so this is steadier than a regression
on the gain.

### 10.4 Rear step-out

From the body slip angle β, the rear axle slip angle is

$$\alpha_r = b\,\kappa\cdot\frac{180}{\pi} - \beta\cdot\operatorname{sign}(g_{lat}),\qquad b = 1.35\ \text{m}$$

(the geometry alone points the CG into the turn by $b\kappa$, which is not the rear letting go).
A sample counts as stepping out when $\alpha_r$ is more than **3°** over the **median of
mid-corner** (`SNAP_BETA_DEG`). An absolute β threshold was wrong, because a car at the limit
always runs some rear slip; the car's own mid-corner value is the baseline. Without β, the yaw rate
against a real G sensor is used: $\dot\beta = a_y/v - r$, more than 2 °/s = snap.

### 10.5 Roll, pitch, aero platform

GT7's "suspension height" grows as the spring compresses, so the relay turns it into a height
around 0.3 m (only differences matter). Least squares on suspension heights: height $= h_0 + a v^2 + p\,g_{long}$ gives pitch per G
(dive > 25 mm/G = soft) and the drop from downforce at 200 km/h ($a v^2$). Roll per axle:
$\arctan(\Delta h / 1.6\ \text{m})$ per G, > 1.2 °/G = soft. Taking $v^2$ into the regression
removes the aero squat from the pitch.

### 10.6 Tyre model (full data)

With tyre loads: static weight and front share come from slow, straight driving
($\Sigma F_z = W + k v^2$). In a steady corner each axle carries its share of the side force,
$F_{y,f} = fW a_y/g$, so the friction used is $\mu = F_y/F_{z,axle}$. A **Pacejka Magic Formula**

$$\mu(\alpha) = D \sin\!\big(C \arctan(B\alpha)\big),\qquad C = 1.9\ (\text{slick})$$

is fitted per axle: a grid over the peak slip angle, with $D$ in closed form
($D = \Sigma\mu s/\Sigma s^2$, $s$ the shape). The axle that runs past its peak more often
(by `PAST_PEAK_GAP = 0.1`) limits the car. The real understeer gradient is the slope of
$\alpha_f - \alpha_r$ against lateral G. LLTD = front share of the lateral load transfer.
Pacejka was not used for GT7, because GT7 gives no slip angles or loads; fitting four parameters
to data that does not exist would be invention.

---

## 11. Session report and PDF

`sessionReportModel.ts`, `coachSummaryModel.ts`, `relay/src/report/pdfRenderer.ts`.

- **Clean laps**: valid, not in/out laps, within **107 %** of the best (`OUTLIER_RATIO`, the F1
  qualifying rule). Pace and consistency use clean laps only.
- **Ideal lap** = best lap − Σ (time the best lap lost in each corner to the fastest version of
  that corner among the clean laps). Corners come from the best lap, so all laps are cut at the
  same distances. This is more honest than a sum of best sectors, which can mix sectors that do
  not connect.
- **Consistency**: lap time σ/mean > 0.8 % = pace is not repeatable. Brake point spread > 8 m and
  apex speed spread > 4 km/h in a corner are worth a remark.
- Coasting > 6 % of the lap, both pedals > 2 %, trend > 0.15 s/lap, invalid laps > 25 % = track
  limits, corner gain < 0.03 s = noise.
- **Engineer's comment**: 3–4 rule-based sentences, no LLM: the biggest lever (a corner > 0.1 s or
  consistency), the next, a driving habit, the car, how pace moved. Rule-based means it is
  reproducible and every sentence is backed by a number in the report.
- **PDF**: the UI builds self-contained HTML and POSTs it to the relay, and Puppeteer prints it.
  The endpoint is hardened: JSON only, JavaScript off in the page, only `data:` URLs and the font
  host are allowed. Puppeteer is pinned to 24.x (25 needs Node ≥ 22.12). If the bundled Chrome is
  missing, the system Chrome is used.

---

## 12. Car profiles

`carProfiles.ts`. Rules of thumb, not data for a specific car. They make the models comparable
between classes.

| | GT3 | F1 | Road |
|---|---|---|---|
| Fuel effect, s/L | 0.03 | 0.025 | 0.04 |
| Tyre window, °C | 80–105 | 90–115 | 60–90 |
| Hot pressure, kPa | 183–193 (26.5–28 psi) | 150–175 | 220–260 |
| Pit loss, s | 22 | 21 | 25 |
| Warm-up loss, s | 1 | 1.5 | 0.5 |
| Wheelbase, m | 2.7 | 3.6 | 2.6 |
| Safety car chance per lap | 0 | 0.015 (≈ 1 per 55–70 laps) | 0 |

---

## 13. Engineering decisions and trade-offs

| Decision | Why | Alternative rejected |
|---|---|---|
| Node relay between game and browser | Browsers cannot use UDP; one normalised protocol for every source | Electron app (heavier, no tablet use) |
| WebSocket JSON with batching | Simple, debuggable; batching solves the message rate | Binary protocol: smaller, but harder to debug, and JSON was not the bottleneck |
| Back-pressure by dropping frames | The relay must not run out of memory when a tab sleeps | Unbounded queue |
| Shared TypeScript types | The protocol cannot drift between relay and UI | Hand-kept docs |
| Ring buffer for live traces | Fixed memory, O(1) push, no GC churn at 60 Hz | Arrays with `shift()` (O(n)) |
| Distance grid of 2 m | Laps compare by place; fixed-size typed arrays | Time alignment |
| Models in the UI, not in the relay | They read lap records the browser already has, and recalculate when the driver changes a profile | Server-side analytics |
| Evidence summary at 1 Hz through a ref | A per-render summary stalled 16× replays | Recompute per frame |
| Kalman instead of linear regression | Online, uncertainty, rate drift, missing laps | OLS (no uncertainty of a changing rate) |
| Monte Carlo with common random numbers | Comparison between options converges with 1,000 runs | Independent runs (10× more runs for the same precision) |
| Rule-based coach comment | Reproducible, every sentence is backed by a number | LLM (may invent facts) |
| Own Salsa20 | 80 lines, tested, no native dependency | Library |
| Seeded RNG | Deterministic tests, same answer for the same data | `Math.random` |
| No Pacejka for GT7 | No slip angles in the data | Fitting unobservable parameters |
| No new dependencies without the owner's approval | Small attack surface, small bundle | — |

**Performance story** (good for "tell me about a hard bug"): at 16× replay the PDF showed an
ideal lap 4 s under the best and an apex 101 km/h too fast. The root cause was not the maths: the
relay dropped frames when a client's buffer passed 256 KB, and the lap resampling interpolated
straight through the holes. The fix had three parts: batch frames every 16 ms, raise the drop
limit to 8 MB, and reject any lap with a frame gap over 1.5 s. The relay's own recording was
complete all along, which is how the cause was found.

**Lap time story**: GT7 showed a 1:30.979 best lap that the analysis did not have. The
frames-only import timed laps by the recorder's clock (up to 1 s off) and cut the last lap. The
fix ran the raw packets through the live pipeline, so imported and live lap times are identical.

---

## 14. Testing and how the work was done

- **Unit tests** with `node --test` in both packages:
  - relay: Salsa20 against a reference keystream; encrypt → decrypt → parse of GT7 packets; the
    normaliser (lateral G from yaw rate, paused packets dropped); the lap tracker with restarts;
    imports of synthetic RTLG files, CSV logs and GT7 `packets.bin` (official lap times, laps
    renumbered across restarts); the demo race (realistic lap times, one pit stop, a chequered
    flag); OpenF1 timelines;
  - UI: every model on **synthetic laps where the right answer is known**, for example a 0.2 s/lap
    degradation must be recovered within 0.02 s, a rising rate must be flagged as a cliff, a car
    built with a known understeer gradient must be measured as such, a corner braked in a straight
    line must be found.
- **Why synthetic data**: with real data you cannot tell a wrong model from an unusual lap. With a
  generator you control the truth, and the test says exactly what the model must recover.
- **Deterministic randomness**: every random generator is seeded, so a failing test fails the same
  way every time.
- **Fake console**: `npm run fake-gt7 -w @racing/relay` pretends to be a PS5 (answers the heartbeat
  with encrypted packets), so the whole GT7 path can be run without a console.
- **Type checks** across workspaces and Prettier in CI style (`npm run typecheck`,
  `precommit-format`).
- **Reviews**: the owner reviewed PDFs like a client. Each finding was checked against data first;
  for example, OCR artefacts in the reviewer's copy were confirmed with `pdftotext` before anything
  was "fixed".
- **Process**: one pull request per request, README updated in the same PR, small commits, no
  dependency without approval.

---

## 15. Known limits

- GT7 offsets for the quaternion, road plane, clutch and aid flags are from community docs and
  are not checked on a real PS5. GT7 has no ABS flag.
- Steering full lock = π/4 is an assumption.
- Car profiles, compound traits and pressure windows are typical values, not measured for a car.
- Sectors are equal thirds by distance, not the official sector lines.
- No source gives track limits, so the road is estimated from the laps.
- Lateral G in GT7 comes from the same gyro as yaw rate, so the sideslip rate β̇ is always zero
  there; the body slip angle from the quaternion is used instead.

---

## 16. Quick answers

**Why 60 Hz?** GT7 sends 60 packets a second, and screens refresh at 60 Hz.

**Why 0.03 s per litre?** It is the usual rule of thumb for GT cars (about 0.035 s/kg × 0.74 kg/L).
The demo car's physics gives the same number, so the models are consistent.

**Why 107 %?** The F1 qualifying rule: slower than that is not race pace (traffic, a mistake, an
in-lap).

**Why a 3σ gate?** For a normal distribution 99.7 % of laps are inside 3σ. A lap outside is far
more likely an incident than noise.

**Why 1.4826?** It scales the MAD to the standard deviation of a normal distribution
($1/\Phi^{-1}(0.75)$).

**Why the median and not the mean?** One bad lap (pit lane, cut) moves the mean a lot and the
median not at all.

**Why 1,000 Monte Carlo runs?** With common random numbers the error of the difference between
options is small; 1,000 runs take a few milliseconds and the ranking is stable.

**Why half the pit loss under a safety car?** The field drives about 40 % slower, so the time lost
in the pit lane relative to the cars on track is about half.

**What is the understeer gradient?** The extra steering angle per G of lateral acceleration
beyond what the geometry asks for. Positive = understeer.

**Why fit without an intercept?** Straight driving ($\kappa = 0$, $a_y = 0$) needs no steering;
an intercept would only absorb a steering offset.

**Why EMA α = 0.25?** A time constant of ≈ 4 samples (60 ms) removes differentiation noise without
visibly shifting braking points.

**Why 2 m grid?** Fine enough (24 ms at 300 km/h), and a 4 km lap is 2,000 points per channel,
which is cheap.

**Why the friction circle in the demo?** Without it the simulated driver would brake in a straight
line and accelerate fully at the apex, which no real driver does, and the trail-braking model
would have nothing to find.

**How would you test this?** The relay has `node --test` suites: Salsa20 against a reference
keystream, encrypt → decrypt → parse, the lap tracker with restarts, imports of synthetic RTLG and
GT7 packet files, the demo race (realistic laps, a pit stop, a chequered flag). The UI models
have unit tests with synthetic laps where the right answer is known (for example, a known
degradation rate of 0.2 s/lap must be recovered within 0.02 s, and a rising rate must be flagged
as a cliff).

**Why WebSocket and not HTTP polling or SSE?** Polling at 60 Hz is wasteful and adds latency.
Server-Sent Events are one-way; the UI also sends commands (start a source, change playback speed),
so a bidirectional socket keeps one connection for both.

**Why JSON and not a binary protocol?** It was measured not to be the bottleneck once frames were
batched. JSON is readable in the browser's network tab and in the recordings. A binary format
(for example typed arrays per batch) is the next step if the frame rate grew.

**Why typed arrays?** Fixed memory, no per-sample objects, no garbage collection pauses, and fast
numeric loops. A lap of 4 km on a 2 m grid is 2,000 floats per channel.

**Why `useSyncExternalStore`?** It is React's supported way to read an external, mutable store
without tearing, and it lets each component choose how often it re-renders.

**How does a 64× replay not freeze the page?** Frames are batched every 16 ms, the store absorbs
them without React, charts poll at 15 Hz, the meta notifications are coalesced to 5 per second,
and the heavy setup evidence is summarised once a second.

**What happens when the relay restarts?** The socket reconnects with exponential backoff (500 ms
up to 5 s). Laps already recorded are in IndexedDB and survive a page reload.

**How would this scale to many users online?** Today one relay serves one LAN. For a hosted
version: one room per session on the server, authentication, a binary protocol, server-side
recording to object storage, and the models moved to a Web Worker so the UI thread only draws.

**What would you do next?** Verify the unverified GT7 offsets on a real PS5; real sector lines
from a track database; move the models to a Web Worker; end-to-end tests with Playwright on the
fake console; a binary frame protocol.

**What was the hardest bug?** Frames dropped silently at 16× replay, which made the PDF report
impossible numbers (section 13). The maths was right; the data had holes. The lesson: check the
data before the model, and make any lossy step loud (a lap with a gap is now rejected).
