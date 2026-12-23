/**
 * Pure drip irrigation pipe routing and sizing engine for Raiyod.
 * Zero dependencies; compatible with native browser ES modules and Node.js.
 */

// SUT (Suranaree University of Technology, 2558) Tables 3–4: max flow (L/h)
export const PE_TABLE = [
  [16, 1046],
  [20, 1635],
  [25, 2591],
  [32, 4499],
  [40, 7009],
  [50, 10952],
  [63, 17488],
  [75, 24792],
  [90, 35665],
  [110, 53228],
  [125, 68701],
];

// [inchLabel, maxFlowLh, idMm]
export const PVC_TABLE = [
  ['½', 1405, 12.7],
  ['¾', 2054, 19],
  ['1', 3819, 25.4],
  ['1¼', 6127, 31.8],
  ['1½', 7992, 38.1],
  ['2', 12464, 50.8],
  ['2½', 20200, 63.5],
  ['3', 27700, 76.2],
  ['4', 45538, 101.6],
  ['5', 68649, 127],
  ['6', 95464, 152.4],
];

/**
 * Reference PE pipe price (THB/m) matching SUT manual / index.html PE_PRICE.
 * @param {number} diamMm
 * @returns {number}
 */
export function pePrice(diamMm) {
  return diamMm === 63
    ? 36
    : diamMm === 90
      ? 100
      : Math.round(36 * Math.pow(diamMm / 63, 2.87));
}

/**
 * Select SUT PE pipe size [diamMm, maxFlowLh] for a given flow (L/h),
 * with optional manual diameter override in mm.
 * @param {number} flowLh
 * @param {number | null} [overrideMm]
 * @returns {[number, number]}
 */
export function pickPE(flowLh, overrideMm = null) {
  if (overrideMm != null && overrideMm !== '' && Number.isFinite(Number(overrideMm))) {
    const target = Number(overrideMm);
    const exact = PE_TABLE.find(([diam]) => diam === target);
    if (exact) return exact;
  }
  const q = Number.isFinite(flowLh) ? flowLh : 0;
  return PE_TABLE.find(([, maxFlow]) => maxFlow >= q) || PE_TABLE[PE_TABLE.length - 1];
}

/**
 * Select SUT PVC pipe size [inchLabel, maxFlowLh, idMm] for a given flow (L/h).
 * @param {number} flowLh
 * @returns {[string, number, number]}
 */
export function pickPVC(flowLh) {
  const q = Number.isFinite(flowLh) ? flowLh : 0;
  return PVC_TABLE.find(([, maxFlow]) => maxFlow >= q) || PVC_TABLE[PVC_TABLE.length - 1];
}

function polylineLength(pts) {
  let total = 0;
  for (let i = 1; i < pts.length; i++) {
    total += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  }
  return total;
}

/**
 * Compute pure pipe routing geometry for 'left', 'right', or 'center' submain.
 * @param {{
 *   rows: Array<{ y: number, zone: number, len: number, em: number, segs: Array<{ x1: number, x2: number, len: number }> }>,
 *   zones: Array<{ id: number, rows: number[], flow: number, area: number, zmin: number, zmax: number, dz: number }>,
 *   pump: [number, number],
 *   subSide?: 'left' | 'right' | 'center',
 *   zAt?: (x: number, y: number) => number,
 * }} params
 */
