import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { childSeed, mulberry32, roadFromPoints, type Road, type V3 } from "@khr3/roads";
import { FlatSpatialGrid } from "./spatialGrid";

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = (x - edge0) / (edge1 - edge0);
  const c = t < 0 ? 0 : t > 1 ? 1 : t;
  return c * c * (3 - 2 * c);
}

/* ── 1. Tectonic 3D Ridge-Backbone Arête Splines (Rust-Style Alpine Massif) ── */

interface AreteSegment {
  ax: number;
  az: number;
  ay: number;
  dx: number;
  dz: number;
  dy: number;
  invLen2: number;
  nx: number;
  nz: number;
  widthWindward: number;
  widthLeeward: number;
  sharpness: number;
}

export interface CirqueBasinSpec {
  cx: number;
  cz: number;
  rx: number;
  rz: number;
  rotCos: number;
  rotSin: number;
  depthM: number;
  floorMinY: number;
}

export interface IslandTectonicMassif {
  readonly segments: ReadonlyArray<AreteSegment>;
  readonly cirques: ReadonlyArray<CirqueBasinSpec>;
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
}

function appendSplineArete(
  out: AreteSegment[],
  controlPts: readonly V3[],
  widthWindward: number,
  widthLeeward: number,
  sharpness: number,
  sampleStep = 85,
): void {
  const spline = roadFromPoints(controlPts, 4.0, sampleStep);
  const count = Math.max(2, Math.ceil(spline.length / sampleStep));
  let prev = spline.at(0).pos;
  for (let i = 1; i <= count; i++) {
    const s = Math.min(spline.length, (i / count) * spline.length);
    const cur = spline.at(s).pos;
    const dx = cur[0] - prev[0];
    const dz = cur[2] - prev[2];
    const dy = cur[1] - prev[1];
    const len2 = dx * dx + dz * dz;
    if (len2 > 1.0) {
      const invLen = 1 / Math.sqrt(len2);
      // Right-hand lateral normal (+Z tangent -> -X/+X)
      const nx = -dz * invLen;
      const nz = dx * invLen;
      // Taper ridge width slightly toward terminal foothills for natural spur noses
      const uMid = (i - 0.5) / count;
      const tipTaper = 0.72 + 0.28 * Math.sin(Math.PI * Math.min(1, Math.max(0.08, uMid)));
      out.push({
        ax: prev[0],
        az: prev[2],
        ay: prev[1],
        dx,
        dz,
        dy,
        invLen2: 1 / len2,
        nx,
        nz,
        widthWindward: widthWindward * tipTaper,
        widthLeeward: widthLeeward * tipTaper,
        sharpness,
      });
    }
    prev = cur;
  }
}

const _massifCache = new Map<number, IslandTectonicMassif>();

/**
 * Builds a seed-deterministic branched 3D Tectonic Ridge-Backbone Arête network
 * replacing isotropic Gaussian cones with sharp folded alpine spines, asymmetric
 * windward/leeward cliff faces, and glacier-carved concave cirque amphitheaters.
 */
