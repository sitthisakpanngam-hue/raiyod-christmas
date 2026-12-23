import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calcLaserBSFS,
  calcReciprocalTilt,
  evaluateLoopClosure,
  adjustLoopClosure,
  evaluatePointGeometry,
  parseElevationImport,
  averageGPSAltitude,
  fuseDemAndGps,
} from '../slope-tools.js';

// Reference UTM->LL converter (WGS84) matching index.html for tests
function utm2ll(zone, x, y, north = true) {
  const UTM_A = 6378137, UTM_F = 1 / 298.257223563, UTM_K0 = 0.9996;
  const UTM_E2 = 2 * UTM_F - UTM_F * UTM_F, UTM_EP2 = UTM_E2 / (1 - UTM_E2);
  const e2 = UTM_E2, e1 = (1 - Math.sqrt(1 - e2)) / (1 + Math.sqrt(1 - e2));
  const lon0 = (zone - 1) * 6 - 180 + 3;
  x -= 500000; if (!north) y -= 1e7;
  const M = y / UTM_K0;
  const mu = M / (UTM_A * (1 - e2 / 4 - 3 * e2 ** 2 / 64 - 5 * e2 ** 3 / 256));
  const p1 = mu
    + (3 * e1 / 2 - 27 * e1 ** 3 / 32) * Math.sin(2 * mu)
    + (21 * e1 ** 2 / 16 - 55 * e1 ** 4 / 32) * Math.sin(4 * mu)
    + (151 * e1 ** 3 / 96) * Math.sin(6 * mu)
    + (1097 * e1 ** 4 / 512) * Math.sin(8 * mu);
  const N1 = UTM_A / Math.sqrt(1 - e2 * Math.sin(p1) ** 2);
  const T1 = Math.tan(p1) ** 2;
  const C1 = UTM_EP2 * Math.cos(p1) ** 2;
  const R1 = UTM_A * (1 - e2) / (1 - e2 * Math.sin(p1) ** 2) ** 1.5;
  const D = x / (N1 * UTM_K0);
  const lat = p1 - (N1 * Math.tan(p1) / R1) * (
    D * D / 2
    - (5 + 3 * T1 + 10 * C1 - 4 * C1 * C1 - 9 * UTM_EP2) * D ** 4 / 24
    + (61 + 90 * T1 + 298 * C1 + 45 * T1 * T1 - 252 * UTM_EP2 - 3 * C1 * C1) * D ** 6 / 720
  );
  const lon = (
    D
    - (1 + 2 * T1 + C1) * D ** 3 / 6
    + (5 - 2 * C1 + 28 * T1 - 3 * C1 * C1 + 8 * UTM_EP2 + 24 * T1 * T1) * D ** 5 / 120
  ) / Math.cos(p1);
  return { lat: lat * 180 / Math.PI, lon: lon0 + lon * 180 / Math.PI };
}

test('calcLaserBSFS computes HI and relative elevation accurately', () => {
  // Base at 0 m, BS = 145 cm -> HI = +1.45 m; FS = 195 cm -> target is 50 cm lower (-0.50 m)
  const r1 = calcLaserBSFS({ baseDhM: 0, bsCm: 145, fsCm: 195 });
  assert.ok(r1);
  assert.ok(Math.abs(r1.hiM - 1.45) < 1e-9);
  assert.ok(Math.abs(r1.relM - (-0.50)) < 1e-9);
  assert.ok(Math.abs(r1.targetDhM - (-0.50)) < 1e-9);

  // Turning point: base at -0.50 m, BS = 120 cm -> HI = +0.70 m; FS = 80 cm -> target = -0.10 m (+40 cm relative)
  const r2 = calcLaserBSFS({ baseDhM: -0.5, bsCm: 120, fsCm: 80 });
  assert.ok(Math.abs(r2.hiM - 0.70) < 1e-9);
  assert.ok(Math.abs(r2.relM - 0.40) < 1e-9);
  assert.ok(Math.abs(r2.targetDhM - (-0.10)) < 1e-9);

  // Invalid or negative staff readings return null
  assert.equal(calcLaserBSFS({ baseDhM: 0, bsCm: NaN, fsCm: 100 }), null);
  assert.equal(calcLaserBSFS({ baseDhM: 0, bsCm: -10, fsCm: 100 }), null);
});