export function computePipeRouting({
  rows = [],
  zones = [],
  pump = [0, 0],
  subSide = 'left',
  zAt = () => 0,
} = {}) {
  const mode = subSide === 'right' || subSide === 'center' ? subSide : 'left';
  const pumpPt = [
    Array.isArray(pump) && Number.isFinite(pump[0]) ? pump[0] : 0,
    Array.isArray(pump) && Number.isFinite(pump[1]) ? pump[1] : 0,
  ];
  const safeZ = (x, y) => {
    if (typeof zAt !== 'function') return 0;
    const z = zAt(x, y);
    return Number.isFinite(z) ? z : 0;
  };

  if (!Array.isArray(rows) || rows.length === 0) {
    return {
      subSide: mode,
      sub: [],
      subLen: 0,
      mainPath: [],
      mainLen: 0,
      entryIdx: 0,
      takeoffs: [],
      endCaps: 0,
      maxTapeRun: 0,
      rowBranches: [],
      zoneValves: [],
      flushEnds: [],
      airValve: { x: pumpPt[0], y: pumpPt[1], z: safeZ(pumpPt[0], pumpPt[1]) },
    };
  }

  let minX = Infinity;
  let maxX = -Infinity;
  for (const r of rows) {
    if (!r || !Array.isArray(r.segs)) continue;
    for (const seg of r.segs) {
      if (Number.isFinite(seg.x1) && seg.x1 < minX) minX = seg.x1;
      if (Number.isFinite(seg.x2) && seg.x2 > maxX) maxX = seg.x2;
    }
  }
  const xMid = Number.isFinite(minX) && Number.isFinite(maxX) ? (minX + maxX) / 2 : 0;

  const sub = [];
  const takeoffs = [];
  const rowBranches = [];
  let endCaps = 0;
  let maxTapeRun = 0;

  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const segs = Array.isArray(r.segs) ? r.segs : [];
    const runs = [];

    if (segs.length === 0) {
      sub.push([xMid, r.y]);
      rowBranches.push({ rowIdx: i, zone: r.zone, runs });
      continue;
    }

    if (mode === 'left') {
      const firstSeg = segs[0];
      const sx = firstSeg.x1 - 0.4;
      sub.push([sx, r.y]);
      takeoffs.push({ rowIdx: i, sx, sy: r.y, tx: firstSeg.x1, ty: r.y, side: 'right' });

      for (const seg of segs) {
        const len = Math.max(0, seg.x2 - seg.x1);
        if (len > 0) {
          runs.push({ x1: seg.x1, x2: seg.x2, len, fromX: seg.x1 });
          if (len > maxTapeRun) maxTapeRun = len;
        }
      }
      endCaps += segs.length;
    } else if (mode === 'right') {
      const lastSeg = segs[segs.length - 1];
      const sx = lastSeg.x2 + 0.4;
      sub.push([sx, r.y]);
      takeoffs.push({ rowIdx: i, sx, sy: r.y, tx: lastSeg.x2, ty: r.y, side: 'left' });

      for (const seg of segs) {
        const len = Math.max(0, seg.x2 - seg.x1);
        if (len > 0) {
          runs.push({ x1: seg.x1, x2: seg.x2, len, fromX: seg.x2 });
          if (len > maxTapeRun) maxTapeRun = len;
        }
      }
      endCaps += segs.length;
    } else {
      // 'center' mode
      const sx = xMid;
      sub.push([sx, r.y]);

      for (const seg of segs) {
        if (seg.x1 < xMid - 0.5 && seg.x2 > xMid + 0.5) {
          const leftLen = xMid - seg.x1;
          const rightLen = seg.x2 - xMid;
          runs.push({ x1: seg.x1, x2: xMid, len: leftLen, fromX: xMid });
          runs.push({ x1: xMid, x2: seg.x2, len: rightLen, fromX: xMid });
          takeoffs.push({ rowIdx: i, sx: xMid, sy: r.y, tx: xMid - 0.4, ty: r.y, side: 'left' });
          takeoffs.push({ rowIdx: i, sx: xMid, sy: r.y, tx: xMid + 0.4, ty: r.y, side: 'right' });
          endCaps += 2;
          if (leftLen > maxTapeRun) maxTapeRun = leftLen;
          if (rightLen > maxTapeRun) maxTapeRun = rightLen;
        } else {
          const len = Math.max(0, seg.x2 - seg.x1);
          if (len <= 0) continue;
          const distLeft = Math.abs(seg.x1 - xMid);
          const distRight = Math.abs(seg.x2 - xMid);
          if (distLeft <= distRight) {
            runs.push({ x1: seg.x1, x2: seg.x2, len, fromX: seg.x1 });
            takeoffs.push({ rowIdx: i, sx: xMid, sy: r.y, tx: seg.x1, ty: r.y, side: 'right' });
          } else {
            runs.push({ x1: seg.x1, x2: seg.x2, len, fromX: seg.x2 });
            takeoffs.push({ rowIdx: i, sx: xMid, sy: r.y, tx: seg.x2, ty: r.y, side: 'left' });
          }
          endCaps += 1;
          if (len > maxTapeRun) maxTapeRun = len;
        }
      }
    }

    rowBranches.push({ rowIdx: i, zone: r.zone, runs });
  }

  const subLen = polylineLength(sub);

  const dFirst = Math.hypot(sub[0][0] - pumpPt[0], sub[0][1] - pumpPt[1]);
  const dLast = Math.hypot(sub[sub.length - 1][0] - pumpPt[0], sub[sub.length - 1][1] - pumpPt[1]);
  const entryIdx = dLast < dFirst ? sub.length - 1 : 0;
  const entry = sub[entryIdx];

  const elbow = [entry[0], pumpPt[1]];
  const mainPath = [pumpPt];
  if (
    Math.hypot(elbow[0] - pumpPt[0], elbow[1] - pumpPt[1]) > 1e-6 &&
    Math.hypot(entry[0] - elbow[0], entry[1] - elbow[1]) > 1e-6
  ) {
    mainPath.push(elbow);
  }
  if (Math.hypot(entry[0] - mainPath[mainPath.length - 1][0], entry[1] - mainPath[mainPath.length - 1][1]) > 1e-6) {
    mainPath.push([entry[0], entry[1]]);
  }
  const mainLen = polylineLength(mainPath);

  const reverseFlow = entryIdx === sub.length - 1 && sub.length > 1;
  const zoneValves = [];
  const flushEnds = [];
  if (Array.isArray(zones)) {
    for (const z of zones) {
      if (!z || !Array.isArray(z.rows) || z.rows.length === 0) continue;
      const validRows = z.rows
        .filter((idx) => Number.isInteger(idx) && idx >= 0 && idx < sub.length)
        .sort((a, b) => a - b);
      if (validRows.length === 0) continue;
      const firstIdx = reverseFlow ? validRows[validRows.length - 1] : validRows[0];
      const lastIdx = reverseFlow ? validRows[0] : validRows[validRows.length - 1];
      const vPt = sub[firstIdx];
      const fPt = sub[lastIdx];
      zoneValves.push({ zoneId: z.id, x: vPt[0], y: vPt[1], z: safeZ(vPt[0], vPt[1]) });
      flushEnds.push({ zoneId: z.id, x: fPt[0], y: fPt[1], z: safeZ(fPt[0], fPt[1]) });
    }
  }

  let airValve = { x: entry[0], y: entry[1], z: safeZ(entry[0], entry[1]) };
  for (const pt of mainPath) {
    const z = safeZ(pt[0], pt[1]);
    if (z > airValve.z + 1e-9) {
      airValve = { x: pt[0], y: pt[1], z };
    }
  }
  for (const pt of sub) {
    const z = safeZ(pt[0], pt[1]);
    if (z > airValve.z + 1e-9) {
      airValve = { x: pt[0], y: pt[1], z };
    }
  }

  return {
    subSide: mode,
    sub,
    subLen,
    mainPath,
    mainLen,
    entryIdx,
    takeoffs,
    endCaps,
    maxTapeRun,
    rowBranches,
    zoneValves,
    flushEnds,
    airValve,
  };
}

