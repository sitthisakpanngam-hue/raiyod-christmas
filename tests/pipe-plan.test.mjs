import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PE_TABLE,
  PVC_TABLE,
  pePrice,
  pickPE,
  pickPVC,
  computePipeRouting,
  hwFrictionBar,
  analyzePipeHydraulics,
  comparePipeTopologies,
  buildPipeBOM,
} from '../pipe-plan.js';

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

test('right submain places submain on right edge with one takeoff per row', () => {
  const rows = rectRows(80, 4);
  const zones = rectZones(rows);
  const res = computePipeRouting({ rows, zones, pump: [95, 0], subSide: 'right', zAt: () => 0 });

  assert.equal(res.subSide, 'right');
  assert.equal(res.sub.length, 4);
  assert.equal(res.sub[0][0], 80.4);
  assert.equal(res.takeoffs.length, 4);
  assert.equal(res.takeoffs[0].tx, 80);
  assert.equal(res.takeoffs[0].side, 'left');
  assert.equal(res.endCaps, 4);
  assert.equal(Math.round(res.maxTapeRun), 80);
  assert.equal(res.entryIdx, 0);
});

test('empty rows guard returns finite zeroed routing without crashing', () => {
  const res = computePipeRouting({ rows: [], zones: [], pump: [10, 5], subSide: 'center', zAt: () => 0 });

  assert.equal(res.subSide, 'center');
  assert.deepEqual(res.sub, []);
  assert.equal(res.subLen, 0);
  assert.deepEqual(res.mainPath, []);
  assert.equal(res.mainLen, 0);
  assert.deepEqual(res.takeoffs, []);
  assert.equal(res.endCaps, 0);
  assert.equal(res.maxTapeRun, 0);
  assert.deepEqual(res.rowBranches, []);
  assert.deepEqual(res.zoneValves, []);
  assert.deepEqual(res.flushEnds, []);
  assert.ok(Number.isFinite(res.airValve.x) && Number.isFinite(res.airValve.y) && Number.isFinite(res.airValve.z));
});

test('flat terrain and non-finite elevation default airValve to sub[entryIdx] with finite z', () => {
  const rows = rectRows(100, 6);
  const zones = rectZones(rows);
  const flat = computePipeRouting({ rows, zones, pump: [-10, -5], subSide: 'left', zAt: () => 0 });
  assert.equal(flat.airValve.x, flat.sub[flat.entryIdx][0]);
  assert.equal(flat.airValve.y, flat.sub[flat.entryIdx][1]);
  assert.equal(flat.airValve.z, 0);

  const nanElev = computePipeRouting({ rows, zones, pump: [50, 20], subSide: 'center', zAt: () => Number.NaN });
  assert.equal(nanElev.entryIdx, rows.length - 1);
  assert.equal(nanElev.airValve.x, nanElev.sub[nanElev.entryIdx][0]);
  assert.equal(nanElev.airValve.y, nanElev.sub[nanElev.entryIdx][1]);
  assert.equal(nanElev.airValve.z, 0);
});

test('center mode handles left-side off-center and multi-segment concave rows', () => {
  const rows = [
    { y: 1, zone: 0, len: 100, em: 334, segs: [{ x1: 0, x2: 100, len: 100 }] },
    { y: 2, zone: 0, len: 25, em: 84, segs: [{ x1: 0, x2: 25, len: 25 }] },
    {
      y: 3,
      zone: 0,
      len: 70,
      em: 235,
      segs: [
        { x1: 0, x2: 30, len: 30 },
        { x1: 40, x2: 80, len: 40 },
      ],
    },
  ];
  const zones = [{ id: 0, rows: [0, 1, 2], flow: 979.5, area: 195, zmin: 0, zmax: 0, dz: 0 }];
  const res = computePipeRouting({ rows, zones, pump: [50, -5], subSide: 'center', zAt: () => 0 });

  // xMid = 50:
  // row 0: [0,100] splits -> 2 runs, 2 takeoffs, 2 endCaps
  // row 1: [0,25] left of xMid -> 1 run (fromX=25), 1 takeoff (tx=25, side='left'), 1 endCap
  // row 2: [0,30] left of xMid -> 1 run; [40,80] crosses 50 -> 2 runs -> 3 runs total, 3 takeoffs, 3 endCaps
  assert.equal(res.rowBranches[0].runs.length, 2);
  assert.equal(res.rowBranches[1].runs.length, 1);
  assert.equal(res.rowBranches[1].runs[0].fromX, 25);
  assert.equal(res.rowBranches[1].runs[0].len, 25);
  assert.equal(res.rowBranches[2].runs.length, 3);
  assert.equal(res.takeoffs.length, 6);
  assert.equal(res.endCaps, 6);
  assert.equal(res.maxTapeRun, 50);
  for (const rb of res.rowBranches) {
    for (const run of rb.runs) {
      assert.ok(run.len > 0 && Number.isFinite(run.len));
    }
  }
});

