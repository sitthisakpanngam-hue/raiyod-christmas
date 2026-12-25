# Irrigation BIM 3D X-Ray & Live Editable BOQ — Design Spec

**Date:** 2026-12-25
**Branch:** `feat/irrigation-bim-boq`
**Status:** Approved by user ("เอาแบบนี้เลย")

## 1. Intent & Why
Bring architectural/MEP BIM-style pipe visualization and live Bill of Quantities (BOQ) cost takeoff into **ไร่หยด (Raiyod)** so farmers and installers can inspect every buried/surface pipe segment, fitting node, and zone in X-ray 3D, adjust waste percentages (`เศษ %`) and local unit prices (`ราคา/หน่วย`), and export a ready-to-buy BOQ in Excel CSV or A4 print format.

## 2. Goals & Non-Goals
### Goals
- **3D BIM X-Ray Mode** inside the existing Three.js 3D view (`#v3d`):
  - Floating BIM toolbar: `X-ray` (translucent terrain/ridges, ghosted scenery/plants), `123 เลขท่อ` (numbered pipe run sprites `M1`, `S1`, ...), `ป้ายโซน` (zone tags `Z1`, `Z2`, ...), layer filter (`ทั้งหมด` / `เฉพาะท่อ` / `X-ray`), and `ยกท่อ` (vertical lift for unobstructed viewing).
  - Highlighted yellow 3D fitting nodes (`R.bimNodesG`) at pump, main elbows, main-to-submain tee, zone valves, air release valve, and flush ends.
- **Pure ES Module (`bim-boq.js`)** with unit tests (`tests/bim-boq.test.mjs`):
  - `extractBimNetwork()` producing structured pipe segments, yellow fitting nodes, and zone labels from `L.pipe`, `L.hyd`, `L.rows`, and `L.zones`.
  - `buildInteractiveBOQ()` computing Net Qty (`Q`), editable Waste % (`W`), Order Qty (`Qw = Q × (1 + W/100)`), editable Unit Price (`M`), Material Subtotal, Labor Subtotal, Grand Total, and Per-Rai Cost, synchronized with `pipe-plan.js` defaults.
  - `formatBOQCsv()` generating UTF-8 BOM CSV compatible with Thai Excel / Google Sheets / iPad Numbers.
- **Interactive BOQ Workspace** (`data-dz="bim"` + 1-tap toggle from 3D BIM toolbar):
  - 4 status pills (`แปลง/ความชัน`, `แนวท่อ BIM`, `แรงดันน้ำ`, `ตาราง BOQ`).
  - Live editable `เศษ %` and `ราคา/หน่วย` inputs persisted in `S.boq` (`raidrop-v1` `localStorage`), with reset button, Excel CSV export, and A4 printable BOQ report.
- **Offline PWA Support:** Add `./bim-boq.js` to `sw.js` and bump cache to `raiyod-xmas-v5`.

### Non-Goals
- Uploading/OCR-parsing arbitrary 2D architectural PDFs/CAD files (user approved Option 1: use Raiyod's measured farm polygon directly).
- Changing existing cassava water balance, Christmas theme, or `pipe-plan.js` hydraulic math.

## 3. Approaches Considered
1. **Extend Raiyod's existing Three.js scene + pure `bim-boq.js` module (Picked):** Zero extra dependencies, reuses real GPS/DEM90 terrain + `L.pipe`/`L.hyd`, works seamlessly offline on iPad/mobile.
2. **Separate standalone BIM web page / second Three.js canvas:** Duplicates WebGL contexts (crashes iOS/iPad Safari memory limits) and loses direct sync with field edits.
3. **2D-only SVG BIM view:** Misses the 3D X-ray depth and elevation visualization the user specifically liked in the reference screenshots.

## 4. Constraints
- Static GitHub Pages site (vanilla ES modules, zero build step).
- All user-facing copy in clear, practical Thai.
- Backward-compatible `raidrop-v1` `localStorage` schema (`S.boq` optional object).
- Preserve all existing tests (`tests/pipe-plan.test.mjs`, `tests/slope-tools.test.mjs`).