const STATUS_RANK = { ok: 0, warn: 1, bad: 2 };
const HEADER_LOSS_BAR = 0.2;
const TAPE_ID_MM = 15.2;

function subSegmentLength(sub, idxA, idxB) {
  if (!Array.isArray(sub) || sub.length < 2) return 0;
  const lo = Math.max(0, Math.min(idxA, idxB));
  const hi = Math.min(sub.length - 1, Math.max(idxA, idxB));
  let total = 0;
  for (let i = lo + 1; i <= hi; i++) {
    total += Math.hypot(sub[i][0] - sub[i - 1][0], sub[i][1] - sub[i - 1][1]);
  }
  return total;
}

/**
 * Hazen–Williams friction loss in bar (C = 145) with Christiansen multiple-outlet factor F.
 * @param {number} flowLh - Flow rate in L/h
 * @param {number} idMm - Pipe inner diameter in mm
 * @param {number} lenM - Pipe length in meters
 * @param {number} [outlets=1] - Number of evenly spaced outlets along the pipe
 * @returns {number} Friction head loss in bar
 */
export function hwFrictionBar(flowLh, idMm, lenM, outlets = 1) {
  if (
    !Number.isFinite(flowLh) ||
    flowLh <= 0 ||
    !Number.isFinite(idMm) ||
    idMm <= 0 ||
    !Number.isFinite(lenM) ||
    lenM <= 0
  ) {
    return 0;
  }
  const Q = flowLh / 3.6e6;
  const D = idMm / 1000;
  const baseBar =
    ((10.67 * Math.pow(Q, 1.852)) / (Math.pow(145, 1.852) * Math.pow(D, 4.87))) * (lenM / 10.2);
  const F =
    !Number.isFinite(outlets) || outlets <= 1
      ? 1
      : 1 / (1 + 1.852) + 1 / (2 * outlets) + Math.sqrt(1.852 - 1) / (6 * outlets * outlets);
  return baseBar * F;
}

/**
 * Per-zone hydraulic pressure analysis using Hazen–Williams friction and terrain elevation head.
 * @param {{
 *   routing?: ReturnType<typeof computePipeRouting>,
 *   rows: Array<{ y: number, zone: number, len: number, em: number, segs: Array<{ x1: number, x2: number, len: number }> }>,
 *   zones: Array<{ id: number, rows: number[], flow: number, area: number, zmin?: number, zmax?: number, dz?: number }>,
 *   pump?: [number, number],
 *   set?: { rowSp?: number, emSp?: number, emQ?: number, pumpQ?: number, tape?: string, tapeMax?: number },
 *   zAt?: (x: number, y: number) => number,
 *   mainOverrideMm?: number | null,
 *   subOverrideMm?: number | null,
 *   pumpBarOverride?: number | null,
 * }} params
 */