test('moved pump near either submain end routes mainPath with exact orthogonal length', () => {
  const rows = rectRows(100, 6);
  const zones = rectZones(rows);

  const nearStart = computePipeRouting({ rows, zones, pump: [-20, -10], subSide: 'left', zAt: () => 0 });
  assert.equal(nearStart.entryIdx, 0);
  assert.deepEqual(nearStart.mainPath[0], [-20, -10]);
  assert.deepEqual(nearStart.mainPath[nearStart.mainPath.length - 1], nearStart.sub[0]);
  const expectedStartLen = Math.abs(nearStart.sub[0][0] - (-20)) + Math.abs(nearStart.sub[0][1] - (-10));
  assert.ok(Math.abs(nearStart.mainLen - expectedStartLen) < 1e-9);
  assert.equal(nearStart.zoneValves[0].y, rows[0].y);
  assert.equal(nearStart.flushEnds[0].y, rows[2].y);

  const nearEnd = computePipeRouting({ rows, zones, pump: [-20, 30], subSide: 'left', zAt: () => 0 });
  assert.equal(nearEnd.entryIdx, rows.length - 1);
  assert.deepEqual(nearEnd.mainPath[0], [-20, 30]);
  assert.deepEqual(nearEnd.mainPath[nearEnd.mainPath.length - 1], nearEnd.sub[rows.length - 1]);
  const expectedEndLen = Math.abs(nearEnd.sub[rows.length - 1][0] - (-20)) + Math.abs(nearEnd.sub[rows.length - 1][1] - 30);
  assert.ok(Math.abs(nearEnd.mainLen - expectedEndLen) < 1e-9);
  assert.equal(nearEnd.zoneValves[1].y, rows[5].y);
  assert.equal(nearEnd.flushEnds[1].y, rows[3].y);
});

test('SUT PE/PVC tables, pePrice, pickPE, and pickPVC match index.html definitions', () => {
  assert.equal(PE_TABLE.length, 11);
  assert.deepEqual(PE_TABLE[0], [16, 1046]);
  assert.deepEqual(PE_TABLE[PE_TABLE.length - 1], [125, 68701]);

  assert.equal(PVC_TABLE.length, 11);
  assert.deepEqual(PVC_TABLE[0], ['½', 1405, 12.7]);
  assert.deepEqual(PVC_TABLE[PVC_TABLE.length - 1], ['6', 95464, 152.4]);

  assert.equal(pePrice(63), 36);
  assert.equal(pePrice(90), 100);
  assert.equal(pePrice(50), Math.round(36 * Math.pow(50 / 63, 2.87)));

  assert.deepEqual(pickPE(10000), [50, 10952]);
  assert.deepEqual(pickPE(10000, 75), [75, 24792]);
  assert.deepEqual(pickPE(10000, null), [50, 10952]);
  assert.deepEqual(pickPE(999999), [125, 68701]);

  assert.deepEqual(pickPVC(10000), ['2', 12464, 50.8]);
  assert.deepEqual(pickPVC(999999), ['6', 95464, 152.4]);
});