export function getIslandTectonicMassif(seedInt: number): IslandTectonicMassif {
  const hit = _massifCache.get(seedInt);
  if (hit) return hit;
  if (_massifCache.size > 32) _massifCache.clear();

  const rng = mulberry32(childSeed(seedInt, "tectonic-arete-v2"));
  const jx = () => (rng() - 0.5) * 70;
  const jz = () => (rng() - 0.5) * 55;
  const jy = () => (rng() - 0.5) * 26;

  const segments: AreteSegment[] = [];

  // 1. Primary East-West Folded Alpine Cordillera Spine (with central Matterhorn horn & eastern col)
  const hornX = -335 + jx() * 0.5;
  const hornZ = -695 + jz() * 0.5;
  const hornY = 472 + jy();

  const eastPeakX = 295 + jx() * 0.6;
  const eastPeakZ = -775 + jz() * 0.6;
  const eastPeakY = 382 + jy();

  const westShoulderX = -965 + jx() * 0.5;
  const westShoulderZ = -420 + jz() * 0.5;
  const westShoulderY = 318 + jy() * 0.7;

  appendSplineArete(
    segments,
    [
      [-1440 + jx(), 62, -165 + jz()],
      [westShoulderX, westShoulderY, westShoulderZ],
      [-645 + jx() * 0.4, 348 + jy() * 0.5, -595 + jz() * 0.4],
      [hornX, hornY, hornZ],
      [-18 + jx() * 0.4, 286 + jy() * 0.5, -755 + jz() * 0.4], // Saddle / glacial col!
      [eastPeakX, eastPeakY, eastPeakZ],
      [845 + jx(), 158, -585 + jz()],
      [1230 + jx(), 48, -360 + jz()],
    ],
    760,
    540,
    1.55,
    80,
  );

  // 2. North-West Sea-Cliff Knife Spur branching off Main Horn toward northern ocean headlands
  appendSplineArete(
    segments,
    [
      [hornX, hornY * 0.96, hornZ],
      [-515 + jx() * 0.5, 335, -1045 + jz() * 0.5],
      [-740 + jx() * 0.6, 198, -1385 + jz() * 0.6],
      [-940 + jx() * 0.6, 58, -1690 + jz() * 0.6],
    ],
    460,
    380,
    1.72,
    80,
  );

  // 3. South-West Cirque Headwall Spur framing the Perched Glacial Lake (-880, +360)
  appendSplineArete(
    segments,
    [
      [westShoulderX, westShoulderY * 0.95, westShoulderZ],
      [-1195 + jx() * 0.4, 246, -95 + jz() * 0.4],
      [-1340 + jx() * 0.5, 148, 220 + jz() * 0.5],
    ],
    430,
    340,
    1.65,
    80,
  );

  // 4. Central-South Buttress Arête descending between the Lake Valley and Desert Basin
  appendSplineArete(
    segments,
    [
      [hornX + 40, hornY * 0.92, hornZ + 30],
      [-215 + jx() * 0.5, 294, -340 + jz() * 0.5],
      [-120 + jx() * 0.5, 168, -25 + jz() * 0.5],
      [-45 + jx() * 0.5, 68, 265 + jz() * 0.5],
    ],
    480,
    390,
    1.62,
    80,
  );

  // 5. North-East Crag Spur off Secondary Peak
  appendSplineArete(
    segments,
    [
      [eastPeakX, eastPeakY * 0.94, eastPeakZ],
      [485 + jx() * 0.5, 252, -1120 + jz() * 0.5],
      [690 + jx() * 0.6, 112, -1440 + jz() * 0.6],
    ],
    410,
    350,
    1.68,
    80,
  );

  // Concave glacier-carved cirque amphitheaters tucked between the diverging ridge spurs
  const cirques: CirqueBasinSpec[] = [
    {
      // High northern snow-bowl cirque tucked between Main Horn and NW Sea-Cliff Spur
      cx: -145,
      cz: -1020,
      rx: 340,
      rz: 275,
      rotCos: Math.cos(0.32),
      rotSin: Math.sin(0.32),
      depthM: 92,
      floorMinY: 168,
    },
    {
      // South-facing glacial trough feeding down toward the +76m Perched Cirque Lake
      cx: -610,
      cz: -230,
      rx: 390,
      rz: 310,
      rotCos: Math.cos(-0.45),
      rotSin: Math.sin(-0.45),
      depthM: 84,
      floorMinY: 112,
    },
  ];

  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const s of segments) {
    const pad = Math.max(s.widthWindward, s.widthLeeward) + 60;
    minX = Math.min(minX, s.ax - pad, s.ax + s.dx - pad);
    maxX = Math.max(maxX, s.ax + pad, s.ax + s.dx + pad);
    minZ = Math.min(minZ, s.az - pad, s.az + s.dz - pad);
    maxZ = Math.max(maxZ, s.az + pad, s.az + s.dz + pad);
  }

  const massif: IslandTectonicMassif = {
    segments,
    cirques,
    minX,
    maxX,
    minZ,
    maxZ,
  };
  _massifCache.set(seedInt, massif);
  return massif;
}

/**
 * Evaluates spline-guided tectonic mountain relief at `(x, z)` using smooth-max ridge union,
 * asymmetric windward/leeward cliff cross-sections, eroded multifractal crags, and glacial cirque carving.
 */
