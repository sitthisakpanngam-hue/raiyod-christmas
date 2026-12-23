/**
 * Precision Slope & Elevation Survey Tools for Raiyod (ไร่หยด)
 * Pure ES module with zero external dependencies.
 *
 * Covers:
 * 1. Single-station Laser / Optical Leveling (BS/FS -> Height of Instrument)
 * 2. Reciprocal Two-Way Clinometer (A->B and B->A to cancel sensor zero-offset bias)
 * 3. Closed-Loop Misclosure Evaluation & Proportional Drift Adjustment
 * 4. Field Point Geometry Quality Check (collinearity & spread ratio for plane fitting)
 * 5. High-Precision XYZ Elevation Import (CSV/TXT lat-lon or UTM, GPX, KML)
 */

const RAD = Math.PI / 180;

/**
 * Compute Height of Instrument (HI) and target elevation from Backsight (BS) & Foresight (FS)
 * staff readings (in cm) for an optical level or 360° green rotary laser level.
 *
 * HI = baseDhM + bsCm / 100
 * targetDhM = HI - fsCm / 100 = baseDhM + (bsCm - fsCm) / 100
 *
 * @param {{ baseDhM?: number, bsCm: number, fsCm: number }} params
 * @returns {{ hiM: number, relM: number, relCm: number, targetDhM: number } | null}
 */
export function calcLaserBSFS({ baseDhM = 0, bsCm, fsCm } = {}) {
  if (!Number.isFinite(baseDhM) || !Number.isFinite(bsCm) || !Number.isFinite(fsCm)) return null;
  if (bsCm < 0 || fsCm < 0) return null;
  const hiM = baseDhM + bsCm / 100;
  const relM = (bsCm - fsCm) / 100;
  const targetDhM = hiM - fsCm / 100;
  return { hiM, relM, relCm: relM * 100, targetDhM };
}

/**
 * Compute relative height & slope from clinometer / phone tilt measurement.
 * When both forward (A->B) and backward (B->A) angles are supplied, reciprocal
 * averaging cancels both sensor zero-offset bias and constant eye-to-mark height offset:
 *   trueAngDeg    = (angAB - angBA) / 2
 *   sensorBiasDeg = (angAB + angBA) / 2 - atan((markM - eyeM) / distM) [deg]
 *
 * @param {{ distM: number, angAB: number, angBA?: number|null, eyeM?: number, markM?: number }} params
 */
export function calcReciprocalTilt({ distM, angAB, angBA = null, eyeM = 1.4, markM = 1.4 } = {}) {
  if (!Number.isFinite(distM) || distM <= 0) return null;
  if (!Number.isFinite(angAB) || Math.abs(angAB) >= 85) return null;
  if (!Number.isFinite(eyeM) || !Number.isFinite(markM)) return null;

  const hasBack = angBA !== null && angBA !== undefined && Number.isFinite(angBA);
  if (hasBack && Math.abs(angBA) >= 85) return null;

  const errHalfDegCm = distM * Math.tan(0.5 * RAD) * 100;
  const warnFar = distM > 30;

  if (hasBack) {
    const trueAngDeg = (angAB - angBA) / 2;
    const heightBiasDeg = Math.atan((markM - eyeM) / distM) / RAD;
    const sensorBiasDeg = (angAB + angBA) / 2 - heightBiasDeg;
    const relM = distM * Math.tan(trueAngDeg * RAD);
    const slopePct = Math.tan(trueAngDeg * RAD) * 100;
    return {
      reciprocal: true,
      trueAngDeg,
      sensorBiasDeg,
      relM,
      relCm: relM * 100,
      slopePct,
      warnFar,
      errHalfDegCm,
    };
  }

  const relM = distM * Math.tan(angAB * RAD) + (eyeM - markM);
  const slopePct = (relM / distM) * 100;
  return {
    reciprocal: false,
    trueAngDeg: angAB,
    sensorBiasDeg: null,
    relM,
    relCm: relM * 100,
    slopePct,
    warnFar,
    errHalfDegCm,
  };
}

