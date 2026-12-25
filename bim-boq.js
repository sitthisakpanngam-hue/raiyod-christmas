/**
 * Irrigation BIM 3D Network Extractor & Live Editable BOQ Engine for Raiyod (ไร่หยด)
 * Pure ES module with zero external dependencies.
 */

import { pePrice, pickPE, pickPVC } from './pipe-plan.js';

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const round1 = v => Math.round((Number.isFinite(v) ? v : 0) * 10) / 10;
const round2 = v => Math.round((Number.isFinite(v) ? v : 0) * 100) / 100;

function segLen(a, b) {
  if (!a || !b) return 0;
  return Math.hypot((b[0] || 0) - (a[0] || 0), (b[1] || 0) - (a[1] || 0));
}

/**
 * Extract structured BIM pipe segments (M1.., S1..), yellow fitting nodes
 * (PUMP, ELB, TEE, V, AV, FL), and 3D zone labels (Z1..) from Raiyod's routing.
 */
export function extractBimNetwork({
  routing = null,
  hydraulics = null,
  rows = [],
  zones = [],
  pump = [0, 0],
  set = {},
} = {}) {
  const safeRows = Array.isArray(rows) ? rows : [];
  const safeZones = Array.isArray(zones) ? zones : [];
  const subPts = routing && Array.isArray(routing.sub) ? routing.sub : [];
  const mainPath = routing && Array.isArray(routing.mainPath) ? routing.mainPath : [];

  const maxZoneFlow = safeZones.length
    ? Math.max(...safeZones.map(z => Number(z?.flow) || 0))
    : 0;
  const pumpQ = Number.isFinite(set?.pumpQ) && set.pumpQ > 0 ? set.pumpQ : 8;
  const mainFlow = Math.max(pumpQ * 1000, maxZoneFlow);
  const mainPE = hydraulics?.mainPE || pickPE(mainFlow);
  const subPE = hydraulics?.subPE || pickPE(Math.max(maxZoneFlow, 1000));

  const segments = [];
  const nodes = [];
  const zoneLabels = [];

  // 1. Main pipe segments (M1, M2, ...) & elbow nodes at interior vertices
  let totalMainM = 0;
  let mIdx = 0;
  for (let i = 1; i < mainPath.length; i++) {
    const p1 = mainPath[i - 1], p2 = mainPath[i];
    const len = segLen(p1, p2);
    if (len < 0.05) continue;
    mIdx++;
    totalMainM += len;
    segments.push({
      id: `main-${mIdx}`,
      code: `M${mIdx}`,
      kind: 'main',
      zoneId: null,
      diameterMm: mainPE[0],
      p1: [p1[0], p1[1]],
      p2: [p2[0], p2[1]],
      mid: [(p1[0] + p2[0]) / 2, (p1[1] + p2[1]) / 2],
      lenM: round1(len),
      label: `M${mIdx} · PE${mainPE[0]} · ${round1(len)} ม.`,
    });
  }

  // Pump node
  const p0 = Array.isArray(pump) && Number.isFinite(pump[0]) && Number.isFinite(pump[1])
    ? pump
    : (mainPath[0] || null);
  if (p0 && (safeRows.length || mainPath.length)) {
    nodes.push({
      id: 'node-pump',
      code: 'PUMP',
      kind: 'pump',
      zoneId: null,
      x: p0[0],
      y: p0[1],
      label: `ปั๊ม ${round1(pumpQ)} ลบ.ม./ชม.`,
    });
  }

  // Main pipe elbows (interior bends)
  let elbIdx = 0;
  for (let i = 1; i + 1 < mainPath.length; i++) {
    const a = mainPath[i - 1], b = mainPath[i], c = mainPath[i + 1];
    if (segLen(a, b) < 0.2 || segLen(b, c) < 0.2) continue;
    elbIdx++;
    nodes.push({
      id: `node-elb-${elbIdx}`,
      code: `ELB${elbIdx}`,
      kind: 'elbow',
      zoneId: null,
      x: b[0],
      y: b[1],
      label: `ข้องอ 90° PE${mainPE[0]}`,
    });
  }

  // Main-to-submain junction Tee
  if (subPts.length) {
    const ei = Number.isInteger(routing?.entryIdx)
      ? clamp(routing.entryIdx, 0, subPts.length - 1)
      : 0;
    const ep = subPts[ei];
    if (ep && Number.isFinite(ep[0]) && Number.isFinite(ep[1])) {
      nodes.push({
        id: 'node-tee-main',
        code: 'TEE',
        kind: 'tee',
        zoneId: null,
        x: ep[0],
        y: ep[1],
        label: `สามทางแยกเข้าท่อรอง PE${mainPE[0]}/${subPE[0]}`,
      });
    }
  }

  // 2. Per-zone submain segments (S1, S2, ...) & zone labels (Z1, Z2, ...)
  let totalSubM = 0;
  let totalTapeM = 0;
  safeRows.forEach(r => { totalTapeM += Number(r?.len) || 0; });

  safeZones.forEach((z, zi) => {
    const zRows = Array.isArray(z?.rows) ? z.rows.filter(ri => ri >= 0 && ri < safeRows.length) : [];
    if (!zRows.length) return;
    const firstIdx = zRows[0], lastIdx = zRows[zRows.length - 1];
    const pStart = subPts[firstIdx], pEnd = subPts[lastIdx];
    let zSubLen = 0;
    for (let i = firstIdx + 1; i <= lastIdx; i++) {
      if (subPts[i - 1] && subPts[i]) zSubLen += segLen(subPts[i - 1], subPts[i]);
    }
    if (pStart && pEnd) {
      totalSubM += zSubLen;
      const midPt = subPts[Math.floor((firstIdx + lastIdx) / 2)] || [(pStart[0] + pEnd[0]) / 2, (pStart[1] + pEnd[1]) / 2];
      segments.push({
        id: `sub-${zi + 1}`,
        code: `S${zi + 1}`,
        kind: 'sub',
        zoneId: z.id ?? zi,
        diameterMm: subPE[0],
        p1: [pStart[0], pStart[1]],
        p2: [pEnd[0], pEnd[1]],
        mid: [midPt[0], midPt[1]],
        lenM: round1(zSubLen),
        label: `S${zi + 1} · PE${subPE[0]} · ${round1(zSubLen)} ม.`,
      });
    }

    // Zone centroid for 3D zone label sprite
    let sx = 0, sy = 0, cnt = 0, zTape = 0;
    for (const ri of zRows) {
      const r = safeRows[ri];
      zTape += Number(r?.len) || 0;
      const segs = Array.isArray(r?.segs) ? r.segs : [];
      for (const sg of segs) {
        sx += (sg.x1 + sg.x2) / 2;
        sy += r.y;
        cnt++;
      }
    }
    if (cnt > 0) {
      zoneLabels.push({
        zoneId: z.id ?? zi,
        code: `Z${zi + 1}`,
        x: sx / cnt,
        y: sy / cnt,
        rowsCount: zRows.length,
        tapeM: Math.round(zTape),
        areaRai: round2((Number(z?.area) || 0) / 1600),
        flowM3h: round1((Number(z?.flow) || 0) / 1000),
      });
    }
  });

  // 3. Zone valves
  const zValves = Array.isArray(routing?.zoneValves) ? routing.zoneValves : [];
  zValves.forEach((zv, i) => {
    if (!zv || !Number.isFinite(zv.x) || !Number.isFinite(zv.y)) return;
    const num = (Number.isInteger(zv.zoneId) ? zv.zoneId : i) + 1;
    nodes.push({
      id: `node-valve-${num}`,
      code: `V${num}`,
      kind: 'valve',
      zoneId: zv.zoneId ?? i,
      x: zv.x,
      y: zv.y,
      label: `วาล์วโซน ${num} · PE${subPE[0]}`,
    });
  });

  // 4. Air release valve
  if (routing?.airValve && Number.isFinite(routing.airValve.x) && Number.isFinite(routing.airValve.y)) {
    nodes.push({
      id: 'node-airvalve',
      code: 'AV1',
      kind: 'airValve',
      zoneId: null,
      x: routing.airValve.x,
      y: routing.airValve.y,
      label: 'วาล์วไล่ลม (จุดสูงสุด)',
    });
  }

  // 5. Flush ends at submain terminal(s)
  if (subPts.length >= 2) {
    const ends = [subPts[0], subPts[subPts.length - 1]];
    const ei = Number.isInteger(routing?.entryIdx) ? routing.entryIdx : 0;
    const flushPts = ei === 0 ? [ends[1]] : ei === subPts.length - 1 ? [ends[0]] : ends;
    flushPts.forEach((fp, i) => {
      if (!fp || !Number.isFinite(fp[0]) || !Number.isFinite(fp[1])) return;
      nodes.push({
        id: `node-flush-${i + 1}`,
        code: `FL${i + 1}`,
        kind: 'flush',
        zoneId: null,
        x: fp[0],
        y: fp[1],
        label: `ปิดปลายล้างตะกอน PE${subPE[0]}`,
      });
    });
  }

  return {
    segments,
    nodes,
    zoneLabels,
    mainDiamMm: mainPE[0],
    subDiamMm: subPE[0],
    summary: {
      mainSegCount: segments.filter(s => s.kind === 'main').length,
      subSegCount: segments.filter(s => s.kind === 'sub').length,
      nodeCount: nodes.length,
      totalMainM: round1(routing?.mainLen ?? totalMainM),
      totalSubM: round1(routing?.subLen ?? totalSubM),
      totalTapeM: Math.round(totalTapeM),
      zonesCount: safeZones.length,
    },
  };
}