export function evaluateTectonicMassifRelief(
  massif: IslandTectonicMassif,
  x: number,
  z: number,
  erodedNoise01: number,
  strataDetailNoise: number,
): number {
  if (x < massif.minX || x > massif.maxX || z < massif.minZ || z > massif.maxZ) {
    return 0;
  }

  let bestH = 0;
  let secondH = 0;

  const segs = massif.segments;
  for (let i = 0; i < segs.length; i++) {
    const s = segs[i]!;
    const px = x - s.ax;
    const pz = z - s.az;
    let t = (px * s.dx + pz * s.dz) * s.invLen2;
    if (t < 0) t = 0;
    else if (t > 1) t = 1;

    const qx = px - s.dx * t;
    const qz = pz - s.dz * t;
    const d2 = qx * qx + qz * qz;
    const maxW = s.widthWindward > s.widthLeeward ? s.widthWindward : s.widthLeeward;
    if (d2 >= maxW * maxW) continue;

    const d = Math.sqrt(d2);
    // Asymmetric windward vs leeward slope width (sharper steep headwall on leeward side!)
    const sideSign = qx * s.nx + qz * s.nz;
    const sideBlend = sideSign / (d + 28.0); // smooth [-1, 1] across the ridge crest!
    const effWidth =
      0.5 * (s.widthWindward + s.widthLeeward) +
      0.5 * (s.widthWindward - s.widthLeeward) * sideBlend;
    if (d >= effWidth) continue;

    const u = d / effWidth;
    // Crisp knife-edge arête crest (`1 - u^1.18`) with concave talus apron (`(1 - u)^2`)
    const oneMinusU = 1.0 - u;
    const areteProfile = oneMinusU * oneMinusU * (1.0 + 0.82 * u * (1.0 - Math.sqrt(u + 0.01)));
    const crestY = s.ay + s.dy * t;

    // Modulate flank ribs with directional eroded multifractal without turning crest into cones
    const ribMod = 0.72 + 0.44 * erodedNoise01 + 0.08 * strataDetailNoise * u;
    const segH = crestY * areteProfile * ribMod;

    if (segH > bestH) {
      secondH = bestH;
      bestH = segH;
    } else if (segH > secondH) {
      secondH = segH;
    }
  }

  if (bestH <= 0.01) return 0;

  // Polynomial smooth-max ridge union so spur junctions form clean pyramidal horns instead of creases
  let h = bestH;
  if (secondH > 0.01) {
    const k = 38.0;
    const diff = bestH - secondH;
    if (diff < k) {
      const u = 0.5 + (0.5 * diff) / k;
      h = secondH * (1 - u) + bestH * u + k * u * (1 - u) * 0.42;
    }
  }

  // Subtle sedimentary / metamorphic rock terrace benches on mid-altitude flanks
  if (h > 95.0) {
    const strataPhase = h * 0.042 + erodedNoise01 * 1.35;
    const frac = strataPhase - Math.floor(strataPhase);
    const stepLedge = (smoothstep(0.18, 0.74, frac) - frac) * 7.5;
    h += stepLedge * smoothstep(95, 220, h);
  }

  // Carve concave U-shaped glacial cirques tucked between the spurs
  for (let i = 0; i < massif.cirques.length; i++) {
    const c = massif.cirques[i]!;
    const dx = x - c.cx;
    const dz = z - c.cz;
    const lx = (dx * c.rotCos + dz * c.rotSin) / c.rx;
    const lz = (-dx * c.rotSin + dz * c.rotCos) / c.rz;
    const r2 = lx * lx + lz * lz;
    if (r2 < 1.0) {
      const bowl = (1.0 - r2) * (1.0 - r2);
      const carved = h - c.depthM * bowl;
      const floorClamp = Math.min(h, Math.max(c.floorMinY, carved));
      h = floorClamp;
    }
  }

  return Math.max(0, h);
}

/* ── 2. Monotonic Downhill Lake-to-Sea Alpine River Spline ────────────────── */

export interface RiverSampleNode {
  x: number;
  y: number; // Water surface elevation (monotonically non-increasing from 75.8m -> 0.0m)
  z: number;
  tx: number;
  tz: number;
  halfWidth: number;
  depth: number;
  grade: number;
}

export interface RiverCarveHit {
  inInfluence: boolean;
  bedY: number;
  waterY: number;
  bankBlend: number;
  channelMask: number;
}

export interface IslandRiverSpline {
  readonly road: Road;
  readonly samples: ReadonlyArray<RiverSampleNode>;
  evaluateCarve: (x: number, z: number, wildH: number, out?: RiverCarveHit) => RiverCarveHit;
}