export function analyzePipeHydraulics({
  routing = null,
  rows = [],
  zones = [],
  pump = [0, 0],
  set = {},
  zAt = () => 0,
  mainOverrideMm = null,
  subOverrideMm = null,
  pumpBarOverride = null,
} = {}) {
  const pumpPt = [
    Array.isArray(pump) && Number.isFinite(pump[0]) ? pump[0] : 0,
    Array.isArray(pump) && Number.isFinite(pump[1]) ? pump[1] : 0,
  ];
  const safeZ = (x, y) => {
    if (typeof zAt !== 'function') return 0;
    const z = zAt(x, y);
    return Number.isFinite(z) ? z : 0;
  };

  const emSp = Number.isFinite(set?.emSp) && set.emSp > 0 ? set.emSp : 0.3;
  const emQ = Number.isFinite(set?.emQ) && set.emQ > 0 ? set.emQ : 1.5;
  const tapeMax = Number.isFinite(set?.tapeMax) && set.tapeMax > 0 ? set.tapeMax : 120;
  const tapeType = set?.tape === 'pc' ? 'pc' : 'std';
  const pumpFlowLh = (Number.isFinite(set?.pumpQ) && set.pumpQ > 0 ? set.pumpQ : 0) * 1000;

  const validZones = Array.isArray(zones) ? zones : [];
  const maxZoneFlow = validZones.reduce(
    (mx, z) => Math.max(mx, Number.isFinite(z?.flow) && z.flow > 0 ? z.flow : 0),
    0
  );
  const designMainFlow = Math.max(pumpFlowLh, maxZoneFlow);

  const autoMainPE = pickPE(designMainFlow);
  const autoSubPE = pickPE(maxZoneFlow);
  const mainPE = pickPE(designMainFlow, mainOverrideMm);
  const mainPVC = pickPVC(designMainFlow);
  const subPE = pickPE(maxZoneFlow, subOverrideMm);

  if (!Array.isArray(rows) || rows.length === 0 || validZones.length === 0) {
    return {
      mainPE,
      mainPVC,
      subPE,
      pumpBar: 0,
      headerLossBar: HEADER_LOSS_BAR,
      zoneResults: [],
      worstStatus: 'ok',
      worstMinBar: 0,
      worstMaxBar: 0,
      recommendations: [],
    };
  }

  const route = routing || computePipeRouting({ rows, zones: validZones, pump: pumpPt, subSide: 'left', zAt });
  const sub = Array.isArray(route.sub) ? route.sub : [];
  const entryIdx = Number.isInteger(route.entryIdx) ? route.entryIdx : 0;
  const reverseFlow = entryIdx === sub.length - 1 && sub.length > 1;
  const mainLen = Number.isFinite(route.mainLen) && route.mainLen > 0 ? route.mainLen : 0;

  const zPump = safeZ(pumpPt[0], pumpPt[1]);

  let maxFieldZ = -Infinity;
  for (const pt of sub) {
    const z = safeZ(pt[0], pt[1]);
    if (z > maxFieldZ) maxFieldZ = z;
  }
  for (const r of rows) {
    if (!r || !Array.isArray(r.segs)) continue;
    for (const seg of r.segs) {
      const z1 = safeZ(seg.x1, r.y);
      const z2 = safeZ(seg.x2, r.y);
      const zm = safeZ((seg.x1 + seg.x2) / 2, r.y);
      if (z1 > maxFieldZ) maxFieldZ = z1;
      if (z2 > maxFieldZ) maxFieldZ = z2;
      if (zm > maxFieldZ) maxFieldZ = zm;
    }
  }
  if (!Number.isFinite(maxFieldZ)) maxFieldZ = zPump;
  const lift = Math.max(0, maxFieldZ - zPump);

  // Pre-compute zone routing metrics and baseline auto-pipe friction loss for nominal pump pressure
  const zoneMeta = [];
  let maxAutoPipeLossM = 0;

  for (const z of validZones) {
    if (!z) continue;
    const validRows = Array.isArray(z.rows)
      ? z.rows.filter((idx) => Number.isInteger(idx) && idx >= 0 && idx < rows.length).sort((a, b) => a - b)
      : [];
    const zoneFlow = Number.isFinite(z.flow) && z.flow > 0 ? z.flow : 0;
    const firstIdx = validRows.length > 0 ? (reverseFlow ? validRows[validRows.length - 1] : validRows[0]) : 0;
    const lastIdx = validRows.length > 0 ? (reverseFlow ? validRows[0] : validRows[validRows.length - 1]) : 0;
    const upstreamSubLen = sub.length > 1 ? subSegmentLength(sub, entryIdx, firstIdx) : 0;
    const zoneSpanLen = sub.length > 1 ? subSegmentLength(sub, firstIdx, lastIdx) : 0;
    const vPt = sub[firstIdx] || pumpPt;
    const zValve = safeZ(vPt[0], vPt[1]);

    const autoMainFric = hwFrictionBar(zoneFlow, autoMainPE[0] * 0.93, mainLen, 1);
    const autoSubFric =
      hwFrictionBar(zoneFlow, autoSubPE[0] * 0.93, upstreamSubLen, 1) +
      hwFrictionBar(zoneFlow, autoSubPE[0] * 0.93, zoneSpanLen, Math.max(1, validRows.length));
    const autoLossM = (autoMainFric + autoSubFric) * 10.2;
    if (autoLossM > maxAutoPipeLossM) maxAutoPipeLossM = autoLossM;

    zoneMeta.push({
      zone: z,
      validRows,
      zoneFlow,
      firstIdx,
      lastIdx,
      upstreamSubLen,
      zoneSpanLen,
      zValve,
    });
  }

  const hasPumpOverride =
    pumpBarOverride != null &&
    pumpBarOverride !== '' &&
    Number.isFinite(Number(pumpBarOverride)) &&
    Number(pumpBarOverride) > 0;
  const pumpBar = hasPumpOverride
    ? Number(pumpBarOverride)
    : Math.min(3.5, Math.max(1.2, (lift + (tapeType === 'pc' ? 12 : 8) + 3 + maxAutoPipeLossM) / 10.2));

  const zoneResults = [];
  let worstStatus = 'ok';
  let worstMinBar = Infinity;
  let worstMaxBar = -Infinity;
  let hasOverPressureBad = false;
  let hasOverPressureWarn = false;
  let hasLowPressure = false;
  let hasHighMainLoss = false;
  let hasHighSubLoss = false;
  let hasTapeTooLong = false;

  for (const meta of zoneMeta) {
    const { zone, validRows, zoneFlow, firstIdx, upstreamSubLen, zoneSpanLen, zValve } = meta;

    const mainFrictionBar = hwFrictionBar(zoneFlow, mainPE[0] * 0.93, mainLen, 1);
    const mainLossBar = mainFrictionBar + HEADER_LOSS_BAR;
    const upstreamLossBar = hwFrictionBar(zoneFlow, subPE[0] * 0.93, upstreamSubLen, 1);
    const zoneDistLossBar = hwFrictionBar(zoneFlow, subPE[0] * 0.93, zoneSpanLen, Math.max(1, validRows.length));
    const subLossBar = upstreamLossBar + zoneDistLossBar;

    const valveBar = pumpBar - mainLossBar - upstreamLossBar - (zValve - zPump) / 10.2;

    let zoneMaxTapeRun = 0;
    let worstTapeLossBar = 0;
    let minBar = Infinity;
    let maxBar = -Infinity;

    for (const rowIdx of validRows) {
      const r = rows[rowIdx];
      const sDist = sub.length > 1 ? subSegmentLength(sub, firstIdx, rowIdx) : 0;
      const u = zoneSpanLen > 0 ? Math.min(1, Math.max(0, sDist / zoneSpanLen)) : 0;
      const subLossToRow = zoneDistLossBar * (1 - Math.pow(1 - u, 2.852));

      const branchEntry = route.rowBranches && route.rowBranches[rowIdx];
      const runs =
        branchEntry && Array.isArray(branchEntry.runs) && branchEntry.runs.length > 0
          ? branchEntry.runs
          : (Array.isArray(r.segs) ? r.segs : []).map((seg) => ({
              x1: seg.x1,
              x2: seg.x2,
              len: Math.max(0, seg.x2 - seg.x1),
              fromX: seg.x1,
            }));

      for (const run of runs) {
        if (!run || !Number.isFinite(run.len) || run.len <= 0) continue;
        if (run.len > zoneMaxTapeRun) zoneMaxTapeRun = run.len;

        const branchEmitters = Math.max(1, Math.floor(run.len / emSp) + 1);
        const branchFlowLh = branchEmitters * emQ;
        const branchTapeLoss = hwFrictionBar(branchFlowLh, TAPE_ID_MM, run.len, branchEmitters);
        if (branchTapeLoss > worstTapeLossBar) worstTapeLossBar = branchTapeLoss;

        const fromX = Number.isFinite(run.fromX) ? run.fromX : run.x1;
        const toX = Math.abs(fromX - run.x1) <= Math.abs(fromX - run.x2) ? run.x2 : run.x1;
        const steps = Math.max(4, Math.ceil(run.len / 20));
        for (let k = 0; k <= steps; k++) {
          const t = k / steps;
          const x = fromX + (toX - fromX) * t;
          const zPt = safeZ(x, r.y);
          const tapeLossAtT = branchTapeLoss * (1 - Math.pow(1 - t, 2.852));
          const pAtT = valveBar - subLossToRow - tapeLossAtT - (zPt - zValve) / 10.2;
          if (pAtT < minBar) minBar = pAtT;
          if (pAtT > maxBar) maxBar = pAtT;
        }
      }
    }

    if (!Number.isFinite(minBar) || !Number.isFinite(maxBar)) {
      minBar = valveBar;
      maxBar = valveBar;
    }

    const avgBar = Math.max(0.1, (maxBar + minBar) / 2);
    const variationPct = Math.max(0, ((maxBar - minBar) / avgBar) * 100);

    let status = 'ok';
    if (minBar < 0.4 || maxBar > 2.2) {
      status = 'bad';
    } else if (minBar < 0.6 || maxBar > 1.8 || zoneMaxTapeRun > tapeMax) {
      status = 'warn';
    }

    const notes = [];
    if (maxBar > 2.2) {
      hasOverPressureBad = true;
      notes.push('แรงดันเกิน 2.2 บาร์ เสี่ยงเทปแตก — แนะนำใช้เทปชดเชยแรงดัน (PC) หรือติดวาล์วลดแรงดัน');
    } else if (maxBar > 1.8) {
      hasOverPressureWarn = true;
      notes.push('แรงดันค่อนข้างสูง (1.8–2.2 บาร์) — ควรติดวาล์วลดแรงดันหรือลดแรงดันปั๊ม');
    }
    if (minBar < 0.4) {
      hasLowPressure = true;
      notes.push(
        route.subSide !== 'center'
          ? 'แรงดันปลายแถวต่ำกว่า 0.4 บาร์ น้ำออกไม่สม่ำเสมอ — เพิ่มขนาดท่อหรือวางท่อรองกลางแปลง'
          : 'แรงดันปลายแถวต่ำกว่า 0.4 บาร์ น้ำออกไม่สม่ำเสมอ — ควรเพิ่มขนาดท่อ แบ่งโซนย่อย หรือใช้เทปชดเชยแรงดัน (PC)'
      );
    } else if (minBar < 0.6) {
      hasLowPressure = true;
      notes.push('แรงดันปลายแถวต่ำกว่า 0.6 บาร์ — ควรเพิ่มขนาดท่อหรือแบ่งโซนย่อย');
    }
    if (zoneMaxTapeRun > tapeMax) {
      hasTapeTooLong = true;
      notes.push(
        route.subSide !== 'center'
          ? `ความยาวเทป ${Math.round(zoneMaxTapeRun)} ม. เกินเกณฑ์ ${tapeMax} ม. — แนะนำวางท่อรองกลางแปลง`
          : `ความยาวเทป ${Math.round(zoneMaxTapeRun)} ม. เกินเกณฑ์ ${tapeMax} ม. — ควรใช้เทปชดเชยแรงดัน (PC) หรือแบ่งแนวท่อรองย่อยเพิ่ม`
      );
    }
    if (notes.length === 0) {
      notes.push('แรงดันและระยะเทปอยู่ในเกณฑ์เหมาะสม');
    }

    if (mainFrictionBar > 0.25) hasHighMainLoss = true;
    if (subLossBar > 0.2) hasHighSubLoss = true;

    if (STATUS_RANK[status] > STATUS_RANK[worstStatus]) worstStatus = status;
    if (minBar < worstMinBar) worstMinBar = minBar;
    if (maxBar > worstMaxBar) worstMaxBar = maxBar;

    zoneResults.push({
      zoneId: zone.id,
      flowM3h: zoneFlow / 1000,
      mainLossBar,
      subLossBar,
      tapeLossBar: worstTapeLossBar,
      maxTapeRun: zoneMaxTapeRun,
      valveBar,
      minBar,
      maxBar,
      variationPct,
      status,
      notes,
    });
  }

  if (!Number.isFinite(worstMinBar)) worstMinBar = 0;
  if (!Number.isFinite(worstMaxBar)) worstMaxBar = 0;

  const recommendations = [];
  if (hasOverPressureBad) {
    recommendations.push(
      'พบแรงดันเกิน 2.2 บาร์ในพื้นที่ลาดลง — แนะนำใช้เทปชดเชยแรงดัน (PC) หรือติดตั้งวาล์วลดแรงดันหน้าโซน'
    );
  } else if (hasOverPressureWarn) {
    recommendations.push('แรงดันบางจุดเกิน 1.8 บาร์ — ควรปรับลดแรงดันปั๊มหรือติดวาล์วลดแรงดันเพื่อยืดอายุเทป');
  }
  if (hasTapeTooLong) {
    if (route.subSide !== 'center') {
      recommendations.push(
        `ระยะเทปยาวสุด ${Math.round(route.maxTapeRun)} ม. เกิน ${tapeMax} ม. — แนะนำเปลี่ยนไปวางท่อรองประธานกลางแปลงเพื่อลดระยะเทปครึ่งหนึ่ง`
      );
    } else {
      recommendations.push(
        `ระยะเทปยาวสุด ${Math.round(route.maxTapeRun)} ม. ยังเกิน ${tapeMax} ม. — ควรใช้เทปชดเชยแรงดัน (PC) หรือเพิ่มแนวท่อรองย่อย`
      );
    }
  }
  if (hasLowPressure) {
    if (hasHighMainLoss) {
      recommendations.push('แรงดันตกในท่อเมนสูง — แนะนำเพิ่มขนาดท่อเมน PE ขึ้น 1 เบอร์');
    }
    if (hasHighSubLoss) {
      recommendations.push('แรงดันตกในท่อรองประธานสูง — แนะนำเพิ่มขนาดท่อรอง PE ขึ้น 1 เบอร์');
    }
    if (!hasHighMainLoss && !hasHighSubLoss) {
      if (route.subSide !== 'center') {
        recommendations.push('แรงดันปลายแถวต่ำ — แนะนำวางท่อรองกลางแปลงหรือเพิ่มแรงดันปั๊ม');
      } else {
        recommendations.push('แรงดันปลายแถวต่ำ — แนะนำเพิ่มขนาดท่อหรือปรับแรงดันปั๊มให้เพียงพอ');
      }
    }
  }
  if (recommendations.length === 0) {
    recommendations.push('แรงดันทุกโซนอยู่ในเกณฑ์มาตรฐาน (0.6–1.8 บาร์) พร้อมใช้งาน');
  }

  return {
    mainPE,
    mainPVC,
    subPE,
    pumpBar,
    headerLossBar: HEADER_LOSS_BAR,
    zoneResults,
    worstStatus,
    worstMinBar,
    worstMaxBar,
    recommendations,
  };
}

