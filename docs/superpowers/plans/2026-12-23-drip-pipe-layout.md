# Drip Irrigation Pipe Layout System Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build an end-to-end drip irrigation pipe layout planner for **ไร่หยด** supporting Left / Right / Center submains, per-zone Hazen–Williams hydraulic pressure checks, an interactive 2D engineering pipe blueprint, synchronized 3D pipe rendering, and one-tap PNG/A4 Blueprint + BOQ export for iPad Safari.

**Architecture:** Extract all pure pipe-routing geometry, per-zone hydraulic pressure math, 3-topology comparison, and itemized BOQ calculations into a zero-dependency ES module (`pipe-plan.js`) verified by Node's built-in `node --test` runner (`tests/pipe-plan.test.mjs`). Wire `index.html` to import `pipe-plan.js` inside `computeLayout()`, `build3D()`, `DSP.subSide`, and a new `data-dz="pipe"` design sheet with a high-DPI 2D Blueprint canvas and offscreen A4 PNG/Print exporter, and register `./pipe-plan.js` in `sw.js` for offline field access.

**Tech Stack:** Vanilla HTML5, CSS3, ES Modules (JavaScript), Canvas 2D API, Three.js (existing), Node.js 22 `node:test` + `node:assert/strict`.

**Spec:** `docs/superpowers/specs/2026-12-23-drip-pipe-layout-design.md`

## Global Constraints

- Static GitHub Pages site (`sitthisakpanngam-hue/raiyod-christmas`); zero bundler/npm build step; ES module imports must work natively in iPad Safari and offline via `sw.js`.
- Preserve all existing irrigation simulation, soil moisture balance, crop growth model, AR mode, localStorage key (`raidrop-v1`), and Christmas theme styling unchanged.
- All user-facing labels, statuses, warnings, and recommendations must be written in clear, practical Thai matching Raiyod's existing tone.
- Reuse SUT pipe capacity tables (`PE` 16–125 mm, `PVC` ½–6 in) and Hazen–Williams `C = 145`.
- Traffic-light pressure thresholds per zone: `ok` (`minBar >= 0.6 && maxBar <= 1.8 && maxTapeRun <= tapeMax`), `warn` (`(minBar >= 0.4 && minBar < 0.6) || (maxBar > 1.8 && maxBar <= 2.2) || maxTapeRun > tapeMax`), `bad` (`minBar < 0.4 || maxBar > 2.2`).

## Review Focus

1. **Irregular / concave / multi-segment rows in `center` mode**: A row whose segment lies entirely to one side of the field's horizontal midpoint `xMid` must NOT split artificially or create zero-length tape branches; its takeoff connects to the nearest submain point without NaN or negative lengths.
2. **Flat or missing elevation data (`elevOK === false` or `dz === 0`)**: Hydraulic calculations and air-release valve placement must stay finite (zero elevation head, air valve defaults to pump/header junction) without `NaN` or `Infinity`.
3. **Steep downhill slope causing over-pressure (`maxBar > 2.2` bar)**: Even when friction loss is small, gravity gain (`-Δz / 10.2`) down a steep field can exceed drip-tape burst limits; `maxBar` must catch over-pressure and flag `bad` with a pressure-regulator / PC-tape warning.
4. **Tiny 1-zone or huge 20+ zone fields**: Blueprint canvas scaling, zone labels, and A4 PNG BOQ table pagination/sizing must never clip, overlap unreadably, or divide by zero when `zones.length === 1` or `zones.length >= 20`.
5. **Custom/moved pump position (`S.set.pumpLL`) far from the field**: Main pipe routing must connect from the actual `pump` coordinates to the closest end of the submain (entry point) so `mainLen` and main friction loss reflect real distance and 3D/2D paths match.

---

### Task 1: Pure Pipe Routing & Center-Submain Geometry Engine

**Files:**
- Create: `pipe-plan.js`
- Test: `tests/pipe-plan.test.mjs`