const _riverHitScratch: RiverCarveHit = {
  inInfluence: false,
  bedY: 0,
  waterY: 0,
  bankBlend: 0,
  channelMask: 0,
};

const _riverCache = new Map<number, IslandRiverSpline>();

/**
 * Builds a deterministic `@khr3/roads` spline river draining the `+76.0 m` Perched Glacial Cirque Lake
 * (`(-880, +360)`) monotonically downhill through a carved western gorge into the ocean (`0.0 m`).
 */
export function getIslandAlpineRiver(seedInt: number, lakeLevelY = 76.0): IslandRiverSpline {
  const cached = _riverCache.get(seedInt);
  if (cached) return cached;
  if (_riverCache.size > 32) _riverCache.clear();

  const rng = mulberry32(childSeed(seedInt, "alpine-river-v1"));
  const meander = (amp: number) => (rng() - 0.5) * amp;

  // Waypoints start just inside the southern moraine outlet of the (-880, +360) lake and descend to the SW sea bay
  const pts: V3[] = [
    [-935, lakeLevelY - 0.05, 650], // Inside south-west lake bay
    [-995 + meander(36), 73.2, 815], // Moraine spillway lip
    [-1085 + meander(55), 58.5, 1020], // Upper alpine cascades
    [-1040 + meander(65), 42.0, 1245], // Gorge meander bend
    [-1135 + meander(65), 26.5, 1475], // Mid-valley rapids
    [-1065 + meander(60), 13.8, 1710], // Coastal plain braided bend
    [-1115 + meander(48), 4.2, 1945], // Lower estuary
    [-1165 + meander(35), 0.08, 2175], // Coastal surf mouth
    [-1210 + meander(25), -0.45, 2360], // Submerged offshore bar
  ];

  const road = roadFromPoints(pts, 7.5, 6.0);
  const step = 6.0;
  const rawSamples: RiverSampleNode[] = [];
  let prevY = lakeLevelY;

  for (let s = 0; s <= road.length + 1e-5; s += step) {
    const clampedS = Math.min(s, road.length);
    const smp = road.at(clampedS);
    const u = clampedS / Math.max(1, road.length);
    // Guarantee strict monotonic downhill elevation (no uphill water artifacts!)
    const waterY = Math.min(prevY, smp.pos[1]);
    prevY = waterY;

    // River widens naturally from 6.5m alpine spillway to 17m coastal estuary
    const halfWidth = 6.4 + smoothstep(0.05, 0.92, u) * 10.6;
    const depth = 2.1 + (1.0 - smoothstep(0.65, 1.0, u)) * 1.35;

    rawSamples.push({
      x: smp.pos[0],
      y: waterY,
      z: smp.pos[2],
      tx: smp.tangent[0],
      tz: smp.tangent[2],
      halfWidth,
      depth,
      grade: 0,
    });
    if (s >= road.length) break;
  }

  for (let i = 0; i < rawSamples.length; i++) {
    const a = rawSamples[Math.max(0, i - 1)]!;
    const b = rawSamples[Math.min(rawSamples.length - 1, i + 1)]!;
    const ds = Math.max(0.5, Math.hypot(b.x - a.x, b.z - a.z));
    rawSamples[i]!.grade = Math.max(0, (a.y - b.y) / ds);
  }

  const n = rawSamples.length;
  const cell = 72;
  const grid = new FlatSpatialGrid(cell, Math.max(64, n), n + 8);
  const segAx = new Float64Array(n);
  const segAz = new Float64Array(n);
  const segInvLen2 = new Float64Array(n);

  for (let i = 0; i < n; i++) {
    const p = rawSamples[i]!;
    grid.insertPoint(p.x, p.z, i);
    const next = rawSamples[Math.min(n - 1, i + 1)]!;
    const ax = next.x - p.x;
    const az = next.z - p.z;
    const len2 = ax * ax + az * az;
    segAx[i] = ax;
    segAz[i] = az;
    segInvLen2[i] = len2 > 1e-5 ? 1 / len2 : 0;
  }

  const minBoundX = -1520;
  const maxBoundX = -680;
  const minBoundZ = 560;
  const maxBoundZ = 2460;

  const evaluateCarve = (
    x: number,
    z: number,
    wildH: number,
    out: RiverCarveHit = _riverHitScratch,
  ): RiverCarveHit => {
    out.inInfluence = false;
    out.bedY = wildH;
    out.waterY = 0;
    out.bankBlend = 0;
    out.channelMask = 0;

    if (x < minBoundX || x > maxBoundX || z < minBoundZ || z > maxBoundZ) {
      return out;
    }

    const cx = Math.floor(x * grid.invCell);
    const cz = Math.floor(z * grid.invCell);
    let bestIdx = -1;
    let bestD2 = Infinity;

    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        let ptr = grid.getHead(cx + dx, cz + dz);
        while (ptr !== -1) {
          const idx = grid.getItem(ptr);
          const p = rawSamples[idx]!;
          const d2 = (p.x - x) * (p.x - x) + (p.z - z) * (p.z - z);
          if (d2 < bestD2) {
            bestD2 = d2;
            bestIdx = idx;
          }
          ptr = grid.getNext(ptr);
        }
      }
    }

    if (bestIdx < 0 || bestD2 > 105 * 105) return out;

    let minDist2 = bestD2;
    let interpY = rawSamples[bestIdx]!.y;
    let interpHw = rawSamples[bestIdx]!.halfWidth;
    let interpDepth = rawSamples[bestIdx]!.depth;

    for (let k = -1; k <= 0; k++) {
      const j0 = bestIdx + k;
      if (j0 < 0 || j0 >= n - 1) continue;
      const invL2 = segInvLen2[j0]!;
      if (invL2 <= 0) continue;
      const a = rawSamples[j0]!;
      const b = rawSamples[j0 + 1]!;
      const ax = segAx[j0]!;
      const az = segAz[j0]!;
      let u = ((x - a.x) * ax + (z - a.z) * az) * invL2;
      if (u < 0) u = 0;
      else if (u > 1) u = 1;
      const qx = a.x + ax * u;
      const qz = a.z + az * u;
      const d2 = (x - qx) * (x - qx) + (z - qz) * (z - qz);
      if (d2 <= minDist2) {
        minDist2 = d2;
        interpY = a.y + (b.y - a.y) * u;
        interpHw = a.halfWidth + (b.halfWidth - a.halfWidth) * u;
        interpDepth = a.depth + (b.depth - a.depth) * u;
      }
    }

    const dist = Math.sqrt(minDist2);
    const gorgeOuter = interpHw + 56.0;
    if (dist >= gorgeOuter) return out;

    out.inInfluence = true;
    out.waterY = interpY;

    if (dist <= interpHw) {
      const norm = dist / interpHw;
      const thalweg = interpY - interpDepth * (1.0 - 0.72 * norm * norm);
      out.bedY = Math.min(wildH, thalweg);
      out.bankBlend = 1.0;
      out.channelMask = 1.0;
      return out;
    }

    // Smooth gorge wall & alluvial bank grading from channel edge (`interpHw`) out to `gorgeOuter`
    const bankEdgeY = interpY + 0.32;
    if (wildH > bankEdgeY) {
      const t = smoothstep(interpHw, gorgeOuter, dist);
      out.bedY = bankEdgeY + (wildH - bankEdgeY) * t;
      out.bankBlend = 1.0 - t;
    }
    out.channelMask = Math.max(0, 1.0 - (dist - interpHw) / 4.5);
    return out;
  };

  const built: IslandRiverSpline = {
    road,
    samples: rawSamples,
    evaluateCarve,
  };
  _riverCache.set(seedInt, built);
  return built;
}