test('calcReciprocalTilt cancels smartphone zero-offset bias completely', () => {
  // True uphill slope = +2.5 deg over 40 m; phone tilt sensor has +1.2 deg zero-offset bias
  // Forward A->B reads +3.7 deg; Backward B->A reads -2.5 + 1.2 = -1.3 deg
  const r = calcReciprocalTilt({ distM: 40, angAB: 3.7, angBA: -1.3, eyeM: 1.4, markM: 1.4 });
  assert.ok(r);
  assert.equal(r.reciprocal, true);
  assert.ok(Math.abs(r.trueAngDeg - 2.5) < 1e-9);
  assert.ok(Math.abs(r.sensorBiasDeg - 1.2) < 1e-9);
  const expectedRel = 40 * Math.tan(2.5 * Math.PI / 180);
  assert.ok(Math.abs(r.relM - expectedRel) < 1e-9);
  assert.ok(Math.abs(r.slopePct - Math.tan(2.5 * Math.PI / 180) * 100) < 1e-9);
});

test('calcReciprocalTilt falls back cleanly to single-way mode when angBA is omitted', () => {
  const r = calcReciprocalTilt({ distM: 25, angAB: 2.0, angBA: null, eyeM: 1.5, markM: 1.3 });
  assert.ok(r);
  assert.equal(r.reciprocal, false);
  assert.equal(r.sensorBiasDeg, null);
  const expectedRel = 25 * Math.tan(2.0 * Math.PI / 180) + (1.5 - 1.3);
  assert.ok(Math.abs(r.relM - expectedRel) < 1e-9);
  assert.equal(r.warnFar, false);

  const far = calcReciprocalTilt({ distM: 45, angAB: 1.0 });
  assert.equal(far.warnFar, true);
  assert.ok(far.errHalfDegCm > 35);

  // Invalid distance or angle
  assert.equal(calcReciprocalTilt({ distM: 0, angAB: 1 }), null);
  assert.equal(calcReciprocalTilt({ distM: 20, angAB: 89 }), null);
});

test('evaluateLoopClosure grades misclosure and adjustLoopClosure distributes drift keeping ref 0 fixed', () => {
  const pts = [
    { lat: 14.88, lon: 102.01, dh: 0, src: 'ref' },
    { lat: 14.881, lon: 102.01, dh: 0.40, src: 'hose' },
    { lat: 14.881, lon: 102.011, dh: 0.80, src: 'hose' },
    { lat: 14.88, lon: 102.011, dh: 0.30, src: 'hose' },
  ];

  // 2 cm closure -> ok
  const ok = evaluateLoopClosure({ points: pts, closingDhM: 0.02, perimeterM: 400 });
  assert.equal(ok.status, 'ok');
  assert.equal(ok.canAdjust, true);
  assert.ok(Math.abs(ok.errorCm - 2) < 1e-9);

  // 4.5 cm closure -> warn (adjustable)
  const warn = evaluateLoopClosure({ points: pts, closingDhM: -0.045, perimeterM: 400 });
  assert.equal(warn.status, 'warn');
  assert.equal(warn.canAdjust, true);

  // 10 cm closure -> bad (re-measure recommended)
  const bad = evaluateLoopClosure({ points: pts, closingDhM: 0.10, perimeterM: 400 });
  assert.equal(bad.status, 'bad');
  assert.equal(bad.canAdjust, false);

  // Proportional adjustment for +4 cm error across 4 legs (n=4):
  // idx 0: 0, idx 1: -1 cm, idx 2: -2 cm, idx 3: -3 cm
  const adj = adjustLoopClosure(pts, 0.04);
  assert.equal(adj[0].dh, 0);
  assert.ok(Math.abs(adj[1].dh - 0.39) < 1e-9);
  assert.ok(Math.abs(adj[2].dh - 0.78) < 1e-9);
  assert.ok(Math.abs(adj[3].dh - 0.27) < 1e-9);
  // Original array not mutated
  assert.equal(pts[2].dh, 0.80);
});

test('evaluatePointGeometry detects insufficient, collinear, basic, and well-spread grids', () => {
  // < 3 points
  const low = evaluatePointGeometry([[0, 0], [50, 0]]);
  assert.equal(low.status, 'insufficient');
  assert.equal(low.collinear, false);

  // Collinear 5 points along a single edge -> bad
  const line = evaluatePointGeometry([[0, 0], [20, 0.2], [40, 0.1], [60, 0], [80, -0.1]]);
  assert.equal(line.status, 'bad');
  assert.equal(line.collinear, true);
  assert.ok(line.spreadRatio < 0.12);

  // 3 well-spread triangle points -> warn (recommend 5+)
  const tri = evaluatePointGeometry([[0, 0], [100, 0], [50, 80]]);
  assert.equal(tri.status, 'warn');
  assert.equal(tri.collinear, false);
  assert.ok(tri.spreadRatio > 0.5);

  // 5 points (4 corners + center) -> ok
  const grid5 = evaluatePointGeometry([[0, 0], [100, 0], [100, 80], [0, 80], [50, 40]]);
  assert.equal(grid5.status, 'ok');
  assert.equal(grid5.collinear, false);
  assert.ok(grid5.spreadRatio > 0.6);
});