**Interfaces:**
- Consumes: Row list `rows` (`Array<{ y: number, zone: number, len: number, em: number, segs: Array<{ x1: number, x2: number, len: number }> }>`), `zones` (`Array<{ id: number, rows: number[], flow: number, area: number, zmin: number, zmax: number, dz: number }>`), `pump` (`[number, number]`), `subSide` (`'left' | 'right' | 'center'`), `zAt` (`(x: number, y: number) => number`).
- Produces:
  - `PE_TABLE`: `Array<[number, number]>` (SUT PE diameter mm & max flow L/h)
  - `PVC_TABLE`: `Array<[string, number, number]>` (SUT PVC inch label, max flow L/h, ID mm)
  - `pePrice(diamMm: number): number`
  - `pickPE(flowLh: number, overrideMm?: number | null): [number, number]`
  - `pickPVC(flowLh: number): [string, number, number]`
  - `computePipeRouting({ rows, zones, pump, subSide, zAt }): PipeRouting` where `PipeRouting` contains `{ subSide, sub: [number, number][], subLen, mainPath: [number, number][], mainLen, entryIdx, takeoffs: Array<{ rowIdx, sx, sy, tx, ty, side }>, endCaps: number, maxTapeRun: number, rowBranches: Array<{ rowIdx, zone, runs: Array<{ x1, x2, len, fromX }> }>, zoneValves: Array<{ zoneId, x, y, z }>, flushEnds: Array<{ zoneId, x, y, z }>, airValve: { x, y, z } }`.