/**
 * Evaluate closed-loop leveling misclosure when closing back to Ref 0.
 *
 * @param {{ points?: Array<{dh:number}>, closingDhM: number, perimeterM?: number|null }} params
 */
export function evaluateLoopClosure({ points = [], closingDhM, perimeterM = null } = {}) {
  if (!Number.isFinite(closingDhM)) return null;
  const errorM = closingDhM;
  const errorCm = closingDhM * 100;
  const absErrorCm = Math.abs(errorCm);
  const allowableCm = Number.isFinite(perimeterM) && perimeterM > 0
    ? Math.max(2, 2.4 * Math.sqrt(perimeterM / 100))
    : 3;

  let status = 'bad';
  let canAdjust = false;
  let summary = '';
  const sign = errorCm > 0 ? '+' : errorCm < 0 ? '−' : '';
  const absTxt = Math.abs(errorCm).toFixed(1);

  if (absErrorCm <= 3) {
    status = 'ok';
    canAdjust = true;
    summary = `ปิดรอบแม่นมาก (คลาดเคลื่อน ${sign}${absTxt} ซม. ≤ 3 ซม.)`;
  } else if (absErrorCm <= 6) {
    status = 'warn';
    canAdjust = true;
    summary = `ปิดรอบพอรับได้ (คลาดเคลื่อน ${sign}${absTxt} ซม.) — กดเกลี่ยค่าคลาดเคลื่อนอัตโนมัติได้`;
  } else {
    status = 'bad';
    canAdjust = false;
    summary = `คลาดเคลื่อนมากเกินไป (${sign}${absTxt} ซม. > 6 ซม.) — แนะนำวัดทวนใหม่ (เช็กฟองอากาศในสายยางหรือตำแหน่งไม้)`;
  }

  return {
    nPoints: Array.isArray(points) ? points.length : 0,
    errorM,
    errorCm,
    absErrorCm,
    allowableCm,
    status,
    canAdjust,
    summary,
  };
}

/**
 * Proportionally distribute closed-loop misclosure across stations 1..n-1 while
 * keeping Ref 0 fixed at dh = 0. Returns a new array without mutating input.
 *
 * @param {Array<{dh:number}>} points
 * @param {number} closingDhM
 */
export function adjustLoopClosure(points, closingDhM) {
  if (!Array.isArray(points)) return [];
  const cloned = points.map(p => ({ ...p }));
  const n = cloned.length;
  if (n < 2 || !Number.isFinite(closingDhM) || Math.abs(closingDhM) < 1e-12) return cloned;

  for (let i = 1; i < n; i++) {
    const corrM = -closingDhM * (i / n);
    cloned[i].dh = cloned[i].dh + corrM;
    cloned[i].loopAdjCm = Math.round(corrM * 1000) / 10;
  }
  cloned[0].dh = 0;
  return cloned;
}

/**
 * Evaluate 2D spatial distribution of measured elevation points to ensure
 * plane fitting (`fitPlane`) is numerically well-conditioned and representative.
 *
 * @param {Array<[number, number] | {x:number, y:number}>} xyPoints
 */