test('parseElevationImport handles CSV lat/lon/z, CSV UTM X/Y/Z, GPX, and KML', () => {
  // 1) CSV with header & lat,lon,z,name
  const csvLL = [
    'name,lat,lon,elev_m',
    'Pump,14.8800,102.0140,210.50',
    'NE,14.8810,102.0150,212.00',
    'SE,14.8790,102.0150,209.80',
    'invalid,row,here',
  ].join('\n');
  const rCsv = parseElevationImport(csvLL);
  assert.equal(rCsv.format, 'csv');
  assert.equal(rCsv.points.length, 3);
  assert.equal(rCsv.skipped, 1);
  assert.equal(rCsv.points[0].dh, 0);
  assert.equal(rCsv.points[0].src, 'ref');
  assert.equal(rCsv.points[0].name, 'Pump');
  assert.ok(Math.abs(rCsv.points[1].dh - 1.50) < 1e-6);
  assert.ok(Math.abs(rCsv.points[2].dh - (-0.70)) < 1e-6);
  assert.ok(Math.abs(rCsv.dz - 2.20) < 1e-6);

  // 2) CSV UTM Zone 47N (Korat ~ E=824500, N=1647000)
  const csvUtm = [
    '824500,1647000,195.2,RefUTM',
    '824600,1647000,196.7,East',
    '824500,1647100,194.2,North',
  ].join('\n');
  const rUtm = parseElevationImport(csvUtm, { utmZone: 47, utm2ll });
  assert.equal(rUtm.points.length, 3);
  assert.ok(rUtm.points[0].lat > 14 && rUtm.points[0].lat < 16);
  assert.ok(rUtm.points[0].lon > 101 && rUtm.points[0].lon < 103);
  assert.ok(Math.abs(rUtm.points[1].dh - 1.5) < 1e-6);
  assert.ok(Math.abs(rUtm.points[2].dh - (-1.0)) < 1e-6);

  // 3) GPX with <wpt> and <ele>
  const gpx = `<?xml version="1.0"?>
  <gpx version="1.1">
    <wpt lat="14.880" lon="102.010"><ele>180.0</ele><name>BM0</name></wpt>
    <wpt lat="14.881" lon="102.010"><ele>181.2</ele><name>P1</name></wpt>
    <wpt lat="14.881" lon="102.011"><ele>179.5</ele><name>P2</name></wpt>
  </gpx>`;
  const rGpx = parseElevationImport(gpx);
  assert.equal(rGpx.format, 'gpx');
  assert.equal(rGpx.points.length, 3);
  assert.equal(rGpx.points[0].name, 'BM0');
  assert.ok(Math.abs(rGpx.points[1].dh - 1.2) < 1e-6);
  assert.ok(Math.abs(rGpx.points[2].dh - (-0.5)) < 1e-6);

  // 4) KML with <coordinates>lon,lat,ele</coordinates>
  const kml = `<?xml version="1.0"?>
  <kml><Document>
    <Placemark><name>A</name><Point><coordinates>102.010,14.880,200.0</coordinates></Point></Placemark>
    <Placemark><name>B</name><Point><coordinates>102.011,14.880,202.4</coordinates></Point></Placemark>
    <Placemark><name>C</name><Point><coordinates>102.011,14.881,199.1</coordinates></Point></Placemark>
  </Document></kml>`;
  const rKml = parseElevationImport(kml);
  assert.equal(rKml.format, 'kml');
  assert.equal(rKml.points.length, 3);
  assert.equal(rKml.points[1].name, 'B');
  assert.ok(Math.abs(rKml.points[1].dh - 2.4) < 1e-6);
  assert.ok(Math.abs(rKml.points[2].dh - (-0.9)) < 1e-6);
});

test('parseElevationImport handles lon,lat,z order, Thai headers, and empty input safely', () => {
  const lonLatCsv = [
    '102.0140,14.8800,210.0',
    '102.0150,14.8805,211.25',
    '102.0145,14.8810,209.50',
  ].join('\n');
  const r1 = parseElevationImport(lonLatCsv);
  assert.equal(r1.points.length, 3);
  assert.ok(r1.points[0].lat < 20 && r1.points[0].lon > 100);
  assert.ok(Math.abs(r1.points[1].dh - 1.25) < 1e-6);

  const thaiCsv = [
    'ชื่อ,ละติจูด,ลองจิจูด,ความสูง',
    'หัวแปลง,14.880,102.010,200.0',
    'กลางแปลง,14.881,102.011,200.8',
    'ท้ายแปลง,14.882,102.010,199.2',
  ].join('\n');
  const r2 = parseElevationImport(thaiCsv);
  assert.equal(r2.points.length, 3);
  assert.equal(r2.points[0].name, 'หัวแปลง');
  assert.ok(Math.abs(r2.points[2].dh - (-0.8)) < 1e-6);

  const empty = parseElevationImport('   \n  ');
  assert.equal(empty.points.length, 0);
  assert.equal(empty.dz, 0);
});

