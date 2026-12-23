# Drip Irrigation Pipe Layout System Design

**Date:** 2026-12-23  
**Project:** ไร่หยด (Raiyod — Smart Cassava Drip Irrigation Web App)  
**Target Repo:** `sitthisakpanngam-hue/raiyod-christmas`

## Intent & Why

Farmers and field installers using **ไร่หยด** on iPad/mobile can already map fields, view 3D rows, and see rough equipment totals, but cannot generate a field-ready pipe installation plan. Today the app only routes a single edge submain (`left` or `right`), provides no 2D top-down pipe blueprint with dimensions/fittings, does not check per-zone head/tail pressures against emitter limits, and cannot export a printable/shareable layout + shopping list (BOQ).

The goal is to add an end-to-end **ผังวางท่อน้ำหยด (Pipe Layout Planner)** inside **ไร่หยด** so a farmer can pick the best pipe layout, verify hydraulic pressure across every zone, see the exact layout in both 2D Blueprint and 3D, and export a 1-page Blueprint + BOQ PNG/printout for field installation and ag-supply shopping.

## Goals

1. **Three Pipe Layout Topologies (`left`, `right`, `center`)**:
   - Support **Center Submain (`center`)** running down the horizontal midpoint of each row (`xMid`), splitting long drip tapes into left and right branches (cutting max tape run length in half, reducing friction loss by ~4–6×, and using 2 takeoffs + 2 end-caps per split row).
   - Compare all 3 topologies (`left`, `right`, `center`) side-by-side with max tape length, worst tail pressure, estimated pipe/fittings cost, and an automatic recommended badge.
   - Sync selected topology seamlessly to both the 2D Blueprint, the 3D scene (`build3D()`), and the live 3D Designer (`DSP.subSide`).
2. **Per-Zone Hydraulic & Pressure Check**:
   - Compute Hazen–Williams friction loss (`C = 145` for PE/PVC, Christiansen `F` multiple-outlet factor `F ≈ 0.36` for submain and drip tape) across:
     - Pump → Filter/Header (~0.20 bar minor loss)
     - Main pipe (`mainLen`, sized via SUT flow table `sutPE`)
     - Submain pipe (`subLen` per zone, sized via `sutPE`)
     - Lateral 16 mm drip tape (ID `15.2 mm`, max branch length `maxTapeRun`)
     - Elevation difference (`Δz / 10.2` bar between pump, zone valve, and highest/lowest emitter points)
   - Report per zone: **Zone valve pressure (bar)**, **Minimum tail pressure (bar)**, **Maximum emitter pressure (bar)**, **Emission variation (%)**, and traffic-light status:
     - 🟢 **ผ่าน** (`minP >= 0.6` bar, `maxP <= 1.8` bar, `maxTapeRun <= tapeMax`)
     - 🟡 **ควรปรับ** (`0.4 <= minP < 0.6` bar or `1.8 < maxP <= 2.2` bar or `maxTapeRun > tapeMax`)
     - 🔴 **เสี่ยงแรงดันตก/เทปแตก** (`minP < 0.4` bar or `maxP > 2.2` bar)
   - Provide actionable Thai recommendations (e.g., switch to `center` submain, upsize main/submain PE pipe, use PC drip tape, or adjust pump pressure).
3. **Interactive 2D Pipe Blueprint Canvas**:
   - High-DPI (`devicePixelRatio`-scaled) top-down engineering diagram showing:
     - Field polygon & north arrow + metric scale bar
     - Zone color bands & row lines (drip tapes)
     - Color-coded pipe hierarchy with line weights: Main pipe (thick navy + diameter label), Submain (blue + diameter label), Flush ends (teal cap), Air-release valve at highest main/submain point, Zone valves (numbered red/crimson markers), Pump + Filter + Pressure Gauge icon
     - Key dimension callouts (main length, submain length, max lateral run, elevation arrows showing downhill flow)
   - Interactive controls: switch layout (`ซ้าย` / `ขวา` / `กลางแปลง`), toggle pipe sizes (`อัตโนมัติ` or manual PE override), toggle labels/elevation arrows, and inspect any zone on tap.