test('hwFrictionBar matches SUT reference (~0.18 bar per 100m at 3600 L/h in 40mm pipe) and lowers with multiple outlets', () => {
  const single = hwFrictionBar(3600, 40 * 0.93, 100, 1);
  const multi = hwFrictionBar(3600, 40 * 0.93, 100, 20);
  assert.ok(single > 0.14 && single < 0.28, `got ${single}`);
  assert.ok(multi < single * 0.5);
  assert.equal(hwFrictionBar(0, 40, 100, 1), 0);
  assert.equal(hwFrictionBar(3600, 0, 100, 1), 0);
  assert.equal(hwFrictionBar(3600, 40, 0, 1), 0);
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
  const set = { rowSp: 1.2, emSp: 0.3, emQ: 1.5, pumpQ: 5, tape: 'std', tapeMax: 100 };

  // 1-zone field
  const rows1 = [
    { y: 1, zone: 0, len: 60, em: 201, segs: [{ x1: 0, x2: 60, len: 60 }] },
    { y: 2.2, zone: 0, len: 60, em: 201, segs: [{ x1: 0, x2: 60, len: 60 }] },
  ];
  const zones1 = [{ id: 0, rows: [0, 1], flow: 402 * 1.5, area: 144, zmin: 0, zmax: 0, dz: 0 }];
  const routing1 = computePipeRouting({ rows: rows1, zones: zones1, pump: [-5, 0], subSide: 'left', zAt: () => 0 });
  const hyd1 = analyzePipeHydraulics({ routing: routing1, rows: rows1, zones: zones1, pump: [-5, 0], set, zAt: () => 0 });
  const bom1 = buildPipeBOM({ routing: routing1, hydraulics: hyd1, rows: rows1, zones: zones1, set });

  assert.equal(hyd1.zoneResults.length, 1);
  assert.ok(bom1.totalThb > 0 && Number.isFinite(bom1.perRaiThb) && bom1.rai > 0);
  assert.ok(bom1.items.length >= 8);

  // 20-zone field
  const rows20 = Array.from({ length: 20 }, (_, i) => ({
    y: 1 + i * 1.2, zone: i, len: 60, em: 201, segs: [{ x1: 0, x2: 60, len: 60 }],
  }));
  const zones20 = rows20.map((r, id) => ({ id, rows: [id], flow: r.em * 1.5, area: 72, zmin: 0, zmax: 0, dz: 0 }));
  const routing20 = computePipeRouting({ rows: rows20, zones: zones20, pump: [-5, 0], subSide: 'left', zAt: () => 0 });
  const hyd20 = analyzePipeHydraulics({ routing: routing20, rows: rows20, zones: zones20, pump: [-5, 0], set, zAt: () => 0 });
  const bom20 = buildPipeBOM({ routing: routing20, hydraulics: hyd20, rows: rows20, zones: zones20, set });

  assert.equal(hyd20.zoneResults.length, 20);
  assert.ok(bom20.totalThb > 0 && Number.isFinite(bom20.perRaiThb));
  assert.ok(bom20.totalThb > bom1.totalThb);
});

test('analyzePipeHydraulics stays finite on flat terrain or missing/NaN zAt', () => {
  const rows = rectRows(80, 6);
  const zones = rectZones(rows);
  const set = { rowSp: 1.2, emSp: 0.3, emQ: 1.5, pumpQ: 10, tape: 'std', tapeMax: 100 };

  const routingFlat = computePipeRouting({ rows, zones, pump: [-5, 0], subSide: 'left' });
  const hydNoZ = analyzePipeHydraulics({ routing: routingFlat, rows, zones, pump: [-5, 0], set });
  const hydNanZ = analyzePipeHydraulics({
    routing: routingFlat,
    rows,
    zones,
    pump: [-5, 0],
    set,
    zAt: () => Number.NaN,
  });

  for (const hyd of [hydNoZ, hydNanZ]) {
    assert.equal(hyd.worstStatus, 'ok');
    assert.ok(Number.isFinite(hyd.pumpBar) && hyd.pumpBar >= 1.2);
    assert.ok(Number.isFinite(hyd.worstMinBar) && hyd.worstMinBar >= 0.6);
    assert.ok(Number.isFinite(hyd.worstMaxBar) && hyd.worstMaxBar <= 1.8);
    for (const zr of hyd.zoneResults) {
      assert.ok(Number.isFinite(zr.valveBar) && Number.isFinite(zr.variationPct));
      assert.equal(zr.status, 'ok');
    }
  }
});

test('analyzePipeHydraulics honors mainOverrideMm, subOverrideMm, and pumpBarOverride', () => {
  const rows = rectRows(100, 6);
  const zones = rectZones(rows);
  const set = { rowSp: 1.2, emSp: 0.3, emQ: 1.5, pumpQ: 12, tape: 'std', tapeMax: 120 };
  const routing = computePipeRouting({ rows, zones, pump: [-60, 0], subSide: 'left', zAt: () => 0 });

  const autoHyd = analyzePipeHydraulics({ routing, rows, zones, pump: [-60, 0], set, zAt: () => 0 });
  const smallPipeHyd = analyzePipeHydraulics({
    routing,
    rows,
    zones,
    pump: [-60, 0],
    set,
    zAt: () => 0,
    mainOverrideMm: 20,
    subOverrideMm: 16,
  });
  const customPumpHyd = analyzePipeHydraulics({
    routing,
    rows,
    zones,
    pump: [-60, 0],
    set,
    zAt: () => 0,
    pumpBarOverride: 1.5,
  });

  assert.equal(smallPipeHyd.mainPE[0], 20);
  assert.equal(smallPipeHyd.subPE[0], 16);
  assert.ok(smallPipeHyd.zoneResults[0].mainLossBar > autoHyd.zoneResults[0].mainLossBar);
  assert.ok(smallPipeHyd.worstMinBar < autoHyd.worstMinBar);
  assert.equal(customPumpHyd.pumpBar, 1.5);
  assert.ok(customPumpHyd.worstMinBar > autoHyd.worstMinBar);
});

