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