4. **Exportable Blueprint + BOQ (PNG & Print A4)**:
   - One-tap **"บันทึกรูปแบบแปลน (PNG)"** combining the 2D Pipe Blueprint, legend, zone hydraulic summary, and full itemized BOQ (with pipe sizes, lengths + 5% spare, valves, takeoffs, end-caps, air valve, flush ends, and estimated THB total) rendered cleanly onto an offscreen canvas (`1600×2200` portrait A4 aspect) downloadable or shareable via `navigator.share` on iPad Safari!
   - One-tap **"พิมพ์ / บันทึก PDF (A4)"** opening a clean print-formatted layout.

## Non-Goals & Anti-Goals

- **Non-goal**: Full arbitrary CAD freehand polyline drawing for pipes (keep placement fast, automatic, and farmer-friendly: `left`, `right`, `center` + existing tap-to-move pump).
- **Non-goal**: Breaking or altering existing irrigation simulation, soil moisture balance, crop growth model, AR mode, or Christmas theme visuals.
- **Anti-goal**: Overwhelming farmers with raw hydraulic equations without clear 🟢/🟡/🔴 guidance and plain Thai recommendations.

## Constraints

- **Platform**: Static GitHub Pages site (`https://sitthisakpanngam-hue.github.io/raiyod-christmas/`), primary target **Safari on iPad** + mobile + desktop, offline-capable via `sw.js`.
- **No build step**: Vanilla HTML + CSS + ES Modules (`pipe-plan.js` loaded directly via `<script type="module">`, zero npm/bundler dependencies).
- **Testing**: Pure calculation and layout engine lives in `pipe-plan.js` with automated Node.js unit tests (`node --test tests/pipe-plan.test.mjs`).
- **Existing conventions**: Reuse SUT pipe tables (`SUT.pe`, `SUT.pvc`, `PE_PRICE`), `S.set` persistence (`localStorage` key `raidrop-v1`), `dzList` design menu (`data-dz="pipe"`), and `DSP.subSide` in 3D designer.
- **Language**: All user-facing UI strings in clear, practical Thai matching Raiyod's existing tone.

## Approaches Considered

1. **Approach A — Monolithic Inline Addition in `index.html`**:
   - Put all hydraulic calculations, center-submain math, canvas blueprint, and export logic directly into the existing 7,474-line `index.html`.
   - *Trade-off*: Single file, but impossible to unit-test cleanly with TDD and makes an already large file harder to maintain.
2. **Approach B — Modular ES Module Engine (`pipe-plan.js`) + Thin UI/3D Integration in `index.html` (Chosen)**:
   - Place all pure pipe-routing (`left`/`right`/`center`), Hazen–Williams per-zone hydraulics, topology comparison, and BOQ calculation into a clean ES module `pipe-plan.js`, paired with `tests/pipe-plan.test.mjs` (`node --test`).
   - Wire `index.html` to import `pipe-plan.js` for `computeLayout()`, `build3D()`, the new **"ผังวางท่อน้ำหยด"** design sheet (`data-dz="pipe"`), 2D Blueprint canvas, and PNG/A4 export, and add `./pipe-plan.js` to `sw.js`.
   - *Trade-off*: Adds one small JS module file alongside `index.html`, which works natively on GitHub Pages & iPad Safari and enables real TDD + fast verification.
3. **Approach C — External Mapping/CAD Library**:
   - Pull in a heavy CAD/charting dependency for blueprint rendering.
   - *Trade-off*: Unnecessary bundle weight, offline fragility, and visual mismatch with Raiyod's crisp native canvas style.

**Decision:** Approach B was selected and approved by the user for all 4 components.

## What's Left to the Builder

- Exact color and typography polish of the 2D Blueprint & exported PNG sheet (matching Raiyod's Christmas/normal theme tokens cleanly while keeping the exported A4 blueprint crisp white-paper printable).
- Exact placement of the air-release valve marker (highest elevation point along main/submain) and flush-end markers (tail end of each zone's submain).