test('zero-row guard keeps hydraulics, BOM, and topology comparison finite', () => {
  const set = { rowSp: 1.2, emSp: 0.3, emQ: 1.5, pumpQ: 10, tape: 'std', tapeMax: 100 };
  const routing = computePipeRouting({ rows: [], zones: [], pump: [0, 0], subSide: 'left' });
  const hyd = analyzePipeHydraulics({ routing, rows: [], zones: [], pump: [0, 0], set });
  const bom = buildPipeBOM({ routing, hydraulics: hyd, rows: [], zones: [], set });
  const cmp = comparePipeTopologies({ rows: [], zones: [], pump: [0, 0], set });

  assert.deepEqual(hyd.zoneResults, []);
  assert.equal(hyd.worstStatus, 'ok');
  assert.ok(Number.isFinite(hyd.pumpBar) && Number.isFinite(hyd.worstMinBar) && Number.isFinite(hyd.worstMaxBar));
  assert.equal(bom.totalThb, 0);
  assert.equal(bom.perRaiThb, 0);
  assert.equal(bom.rai, 0);
  assert.ok(['left', 'right', 'center'].includes(cmp.best));
  assert.ok(Number.isFinite(cmp.options.left.score));
});

test('comparePipeTopologies picks nearest edge on short rows when pump is on right side', () => {
  const rows = rectRows(60, 6);
  const zones = rectZones(rows);
  const set = { rowSp: 1.2, emSp: 0.3, emQ: 1.5, pumpQ: 10, tape: 'std', tapeMax: 100 };
  const cmp = comparePipeTopologies({ rows, zones, pump: [70, 0], set, zAt: () => 0 });

  assert.equal(cmp.best, 'right');
  assert.ok(cmp.options.right.bom.totalThb < cmp.options.left.bom.totalThb);
});

test('wide center-mode zones with warn or bad notes never advise placing a center submain', () => {
  const rows = rectRows(240, 6);
  const zones = rectZones(rows);
  const set = { rowSp: 1.2, emSp: 0.3, emQ: 1.5, pumpQ: 12, tape: 'std', tapeMax: 100 };
  const routing = computePipeRouting({ rows, zones, pump: [-10, 0], subSide: 'center', zAt: () => 0 });

  // Case 1: warn due to half-width 120m > tapeMax 100m
  const warnHyd = analyzePipeHydraulics({ routing, rows, zones, pump: [-10, 0], set, zAt: () => 0 });
  assert.ok(warnHyd.zoneResults.some((z) => z.status === 'warn' || z.status === 'bad'));
  for (const zr of warnHyd.zoneResults) {
    assert.ok(zr.notes.length > 0);
    for (const note of zr.notes) {
      assert.equal(note.includes('วางท่อรองกลางแปลง'), false, `unexpected center advice in zone note: ${note}`);
    }
  }
  for (const rec of warnHyd.recommendations) {
    assert.equal(rec.includes('วางท่อรองกลางแปลง'), false, `unexpected center advice in recommendation: ${rec}`);
  }

  // Case 2: bad due to minBar < 0.4 (undersized pipe override) + tape > tapeMax
  const badHyd = analyzePipeHydraulics({
    routing,
    rows,
    zones,
    pump: [-10, 0],
    set,
    zAt: () => 0,
    mainOverrideMm: 20,
    subOverrideMm: 16,
  });
  assert.equal(badHyd.worstStatus, 'bad');
  assert.ok(badHyd.zoneResults.some((z) => z.status === 'bad' && z.minBar < 0.4));
  for (const zr of badHyd.zoneResults) {
    for (const note of zr.notes) {
      assert.equal(note.includes('วางท่อรองกลางแปลง'), false, `unexpected center advice in bad zone note: ${note}`);
    }
  }
  for (const rec of badHyd.recommendations) {
    assert.equal(rec.includes('วางท่อรองกลางแปลง'), false, `unexpected center advice in bad recommendation: ${rec}`);
  }
});
