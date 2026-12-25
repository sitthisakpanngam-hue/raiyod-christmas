# Irrigation BIM 3D X-Ray & Live Editable BOQ Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Add BIM-style 3D X-ray pipe inspection (with yellow fitting nodes, numbered pipe labels, zone labels, and layer toggles) and a live editable BOQ table (`Q`, `W%`, `Qw`, editable unit price, labor, CSV & A4 export) to Raiyod.

**Architecture:** Extract all BIM network extraction, BOQ math, override merging, and CSV formatting into a pure zero-dependency ES module `bim-boq.js` tested with `node:test`. Wire 3D X-ray materials, yellow node meshes, and canvas label sprites into `build3D()` in `index.html`, and add the interactive BOQ sheet (`data-dz="bim"`) plus floating `#bimBar` toolbar.

**Tech Stack:** Vanilla ES Modules, Three.js (existing CDN importmap), `node:test` (Node 22), GitHub Pages PWA (`sw.js`).

**Spec:** `docs/superpowers/specs/2026-12-25-irrigation-bim-boq-design.md`

## Global Constraints
- Static GitHub Pages site: zero bundler, zero npm dependencies.
- Preserve all existing `pipe-plan.js` and `slope-tools.js` behavior and tests.
- Backward-compatible `raidrop-v1` `localStorage` persistence (`S.boq`).
- All UI labels and exported BOQ headers in clear Thai.

## Review Focus
- Zero/empty rows or missing `routing`/`hydraulics` must produce finite zeroed BIM network and BOQ without `NaN` or throwing.
- Negative or `NaN` user overrides (`wastePct: -5`, `unitPrice: NaN`) must be sanitized/clamped safely.
- Double-counting waste check: `buildInteractiveBOQ` must use net lengths (`routing.mainLen`, `routing.subLen`, raw tape length) as `netQty (Q)` before applying `wastePct (W)`, NOT the pre-inflated 1.05x quantities from `buildPipeBOM`.
- CSV injection / quoting safety: fields containing commas or quotes must be RFC-4180 escaped and prefixed with UTF-8 BOM `\uFEFF` for Thai Excel.
- 3D X-ray toggle must cleanly restore original soil/ridge/plant opacity and visibility when turned off without leaking Three.js geometries or materials.

---

### Task 1: Pure `bim-boq.js` Module (TDD)
- **Files:** Create `bim-boq.js`, Create `tests/bim-boq.test.mjs`
- **Interfaces:**
  - Consumes: `buildPipeBOM`, `pePrice` from `./pipe-plan.js`
  - Produces: `extractBimNetwork(...)`, `buildInteractiveBOQ(...)`, `formatBOQCsv(boq, meta)`
- [ ] Write failing TDD tests in `tests/bim-boq.test.mjs` covering network segments (`M1..`, `S1..`), yellow fitting nodes (`PUMP`, `ELB`, `TEE`, `V`, `AV`, `FL`), zone labels, net vs waste `Qw = Q×(1+W/100)` calculation, override clamping, zero-row guard, and UTF-8 BOM CSV formatting.
- [ ] Run `node --test tests/bim-boq.test.mjs` (RED).
- [ ] Implement `bim-boq.js`.
- [ ] Run `node --test tests/bim-boq.test.mjs tests/pipe-plan.test.mjs tests/slope-tools.test.mjs` (GREEN).

### Task 2: 3D BIM X-Ray Toolbar, Yellow Fitting Nodes & Pipe Labels in `index.html`
- **Files:** Modify `index.html`
- **Interfaces:** Consumes `extractBimNetwork` from `./bim-boq.js`; exposes `R.bim` state (`on`, `xray`, `labels`, `zones`, `layer`, `lift`) and `applyBimView()`.
- [ ] Add CSS + HTML for floating `#bimBar` toolbar inside `#view` (`X-ray`, `123 เลขท่อ`, `ป้ายโซน`, `ทั้งหมด/เฉพาะท่อ`, `ยกท่อ`, `🧾 BOQ`).
- [ ] Build `R.bimG` (high-visibility pipe tubes, glowing yellow fitting nodes, `M1`/`S1` pipe sprites, `Z1..` zone sprites) inside `build3D()` and wire `applyBimView()` to toggle X-ray terrain translucency, plant/scenery visibility, layer filtering, and vertical pipe lift cleanly.

### Task 3: Live Editable BOQ Sheet, `localStorage` Persistence, CSV & A4 Print Export + PWA Cache
- **Files:** Modify `index.html`, Modify `sw.js`
- **Interfaces:** Consumes `buildInteractiveBOQ`, `formatBOQCsv` from `./bim-boq.js`; persists overrides in `S.boq`.
- [ ] Add `📐 BIM 3D & ถอดราคา BOQ` entry to `renderDZ()` / `dzOpen('bim')` and `#vtools` / `#s3Bar`.
- [ ] Render interactive BOQ table with 4 status badges, live editable `เศษ %` and `ราคา/หน่วย` inputs, live KPI totals, reset defaults, 3D X-ray shortcut, Excel `.csv` download, and printable A4 BOQ quotation.
- [ ] Update `sw.js` (`raiyod-xmas-v5` + `./bim-boq.js`).

### Task 4: Full Verification & Deployment
- [ ] Run `node --test tests/bim-boq.test.mjs tests/pipe-plan.test.mjs tests/slope-tools.test.mjs`.
- [ ] Run `node --check` on all `.js` files and inline `<script>` blocks + DOM ID verification.
- [ ] Merge into `main`, push to `origin/main`, and verify GitHub Pages deploy succeeds.