export function evaluatePointGeometry(xyPoints) {
  const pts = (Array.isArray(xyPoints) ? xyPoints : [])
    .map(p => (Array.isArray(p) ? [p[0], p[1]] : p && [p.x, p.y]))
    .filter(p => p && Number.isFinite(p[0]) && Number.isFinite(p[1]));

  const count = pts.length;
  if (count < 3) {
    return {
      count,
      status: 'insufficient',
      collinear: false,
      spreadRatio: 0,
      spanX: 0,
      spanY: 0,
      maxSpanM: 0,
      title: count === 0 ? 'ยังไม่มีจุดวัดจริง' : `มี ${count} จุด (ต้องอย่างน้อย 3 จุด)`,
      detail: 'วัดอย่างน้อย 3 จุดกระจายทั่วแปลง (แนะนำ 5 จุด: 4 มุม + กลางแปลง) เพื่อให้คำนวณความลาดแม่นยำ',
    };
  }

  let mx = 0, my = 0;
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const [x, y] of pts) {
    mx += x; my += y;
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
  }
  mx /= count; my /= count;

  let sxx = 0, syy = 0, sxy = 0;
  for (const [x, y] of pts) {
    const dx = x - mx, dy = y - my;
    sxx += dx * dx;
    syy += dy * dy;
    sxy += dx * dy;
  }
  sxx /= count; syy /= count; sxy /= count;

  const tr = sxx + syy;
  const disc = Math.sqrt(Math.max(0, (sxx - syy) ** 2 + 4 * sxy * sxy));
  const lambdaMax = (tr + disc) / 2;
  const lambdaMin = Math.max(0, (tr - disc) / 2);
  const spreadRatio = lambdaMax > 1e-9 ? Math.sqrt(lambdaMin / lambdaMax) : 0;
  const spanX = maxX - minX;
  const spanY = maxY - minY;
  const maxSpanM = Math.hypot(spanX, spanY);
  const collinear = lambdaMax < 1e-6 || spreadRatio < 0.12;

  if (collinear) {
    return {
      count,
      status: 'bad',
      collinear: true,
      spreadRatio,
      spanX,
      spanY,
      maxSpanM,
      title: 'จุดวัดเรียงเป็นเส้นตรง',
      detail: 'จุดวัดอยู่แนวเดียวกันเกินไป ทำให้คำนวณความลาดด้านขวางคลาดเคลื่อน — ควรเพิ่มจุดวัดอีกฝั่งของแปลงหรือกลางแปลง',
    };
  }

  if (count < 5) {
    return {
      count,
      status: 'warn',
      collinear: false,
      spreadRatio,
      spanX,
      spanY,
      maxSpanM,
      title: `ใช้ค่าจริง ${count} จุด (แนะนำ ≥ 5 จุด)`,
      detail: 'ระบบคำนวณความลาดจากค่าจริงแล้ว — เพิ่มจุดกลางแปลงหรือมุมที่เหลือจะยิ่งเห็นหลุม/เนินแม่นขึ้น',
    };
  }

  return {
    count,
    status: 'ok',
    collinear: false,
    spreadRatio,
    spanX,
    spanY,
    maxSpanM,
    title: `กระจายจุดวัดดีมาก (${count} จุด)`,
    detail: `ครอบคลุมพื้นที่ประมาณ ${Math.round(spanX)}×${Math.round(spanY)} ม. เหมาะสำหรับคำนวณความลาดและออกแบบท่อน้ำหยด`,
  };
}

/**
 * Fallback WGS84 UTM -> Lat/Lon conversion if caller does not inject utm2ll.
 */
function defaultUtm2ll(zone, x, y, north = true) {
  const A = 6378137, F = 1 / 298.257223563, K0 = 0.9996;
  const e2 = 2 * F - F * F, ep2 = e2 / (1 - e2);
  const e1 = (1 - Math.sqrt(1 - e2)) / (1 + Math.sqrt(1 - e2));
  const lon0 = (zone - 1) * 6 - 180 + 3;
  x -= 500000;
  if (!north) y -= 1e7;
  const M = y / K0;
  const mu = M / (A * (1 - e2 / 4 - 3 * e2 ** 2 / 64 - 5 * e2 ** 3 / 256));
  const p1 = mu
    + (3 * e1 / 2 - 27 * e1 ** 3 / 32) * Math.sin(2 * mu)
    + (21 * e1 ** 2 / 16 - 55 * e1 ** 4 / 32) * Math.sin(4 * mu)
    + (151 * e1 ** 3 / 96) * Math.sin(6 * mu)
    + (1097 * e1 ** 4 / 512) * Math.sin(8 * mu);
  const N1 = A / Math.sqrt(1 - e2 * Math.sin(p1) ** 2);
  const T1 = Math.tan(p1) ** 2;
  const C1 = ep2 * Math.cos(p1) ** 2;
  const R1 = A * (1 - e2) / (1 - e2 * Math.sin(p1) ** 2) ** 1.5;
  const D = x / (N1 * K0);
  const lat = p1 - (N1 * Math.tan(p1) / R1) * (
    D * D / 2
    - (5 + 3 * T1 + 10 * C1 - 4 * C1 * C1 - 9 * ep2) * D ** 4 / 24
    + (61 + 90 * T1 + 298 * C1 + 45 * T1 * T1 - 252 * ep2 - 3 * C1 * C1) * D ** 6 / 720
  );
  const lon = (
    D
    - (1 + 2 * T1 + C1) * D ** 3 / 6
    + (5 - 2 * C1 + 28 * T1 - 3 * C1 * C1 + 8 * ep2 + 24 * T1 * T1) * D ** 5 / 120
  ) / Math.cos(p1);
  return { lat: lat * 180 / Math.PI, lon: lon0 + lon * 180 / Math.PI };
}