/**
 * Build itemized pipe, tape, valve, and fitting BOQ (SUT reference pricing + 5% spare).
 * @param {{
 *   routing: ReturnType<typeof computePipeRouting>,
 *   hydraulics: ReturnType<typeof analyzePipeHydraulics>,
 *   rows: Array<{ len: number, segs?: Array<{ x1: number, x2: number, len: number }> }>,
 *   zones: Array<{ id: number, flow?: number, area?: number }>,
 *   set?: { rowSp?: number, emSp?: number, emQ?: number, pumpQ?: number, tape?: string },
 * }} params
 */
export function buildPipeBOM({ routing = null, hydraulics = null, rows = [], zones = [], set = {} } = {}) {
  const validRows = Array.isArray(rows) ? rows : [];
  const validZones = Array.isArray(zones) ? zones : [];
  const rowSp = Number.isFinite(set?.rowSp) && set.rowSp > 0 ? set.rowSp : 1.2;
  const emSpCm = Math.round((Number.isFinite(set?.emSp) && set.emSp > 0 ? set.emSp : 0.3) * 100);
  const emQ = Number.isFinite(set?.emQ) && set.emQ > 0 ? set.emQ : 1.5;
  const pumpQ = Number.isFinite(set?.pumpQ) && set.pumpQ > 0 ? set.pumpQ : 10;
  const isPC = set?.tape === 'pc';

  const tapeTotalM = validRows.reduce((sum, r) => sum + (Number.isFinite(r?.len) && r.len > 0 ? r.len : 0), 0);
  const zoneAreaSum = validZones.reduce((sum, z) => sum + (Number.isFinite(z?.area) && z.area > 0 ? z.area : 0), 0);
  const cropArea = zoneAreaSum > 0 ? zoneAreaSum : tapeTotalM * rowSp;
  const rai = cropArea / 1600;

  if (validRows.length === 0 || validZones.length === 0) {
    return {
      items: [],
      totalThb: 0,
      perRaiThb: 0,
      rai: 0,
    };
  }

  const maxZoneFlow = validZones.reduce(
    (mx, z) => Math.max(mx, Number.isFinite(z?.flow) && z.flow > 0 ? z.flow : 0),
    0
  );
  const designMainFlow = Math.max(pumpQ * 1000, maxZoneFlow);

  const mainPE = hydraulics?.mainPE || pickPE(designMainFlow);
  const mainPVC = hydraulics?.mainPVC || pickPVC(designMainFlow);
  const subPE = hydraulics?.subPE || pickPE(maxZoneFlow);
  const pumpBar = Number.isFinite(hydraulics?.pumpBar) && hydraulics.pumpBar > 0 ? hydraulics.pumpBar : 1.5;

  const mainLen = Number.isFinite(routing?.mainLen) && routing.mainLen > 0 ? routing.mainLen : 0;
  const subLen = Number.isFinite(routing?.subLen) && routing.subLen > 0 ? routing.subLen : 0;
  const mainM = Math.ceil(mainLen * 1.05);
  const subM = Math.ceil(subLen * 1.05);
  const tapeM = Math.ceil(tapeTotalM * 1.05);

  const numZones = validZones.length;
  const numTees = Math.max(1, numZones - 1);
  const flushCount =
    Array.isArray(routing?.flushEnds) && routing.flushEnds.length > 0 ? routing.flushEnds.length : numZones;
  const takeoffCount = Array.isArray(routing?.takeoffs) ? routing.takeoffs.length : validRows.length;
  const endCapCount = Number.isFinite(routing?.endCaps)
    ? routing.endCaps
    : validRows.reduce((a, r) => a + (Array.isArray(r?.segs) ? r.segs.length : 0), 0);

  const bigMain = mainPE[0] >= 75;
  const filt = bigMain ? ['3 นิ้ว', 5000] : ['2 นิ้ว', 800];
  const pumpSpec = pumpQ > 18 ? ['4–5 แรง (ไฟฟ้า)', 20000] : ['2 แรง (ไฟฟ้า)', 4500];
  const tapeUnitPrice = isPC ? 2.5 : 1.6;

  const rawItems = [
    {
      name: 'ปั๊มน้ำ',
      spec: `${pumpSpec[0]} · ${pumpQ.toFixed(1)} ลบ.ม./ชม. · แรงดัน ~${pumpBar.toFixed(1)} บาร์`,
      qty: 1,
      unit: 'เครื่อง',
      unitPrice: pumpSpec[1],
    },
    {
      name: 'กรองน้ำ (ดิสก์/ตะแกรง)',
      spec: `${filt[0]} · ล้างก่อน–หลังให้น้ำทุกครั้ง`,
      qty: 1,
      unit: 'ชุด',
      unitPrice: filt[1],
    },
    {
      name: `ท่อเมน PE ${mainPE[0]} มม.`,
      spec: `(หรือ PVC ${mainPVC[0]} นิ้ว) เผื่อ 5% · รับน้ำได้ถึง ${(mainPE[1] / 1000).toFixed(1)} ลบ.ม./ชม.`,
      qty: mainM,
      unit: 'ม.',
      unitPrice: pePrice(mainPE[0]),
    },
    {
      name: `ท่อรองประธาน PE ${subPE[0]} มม.`,
      spec: `จ่ายน้ำเข้าเทป (เผื่อ 5%) · โซนใหญ่สุด ${(maxZoneFlow / 1000).toFixed(1)} ลบ.ม./ชม.`,
      qty: subM,
      unit: 'ม.',
      unitPrice: pePrice(subPE[0]),
    },
    {
      name: `สามทาง / ข้อต่อแยก ${mainPE[0]} มม.`,
      spec: 'แยกท่อเมนไปแต่ละโซน',
      qty: numTees,
      unit: 'ตัว',
      unitPrice: bigMain ? 500 : 220,
    },
    {
      name: `บอลวาล์ว/วาล์วโซน ${subPE[0]} มม.`,
      spec: 'เปิด–ปิดทีละโซน (หรือโซลินอยด์)',
      qty: numZones,
      unit: 'ตัว',
      unitPrice: subPE[0] >= 75 ? 800 : 120,
    },
    {
      name: `ปิดปลายท่อล้างตะกอน ${subPE[0]} มม.`,
      spec: 'ปลายท่อรองประธาน (Flush End) เปิดล้างตะกอน',
      qty: flushCount,
      unit: 'ตัว',
      unitPrice: subPE[0] >= 75 ? 250 : 110,
    },
    {
      name: 'ข้อต่อสายน้ำหยด (Takeoff)',
      spec: 'ต่อจากท่อรองประธานเข้าสายเทปน้ำหยด',
      qty: takeoffCount,
      unit: 'ตัว',
      unitPrice: 8,
    },
    {
      name: `เทปน้ำหยด 16 มม.${isPC ? ' (PC ชดเชยแรงดัน)' : ' หนา 8–12 มิล'}`,
      spec: `หัวหยดทุก ${emSpCm} ซม. · ${emQ.toFixed(1)} ล./ชม. (เผื่อ 5%)`,
      qty: tapeM,
      unit: 'ม.',
      unitPrice: tapeUnitPrice,
    },
    {
      name: 'ตัวปิดปลายเทป (End Cap)',
      spec: 'ปิดปลายเทปน้ำหยดทุกเส้น',
      qty: endCapCount,
      unit: 'ตัว',
      unitPrice: 3,
    },
    {
      name: 'วาล์วไล่ลม (Air Release)',
      spec: 'จุดสูงสุดของแนวท่อ ป้องกันท่อแตก/สุญญากาศ',
      qty: 1,
      unit: 'ตัว',
      unitPrice: 350,
    },
    {
      name: 'เกจวัดแรงดัน (Pressure Gauge)',
      spec: 'หน้า–หลังกรอง (ตรวจแรงดันหน้าแปลง 0.6–1.8 บาร์)',
      qty: 2,
      unit: 'ตัว',
      unitPrice: 250,
    },
  ];

  const items = rawItems.map((it) => ({
    ...it,
    subtotal: Math.round(it.qty * it.unitPrice * 100) / 100,
  }));

  const totalThb = Math.round(items.reduce((sum, it) => sum + it.subtotal, 0));
  const perRaiThb = rai > 0 ? Math.round(totalThb / rai) : 0;

  return {
    items,
    totalThb,
    perRaiThb,
    rai,
  };
}