- [ ] **Step 1: Write failing unit tests for `computePipeRouting` covering `left`, `right`, `center`, multi-segment/off-center rows (Review Focus #1), flat terrain (Review Focus #2), and moved pump routing (Review Focus #5)**

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import { computePipeRouting } from '../pipe-plan.js';

const rectRows = (w = 120, n = 6, rowSp = 1.2) =>
  Array.from({ length: n }, (_, i) => ({
    y: 1 + i * rowSp,
    zone: i < 3 ? 0 : 1,
    len: w,
    em: Math.floor(w / 0.3) + 1,
    segs: [{ x1: 0, x2: w, len: w }],
  }));

const rectZones = (rows) => [0, 1].map((id) => {
  const rs = rows.map((r, i) => (r.zone === id ? i : -1)).filter((i) => i >= 0);
  const em = rs.reduce((a, i) => a + rows[i].em, 0);
  return { id, rows: rs, flow: em * 1.5, area: rs.length * 120 * 1.2, zmin: 0, zmax: 0, dz: 0 };
});

test('center submain halves maxTapeRun and doubles takeoffs and endCaps', () => {
  const rows = rectRows(120, 6);
  const zones = rectZones(rows);
  const left = computePipeRouting({ rows, zones, pump: [-8, -5], subSide: 'left', zAt: () => 0 });
  const center = computePipeRouting({ rows, zones, pump: [-8, -5], subSide: 'center', zAt: () => 0 });

  assert.equal(Math.round(left.maxTapeRun), 120);
  assert.equal(Math.round(center.maxTapeRun), 60);
  assert.equal(left.takeoffs.length, 6);
  assert.equal(center.takeoffs.length, 12);
  assert.equal(left.endCaps, 6);
  assert.equal(center.endCaps, 12);
  assert.equal(center.zoneValves.length, 2);
  assert.equal(center.flushEnds.length, 2);
});

test('center mode handles off-center segment without zero-length branch or NaN', () => {
  const rows = [
    { y: 1, zone: 0, len: 100, em: 334, segs: [{ x1: 0, x2: 100, len: 100 }] },
    { y: 2, zone: 0, len: 30, em: 101, segs: [{ x1: 70, x2: 100, len: 30 }] },
  ];
  const zones = [{ id: 0, rows: [0, 1], flow: 652.5, area: 130, zmin: 0, zmax: 0, dz: 0 }];
  const res = computePipeRouting({ rows, zones, pump: [-5, 0], subSide: 'center', zAt: () => 0 });

  assert.equal(res.rowBranches[1].runs.length, 1);
  assert.ok(res.rowBranches[1].runs[0].len > 0);
  assert.ok(Number.isFinite(res.mainLen) && Number.isFinite(res.subLen));
  assert.ok(Number.isFinite(res.airValve.z));
});

test('mainPath connects pump to nearest submain endpoint and airValve picks highest point', () => {
  const rows = rectRows(100, 6);
  const zones = rectZones(rows);
  const res = computePipeRouting({
    rows,
    zones,
    pump: [50, 20],
    subSide: 'center',
    zAt: (x, y) => y * 0.5,
  });

  assert.equal(res.entryIdx, rows.length - 1);
  assert.ok(res.airValve.y >= rows[rows.length - 1].y);
  assert.ok(res.mainLen > 0);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/pipe-plan.test.mjs`
Expected: FAIL with module not found (`Cannot find module '.../pipe-plan.js'`)

- [ ] **Step 3: Implement `PE_TABLE`, `PVC_TABLE`, `pePrice`, `pickPE`, `pickPVC`, and `computePipeRouting` in `pipe-plan.js`**

Compute `xMid` as the midpoint between global min `x1` and global max `x2` across all row segments.
- For `subSide === 'left'`: `sub[i] = [r.segs[0].x1 - 0.4, r.y]`, 1 takeoff per row at left end, `endCaps = total segments`.
- For `subSide === 'right'`: `sub[i] = [lastSeg.x2 + 0.4, r.y]`, 1 takeoff per row at right end, `endCaps = total segments`.
- For `subSide === 'center'`: `sub[i] = [xMid, r.y]`. For each segment `{ x1, x2 }`, if `x1 < xMid - 0.5 && x2 > xMid + 0.5`, split into two runs `[x1, xMid]` and `[xMid, x2]` (2 takeoffs, 2 end-caps); otherwise keep 1 run connected to `xMid` on the nearer end (1 takeoff, 1 end-cap).
- Connect `mainPath` from `pump` to whichever end of `sub` (`0` or `sub.length - 1`) is closer to `pump` using an orthogonal elbow (`[pump, [entry[0], pump[1]], entry]`), computing exact Euclidean path length `mainLen`.
- Set `zoneValves` at the first row of each zone along `sub`, `flushEnds` at the last row of each zone along `sub`, and `airValve` at the highest `zAt(x, y)` vertex across `mainPath` and `sub` (defaulting to `sub[entryIdx]` when flat).

- [ ] **Step 4: Run tests to verify they pass**

Run: `node --test tests/pipe-plan.test.mjs`
Expected: PASS (3/3 tests passing)

- [ ] **Step 5: Commit**

```bash
git add -- pipe-plan.js tests/pipe-plan.test.mjs
git commit -m "feat: add pure pipe routing and center-submain engine" -- pipe-plan.js tests/pipe-plan.test.mjs
```

---

### Task 2: Per-Zone Hydraulic Pressure Engine, 3-Topology Comparison & BOQ

**Files:**
- Modify: `pipe-plan.js`
- Test: `tests/pipe-plan.test.mjs`

**Interfaces:**
- Consumes: `computePipeRouting`, `pickPE`, `pickPVC`, `pePrice` from Task 1.
- Produces:
  - `hwFrictionBar(flowLh: number, idMm: number, lenM: number, outlets?: number): number` — Hazen–Williams (`C = 145`) with Christiansen multiple-outlet factor (`F = 1` when `outlets <= 1`, `F = 1 / (1 + 1.852) + 1 / (2 * outlets) + Math.sqrt(1.852 - 1) / (6 * outlets * outlets)` otherwise).
  - `analyzePipeHydraulics({ routing, rows, zones, pump, set, zAt, mainOverrideMm, subOverrideMm }): HydraulicReport` where `HydraulicReport` includes `{ mainPE, mainPVC, subPE, pumpBar, headerLossBar, zoneResults: Array<{ zoneId, flowM3h, mainLossBar, subLossBar, tapeLossBar, maxTapeRun, valveBar, minBar, maxBar, variationPct, status: 'ok'|'warn'|'bad', notes: string[] }>, worstStatus: 'ok'|'warn'|'bad', worstMinBar, worstMaxBar, recommendations: string[] }`.
  - `buildPipeBOM({ routing, hydraulics, rows, zones, set }): PipeBOM` returning `{ items: Array<{ name, spec, qty, unit, unitPrice, subtotal }>, totalThb, perRaiThb, rai }`.
  - `comparePipeTopologies({ rows, zones, pump, set, zAt }): { best: 'left'|'right'|'center', options: Record<'left'|'right'|'center', { routing, hydraulics, bom, score }> }`.

- [ ] **Step 1: Write failing tests for Hazen–Williams friction, steep downhill over-pressure (Review Focus #3), 1-zone & 20-zone fields (Review Focus #4), and center-submain recommendation on long rows**

```js
import { hwFrictionBar, analyzePipeHydraulics, comparePipeTopologies, buildPipeBOM } from '../pipe-plan.js';

test('hwFrictionBar matches SUT reference (~0.18 bar per 100m at 3600 L/h in 40mm pipe) and lowers with multiple outlets', () => {
  const single = hwFrictionBar(3600, 40 * 0.93, 100, 1);
  const multi = hwFrictionBar(3600, 40 * 0.93, 100, 20);
  assert.ok(single > 0.14 && single < 0.28, `got ${single}`);
  assert.ok(multi < single * 0.5);
});

test('steep downhill slope triggers bad over-pressure status (>2.2 bar)', () => {
  const rows = rectRows(80, 4);
  const zones = rectZones(rows);
  const set = { rowSp: 1.2, emSp: 0.3, emQ: 1.5, pumpQ: 10, tape: 'std', tapeMax: 100 };
  const zAt = (x) => 20 - x * 0.25; // drops 20m downhill -> +1.96 bar gravity gain
  const routing = computePipeRouting({ rows, zones, pump: [-5, 0], subSide: 'left', zAt });
  const hyd = analyzePipeHydraulics({ routing, rows, zones, pump: [-5, 0], set, zAt });

  assert.equal(hyd.worstStatus, 'bad');
  assert.ok(hyd.worstMaxBar > 2.2);
  assert.ok(hyd.recommendations.some((t) => /แรงดันเกิน|PC|ลดแรงดัน/.test(t)));
});

test('comparePipeTopologies recommends center when single-edge tape exceeds tapeMax', () => {
  const rows = rectRows(150, 6);
  const zones = rectZones(rows);
  const set = { rowSp: 1.2, emSp: 0.3, emQ: 1.5, pumpQ: 12, tape: 'std', tapeMax: 90 };
  const cmp = comparePipeTopologies({ rows, zones, pump: [-6, 0], set, zAt: () => 0 });

  assert.equal(cmp.best, 'center');
  assert.ok(cmp.options.center.routing.maxTapeRun <= 80);
  assert.ok(cmp.options.center.hydraulics.worstMinBar > cmp.options.left.hydraulics.worstMinBar);
});

test('buildPipeBOM handles 1-zone and 20-zone fields cleanly with finite totals', () => {
  const rows20 = Array.from({ length: 20 }, (_, i) => ({
    y: 1 + i * 1.2, zone: i, len: 60, em: 201, segs: [{ x1: 0, x2: 60, len: 60 }],
  }));
  const zones20 = rows20.map((r, id) => ({ id, rows: [id], flow: r.em * 1.5, area: 72, zmin: 0, zmax: 0, dz: 0 }));
  const set = { rowSp: 1.2, emSp: 0.3, emQ: 1.5, pumpQ: 5, tape: 'std', tapeMax: 100 };
  const routing = computePipeRouting({ rows: rows20, zones: zones20, pump: [-5, 0], subSide: 'left', zAt: () => 0 });
  const hyd = analyzePipeHydraulics({ routing, rows: rows20, zones: zones20, pump: [-5, 0], set, zAt: () => 0 });
  const bom = buildPipeBOM({ routing, hydraulics: hyd, rows: rows20, zones: zones20, set });

  assert.equal(hyd.zoneResults.length, 20);
  assert.ok(bom.totalThb > 0 && Number.isFinite(bom.perRaiThb));
});
```

- [ ] **Step 2: Run tests to verify new tests fail**

Run: `node --test tests/pipe-plan.test.mjs`
Expected: FAIL (`hwFrictionBar is not exported`)

- [ ] **Step 3: Implement `hwFrictionBar`, `analyzePipeHydraulics`, `buildPipeBOM`, and `comparePipeTopologies` in `pipe-plan.js`**

- Set default nominal pump operating pressure at pump outlet to `pumpBar = Math.max(1.2, (lift + (set.tape === 'pc' ? 12 : 8) + 3 + maxPipeLossM) / 10.2)` capped realistically at `Math.min(3.5, ...)` (or user-provided `pumpBarOverride`).
- For each zone:
  - `mainLossBar = hwFrictionBar(zone.flow, mainPE[0] * 0.93, mainLen, 1)` + filter/header minor loss `0.20` bar.
  - `subLossBar = hwFrictionBar(zone.flow, subPE[0] * 0.93, zoneSubLen, zone.rows.length)`.
  - `tapeLossBar = hwFrictionBar(worstBranchFlowLh, 15.2, zoneMaxTapeRun, worstBranchEmitters)` (16 mm drip tape inner diameter `15.2 mm`).
  - Compute elevation head from pump to zone valve (`(zValve - zPump) / 10.2`), and across all emitter endpoints in that zone (`minBar`, `maxBar`, `variationPct = ((maxBar - minBar) / Math.max(0.1, (maxBar + minBar) / 2)) * 100`).
  - Classify `status` (`ok`/`warn`/`bad`) per Global Constraints and generate concise Thai advice strings.
- In `comparePipeTopologies`, evaluate `'left'`, `'right'`, and `'center'`, scoring by hydraulic status (highest weight), tape-length compliance (`maxTapeRun <= tapeMax`), emission uniformity, and total BOQ cost.

- [ ] **Step 4: Run tests to verify all pass**

Run: `node --test tests/pipe-plan.test.mjs`
Expected: PASS (7/7 tests passing)

- [ ] **Step 5: Commit**

```bash
git add -- pipe-plan.js tests/pipe-plan.test.mjs
git commit -m "feat: add per-zone hydraulics, topology comparison, and pipe BOQ" -- pipe-plan.js tests/pipe-plan.test.mjs
```

---

### Task 3: Integrate Center Submain & Pipe Routing into `computeLayout()`, `build3D()`, and `DSP`

**Files:**
- Modify: `index.html`

**Interfaces:**
- Consumes: `computePipeRouting`, `analyzePipeHydraulics`, `comparePipeTopologies`, `buildPipeBOM` from `./pipe-plan.js`.
- Produces: `L.pipe` (full `PipeRouting`), `L.hyd` (full `HydraulicReport`), `S.set.subSide` accepting `'left' | 'right' | 'center'`, `S.set.mainPE` / `S.set.subPE` (optional manual PE diameter overrides in mm, default `null` = auto).

- [ ] **Step 1: Import `pipe-plan.js` inside `<script type="module">` in `index.html` and wire `computeLayout()`**

Import `{ computePipeRouting, analyzePipeHydraulics, comparePipeTopologies, buildPipeBOM } from './pipe-plan.js'`.
In `computeLayout()`, replace the ad-hoc `sub`/`subLen`/`mainLen` block (lines ~2765–2774) with `computePipeRouting({ rows, zones, pump, subSide: st.subSide || 'left', zAt: (x, y) => gridAt(G, x, y) })` and `analyzePipeHydraulics(...)`, preserving `L.sub`, `L.subLen`, `L.mainLen`, `L.head` for 100% backward compatibility while attaching `L.pipe` and `L.hyd`.

- [ ] **Step 2: Update `build3D()` pipe, takeoff, valve, air-valve, and flow-path rendering**

- Render `L.pipe.mainPath` segments from pump/filter to `L.pipe.sub[L.pipe.entryIdx]`.
- Render every takeoff in `L.pipe.takeoffs` (automatically draws left + right takeoffs on both sides of the center submain when `subSide === 'center'`).
- Place zone valve boxes/flags using `L.pipe.zoneValves` so valves appear cleanly on the center submain too.
- Render a small blue/silver air-release valve marker at `L.pipe.airValve`.
- Build `R.flowPaths` following `L.pipe.mainPath` into `L.pipe.sub` from `entryIdx` outward so irrigation pulse animations work for `left`, `right`, and `center`.

- [ ] **Step 3: Add `'center'` (`พาดกลางแปลง`) option to `DSP.subSide` and `dsRec('subSide')`**

Update `DSP.subSide.opt` in `index.html` to `[['left', 'ฝั่งซ้าย'], ['center', 'พาดกลางแปลง'], ['right', 'ฝั่งขวา']]` and update `dsRec('subSide')` to recommend `'center'` automatically whenever `maxEdgeTape > (S.set.tapeMax || 100)` or when `comparePipeTopologies().best === 'center'`.

- [ ] **Step 4: Verify JS module syntax and run unit tests**

Run:
```bash
node --test tests/pipe-plan.test.mjs && python3 -c "
import re, subprocess, tempfile, os
html = open('index.html').read()
for i, (a, b) in enumerate(re.findall(r'<script([^>]*)>(.*?)</script>', html, re.S)):
    if 'src=' in a or 'importmap' in a or not b.strip(): continue
    p = tempfile.NamedTemporaryFile('w', suffix='.mjs' if 'module' in a else '.js', delete=False).name
    open(p, 'w').write(b)
    r = subprocess.run(['node', '--check', p], capture_output=True, text=True)
    os.unlink(p)
    assert r.returncode == 0, f'script {i}: {r.stderr}'
print('All scripts syntax OK')
"
```
Expected: `All scripts syntax OK` and all unit tests PASS.

- [ ] **Step 5: Commit**

```bash
git add -- index.html
git commit -m "feat: integrate center submain and hydraulic engine into layout and 3D view" -- index.html
```

---

### Task 4: Interactive 2D Pipe Blueprint Canvas & Pipe Plan Design Sheet

**Files:**
- Modify: `index.html`

**Interfaces:**
- Consumes: `L.pipe`, `L.hyd`, `comparePipeTopologies`, `buildPipeBOM`, `dzOpen`, `dzRender`, `renderDZ`.
- Produces:
  - New `dzList` row `data-dz="pipe"` (**ผังวางท่อน้ำหยด**) with live hydraulic status badge (`✓ แรงดันผ่าน` / `ควรปรับท่อ` / `แรงดันตกหรือเกิน`).
  - `drawPipeBlueprint(canvas, { L, routing, hydraulics, opts })`: renders high-DPI 2D engineering pipe plan (supports both on-screen interactive canvas and offscreen A4 export canvas).
  - Interactive Pipe Plan UI inside `#dzSheet` when `DZ.k === 'pipe'`: 3-topology comparison selector (`ซ้าย` / `กลางแปลง` / `ขวา`), pipe diameter override chips (`ท่อเมน PE`, `ท่อรองประธาน PE`), 2D Blueprint canvas with layer toggles (`ระยะเมตร`, `ทิศลาด`, `โซน`) and tap-to-inspect zone tooltip, per-zone pressure table, Thai recommendations, and action buttons (**บันทึกรูปแปลน PNG**, **พิมพ์ A4**, **ใช้ผังนี้**).

- [ ] **Step 1: Add CSS styles for the Pipe Plan sheet (`.pp-cmp`, `.pp-bp`, `.pp-leg`, `.pp-tbl`, `.pp-acts`) in `index.html`**

Style compact, touch-friendly cards for iPad/mobile matching both Christmas and normal theme CSS variables (`--card`, `--paper`, `--line`, `--leaf`, `--water`, `--warn`, `--bad`).

- [ ] **Step 2: Implement `drawPipeBlueprint(canvas, ctxOpts)` in `index.html`**

Draw cleanly onto any sized canvas (using `paperBg` option: soft tinted on screen, crisp `#ffffff` for print/PNG export):
- Fit bounding box of `L.poly`, `L.pump`, and `routing.sub` with uniform padding.
- Draw field polygon fill/outline, zone color tint bands, drip-tape rows, and downhill elevation arrows (when `L.elevOK` and `opts.showSlope`).
- Draw `routing.mainPath` (thick `#144a96` + diameter/length label), `routing.sub` (medium `#1f7ae0` + diameter/length label), zone valve markers (`V1..Vn` in crimson `#c92631`), flush-end caps (`#0f766e`), air-release valve (`#d97706` diamond), and Pump + Filter + Gauge emblem at `L.pump`.
- Draw North compass arrow (rotated by `-L.ang`) and metric scale bar (`niceStep`) at bottom-left, plus selected-zone highlight ring when a user taps a zone.

- [ ] **Step 3: Wire `data-dz="pipe"` into `dzStatus()`, `renderDZ()`, `dzOpen()`, `dzRender()`, and `#dzSheet` click handlers**

- Show status in `dzList` directly under `การแบ่งโซน & ปั๊ม` and before `รายการอุปกรณ์`.
- Allow switching `subSide` (`left`/`center`/`right`), `mainPE` (`auto` or PE sizes), `subPE` (`auto` or PE sizes) with live preview re-rendering of the 2D Blueprint, comparison strip, and hydraulic table before tapping **ใช้ผังนี้** (`#dzApply`) which persists to `S.set`, rebuilds 3D, and shows confirmation toast.

- [ ] **Step 4: Verify JS syntax and run unit tests**

Run the syntax + unit test command from Task 3 Step 4.
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add -- index.html
git commit -m "feat: add interactive 2D pipe blueprint and per-zone hydraulic check UI" -- index.html
```

---

### Task 5: A4 Blueprint + BOQ PNG / Print Export, Offline Cache & Full Verification

**Files:**
- Modify: `index.html`
- Modify: `sw.js`

**Interfaces:**
- Consumes: `drawPipeBlueprint`, `buildPipeBOM`, `L.pipe`, `L.hyd`.
- Produces:
  - `exportPipeBlueprintPNG({ routing, hydraulics, bom })`: renders `1600×2200` crisp white-paper A4 composite PNG (Header with field name/area/date → 2D Pipe Blueprint → Symbol Legend → Per-Zone Pressure Summary → Itemized BOQ table with THB totals) and shares via `navigator.share({ files })` on iPad Safari with automatic `<a download>` fallback.
  - `printPipeBlueprint({ routing, hydraulics, bom })`: opens a clean print-formatted A4 document (`window.print()`).

- [ ] **Step 1: Implement `exportPipeBlueprintPNG` and `printPipeBlueprint` in `index.html` and wire buttons in the Pipe Plan sheet**

Handle both 1-zone and 20-zone fields gracefully (if `zones.length > 8`, summarize zones into compact 2-column grid + worst-zone highlight so the A4 canvas never clips — Review Focus #4).

- [ ] **Step 2: Update `sw.js` cache version (`raiyod-xmas-v2`) and add `./pipe-plan.js` to `ASSETS`**

Ensure iPad offline mode caches both `index.html` and `pipe-plan.js`.

- [ ] **Step 3: Run full automated verification (Unit tests + JS syntax check + JSON/SW check)**

Run:
```bash
node --test tests/pipe-plan.test.mjs && node --check sw.js && node --check pipe-plan.js && node -e "JSON.parse(require('fs').readFileSync('manifest.json','utf8')); console.log('manifest OK')"
```
Expected: All tests PASS, zero syntax errors.

- [ ] **Step 4: Verify live UI in browser across Home → Demo Farm → ไร่ 3D → ผังวางท่อน้ำหยด (`left`/`center`/`right` switch, hydraulic table, Blueprint canvas, PNG export trigger) with zero JS errors**

Start temporary local server, verify with browser subagent, inspect screenshot of the new 2D Pipe Blueprint modal, stop temporary server.

- [ ] **Step 5: Commit & push to GitHub Pages (after user approval)**

```bash
git add -- index.html sw.js manifest.json favicon.svg icon-192.png icon-512.png
git commit -m "feat: add A4 pipe blueprint PNG/print export and PWA offline assets"
```
