# Race Telemetry

Real-time sim-racing telemetry dashboard and race engineer's toolbox. A game, a real F1 race or a
recorded file feeds a small Node.js relay; the relay turns every source into one frame format and
streams it over WebSocket to a React dashboard. The dashboard charts 60 Hz telemetry with ECharts
without re-rendering React at 60 Hz, records every lap on a distance grid and turns the laps into
analysis: delta to the best lap, ghost lap, corner-by-corner comparison, trail braking, tyre
degradation, pit window, setup advice and a post-session debrief. The UI speaks English and Ukrainian.

```
Gran Turismo 7 (PS5, UDP + Salsa20) ──┐
OpenF1 historical F1 races ───────────┤
Demo race (simulated GT3 race) ───────┤
Uploaded raw data (CSV, recorder) ────┼──► relay (Node.js) ──WebSocket──► dashboard (React + ECharts)
Relay recordings (replay) ────────────┘        │                              │
                                               └── data/sessions/*.ndjson.gz  └── laps in IndexedDB
```

**Live demo:** https://veronikalushchik.github.io/Racing/ (the demo race runs in the browser; see
[Online demo](#online-demo-github-pages)).

![Driver page](docs/screenshots/driver-export.png)

A detailed description of the project in Ukrainian, with the physics and maths behind every metric,
is in [docs/race-telemetry-uk.pdf](docs/race-telemetry-uk.pdf).

A guide for explaining the project in an interview (architecture, every formula and constant, and
why each was chosen) is in [English](docs/interview/project-guide.en.md) and
[Ukrainian](docs/interview/project-guide.uk.md), also as PDF
([en](docs/interview/project-guide.en.pdf), [uk](docs/interview/project-guide.uk.pdf)). Rebuild the PDFs after
editing the guides: `npm install --no-save katex@0.16.11 marked@12.0.2 && node docs/interview/build-pdf.cjs`.

## Data sources

| Source | Where the data comes from | What you get |
| --- | --- | --- |
| **Gran Turismo 7** | PS5/PS4 in the same LAN. The relay sends a heartbeat to UDP 33739 and decrypts the Salsa20 packets arriving on 33740 (~60 Hz). | Speed, RPM, gear, pedals, clutch, steering, position, velocity and orientation (body slip angle β, roll, pitch), road plane under the car (gradient, banking), body height, wheel speeds, suspension travel, yaw rate, traction control (TCS) and stability control (ASM) at work, tyre temps (one per tyre), water/oil temps, oil pressure, turbo boost, fuel and tank size, car code, race length, shift light and rev limiter, laps. No ABS flag. G-forces and lap distance are derived. |
| **Formula 1, real races** | [OpenF1](https://openf1.org) historical API (free, no key). One driver's race is downloaded once, cached in `data/f1/cache`, and replayed as if live. | Speed, RPM, gear, throttle, brake on/off, DRS, race control (safety car, VSC, red flag), position on track, laps with sectors, tyre compounds, weather, the whole field with gaps. |
| **Demo race** | Built-in race simulation: a GT3 sprint (10/20/30 laps) on a fictional 3.8 km circuit, nine rivals on their own pit strategies, weather that changes, a chequered flag. Plays at up to ×64, so a 20-lap race takes about half a minute. | Every channel, with the shapes and trends of real driving (see [Demo race](#demo-race)). Works anywhere. |
| **Upload race data** | Raw files on the **Upload data** page: CSV/TSV logs (raw GT7 60 Hz loggers, MoTeC, SimHub, Second Monitor exports), the telemetry recorder's `session.json` + `frames.bin` (GT7, Assetto Corsa; for GT7 add `packets.bin`, which carries the game's own lap times), or a relay recording (`.ndjson.gz`). | Every channel in the file: laps with sectors, pit stops, track map, ghost lap, the full debrief. |
| **Replay** | Sessions the relay recorded (live GT7, demo, imported files). | Whatever the original source had. |

Each source announces its capabilities, so panels a source cannot fill are hidden or say so.

**Car and track identity.** GT7 sends a car code: the car class profile and the setup sheet are
remembered per car and picked again when that car is back on track. Another car, or two full laps
in a row that do not match the learnt track length (another track), start a new session, so laps of
different cars or tracks never mix. **Safety cars** (OpenF1 race control) mark the laps they touch as
neutralised: those laps do not count for pace, degradation, consistency or track limits, and a
safety car out now is part of every simulated race in the strategy.
Live Assetto Corsa / ACC is not supported: on PS5 they expose no telemetry (on PC they use Windows
shared memory, which could be added later as another source). Their recorded files can be opened.

## Pages

Pages are cut by who reads them, and each page stacks its sections instead of hiding them in tabs.

### Driver

Speed, pedals, gear and RPM traces (10/30/60 s window, mouse-wheel zoom and pan), live readout with
the delta to the best lap, pedal bars, G-G diagram (last 6 s) and a mini track map with the car on
it. Replays and the demo race play at up to ×64, F1 races up to ×16.

**Video overlay export:** any recorded lap can be exported as a real-time WebM (VP9 with alpha,
1920 × 640, or on a green screen) or as a PNG, to lay over the onboard video of that lap.

![Overlay frame](docs/screenshots/overlay-frame.png)

### Car

- **Condition now:** tyre temperatures (and tyre pressures from logs) against the windows of the car
  class (GT3 / F1 / Road), brake temps and brake bias, fuel with the share of the tank, engine
  (coolant, oil, oil pressure with a low-pressure warning, turbo boost), wheel slip (locking /
  wheelspin) and ride height per wheel, and **Body and road**: body slip angle β, roll, pitch, body
  height, road gradient and banking, DRS, ERS battery and damage, whatever the source sends.
- **Tyre wear:** fuel-corrected degradation per lap tracked by a Kalman filter over the stint: laps
  in traffic are dropped as outliers, a rising rate is flagged as the tyres falling off, and the
  forecast band widens the further it looks. Plus laps left before the tyres leave their
  temperature or wear window.
- **Setup advice:** balance by corner phase (entry / mid / exit) from steering against the curvature
  the car follows (samples on a road banked more than 3° or steeper than 4° are left out, since
  gravity shows up as G there), front/rear locking, wheelspin, bottoming, tyre balance and running
  tyre pressure against the window of the car class, each turned into one
  setup change to try, with alternatives and a confidence level. An understeer gradient (°/G) fitted
  with the bicycle model, separately for slow and fast corners, tells mechanical balance from aero
  balance and gives the characteristic or critical speed. Findings that want opposite changes do
  not contradict each other: a car that both snaps at the rear and pushes on entry keeps the
  brake balance forward (the push is usually turning in too early on a light rear, a line to fix),
  and in general the stability finding, else the stronger one, keeps the setting. When the rear
  snaps at turn-in while the car pushes deeper into the entry, that is read as a turn-in that is
  too abrupt: brake balance and the braking diff are left out of both findings (either would swap
  one problem for the other) and the advice points at releasing the brake more gradually.
  The understeer gradient is shown twice on purpose: from the steering (whole car, steady corners
  without pedals) and, with full data, from the tyre slip angles (tyres only, closer to the limit);
  the vehicle model says which way they differ.
- **Vehicle model:** the richer the data, the richer the model. With no steering at all (GT7) it reads
  only what the car's motion shows (body slip, roll, pitch) and gives no balance figure; with steering
  only it is the bicycle model above; with a yaw rate it adds the yaw response time (how long the car takes to follow the
  wheel, slow and fast corners) and the rear stepping out on entry or exit (measured from the body slip
  angle when the source sends one, as GT7 does); with suspension travel, roll and pitch per G, or,
  without it, from the car's attitude with the road banking and gradient taken out; with wheel or body
  heights, the aero platform (how far the car sits down at 200 km/h; no figure when the body rises
  with speed, which downforce cannot do); with slip angles and tyre loads (full data, e.g. a real race log) it fits a
  tyre curve per axle and finds the weight, weight distribution, downforce and aero balance, the
  lateral load transfer split and which axle runs past its grip peak first. Each finding can turn
  into setup advice (lazy turn-in, snap on entry/exit, soft roll or pitch, front or rear tyres
  saturating).
- **Driver aids (ABS, traction control, stability control):** when the source says the aid is
  intervening (GT7 TCS/ASM flags, ABS/TC columns in a log, the demo car), the advisor counts how often:
  ABS in hard braking, TC on the throttle, stability control in corners. Slip the aid is holding at the
  limit is not reported as a lock-up or wheelspin (wheel speeds cannot tell the two apart). A wheel
  locks only past 15% slip and spins past 10%: a tyre grips best at 8–15% under braking, so a lower
  limit read every hard stop on GT7 (no ABS flag) as locking. Tyres count as cold or overheating only
  when both axles are out of the window; hot fronts over cold rears are a balance finding. An aid
  working often gets its own advice instead: ABS → brake balance to the rear, TC → mechanical
  traction first, then a TC level lower, stability control → settle the rear on power.
- **Setup sheet:** GT7-style setup per car and track (including tyre pressures and the traction
  control level), picked automatically for the car and track on screen, stored
  in the browser; advice then gives exact values (e.g. "ARB rear 5 → 4", "TC 3 → 2").

![Car page](docs/screenshots/car-page.png)

### Analyst

- **Session debrief:** best, ideal and theoretical lap, average and spread, lap-time chart, corners
  table (where the best lap lost time to your own fastest version of each corner), pedal shares
  (full throttle, braking, coasting, overlap), driving findings and a ranked "how to go faster" list.
  Overlap counts only when both pedals stay on for 0.5 s or more: a 4 Hz source with an on/off brake
  (OpenF1) otherwise shows a crossing at every braking zone. Consistency compares each clean lap with
  the best lap of its own stint (a run of one compound), so inters on a wet track and slicks on a dry
  one are not counted as the driver failing to repeat a lap.
  The lap table lists every lap the source timed. Laps with no usable telemetry (GT7's first lap
  after a restart starts on the move; a lap recorded only in part) keep their time and are marked
  "no telemetry". Lap numbers a restart gave up before the line are named under the table, since
  GT7 keeps counting laps across restarts.
  Findings include **gear changes**: full-throttle upshifts well before the shift light, time on the
  rev limiter, the limiter in top gear on most laps (gearing too short), and corners whose exit is
  driven flat out at low revs (one gear too high). The shift light and limiter come from GT7; for
  other sources they are estimated from the highest revs and only the early-shift and gear findings
  are given.
  A banner offers the report as soon as a session ends.
- **Engineer's comment:** three or four plain sentences at the top of the debrief and on the first
  page of the PDF: the biggest lever (a corner and what the fastest pass did there, or consistency),
  the next one, a driving habit (brake markers, brake release, overdriving the entry), the first
  setup change to try and how the pace moved over the session.
- **Driver, car and track:** typed on the debrief per session (the last driver name is reused) and
  printed in the PDF header, e.g. "Driver · Porsche 911 GT3 R · Spa-Francorchamps".
- **Tyre choice:** which compounds and how many stops for a race of N laps (the race length from the
  source, editable). Pace on fresh tyres, loss per lap of tyre age and tyre life (laps to the wear
  limit) are measured for every compound driven; the others are estimated from it. Every plan with
  0–2 stops is costed (laps, pit loss and out-lap, stints within the tyre life; two compounds are
  mandatory for F1), best first, plus the compound for one fast lap. When the data names no
  compound (GT7, most logs) the debrief asks which tyres were on.
- **PDF report:** **Export PDF** on the debrief lays the whole analysis out on A4 (cover numbers,
  priorities, lap times with fuel, tyres and wear, driving, best lap against a typical lap, corners,
  track and lines, trail braking, balance and setup advice, vehicle model, setup sheet, conditions,
  method, tyre choice). The report is laid out off screen and the relay prints it with Puppeteer; the
  button just downloads the file. If Puppeteer's own Chrome is missing, the relay uses the Chrome
  installed on the computer; a failed export shows the relay's reason under the button. The PDF
  loads Inter and JetBrains Mono from Google Fonts (the only hosts the PDF page may reach), so
  Cyrillic and Greek letters (β, μ, α) print the same on every machine. Setup rows left empty are
  not printed; the corners table carries its units (m, s, km/h) and never wraps a value. Example: [docs/session-report-example.pdf](docs/session-report-example.pdf).
- **Lap by lap:** per-lap numbers (top/min/avg speed, gear changes, max and average cornering G,
  fuel used, tyre temps) and a corner × lap matrix of time lost.
- **Braking and trail braking:** for every braked corner of the best lap: where the brake comes off
  against the apex, how much of the braking is done while turning, how fast the pedal is released,
  and how the lap that drove that corner fastest did it. Brake gone more than 30 m before the apex is
  an early release (the car coasts to the apex), even when the braking started while turning.
  Brake point and apex speed spreads are robust (1.4826 × the median absolute deviation), so one
  missed braking does not read as guessing the marker on every lap. The speed trace compares the best
  lap with the median clean lap (laps over 107% of the best left out).
- **Track map with lines:** the road is estimated from the clean laps (no source sends track limits:
  centre = mean path, width = how far the laps spread plus a margin, at least 12 m) and drawn with its
  edges; on top the line of the chosen lap, the best lap, or all clean laps. A lap that leaves the
  others by more than 12 m (the pit lane, a trip into the run-off) does not shape the road. A real road
  is only a few pixels wide on a whole circuit, so the map draws it wider (about 24 px, less in tight
  corners) and places every line at the same share of the width: the driver's line is seen against the
  edges. A table lists where the lap's line was furthest from the best lap's, in true metres. Zoom with
  the wheel, drag to pan.
- **Lap against lap:** ghost lap overlay by distance with a delta trace and a corner-by-corner insight
  table, plus a track map coloured by where time is gained or lost.
- **Timing:** laps, sectors and the field with gaps.
- **Race strategy:** pit window (where you rejoin after a stop, clear air or traffic), the undercut
  against the car ahead with the chance it works, a Monte Carlo simulation of the rest of the race
  that picks the best lap to stop (with safety cars; a safety car out now is certain in every run; the
  fuel in the car rules out stops it cannot reach, and staying out when it does not last), laps left
  from the race length the source gives, and weather: OpenF1 readings, demo weather, or manual input for GT7, with the
  track temperature trend and what it means for tyres.

![Session debrief](docs/screenshots/analyst-debrief.png)

| Lap against lap | Trail braking |
| --- | --- |
| ![Ghost lap](docs/screenshots/open-recorded-file-ghost-lap.png) | ![Trail braking](docs/screenshots/trail-braking.png) |
| **Track map** | **Pit window** |
| ![Track map](docs/screenshots/track-map.png) | ![Pit window](docs/screenshots/pit-window.png) |
| **Tyre degradation** | **Weather** |
| ![Tyre degradation](docs/screenshots/tyre-degradation.png) | ![Weather](docs/screenshots/weather-demo.png) |
| **Understeer gradient and setup advice** | **Vehicle model (full data)** |
| ![Setup advice](docs/screenshots/setup-gradient.png) | ![Vehicle model](docs/screenshots/vehicle-model.png) |
| **Road and driving lines** | **PDF report** |
| ![Track lines](docs/screenshots/track-lines.png) | ![PDF report](docs/screenshots/report-pdf.png) |

### Data source

Pick a source, start and stop it, pick a replay. The playback speed of every non-live source is
changed on the Driver page.

### Upload data

A page of its own for raw race data. Drag the files onto the field (corner marks light up) or click
it to choose; each file shows as a card with its type, what the page thinks it is and its size, uploads with a progress bar and then reports what the relay found: valid laps, best
lap, pit laps, track length, samples, and which channels the file has, each with what it fills on the
dashboards (hover a channel). **Watch on the Driver page** replays it at the chosen speed, **Open the
analysis** plays it at ×64 straight into the Analyst page. Earlier uploads are listed and open again
without uploading twice.

How raw logs are read:

- **CSV / TSV** with a header row; metadata lines above it (`Venue,Magione`), a units row under it and
  units in brackets (`Speed [km/h]`) are understood, and so is gzip. Column names are matched by
  aliases (`t_s`/`time`, `speed_ms`/`speed`, `x`/`z` or `x`/`y`, `last_lap_ms`, `tyre_fl`,
  `wheel_fl`…), units by name or size: pedals as 0–1, % or 0–255 bytes, yaw rate in °/s or rad/s, slip
  angles in ° or rad, tyre loads in N or kN, suspension in m, cm or mm. Aid activity columns
  (`abs_active`, `tc_active`, `asm_active`…) are read as on/off or a strength.
  Tyre pressures (`tyre_pressure_fl`… in psi, bar or kPa, to kPa), brake bias (`brake_bias`, 0–1 or %
  front), ERS store, damage, turbo boost and oil pressure are read when present.
- **Laps** come from the lap counter, the lap position, or, without one, from where the car crosses
  the line: a log that starts and ends on the line keeps its first and last laps, and a single closed
  lap logged with the counter at 0 (a teammate's best lap) counts as lap 1.
- **Pit stops**: fuel going up or the car standing still for 8 s marks a pit lap.
- **Packet loss**: a gap where the car moved as far as its speed says is bridged, not treated as a reset.
- **Lateral G** without a G channel comes from speed × yaw rate, else from the change of heading
  measured over at least 50 ms (longitudinal G too), since recorders stamp samples in bursts.

For example the course file `race_gt7.csv` (12-lap GT7 race at 60 Hz) reads as 12 laps, best 1:26.005,
laps 6–7 marked as the pit stop, track 3.87 km.

![Upload data](docs/screenshots/upload-page.png)

## Demo race

The demo is a small race simulation rather than a scripted loop, so every page has data that behaves
like real driving:

- **Car:** a point mass with a friction circle, downforce (+40% grip at 270 km/h), drag and a 290 W/kg
  power curve. Each lap's speed profile comes from the corner limit, a forward pass for traction and
  a backward pass for braking, so the traces show trail braking into the apex, progressive throttle
  on exit and a gear/RPM sawtooth from a six-speed gearbox.
- **Driver:** consistent habits a coach would spot (one corner braked early, one taken too slowly, one
  where pace comes and goes), lap-to-lap noise, a slow first lap, and occasional mistakes: lock-ups,
  running wide, a trip over the kerbs that invalidates the lap.
- **Tyres and fuel:** tyres warm up from 48 °C, heat with load and slip, wear faster when overheated
  and lose grip with wear and temperature, so lap times fade and temperatures creep up over a stint;
  fuel burns ~2.7 L a lap and its weight costs about 0.03 s per litre. Brakes heat to 550–650 °C at the
  front; suspension shows aero squat, pitch, roll, bumps and kerbs.
- **Race:** one pit stop at half distance (24 s in the box, 60 km/h pit lane) from mediums to softs,
  nine rivals with their own pace, compounds, degradation and stop laps, standing start, positions and
  gaps, and a chequered flag that ends the session and opens the session report.
- **Weather:** the sun heats the track for a quarter of an hour, then clouds cool it by several
  degrees while humidity and wind rise.

![Demo race, Car page](docs/screenshots/demo-race-car.png)

## Models

All of them live in `packages/ui/src/engines/racingMath/` as pure functions with unit tests.

**Tyre degradation: Kalman filter** (`kalmanTrendModel.ts`, `tyreDegradationModel.ts`). Each clean
lap's time minus the fuel it carried (`z = t − fuel · 0.03 s/L`) measures a two-number state: the
pace at the current tyre age and the time lost per lap of age.

```
x = [pace, rate]ᵀ      x_k = F·x_{k−1},   F = [[1, 1], [0, 1]]      z_k = pace_k + v,  v ~ N(0, R)
P_k = F·P·Fᵀ + Q       S = P₀₀ + R,   K = P·Hᵀ / S,   x += K·(z − pace),   P = (I − K·H)·P
```

- `R` (lap noise) comes from the laps themselves: the robust spread (MAD) of first differences
  (÷√2) and second differences (÷√6), whichever is smaller, so neither a slow lap nor a cliff inflates it.
- `Q` lets the pace drift 0.02 s and the rate 0.01 s per lap, which is what lets a cliff show up.
- A lap more than 3σ from the prediction (`ν² > 9·S`) is an outlier and skipped. Two in a row on
  the same side mean the car really changed: the second is accepted and `P` is scaled by `ν²/S`
  (fading memory) so the filter catches up.
- A Rauch–Tung–Striebel smoother draws the trend line through the stint; the forecast band is
  `±2·√(P₀₀ + R)` and grows with every lap ahead.

**Pit stop: Monte Carlo** (`strategySimulationModel.ts`). 1000 races are played for every stop lap
with the same random draws (common random numbers): pace and rate from `N(x, P)` of the filter, lap
noise `N(0, R)`, and a safety car that starts on a green lap with probability λ and lasts 2–4 laps.
Stopping after `k` laps with tyres `a` laps old, lap `j` costs `pace + rate·j` on the old set and
`pace + rate·(j − k − a)` plus the warm-up loss on the new one. The stop costs the pit loss, or half
of it under a safety car. A safety car on track now neutralises the next 2 laps (VSC: 1) in every
race. With fuel data, stops later than the fuel lasts and the no-stop option are dropped when the
fuel does not reach them. The stint starts at the last stop that changed tyres (wear went down or the
compound changed): a refuel or a drive-through keeps the tyres' age. The result per stop lap: expected loss against the best one, its 10–90%
range against the best in the same race, and the share of races it won. Without noise the optimum
is `k = (L − a) / 2` for `L` laps left, which the tests check.

**Tyre choice** (`tyreChoiceModel.ts`). Per compound, a line through the fuel-corrected clean lap
times against tyre age (the out-lap and laps 2% off the median left out) gives the fresh pace `p_c`
and the loss per lap `d_c`; the wear trend gives the life `L_c`. The line needs 4 clean laps over
3 or more tyre ages, `d_c` is capped at 1% of the lap time and `p_c` stays within 2% of the fastest lap
driven: two laps of a drying Melbourne race once read +3.7 s a lap and a fresh medium 22 s under the
best lap. With fewer laps the compound's pace is its fastest lap and `d_c` a typical 0.1% of the lap
(× the compound's wear). A compound not driven is estimated
from the best-measured one: softs 0.8% quicker with 1.5× the wear (and so 1.5× `d`, 1/1.5 of the life),
hards 0.7% slower with 0.65× the wear. A stint of `n` laps costs `n·p_c + d_c·n(n − 1)/2`, a stop the
pit loss plus the warm-up loss; all compound sequences and splits with 0–2 stops are searched.

**Undercut chance** (`pitWindowModel.ts`). The gain of stopping `n` laps earlier, `n·d·a − warm-up`,
is linear in the rate `d ~ N(μ, σ²)`, so `P = Φ((n·μ·a − warm-up − gap) / (n·a·σ))`.

**Understeer gradient: bicycle model** (`setupAdvisorModel.ts`). In a steady corner the steering is
`δ = L·κ + K·a_y`. With curvature `κ = a_y / v²` and the wheel angle known only up to the steering
ratio, every steady sample (no brake, |a_y| ≥ 0.15 G) goes into a least squares fit
`δ = c₁·κ + c₂_b·a_y`, with one `c₂` per speed band (under 110, 110–160, over 160 km/h). Then
`K = L·c₂/c₁` (° per G, `L` is the wheelbase of the car profile), characteristic speed
`v_ch = √(L·g/K)` for an understeering car and critical speed `v_cr = √(−L·g/K)` for an oversteering
one. Springs and bars act at every speed and wings grow with `v²`, so when `K` in fast corners is
0.5 °/G or more away from slow corners, the advice moves the aero balance instead of the bars.

**Yaw response: dynamic bicycle model** (`vehicleDynamicsModel.ts`). The yaw rate follows the
steady-state value with a first-order lag, `τ·ṙ + r = r_ss`. The input is the steering rate times speed
(`v·δ̇`, what the steady model turns into yaw acceleration) and the output the yaw acceleration
corrected for the change of speed (`ṙ − r·v̇/v`). Cross- and auto-correlation over ±0.6 s give the
impulse response, and `τ` is the grid value whose first-order response fits it best. Above 0.2 s the
car is lazy on turn-in. The rear stepping out is read from the body slip angle when the source sends
it (GT7: the angle between the car's heading, from its orientation quaternion, and its velocity; the
rear axle slip angle `α_r ≈ b·κ − β·sign(a_y)` (b ≈ 1.35 m; β, roll, banking and lateral G share one
"right", so at speed β points out of the turn and both terms add up) on entry or exit is 3° more than the
median the car holds mid-corner, since a car at the limit always runs some rear slip), else from the yaw rate against a measured
G sensor (`r − a_y/v` above 2 °/s).

**Gear changes** (`gearShiftModel.ts`). On the 2 m grid an upshift is a step of the rounded gear
under full throttle; the revs just before it are compared with the shift light (early: below 90%).
Revs at 98.5% of the limiter or more under full throttle count as time on the limiter, and a run of
40 m or more on it in top gear means the gearing is too short. After each apex the first full-throttle
point below 55% of the shift light in second gear or higher, on most laps, means one gear too high.

**Roll, pitch and load transfer.** GT7's "suspension height" grows as the spring compresses (it rose
20 mm per G of braking at the front on real data), so the relay turns it into a height around 0.3 m;
only differences mean anything. Roll per G is the left–right suspension difference against lateral
G, or, without suspension data, the body roll angle minus the road banking against lateral G (pitch
likewise, minus the gradient). Body height against `v²` and longitudinal G gives the aero platform; dive and squat per G come from a regression on longitudinal G and `v²`, so downforce squat is not
counted as pitch. With tyre loads: `ΣFz = W + k·v²` and the front share give weight, weight
distribution, downforce at 200 km/h and aero balance; the slopes of the left–right load difference
per axle against lateral G give the lateral load transfer distribution (LLTD).

**Tyre model: Magic Formula** (with slip angles and tyre loads). Per axle, the friction used
`μ = |a_y|·m·g·share / Fz` against slip angle is fitted with `μ = D·sin(C·atan(B·α))`, `C = 1.9`;
the peak slip is searched on a grid and `D` comes in closed form. The share of hard-cornering samples
past the peak shows which axle saturates first; the slope of `α_f − α_r` against G is the understeer
gradient measured at the tyres.

## How laps are kept honest

- **Distance grid.** Every completed lap is resampled every 2 m of lap distance, so laps can be
  compared point by point. GT7 has no lap distance: the relay learns the track path from the first
  lap driven from the line to the line, and from then on each frame's lap distance is its place on
  that path (`relay/src/pipeline/trackPath.ts`). Before the path is known it integrates speed. An
  import runs the packets twice, so every lap of the file is placed on the path. Each lap is then
  stretched to the track length (at most ±5%) before resampling.
- **What a GT7 lap is.** Only the lap counter going up by one means the car crossed the line; the
  lap time is then GT7's own last-lap time. A restart (the counter back to 0 or 1) leaves the lap in
  progress unfinished: it gets no time and is not listed. GT7 starts the first lap of a run on the
  move, away from the line (on the 2026-12-09 recording 120 m past it, 3 800 of 3 917 m), so that
  lap keeps GT7's time but is not a flying lap and does not count for the best lap, like in GT7.
  A lap whose line crossing fell in a recording hole (the previous lap ran to the line, the next one
  picks up within 350 m) is still timed from the line: the relay back-dates its clock by the distance
  already driven, and the page keeps the missing start as a hole.
  A load in the middle of a lap (a rewind) or a jump of the car makes the lap invalid. The audit
  behind these rules, on a real GT7 recording, is in `docs/audit/lap-data-audit-2026-12-11.uk.md`.
- **GT7 clock and G.** The relay times GT7 packets by their id (59.94 a tick), not by when they
  arrived: the recorder stamps them in bursts, and a speed change over 1 ms read as several G.
  Lateral G is how fast the velocity vector turns (v²/R), not speed × yaw rate, which in a slide or
  a spin read 7 G for a car pulling under 2.4 G.
- **Brake points.** A corner's brake point is the start of the last firm brake zone (at least 30%
  pedal) before the apex; releases under 6 m do not split a zone. A dab after the main stop is not
  a brake point. Two laps whose brake points differ by more than 60 m took the corner differently,
  and the coach says nothing about braking later or earlier there.
- **Lap quality.** A "lap" shorter than 20 s or 400 m, covering less than 90% of the track, or with an
  average speed above the top speed (a reset) is not a lap and is dropped. Laps cut by a return to the
  pits are invalid; laps that start in the pit lane are pit laps. Clean laps (valid, not pit, within 107%
  of the best) drive pace and consistency numbers.
- **Neutralised and cut laps.** Laps behind a safety car, VSC or red flag are invalid for pace but not
  counted as track limits; neither are pit laps.
- **Persistence.** Laps survive a page reload (IndexedDB, last 10 sessions), with the best lap and the
  live delta reference restored from them. Learned track outlines
  are kept per game in `localStorage`, picked by track name or by the shape of the last 8 s of driving.

## Run it

Requires Node.js 20+.

```bash
npm install
npm run relay        # relay on http://localhost:8787 (WebSocket /ws)
npm start            # dashboard on http://localhost:5173
```

Open the dashboard, pick a source on **Data source** and press **Start**.

- **GT7:** enter the PlayStation IP (PS5: Settings → Network → Connection status). The relay must run
  on a computer in the same network. No console at hand? Run `npm run fake-gt7 -w @racing/relay` and
  use `127.0.0.1`; it emulates the console with encrypted packets.
- **F1:** choose season, race and driver. The first start downloads the data (one request at a time,
  OpenF1 is rate limited); later starts are offline. Pre-download from the command line:
  `npm run f1:fetch -w @racing/relay -- --year 2024`, then `-- --session <key> --driver <number>`.
- **Demo race:** pick the race length and speed on the **Demo race** card; at ×64 a 20-lap race is
  over in about 30 s and the session report is ready.
- **PDF report:** `npm install` downloads Chrome for Puppeteer (about 170 MB, once). If that was
  skipped, run `npx puppeteer browsers install chrome` in `packages/relay`, or point
  `PUPPETEER_EXECUTABLE_PATH` at an installed Chrome / Chromium.
- **Raw data:** open **Upload data**, drop a CSV log, `session.json` + `frames.bin`
  (+ `packets.bin` for GT7), or a `.ndjson.gz`. With `packets.bin` the GT7 packets go through the
  same pipeline as the live source, so lap times are GT7's own last-lap times, laps keep
  counting across restarts and laps given up by a restart are left out. Without it, laps are timed by the recorder's clock (up to about a
  second off) and the last lap is cut where the recording stops.
  The relay converts it into a recording in `data/sessions` (listed under **Uploaded before** and
  **Replay**). The relay also answers `GET /api/imports` with the list of uploads.
- Dashboard on another device (tablet next to the wheel): `VITE_RELAY_URL=http://<relay-ip>:8787 npm start`.

### Online demo (GitHub Pages)

`.github/workflows/pages.yml` builds the dashboard as static files on every push to `main` and
publishes it to https://veronikalushchik.github.io/Racing/. Pages has no relay, so that build sets
`VITE_RELAY_URL=browser`: the demo race (`relay/src/sources/mock`) runs in the tab through
`ui/src/modules/websockets/browserRelay.ts`, which speaks the same messages as the WebSocket.
Everything that needs the relay is switched off there: GT7 (UDP), F1 (OpenF1 cache), Replay, Upload
data and the PDF export. Laps still go to IndexedDB, so the Analyst page and the debrief work.
`404.html` is a copy of `index.html`, so a reload on `/Racing/driver` opens the app.

Build it locally: `UI_BASE=/Racing/ VITE_RELAY_URL=browser npm run build -w @racing/ui`, then
`npx vite preview --base /Racing/` in `packages/ui`. Pages must be set to **GitHub Actions** in the
repository's Settings → Pages (once).

## Project layout

```
packages/
  shared/   telemetry and protocol typings shared by relay and UI
  relay/    sources (gt7, openf1, mock, replay, fileImport), lap tracker, recorder,
            HTTP (/api/imports, /api/recordings, /api/f1/*, /api/report/pdf) + WebSocket server,
            PDF printing with Puppeteer (report/pdfRenderer)
  ui/       React 18 + TypeScript dashboard: pagesConfig, SCSS modules, react-query v3,
            react-router v5, ECharts 5, XML translations (en, uk)
docs/       project description (PDF) and screenshots
```

Key places:

- `relay/src/sources/*` — every source turns its data into `TTelemetryFrame` (`shared/src/telemetryTypings.ts`).
- `relay/src/sources/gt7/` — heartbeat, Salsa20 decryption, packet parsing, derived G and lap distance.
- `relay/src/sources/mock/` — the demo race: track and car physics (`mockTrack`), driver (`mockDriver`),
  tyres, brakes, fuel and suspension (`mockCar`), rivals (`mockField`), weather (`mockWeather`).
- `relay/src/sources/fileImport/` — uploads: CSV reader (`csvFile`), recorder files (`rtlgFile`), and
  `importedSession`, which turns any table of channels into laps, pit laps and frames.
- `ui/src/modules/telemetry/telemetryStore.ts` — frames go into a typed-array ring buffer; charts read
  it on their own timer, React subscribes only to throttled values (meta changes reach React at most
  every 200 ms). The relay sends frames in batches of about one screen refresh and drops frames only
  for a page more than 8 MB behind. A stretch of more than 1.5 s without frames is a hole: the lap
  keeps it as `holes`, and corner analysis (brake points, apex and exit speed, trail braking, the
  coach) leaves out every corner whose braking, apex or exit falls in a hole, because resampling
  would invent them. A lap missing more than 25% of its time, or with a hole over 5 s, is not
  analysed. A recorder that loses packets (one GT7 recording misses 1–2 s every 17 s) still gets a
  debrief this way. What a real GT7 report got wrong and why is in
  `docs/audit/report-audit-2026-12-22.uk.md`.
- `ui/src/engines/racingMath/` — all the maths, as pure functions: delta, distance resampling, lap
  quality, ghost lap and corners, track map, tyre degradation (Kalman filter), pit window, pit stop
  simulation (Monte Carlo), weather, setup advisor, vehicle dynamics (yaw response, roll and pitch,
  tyre model), estimated road and racing lines, trail braking, lap detail and the session report.
- `ui/src/pages/report/` — the A4 report: laid out in the page, turned into one HTML document
  (charts as images) and sent to the relay, which returns the PDF.
- `ui/src/ui/common/themes.ts` — colours: Mercedes F1 team palette (Petronas teal accent, silver,
  carbon black) and a light scheme for the printed report.
- `ui/src/translations/{en,uk}.xml` — every UI string in both languages.

## Checks

```bash
npm run typecheck
npm run test:unit
npm run format
```

## Not verified yet

GT7 field offsets follow community reverse engineering and were tested with the fake console and
recorder files, not a live PS5 dump; that includes the orientation, road plane, clutch, shift light
and TCS/ASM flags added last. Setup advice thresholds and the tyre pressure windows of the car
classes may need tuning on real driving.