/**
 * Build interactive BOQ table with separated Net Qty (Q), editable Waste % (W),
 * Order Qty Qw = Q*(1+W/100), editable Unit Price (M), and Material + Labor totals.
 */
export function buildInteractiveBOQ({
  routing = null,
  hydraulics = null,
  rows = [],
  zones = [],
  set = {},
  overrides = {},
} = {}) {
  const safeRows = Array.isArray(rows) ? rows : [];
  const safeZones = Array.isArray(zones) ? zones : [];
  const safeOv = overrides && typeof overrides === 'object' ? overrides : {};

  const numZones = safeZones.length;
  const maxZoneFlow = numZones ? Math.max(...safeZones.map(z => Number(z?.flow) || 0)) : 0;
  const pumpQ = Number.isFinite(set?.pumpQ) && set.pumpQ > 0 ? set.pumpQ : 8;
  const mainFlow = Math.max(pumpQ * 1000, maxZoneFlow);

  const mainPE = hydraulics?.mainPE || pickPE(mainFlow);
  const subPE = hydraulics?.subPE || pickPE(Math.max(maxZoneFlow, 1000));
  const mainPVC = hydraulics?.mainPVC || pickPVC(mainFlow);

  const mainNetM = round1(routing?.mainLen || 0);
  const subNetM = round1(routing?.subLen || 0);
  const rawTapeM = safeRows.reduce((s, r) => s + (Number(r?.len) || 0), 0);
  const tapeNetM = round1(rawTapeM);
  const totalAreaM2 = safeZones.reduce((s, z) => s + (Number(z?.area) || 0), 0);
  const rai = totalAreaM2 > 0 ? totalAreaM2 / 1600 : 0;

  const isPC = set?.tape === 'pc';
  const emSpCm = Math.round((Number.isFinite(set?.emSp) && set.emSp > 0 ? set.emSp : 0.3) * 100);
  const emQ = Number.isFinite(set?.emQ) && set.emQ > 0 ? set.emQ : 1.5;

  const pumpSpec =
    pumpQ <= 6 ? ['ปั๊มหอยโข่ง 1 แรงม้า', 4500]
      : pumpQ <= 12 ? ['ปั๊มหอยโข่ง 2 แรงม้า', 7500]
      : pumpQ <= 20 ? ['ปั๊มหอยโข่ง 3 แรงม้า', 12000]
      : ['ปั๊ม 5 แรงม้า (3 เฟส/เครื่องยนต์)', 20000];
  const filt =
    pumpQ <= 12 ? ['กรองดิสก์ 1.5 นิ้ว · 120 เมช', 1200]
      : pumpQ <= 20 ? ['กรองดิสก์ 2 นิ้ว · 120 เมช', 2200]
      : ['กรองดิสก์ 3 นิ้ว (คู่) · 120 เมช', 5500];

  const takeoffCount = routing && Array.isArray(routing.takeoffs) ? routing.takeoffs.length : safeRows.length;
  const endCapCount = Number.isFinite(routing?.endCaps) ? routing.endCaps : safeRows.length;
  const flushCount = routing?.subSide === 'center' ? 2 : 1;
  const mainElbows = routing && Array.isArray(routing.mainPath) ? Math.max(0, routing.mainPath.length - 2) : 0;
  const fittingsCount = Math.max(1, numZones + mainElbows);
  const bigMain = mainPE[0] >= 75;
  const trenchM = Math.round(mainNetM + subNetM);

  const baseItems = [
    // Category 1: ปั๊มและชุดกรอง
    {
      id: 'pump', category: 'ปั๊มและชุดกรอง', kind: 'material', bimFilter: 'pump',
      name: pumpSpec[0], spec: `จ่ายน้ำ ${round1(pumpQ)} ลบ.ม./ชม.`,
      unit: 'เครื่อง', netQty: numZones > 0 ? 1 : 0, defaultWastePct: 0, defaultPrice: pumpSpec[1], integerQty: true,
    },
    {
      id: 'filter', category: 'ปั๊มและชุดกรอง', kind: 'material', bimFilter: 'pump',
      name: 'ชุดกรองน้ำ (ดิสก์/ตะแกรง)', spec: filt[0],
      unit: 'ชุด', netQty: numZones > 0 ? 1 : 0, defaultWastePct: 0, defaultPrice: filt[1], integerQty: true,
    },
    {
      id: 'gauges', category: 'ปั๊มและชุดกรอง', kind: 'material', bimFilter: 'pump',
      name: 'เกจวัดแรงดัน (Pressure Gauge)', spec: 'ติดตั้งหน้า–หลังกรอง (0–4 บาร์)',
      unit: 'ตัว', netQty: numZones > 0 ? 2 : 0, defaultWastePct: 0, defaultPrice: 250, integerQty: true,
    },
    // Category 2: ท่อและข้อต่อ
    {
      id: 'main_pipe', category: 'ท่อและข้อต่อ', kind: 'material', bimFilter: 'main',
      name: `ท่อเมน PE ${mainPE[0]} มม.`, spec: `หรือ PVC ${mainPVC[0]} นิ้ว · รองรับ ${round1(mainPE[1] / 1000)} ลบ.ม./ชม.`,
      unit: 'ม.', netQty: mainNetM, defaultWastePct: 5, defaultPrice: pePrice(mainPE[0]), integerQty: true,
    },
    {
      id: 'sub_pipe', category: 'ท่อและข้อต่อ', kind: 'material', bimFilter: 'sub',
      name: `ท่อรองประธาน PE ${subPE[0]} มม.`, spec: `จ่ายเข้าแถวปลูก · โซนสูงสุด ${round1(maxZoneFlow / 1000)} ลบ.ม./ชม.`,
      unit: 'ม.', netQty: subNetM, defaultWastePct: 5, defaultPrice: pePrice(subPE[0]), integerQty: true,
    },
    {
      id: 'elbows_tees', category: 'ท่อและข้อต่อ', kind: 'material', bimFilter: 'nodes',
      name: `ข้องอ / สามทางแยก PE ${mainPE[0]} มม.`, spec: `แยกเข้า ${numZones} โซน + ข้องอ ${mainElbows} จุด`,
      unit: 'ตัว', netQty: numZones > 0 ? fittingsCount : 0, defaultWastePct: 5, defaultPrice: bigMain ? 500 : 220, integerQty: true,
    },
    {
      id: 'zone_valves', category: 'ท่อและข้อต่อ', kind: 'material', bimFilter: 'nodes',
      name: `บอลวาล์วคุมโซน ${subPE[0]} มม.`, spec: 'เปิด–ปิดทีละโซน (หรือเปลี่ยนเป็นโซลินอยด์)',
      unit: 'ตัว', netQty: numZones, defaultWastePct: 0, defaultPrice: subPE[0] >= 75 ? 800 : 120, integerQty: true,
    },
    {
      id: 'air_valve', category: 'ท่อและข้อต่อ', kind: 'material', bimFilter: 'nodes',
      name: 'วาล์วไล่ลม (Air Release)', spec: 'จุดสูงสุดแนวท่อ กันท่อแตก/สุญญากาศ',
      unit: 'ตัว', netQty: numZones > 0 ? 1 : 0, defaultWastePct: 0, defaultPrice: 350, integerQty: true,
    },
    {
      id: 'flush_ends', category: 'ท่อและข้อต่อ', kind: 'material', bimFilter: 'nodes',
      name: `ปิดปลายล้างตะกอน ${subPE[0]} มม.`, spec: 'ปลายท่อรองประธาน (Flush End)',
      unit: 'ตัว', netQty: numZones > 0 ? flushCount : 0, defaultWastePct: 0, defaultPrice: subPE[0] >= 75 ? 250 : 110, integerQty: true,
    },
    // Category 3: เทปน้ำหยด
    {
      id: 'drip_tape', category: 'เทปน้ำหยด', kind: 'material', bimFilter: 'tape',
      name: `เทปน้ำหยด 16 มม.${isPC ? ' (PC ชดเชยแรงดัน)' : ' หนา 8–12 มิล'}`,
      spec: `ระยะหยด ${emSpCm} ซม. · ${emQ.toFixed(1)} ล./ชม.`,
      unit: 'ม.', netQty: tapeNetM, defaultWastePct: 5, defaultPrice: isPC ? 5.5 : 2.2, integerQty: true,
    },
    {
      id: 'takeoffs', category: 'เทปน้ำหยด', kind: 'material', bimFilter: 'tape',
      name: 'ข้อต่อสายน้ำหยด (Takeoff + ลูกยาง)', spec: 'ต่อจากท่อรองประธานเข้าสายเทปทุกแถว',
      unit: 'ตัว', netQty: takeoffCount, defaultWastePct: 5, defaultPrice: 8, integerQty: true,
    },
    {
      id: 'end_caps', category: 'เทปน้ำหยด', kind: 'material', bimFilter: 'tape',
      name: 'ตัวปิดปลายเทป (End Cap)', spec: 'ปิดปลายสายเทปน้ำหยดทุกเส้น',
      unit: 'ตัว', netQty: endCapCount, defaultWastePct: 5, defaultPrice: 3, integerQty: true,
    },
    // Category 4: ค่าแรงติดตั้ง
    {
      id: 'labor_trench', category: 'ค่าแรงติดตั้ง', kind: 'labor', bimFilter: 'main',
      name: 'ค่าแรงขุดร่อง–วางท่อเมนและท่อรอง', spec: 'รวมกลบดินและทดสอบแรงดันท่อ',
      unit: 'ม.', netQty: trenchM, defaultWastePct: 0, defaultPrice: 25, integerQty: true,
    },
    {
      id: 'labor_install', category: 'ค่าแรงติดตั้ง', kind: 'labor', bimFilter: 'tape',
      name: 'ค่าแรงเดินเทปน้ำหยดและติดตั้งอุปกรณ์', spec: 'เจาะต่อ Takeoff ติดตั้งวาล์ว–ปั๊ม–กรอง',
      unit: 'ไร่', netQty: round2(rai), defaultWastePct: 0, defaultPrice: 800, integerQty: false,
    },
  ];

  let materialSumThb = 0;
  let laborSumThb = 0;

  const items = baseItems.map(base => {
    const ov = safeOv[base.id] || {};
    const enabled = ov.enabled !== false;
    const rawWaste = ov.wastePct !== undefined && ov.wastePct !== null && ov.wastePct !== ''
      ? Number(ov.wastePct)
      : base.defaultWastePct;
    const wastePct = Number.isFinite(rawWaste) ? clamp(rawWaste, 0, 100) : base.defaultWastePct;

    const rawPrice = ov.unitPrice !== undefined && ov.unitPrice !== null && ov.unitPrice !== ''
      ? Number(ov.unitPrice)
      : base.defaultPrice;
    const unitPrice = Number.isFinite(rawPrice) && rawPrice >= 0 ? rawPrice : base.defaultPrice;

    const scaled = base.netQty * (1 + wastePct / 100);
    const orderQty = base.integerQty ? Math.ceil(scaled - 1e-9) : round2(scaled);
    const lineTotal = enabled ? Math.round(orderQty * unitPrice) : 0;

    if (base.kind === 'labor') laborSumThb += lineTotal;
    else materialSumThb += lineTotal;

    return {
      id: base.id,
      category: base.category,
      kind: base.kind,
      bimFilter: base.bimFilter,
      name: base.name,
      spec: base.spec,
      unit: base.unit,
      enabled,
      netQty: base.netQty,
      wastePct,
      orderQty,
      unitPrice,
      defaultWastePct: base.defaultWastePct,
      defaultPrice: base.defaultPrice,
      lineTotal,
    };
  });

  const grandTotalThb = Math.round(materialSumThb + laborSumThb);
  const perRaiThb = rai > 0 ? Math.round(grandTotalThb / rai) : 0;

  return {
    items,
    materialSumThb: Math.round(materialSumThb),
    laborSumThb: Math.round(laborSumThb),
    grandTotalThb,
    perRaiThb,
    rai: round2(rai),
  };
}

