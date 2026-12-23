import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PE_TABLE,
  PVC_TABLE,
  pePrice,
  pickPE,
  pickPVC,
  computePipeRouting,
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