/**
 * Constructs a 5-column flowing 3D Alpine River Ribbon `BufferGeometry` along `river.samples`
 * with `aFlowGrade` and `aRiverDepth` attributes for whitewater rapids and Beer-Lambert refraction.
 */
export function buildRiverRibbonGeometry(river: IslandRiverSpline): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  const samples = river.samples;
  if (samples.length < 2) return geo;

  const cols = 5;
  const rows = samples.length;
  const total = rows * cols;
  const positions = new Float32Array(total * 3);
  const uvs = new Float32Array(total * 2);
  const grades = new Float32Array(total);
  const depths = new Float32Array(total);
  const latFactors = [-1.06, -0.55, 0.0, 0.55, 1.06];
  const depthFactors = [0.05, 0.72, 1.0, 0.72, 0.05];

  let arc = 0;
  for (let i = 0; i < rows; i++) {
    const s = samples[i]!;
    if (i > 0) {
      const p = samples[i - 1]!;
      arc += Math.hypot(s.x - p.x, s.z - p.z);
    }
    // Left perpendicular in XZ plane
    const lx = s.tz;
    const lz = -s.tx;
    const v = arc * 0.045;

    for (let c = 0; c < cols; c++) {
      const idx = i * cols + c;
      const lat = latFactors[c]! * s.halfWidth;
      positions[idx * 3] = s.x + lx * lat;
      positions[idx * 3 + 1] = s.y;
      positions[idx * 3 + 2] = s.z + lz * lat;
      uvs[idx * 2] = c / (cols - 1);
      uvs[idx * 2 + 1] = v;
      grades[idx] = s.grade;
      depths[idx] = s.depth * depthFactors[c]!;
    }
  }

  const indices: number[] = [];
  for (let i = 0; i < rows - 1; i++) {
    const r0 = i * cols;
    const r1 = (i + 1) * cols;
    for (let c = 0; c < cols - 1; c++) {
      const a = r0 + c;
      const b = a + 1;
      const d = r1 + c;
      const e = d + 1;
      indices.push(a, d, b, b, d, e);
    }
  }

  geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geo.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
  geo.setAttribute("aFlowGrade", new THREE.BufferAttribute(grades, 1));
  geo.setAttribute("aRiverDepth", new THREE.BufferAttribute(depths, 1));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}