function finalizeImportedPoints(rawPts, format, skipped) {
  if (!rawPts.length) {
    return { format, points: [], skipped, zMin: null, zMax: null, dz: 0 };
  }
  const z0 = rawPts[0].z;
  let zMin = Infinity, zMax = -Infinity;
  const now = Date.now();
  const points = rawPts.map((p, i) => {
    if (p.z < zMin) zMin = p.z;
    if (p.z > zMax) zMax = p.z;
    return {
      lat: p.lat,
      lon: p.lon,
      dh: i === 0 ? 0 : p.z - z0,
      z: p.z,
      name: p.name || (i === 0 ? 'จุดอ้างอิง (นำเข้า)' : `จุดนำเข้า ${i}`),
      src: i === 0 ? 'ref' : 'import',
      base: i === 0 ? null : 0,
      t: now,
      raw: { z: p.z, format },
    };
  });
  return { format, points, skipped, zMin, zMax, dz: zMax - zMin };
}

function parseGPX(text) {
  const rawPts = [];
  let skipped = 0;
  const tagRe = /<(wpt|trkpt|rtept)\b([^>]*)>([\s\S]*?)<\/\1>/gi;
  let m;
  while ((m = tagRe.exec(text)) !== null) {
    const attrs = m[2], body = m[3];
    const latM = /lat\s*=\s*["']([^"']+)["']/i.exec(attrs);
    const lonM = /lon\s*=\s*["']([^"']+)["']/i.exec(attrs);
    const eleM = /<ele>\s*([^<\s]+)\s*<\/ele>/i.exec(body);
    const nameM = /<name>([\s\S]*?)<\/name>/i.exec(body);
    const lat = latM ? parseFloat(latM[1]) : NaN;
    const lon = lonM ? parseFloat(lonM[1]) : NaN;
    const z = eleM ? parseFloat(eleM[1]) : NaN;
    if (Number.isFinite(lat) && Number.isFinite(lon) && Number.isFinite(z) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180) {
      rawPts.push({ lat, lon, z, name: nameM ? nameM[1].trim() : '' });
    } else {
      skipped++;
    }
  }
  return finalizeImportedPoints(rawPts, 'gpx', skipped);
}

function parseKML(text) {
  const rawPts = [];
  let skipped = 0;
  const pmRe = /<Placemark\b[^>]*>([\s\S]*?)<\/Placemark>/gi;
  let foundPm = false;
  let pm;
  while ((pm = pmRe.exec(text)) !== null) {
    foundPm = true;
    const body = pm[1];
    const nameM = /<name>([\s\S]*?)<\/name>/i.exec(body);
    const pmName = nameM ? nameM[1].trim() : '';
    const coordRe = /<coordinates>([\s\S]*?)<\/coordinates>/gi;
    let cm;
    while ((cm = coordRe.exec(body)) !== null) {
      const tokens = cm[1].trim().split(/\s+/).filter(Boolean);
      tokens.forEach((tok, idx) => {
        const parts = tok.split(',').map(Number);
        const [lon, lat, z] = parts;
        if (parts.length >= 3 && Number.isFinite(lat) && Number.isFinite(lon) && Number.isFinite(z) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180) {
          rawPts.push({ lat, lon, z, name: tokens.length === 1 ? pmName : (pmName ? `${pmName} #${idx + 1}` : '') });
        } else {
          skipped++;
        }
      });
    }
  }
  if (!foundPm) {
    const coordRe = /<coordinates>([\s\S]*?)<\/coordinates>/gi;
    let cm;
    while ((cm = coordRe.exec(text)) !== null) {
      for (const tok of cm[1].trim().split(/\s+/).filter(Boolean)) {
        const parts = tok.split(',').map(Number);
        const [lon, lat, z] = parts;
        if (parts.length >= 3 && Number.isFinite(lat) && Number.isFinite(lon) && Number.isFinite(z) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180) {
          rawPts.push({ lat, lon, z, name: '' });
        } else {
          skipped++;
        }
      }
    }
  }
  return finalizeImportedPoints(rawPts, 'kml', skipped);
}

