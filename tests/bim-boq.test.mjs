import test from 'node:test';
import assert from 'node:assert/strict';
import { computePipeRouting, analyzePipeHydraulics } from '../pipe-plan.js';
import { extractBimNetwork, buildInteractiveBOQ, formatBOQCsv } from '../bim-boq.js';

function makeSampleField() {
  const rows = [];
  for (let i = 0; i < 16; i++) {
    rows.push({
      y: i * 1.2 + 0.6,
      zone: i < 8 ? 0 : 1,
      len: 80,
      em: 267,
      segs: [{ x1: 0, x2: 80, len: 80 }],
    });
  }
  const zones = [
    { id: 0, rows: [0, 1, 2, 3, 4, 5, 6, 7], flow: 3204, area: 768 },
    { id: 1, rows: [8, 9, 10, 11, 12, 13, 14, 15], flow: 3204, area: 768 },
  ];
  const pump = [-12, 4];
  const set = { rowSp: 1.2, plantSp: 0.8, emSp: 0.3, emQ: 1.5, pumpQ: 8, tape: 'std', subSide: 'left' };
  const zAt = (x, y) => 0.01 * x + 0.005 * y;
  const routing = computePipeRouting({ rows, zones, pump, subSide: 'left', zAt });
  const hydraulics = analyzePipeHydraulics({ routing, rows, zones, pump, set, zAt });
  return { rows, zones, pump, set, routing, hydraulics };
}

test('extractBimNetwork produces main/submain segments, yellow fitting nodes, and zone labels', () => {
  const f = makeSampleField();
  const net = extractBimNetwork(f);

  assert.ok(net.segments.length >= 3);
  const mainSegs = net.segments.filter(s => s.kind === 'main');
  const subSegs = net.segments.filter(s => s.kind === 'sub');
  assert.ok(mainSegs.length >= 1);
  assert.equal(subSegs.length, 2); // 2 zones
  assert.equal(mainSegs[0].code, 'M1');
  assert.equal(subSegs[0].code, 'S1');
  assert.equal(subSegs[1].code, 'S2');

  // Verify yellow fitting nodes include pump, tee, zone valves, air valve, flush ends
  const kinds = new Set(net.nodes.map(n => n.kind));
  assert.ok(kinds.has('pump'));
  assert.ok(kinds.has('tee'));
  assert.ok(kinds.has('valve'));
  assert.ok(kinds.has('airValve'));
  assert.ok(kinds.has('flush'));

  // Zone labels for 2 zones
  assert.equal(net.zoneLabels.length, 2);
  assert.equal(net.zoneLabels[0].code, 'Z1');
  assert.equal(net.zoneLabels[1].code, 'Z2');
  assert.ok(net.zoneLabels[0].tapeM > 600);
  assert.ok(net.summary.totalTapeM === 16 * 80);
});

test('buildInteractiveBOQ separates net Q from waste % without double-counting and totals material + labor', () => {
  const f = makeSampleField();
  const boq = buildInteractiveBOQ(f);

  const tapeRow = boq.items.find(it => it.id === 'drip_tape');
  assert.ok(tapeRow);
  // Raw net tape length is 16 * 80 = 1280 m (NOT pre-inflated 1.05x!)
  assert.equal(tapeRow.netQty, 1280);
  assert.equal(tapeRow.wastePct, 5);
  assert.equal(tapeRow.orderQty, Math.ceil(1280 * 1.05));
  assert.equal(tapeRow.lineTotal, Math.round(tapeRow.orderQty * tapeRow.unitPrice));

  const mainRow = boq.items.find(it => it.id === 'main_pipe');
  assert.ok(mainRow);
  assert.ok(Math.abs(mainRow.netQty - Math.round(f.routing.mainLen * 10) / 10) < 0.2);

  // Labor items exist and sum separately from materials
  assert.ok(boq.laborSumThb > 0);
  assert.ok(boq.materialSumThb > 0);
  assert.equal(boq.grandTotalThb, boq.materialSumThb + boq.laborSumThb);
  assert.ok(boq.perRaiThb > 0);
});

test('buildInteractiveBOQ applies user overrides for waste %, unitPrice, enabled, and clamps invalid values', () => {
  const f = makeSampleField();
  const boq = buildInteractiveBOQ({
    ...f,
    overrides: {
      drip_tape: { wastePct: 10, unitPrice: 3.5 },
      main_pipe: { wastePct: -20, unitPrice: NaN }, // invalid -> clamped/ignored safely
      labor_trench: { enabled: false },
    },
  });

  const tapeRow = boq.items.find(it => it.id === 'drip_tape');
  assert.equal(tapeRow.wastePct, 10);
  assert.equal(tapeRow.orderQty, Math.ceil(1280 * 1.1));
  assert.equal(tapeRow.unitPrice, 3.5);
  assert.equal(tapeRow.lineTotal, Math.round(tapeRow.orderQty * 3.5));

  const mainRow = boq.items.find(it => it.id === 'main_pipe');
  assert.equal(mainRow.wastePct, 0); // clamped from -20 to 0
  assert.ok(Number.isFinite(mainRow.unitPrice) && mainRow.unitPrice > 0);

  const trenchRow = boq.items.find(it => it.id === 'labor_trench');
  assert.equal(trenchRow.enabled, false);
  assert.equal(trenchRow.lineTotal, 0);
});

test('extractBimNetwork and buildInteractiveBOQ handle empty/zero rows safely without NaN', () => {
  const net = extractBimNetwork({ rows: [], zones: [], pump: [0, 0], set: {} });
  assert.equal(net.segments.length, 0);
  assert.equal(net.zoneLabels.length, 0);
  assert.equal(net.summary.totalTapeM, 0);

  const boq = buildInteractiveBOQ({ rows: [], zones: [], set: {} });
  assert.ok(Array.isArray(boq.items));
  assert.ok(Number.isFinite(boq.grandTotalThb));
  assert.ok(Number.isFinite(boq.perRaiThb));
});

test('formatBOQCsv emits UTF-8 BOM, RFC-4180 escaped fields, and summary rows', () => {
  const f = makeSampleField();
  const boq = buildInteractiveBOQ(f);
  const csv = formatBOQCsv(boq, { fieldName: 'แปลงมัน "เหนือ", โซน A', areaRai: 0.96, slopePct: 1.8 });

  assert.ok(csv.startsWith('\uFEFF'), 'CSV should begin with UTF-8 BOM for Thai Excel');
  assert.ok(csv.includes('"แปลงมัน ""เหนือ"", โซน A"'), 'Quotes and commas must be RFC-4180 escaped');
  assert.ok(csv.includes('ปริมาณสุทธิ (Q)'));
  assert.ok(csv.includes('เผื่อเศษ (%)'));
  assert.ok(csv.includes('ปริมาณสั่งซื้อ (Qw)'));
  assert.ok(csv.includes('รวมทั้งสิ้น'));
});