/* ── 3. Procedural Rust-Style Faceted Cliff & Crag Outcrops ───────────────── */

export interface CliffOutcropInstance {
  x: number;
  y: number;
  z: number;
  rotY: number;
  tiltZ: number;
  scaleX: number;
  scaleY: number;
  scaleZ: number;
  biome: "granite" | "sandstone" | "snow";
}

function toFlatNonIndexed(geo: THREE.BufferGeometry): THREE.BufferGeometry {
  const nonIdx = geo.index ? geo.toNonIndexed() : geo;
  nonIdx.computeVertexNormals();
  if (nonIdx !== geo) geo.dispose();
  return nonIdx;
}

/**
 * Builds a composite 5-part chiseled angular cliff outcrop geometry (`mergeGeometries` of 5 faceted
 * rock strata blocks across primary buttress, secondary ledges, and accent spire) pivoted at bottom-center
 * (`y = -0.35m` root skirt so outcrops embed cleanly into steep slopes with zero floating gaps).
 */
export function createFacetedCliffOutcropGeometry(): THREE.BufferGeometry {
  const mkRockBlock = (
    rx: number,
    ry: number,
    rz: number,
    ox: number,
    oy: number,
    oz: number,
    yaw: number,
    tilt: number,
    seedBias: number,
  ): THREE.BufferGeometry => {
    const g = new THREE.DodecahedronGeometry(1.0, 0);
    const pos = g.getAttribute("position");
    for (let i = 0; i < pos.count; i++) {
      let vx = pos.getX(i);
      let vy = pos.getY(i);
      let vz = pos.getZ(i);
      // Flatten top & bottom strata cleavage planes for authentic chiseled Rust rock shelves
      if (vy > 0.42) vy = 0.42 + (vy - 0.42) * 0.32;
      if (vy < -0.55) vy = -0.55 + (vy + 0.55) * 0.25;
      // Deterministic angular facet shear
      const facetHash = Math.sin((vx * 3.1 + vy * 5.7 + vz * 4.3 + seedBias) * 7.13);
      const crunch = 0.9 + 0.14 * facetHash;
      vx *= rx * crunch;
      vy = (vy + 0.52) * ry; // Pivot near base (`y >= -0.25 * ry`)
      vz *= rz * crunch;
      pos.setXYZ(i, vx, vy, vz);
    }
    g.rotateZ(tilt);
    g.rotateY(yaw);
    g.translate(ox, oy, oz);
    return toFlatNonIndexed(g);
  };

  const parts = [
    // 1. Primary monolithic cliff buttress core
    mkRockBlock(1.05, 1.35, 0.82, 0.0, -0.22, 0.0, 0.15, 0.06, 1.1),
    // 2. Stepped mid-strata overhang shelf
    mkRockBlock(0.88, 0.85, 0.74, 0.52, 0.14, 0.22, 0.85, -0.1, 2.7),
    // 3. Left flank fractured buttress slab
    mkRockBlock(0.76, 1.05, 0.68, -0.58, -0.12, -0.18, -0.62, 0.12, 4.3),
    // 4. Upper crag crown spire
    mkRockBlock(0.54, 0.92, 0.52, -0.12, 0.72, 0.08, 1.4, -0.07, 6.9),
    // 5. Base talus wedging spur
    mkRockBlock(0.72, 0.52, 0.64, 0.24, -0.26, -0.46, 2.1, 0.08, 8.5),
  ];

  const merged = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  merged.computeBoundingSphere();
  return merged;
}