function csvCell(v) {
  const s = v === null || v === undefined ? '' : String(v);
  if (/[",\r\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

/**
 * Format BOQ as UTF-8 BOM CSV for Thai Excel / Google Sheets / iPad Numbers.
 */
export function formatBOQCsv(boq, meta = {}) {
  const lines = [];
  if (meta.fieldName) lines.push(['แปลง', meta.fieldName].map(csvCell).join(','));
  if (Number.isFinite(meta.areaRai)) lines.push(['พื้นที่ (ไร่)', round2(meta.areaRai)].map(csvCell).join(','));
  if (Number.isFinite(meta.slopePct)) lines.push(['ความลาดเฉลี่ย (%)', round1(meta.slopePct)].map(csvCell).join(','));
  if (lines.length) lines.push('');

  lines.push([
    'หมวด',
    'รายการ',
    'สเปก/หมายเหตุ',
    'หน่วย',
    'ปริมาณสุทธิ (Q)',
    'เผื่อเศษ (%)',
    'ปริมาณสั่งซื้อ (Qw)',
    'ราคา/หน่วย (บาท)',
    'รวมเป็นเงิน (บาท)',
  ].map(csvCell).join(','));

  const items = Array.isArray(boq?.items) ? boq.items : [];
  for (const it of items) {
    if (!it.enabled) continue;
    lines.push([
      it.category,
      it.name,
      it.spec,
      it.unit,
      it.netQty,
      it.wastePct,
      it.orderQty,
      it.unitPrice,
      it.lineTotal,
    ].map(csvCell).join(','));
  }

  lines.push('');
  lines.push(['', 'ค่าวัสดุรวม', '', '', '', '', '', '', boq?.materialSumThb ?? 0].map(csvCell).join(','));
  lines.push(['', 'ค่าแรงติดตั้งรวม', '', '', '', '', '', '', boq?.laborSumThb ?? 0].map(csvCell).join(','));
  lines.push(['', 'รวมทั้งสิ้น (บาท)', '', '', '', '', '', '', boq?.grandTotalThb ?? 0].map(csvCell).join(','));
  lines.push(['', 'เฉลี่ยต่อไร่ (บาท/ไร่)', '', '', '', '', '', '', boq?.perRaiThb ?? 0].map(csvCell).join(','));

  return '\uFEFF' + lines.join('\r\n') + '\r\n';
}