/**
 * Compare all 3 submain topologies ('left', 'right', 'center') by hydraulics,
 * tape-length compliance, emission uniformity, and BOQ cost.
 * @param {{
 *   rows: Array<{ y: number, zone: number, len: number, em: number, segs: Array<{ x1: number, x2: number, len: number }> }>,
 *   zones: Array<{ id: number, rows: number[], flow: number, area: number, zmin?: number, zmax?: number, dz?: number }>,
 *   pump?: [number, number],
 *   set?: { rowSp?: number, emSp?: number, emQ?: number, pumpQ?: number, tape?: string, tapeMax?: number },
 *   zAt?: (x: number, y: number) => number,
 *   mainOverrideMm?: number | null,
 *   subOverrideMm?: number | null,
 *   pumpBarOverride?: number | null,
 * }} params
 */
export function comparePipeTopologies({
  rows = [],
  zones = [],
  pump = [0, 0],
  set = {},
  zAt = () => 0,
  mainOverrideMm = null,
  subOverrideMm = null,
  pumpBarOverride = null,
} = {}) {
  const sides = ['left', 'right', 'center'];
  const tapeMax = Number.isFinite(set?.tapeMax) && set.tapeMax > 0 ? set.tapeMax : 120;
  const options = {};

  for (const side of sides) {
    const routing = computePipeRouting({ rows, zones, pump, subSide: side, zAt });
    const hydraulics = analyzePipeHydraulics({
      routing,
      rows,
      zones,
      pump,
      set,
      zAt,
      mainOverrideMm,
      subOverrideMm,
      pumpBarOverride,
    });
    const bom = buildPipeBOM({ routing, hydraulics, rows, zones, set });
    options[side] = { routing, hydraulics, bom, score: 0 };
  }

  const costs = sides.map((s) => options[s].bom.totalThb);
  const minCost = Math.min(...costs);
  const maxCost = Math.max(...costs);
  const costSpan = maxCost - minCost;

  let best = 'left';
  let bestScore = -Infinity;

  for (const side of sides) {
    const opt = options[side];
    const { routing, hydraulics, bom } = opt;

    // 1. Hydraulic status (highest weight)
    const statusBase = hydraulics.worstStatus === 'ok' ? 1000 : hydraulics.worstStatus === 'warn' ? 400 : 0;
    const zCount = hydraulics.zoneResults.length;
    const okCount = hydraulics.zoneResults.filter((z) => z.status === 'ok').length;
    const badCount = hydraulics.zoneResults.filter((z) => z.status === 'bad').length;
    const zoneHealthScore = zCount > 0 ? (okCount / zCount) * 150 - (badCount / zCount) * 100 : 150;

    // 2. Tape-length compliance
    const tapeScore =
      routing.maxTapeRun <= tapeMax ? 300 : 300 * Math.max(0, tapeMax / Math.max(1, routing.maxTapeRun));

    // 3. Emission uniformity & minimum tail pressure margin
    const avgVarPct =
      zCount > 0 ? hydraulics.zoneResults.reduce((s, z) => s + z.variationPct, 0) / zCount : 0;
    const uniformityScore = 150 * Math.max(0, 1 - avgVarPct / 100);
    const tailMarginScore = 50 * Math.min(1, Math.max(0, hydraulics.worstMinBar));

    // 4. Relative BOQ cost
    const costScore = costSpan > 0 ? 120 * (1 - (bom.totalThb - minCost) / costSpan) : 120;

    const totalScore =
      Math.round((statusBase + zoneHealthScore + tapeScore + uniformityScore + tailMarginScore + costScore) * 100) /
      100;
    opt.score = totalScore;

    if (totalScore > bestScore) {
      bestScore = totalScore;
      best = side;
    }
  }

  return { best, options };
}