/**
 * Deterministically chains multi-scale faceted cliff outcrops along steep slope breaks
 * (`slope > minSlope`) across mountains, river gorges, coastal sea-cliffs, and Forever Road mesas,
 * while strictly respecting road carriageway and settlement clearances.
 */
export function generateWorldCliffOutcrops(params: {
  seedInt: number;
  isHighway: boolean;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  gridStepM: number;
  maxOutcrops: number;
  sampleHeightAndRoad: (x: number, z: number) => {
    h: number;
    roadMask: number;
    desert: number;
    snow: number;
  };
}): CliffOutcropInstance[] {
  const {
    seedInt,
    isHighway,
    minX,
    maxX,
    minZ,
    maxZ,
    gridStepM,
    maxOutcrops,
    sampleHeightAndRoad,
  } = params;

  const outcrops: CliffOutcropInstance[] = [];
  const eps = 4.5;
  const minSlope = isHighway ? 0.44 : 0.48;

  for (let gz = minZ + gridStepM * 0.5; gz <= maxZ - gridStepM * 0.5; gz += gridStepM) {
    const iz = Math.round(gz / gridStepM);
    for (let gx = minX + gridStepM * 0.5; gx <= maxX - gridStepM * 0.5; gx += gridStepM) {
      if (outcrops.length >= maxOutcrops) return outcrops;
      const ix = Math.round(gx / gridStepM);
      const cellRng = mulberry32((seedInt ^ Math.imul(ix, 73856093) ^ Math.imul(iz, 19349663)) | 0);
      if (cellRng() > 0.68) continue;

      const x = gx + (cellRng() - 0.5) * gridStepM * 0.72;
      const z = gz + (cellRng() - 0.5) * gridStepM * 0.72;

      const c = sampleHeightAndRoad(x, z);
      if (c.h < 1.2 || c.roadMask > 0.01) continue;

      const hR = sampleHeightAndRoad(x + eps, z);
      const hL = sampleHeightAndRoad(x - eps, z);
      const hU = sampleHeightAndRoad(x, z + eps);
      const hD = sampleHeightAndRoad(x, z - eps);
      if (hR.roadMask > 0.02 || hL.roadMask > 0.02 || hU.roadMask > 0.02 || hD.roadMask > 0.02) {
        continue;
      }

      const dhdx = (hR.h - hL.h) / (2 * eps);
      const dhdz = (hU.h - hD.h) / (2 * eps);
      const gradMag = Math.hypot(dhdx, dhdz);
      const normalY = 1 / Math.sqrt(1 + gradMag * gradMag);
      const slope = 1 - normalY;
      if (slope < minSlope) continue;

      // Align outcrop strike parallel to the cliff contour (`atan2(-dhdx, dhdz)`) so ledges step along the cliff face!
      const contourYaw = Math.atan2(-dhdx, dhdz) + (cellRng() - 0.5) * 0.28;
      const scaleBase = isHighway
        ? 6.5 + cellRng() * 9.5
        : c.h > 140
          ? 11.0 + cellRng() * 16.0
          : 6.5 + cellRng() * 10.5;
      const scaleX = scaleBase * (1.05 + cellRng() * 0.45);
      const scaleY = scaleBase * (0.75 + slope * 0.85);
      const scaleZ = scaleBase * (0.68 + cellRng() * 0.28);

      const biome: CliffOutcropInstance["biome"] = isHighway || c.desert > 0.52
        ? "sandstone"
        : c.snow > 0.42
          ? "snow"
          : "granite";

      outcrops.push({
        x,
        // Embed base slightly into slope so downslope side never reveals an air gap
        y: c.h - scaleBase * 0.22,
        z,
        rotY: contourYaw,
        tiltZ: (cellRng() - 0.5) * 0.14,
        scaleX,
        scaleY,
        scaleZ,
        biome,
      });
    }
  }

  return outcrops;
}