test('calcReciprocalTilt cancels constant eye-vs-mark offset when reading both ways', () => {
  // True uphill slope = 2 deg over 30 m; eye = 1.40 m, mark = 1.60 m (height angle +0.382 deg); sensor bias = -0.8 deg
  const hDeg = Math.atan((1.6 - 1.4) / 30) * 180 / Math.PI;
  const angAB = 2.0 + hDeg - 0.8;
  const angBA = -2.0 + hDeg - 0.8;
  const r = calcReciprocalTilt({ distM: 30, angAB, angBA, eyeM: 1.4, markM: 1.6 });
  assert.ok(r);
  assert.equal(r.reciprocal, true);
  assert.ok(Math.abs(r.trueAngDeg - 2.0) < 1e-9);
  assert.ok(Math.abs(r.sensorBiasDeg - (-0.8)) < 1e-9);
});

test('averageGPSAltitude filters vertical outliers and weights by altitudeAccuracy', () => {
  const samples = [
    { latitude: 14.8800, longitude: 102.0140, accuracy: 4, altitude: 180.1, altitudeAccuracy: 3 },
    { latitude: 14.8801, longitude: 102.0141, accuracy: 5, altitude: 180.3, altitudeAccuracy: 3 },
    { latitude: 14.8799, longitude: 102.0139, accuracy: 4, altitude: 179.9, altitudeAccuracy: 3 },
    { latitude: 14.8800, longitude: 102.0140, accuracy: 6, altitude: 180.2, altitudeAccuracy: 4 },
    // Wild GPS vertical spike (+25m) should be rejected by MAD filter
    { latitude: 14.8800, longitude: 102.0140, accuracy: 8, altitude: 205.0, altitudeAccuracy: 12 },
  ];
  const res = averageGPSAltitude(samples);
  assert.ok(res);
  assert.equal(res.hasAlt, true);
  assert.equal(res.nPos, 5);
  assert.equal(res.nAlt, 4); // spike rejected
  assert.ok(Math.abs(res.altM - 180.12) < 0.2);
  assert.ok(res.estAltErrM < 3);

  // Device without altitude still returns lat/lon cleanly with hasAlt: false
  const noAlt = averageGPSAltitude([
    { latitude: 14.88, longitude: 102.01, accuracy: 5, altitude: null, altitudeAccuracy: null },
  ]);
  assert.ok(noAlt);
  assert.equal(noAlt.hasAlt, false);
  assert.equal(noAlt.altM, null);
  assert.equal(averageGPSAltitude([]), null);
});

test('fuseDemAndGps removes Thailand geoid datum offset and blends smoothly by accuracy', () => {
  // DEM90 surface: flat-to-gently-sloping 210m -> 212m (MSL)
  const demPts = [
    [0, 0, 210.0],
    [100, 0, 211.0],
    [0, 100, 211.0],
    [100, 100, 212.0],
  ];
  // Phone GPS reports WGS84 ellipsoid height (~32 m lower than MSL in Thailand) plus a +1.0 m local mound at (50,50)
  const gpsPts = [
    [0, 0, 178.0, 4],      // 210 - 32
    [100, 0, 179.0, 4],    // 211 - 32
    [0, 100, 179.0, 4],    // 211 - 32
    [100, 100, 180.0, 4],  // 212 - 32
    [50, 50, 180.0, 4],    // true DEM is 211, aligned is 212 (+1m mound)
  ];

  const fused = fuseDemAndGps(demPts, gpsPts);
  assert.equal(fused.nDem, 4);
  assert.equal(fused.nGps, 5);
  assert.ok(Math.abs(fused.datumOffsetM - (-32.0)) < 0.1);
  assert.equal(fused.points.length, 9);

  // Center point (index 8) should lie smoothly between DEM (211.0) and aligned GPS (212.0), i.e. ~211.5m (not 180m!)
  const center = fused.points[8];
  assert.ok(center[2] > 211.2 && center[2] < 211.9);

  // Empty GPS returns DEM unchanged
  const demOnly = fuseDemAndGps(demPts, []);
  assert.equal(demOnly.points.length, 4);
  assert.equal(demOnly.datumOffsetM, 0);
});