function parseCSV(text, { utmZone = 47, utm2ll = defaultUtm2ll } = {}) {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).map(l => l.trim()).filter(l => l && !l.startsWith('#'));
  const rawPts = [];
  let skipped = 0;

  // Detect optional header row: must have fewer than 3 numeric cells (so data rows with a text Name column aren't mistaken for headers)
  let colMap = null;
  let startIdx = 0;
  if (lines.length) {
    const firstCols = lines[0].split(/[,;\t]+/).map(s => s.trim().toLowerCase().replace(/^["']|["']$/g, ''));
    const numCount = firstCols.filter(c => c !== '' && Number.isFinite(Number(c))).length;
    const hasAlpha = firstCols.some(c => /[a-zก-๙]/.test(c) && !Number.isFinite(Number(c)));
    if (hasAlpha && numCount < 3) {
      startIdx = 1;
      const findIdx = re => firstCols.findIndex(c => re.test(c));
      const iLat = findIdx(/^(lat|latitude|ละติจูด)$/);
      const iLon = findIdx(/^(lon|lng|long|longitude|ลองจิจูด)$/);
      const iX = findIdx(/^(x|e|east|easting|utm_?x)$/);
      const iY = findIdx(/^(y|n|north|northing|utm_?y)$/);
      const iZ = findIdx(/^(z|ele|elev|elevation|elev_m|alt|altitude|height|h|ความสูง|ระดับ)$/);
      const iName = findIdx(/^(name|id|pt|point|label|code|ชื่อ|จุด)$/);
      if (iLat >= 0 && iLon >= 0 && iZ >= 0) colMap = { kind: 'll', a: iLat, b: iLon, z: iZ, name: iName };
      else if (iX >= 0 && iY >= 0 && iZ >= 0) colMap = { kind: 'utm', a: iX, b: iY, z: iZ, name: iName };
    }
  }

  const convertUtm = typeof utm2ll === 'function' ? utm2ll : defaultUtm2ll;

  for (let li = startIdx; li < lines.length; li++) {
    const line = lines[li];
    const parts = (line.includes(',') || line.includes(';') || line.includes('\t'))
      ? line.split(/[,;\t]+/).map(s => s.trim().replace(/^["']|["']$/g, ''))
      : line.split(/\s+/);

    if (parts.length < 3) { skipped++; continue; }

    let lat = NaN, lon = NaN, z = NaN, name = '';

    if (colMap) {
      const va = parseFloat(parts[colMap.a]);
      const vb = parseFloat(parts[colMap.b]);
      z = parseFloat(parts[colMap.z]);
      name = colMap.name >= 0 && parts[colMap.name] ? parts[colMap.name] : '';
      if (!Number.isFinite(va) || !Number.isFinite(vb) || !Number.isFinite(z)) { skipped++; continue; }
      if (colMap.kind === 'utm') {
        const ll = convertUtm(utmZone, va, vb, true);
        lat = ll.lat; lon = ll.lon;
      } else {
        lat = va; lon = vb;
      }
    } else {
      // Auto-detect positional format: either [c0, c1, z, name?] or [name, c0, c1, z]
      const n0 = Number(parts[0]), n1 = Number(parts[1]), n2 = Number(parts[2]), n3 = parts.length >= 4 ? Number(parts[3]) : NaN;
      let a = NaN, b = NaN;
      if (Number.isFinite(n0) && Number.isFinite(n1) && Number.isFinite(n2)) {
        a = n0; b = n1; z = n2;
        if (parts.length >= 4 && parts[3]) name = parts.slice(3).join(' ');
      } else if (parts.length >= 4 && Number.isFinite(n1) && Number.isFinite(n2) && Number.isFinite(n3)) {
        name = parts[0]; a = n1; b = n2; z = n3;
      } else {
        skipped++; continue;
      }

      // Distinguish UTM (large meters) vs Lat/Lon degrees
      if (a > 100000 && a < 900000 && b > 500000 && b < 10000000) {
        const ll = convertUtm(utmZone, a, b, true);
        lat = ll.lat; lon = ll.lon;
      } else if (b > 100000 && b < 900000 && a > 500000 && a < 10000000) {
        // Northing, Easting order
        const ll = convertUtm(utmZone, b, a, true);
        lat = ll.lat; lon = ll.lon;
      } else if (Math.abs(a) <= 90 && Math.abs(b) <= 180) {
        // Check Thailand lon,lat swap heuristic (lon ~97..106, lat ~5..21)
        if (a > 90 && Math.abs(b) <= 90) { lon = a; lat = b; }
        else { lat = a; lon = b; }
      } else if (Math.abs(b) <= 90 && Math.abs(a) <= 180) {
        lon = a; lat = b;
      } else {
        skipped++; continue;
      }
    }

    if (Number.isFinite(lat) && Number.isFinite(lon) && Number.isFinite(z) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180) {
      rawPts.push({ lat, lon, z, name });
    } else {
      skipped++;
    }
  }

  return finalizeImportedPoints(rawPts, 'csv', skipped);
}

/**
 * Parse high-precision X,Y,Z elevation point files (CSV, TXT, GPX, KML) from
 * Drone photogrammetry, RTK GNSS, or iPad Pro LiDAR exports.
 *
 * @param {string} text
 * @param {{ format?: 'auto'|'csv'|'gpx'|'kml', utmZone?: number, utm2ll?: Function }} [opts]
 */
export function parseElevationImport(text, opts = {}) {
  if (typeof text !== 'string' || !text.trim()) {
    return { format: 'unknown', points: [], skipped: 0, zMin: null, zMax: null, dz: 0 };
  }
  const trimmed = text.replace(/^\uFEFF/, '').trim();
  let fmt = opts.format && opts.format !== 'auto' ? opts.format.toLowerCase() : 'auto';
  if (fmt === 'auto') {
    if (/<gpx\b|<wpt\b|<trkpt\b/i.test(trimmed)) fmt = 'gpx';
    else if (/<kml\b|<Placemark\b|<coordinates>/i.test(trimmed)) fmt = 'kml';
    else fmt = 'csv';
  }
  if (fmt === 'gpx') return parseGPX(trimmed);
  if (fmt === 'kml') return parseKML(trimmed);
  return parseCSV(trimmed, opts);
}

function medianOf(arr) {
  if (!arr.length) return 0;
  const s = arr.slice().sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/**
 * Robustly average phone/iPad Geolocation samples (lat, lon, altitude) using
 * inverse-variance weighting and MAD outlier rejection on vertical GPS spikes.
 *
 * @param {Array<{latitude:number, longitude:number, accuracy?:number, altitude?:number|null, altitudeAccuracy?:number|null}>} samples
 */
export function averageGPSAltitude(samples) {
  const valid = (Array.isArray(samples) ? samples : [])
    .filter(c => c && Number.isFinite(c.latitude) && Number.isFinite(c.longitude));
  if (!valid.length) return null;

  let sw = 0, la = 0, lo = 0, accSum = 0;
  for (const c of valid) {
    const acc = Number.isFinite(c.accuracy) && c.accuracy > 0 ? c.accuracy : 10;
    const w = 1 / (acc * acc);
    sw += w;
    la += c.latitude * w;
    lo += c.longitude * w;
    accSum += acc;
  }
  const lat = la / sw;
  const lon = lo / sw;
  const accM = accSum / valid.length / Math.sqrt(valid.length / 3 + 1);

  const altSamples = valid.filter(c => c.altitude != null && Number.isFinite(c.altitude));
  if (!altSamples.length) {
    return {
      lat, lon, accM,
      altM: null, altAccM: null, estAltErrM: null,
      nPos: valid.length, nAlt: 0, hasAlt: false,
    };
  }

  // Median + MAD outlier rejection for GPS vertical jitter spikes
  const alts = altSamples.map(c => c.altitude);
  const med = medianOf(alts);
  const mad = medianOf(alts.map(z => Math.abs(z - med)));
  const thresh = Math.max(3, 2.5 * 1.4826 * mad);
  const inliers = altSamples.length >= 3
    ? altSamples.filter(c => Math.abs(c.altitude - med) <= thresh)
    : altSamples;
  const kept = inliers.length ? inliers : altSamples;

  let saw = 0, sz = 0, altAccSum = 0;
  for (const c of kept) {
    const aAcc = Number.isFinite(c.altitudeAccuracy) && c.altitudeAccuracy > 0 ? c.altitudeAccuracy : 8;
    const w = 1 / (aAcc * aAcc);
    saw += w;
    sz += c.altitude * w;
    altAccSum += aAcc;
  }
  const altM = sz / saw;
  const altAccM = altAccSum / kept.length;
  const estAltErrM = altAccM / Math.sqrt(Math.max(1, kept.length / 2));

  return {
    lat, lon, accM,
    altM, altAccM, estAltErrM,
    nPos: valid.length, nAlt: kept.length, hasAlt: true,
  };
}

/**
 * Fuse Copernicus DEM90 grid points with phone GPS / measured elevation points.
 * Automatically aligns datum offset (e.g., ~30-35m WGS84 ellipsoid vs EGM96 MSL
 * geoid difference in Thailand, or relative dh starting at 0m) via median residual,
 * then blends GPS points smoothly with DEM90 using accuracy-based confidence weight.
 *
 * @param {Array<[number, number, number]>} demPts - [x, y, zMSL]
 * @param {Array<[number, number, number, number?]>} gpsPts - [x, y, z, altAccM?]
 */
export function fuseDemAndGps(demPts, gpsPts) {
  const dem = (Array.isArray(demPts) ? demPts : [])
    .filter(p => Array.isArray(p) && p.length >= 3 && Number.isFinite(p[0]) && Number.isFinite(p[1]) && Number.isFinite(p[2]));
  const gps = (Array.isArray(gpsPts) ? gpsPts : [])
    .filter(p => Array.isArray(p) && p.length >= 3 && Number.isFinite(p[0]) && Number.isFinite(p[1]) && Number.isFinite(p[2]));

  if (!dem.length) return { points: gps.map(p => [p[0], p[1], p[2]]), datumOffsetM: 0, nDem: 0, nGps: gps.length };
  if (!gps.length) return { points: dem.map(p => [p[0], p[1], p[2]]), datumOffsetM: 0, nDem: dem.length, nGps: 0 };

  const idwDem = (x, y) => {
    let sw = 0, sz = 0;
    for (const [dx, dy, dz] of dem) {
      const w = 1 / ((x - dx) ** 2 + (y - dy) ** 2 + 9);
      sw += w;
      sz += w * dz;
    }
    return sz / sw;
  };

  const zDems = gps.map(([x, y]) => idwDem(x, y));
  const diffs = gps.map((p, i) => p[2] - zDems[i]);
  const datumOffsetM = medianOf(diffs);

  const fusedGps = gps.map((p, i) => {
    const zAligned = p[2] - datumOffsetM;
    const acc = Number.isFinite(p[3]) && p[3] > 0 ? p[3] : 6;
    // Higher confidence when accuracy is tight (e.g., 0.1m hose/laser -> ~0.95; 4m GPS -> 0.50; 12m noisy GPS -> 0.20)
    const alpha = Math.max(0.2, Math.min(0.95, 1 / (1 + (acc / 4) ** 2)));
    const zBlend = alpha * zAligned + (1 - alpha) * zDems[i];
    return [p[0], p[1], zBlend];
  });

  return {
    points: [...dem.map(p => [p[0], p[1], p[2]]), ...fusedGps],
    datumOffsetM,
    nDem: dem.length,
    nGps: gps.length,
  };
}

