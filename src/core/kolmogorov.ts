import * as THREE from "three";
import {
  childSeed,
  fbm2,
  mulberry32,
  roadFromPoints,
  seedFrom,
  SHOULDER_K,
  type Road,
  type V3,
} from "@khr3/roads";
import {
  buildFootprint,
  instanceBatches,
  latticePose,
  planSettlement,
  poseFromJSON,
  poseToFloat,
  SIDE_METRES,
  type Building,
  type InstanceBatch,
  type PlacedPiece,
  type RoadLike,
} from "@khr3/c12";
import type { CityPresetId, MapOp, MapTopology, ZoneCode } from "../types/protocol";
import {
  generateProceduralCity,
  type GeneratedCityResult,
} from "./cityGenerator";
import {
  getC12CyclotomicBasis,
  planRciZoneNetwork,
  RCI_CELL_METRES,
  snapRoadTangentToC12Yaw,
  type PlannedRciNetwork,
  type RciColliderBox,
  type RciGlbPlacement,
  type RciLotOverlayDecal,
  type RciZoneOpInput,
} from "./rciZoning";
import {
  applyCraterToChunk,
  applyValheimBrushToChunk,
  evaluateCraterProfile,
  solveC12StructuralCollapse,
  syncChunkRapierColumnHeights,
} from "./destruction";
import {
  evaluateTectonicMassifRelief,
  generateWorldCliffOutcrops,
  getIslandAlpineRiver,
  getIslandTectonicMassif,
  type CliffOutcropInstance,
  type IslandRiverSpline,
} from "./geologySplines";
import { FlatSpatialGrid, sminPoly, type SmoothMinOut } from "./spatialGrid";
import {
  buildForeverRoadNetwork,
  buildIslandRingNetwork,
  createPeriodicSplineRoad,
  evaluateForeverCorridor,
  evaluateForeverSectorGate,
  FOREVER_SECTOR_LEN,
  generateIslandRingNodes2D,
  sampleRoadPoints,
  type RoadBranchBuilt,
  type RoadSamplePoint,
  type RoadSignInstance,
  type RoadSplitGoreSpec,
} from "./roadNetwork";

export type { RoadSamplePoint, RoadSignInstance, RoadSplitGoreSpec } from "./roadNetwork";

export const CHUNK_SIZE = 320;
export const CHUNK_SEGMENTS = 64; // 5.0m exact SI grid step (4x leaner, 4,225 verts / 8,192 tris per chunk)
export const CHUNK_VERTS = CHUNK_SEGMENTS + 1;

export const ISLAND_DIAMETER = 4500;
export const ISLAND_CHUNK_SIZE = 1400; // 4x4 grid = 5,600m span enclosing the 4,500m island + shelf
export const ISLAND_CHUNK_SEGMENTS = 96; // 97x97x16 = 150,544 verts (~295k purposeful 6th-gen arcade tris, 4x leaner!)

export const WATER_LEVEL = 0.0;
export const LAKE_WATER_LEVEL = 76.0;
export const OASIS_WATER_LEVEL = 16.5;

export const C12_ROAD_HALF_WIDTH = SIDE_METRES; // 3.0m -> 6.0m 2-lane C12 road
export const TRACK_HALF_WIDTH = 6.0; // 12.0m FIA Grand Prix circuit

export type IslandFocusId =
  | "overview"
  | "ring"
  | "mountain"
  | "snow"
  | "lake"
  | "desert"
  | "oasis";

export const ISLAND_CAMERA_PRESETS: Record<
  IslandFocusId,
  { label: string; pos: [number, number, number]; target: [number, number, number] }
> = {
  overview: {
    label: "Overview",
    pos: [2380, 1420, 2860],
    target: [-60, 125, -80],
  },
  ring: {
    label: "Ring Road",
    pos: [1655, 68, -485],
    target: [1565, 14, -235],
  },
  mountain: {
    label: "Mountain",
    pos: [640, 580, 480],
    target: [-340, 340, -690],
  },
  snow: {
    label: "Snow Peak",
    pos: [-1120, 740, -1480],
    target: [-320, 430, -690],
  },
  lake: {
    label: "Lake",
    pos: [-1560, 295, 980],
    target: [-860, 82, 330],
  },
  desert: {
    label: "Desert",
    pos: [1685, 178, 1195],
    target: [890, 25, 515],
  },
  oasis: {
    label: "Oasis",
    pos: [1220, 155, 860],
    target: [920, 17, 540],
  },
};

const SEED_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export function sanitizeSeed(raw: string): string {
  return raw
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .slice(0, 8);
}

export function randomSeed(): string {
  let out = "";
  const buf = new Uint32Array(8);
  crypto.getRandomValues(buf);
  for (let i = 0; i < 8; i++) out += SEED_ALPHABET[buf[i] % SEED_ALPHABET.length];
  return out;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = (x - edge0) / (edge1 - edge0);
  const c = t < 0 ? 0 : t > 1 ? 1 : t;
  return c * c * (3 - 2 * c);
}

/* ── Fast C2 Quintic Gradient Noise + Analytical Derivatives ────────────── */
const GRAD_X = new Float64Array(32);
const GRAD_Z = new Float64Array(32);
for (let i = 0; i < 32; i++) {
  const a = (i / 32) * Math.PI * 2;
  GRAD_X[i] = Math.cos(a);
  GRAD_Z[i] = Math.sin(a);
}

function hashGrid(seed: number, ix: number, iz: number): number {
  let h = (seed ^ Math.imul(ix, 374761393) ^ Math.imul(iz, 668265263)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return (h ^ (h >>> 16)) & 31;
}

/** Fast value-only 2D Quintic C2 gradient noise (skips derivative math when unneeded). */
function gradVal2D(seed: number, x: number, z: number): number {
  const ix = Math.floor(x) | 0;
  const iz = Math.floor(z) | 0;
  const fx = x - ix;
  const fz = z - iz;

  const ux = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
  const uz = fz * fz * fz * (fz * (fz * 6 - 15) + 10);

  const g00 = hashGrid(seed, ix, iz);
  const g10 = hashGrid(seed, ix + 1, iz);
  const g01 = hashGrid(seed, ix, iz + 1);
  const g11 = hashGrid(seed, ix + 1, iz + 1);

  const va = GRAD_X[g00] * fx + GRAD_Z[g00] * fz;
  const vb = GRAD_X[g10] * (fx - 1) + GRAD_Z[g10] * fz;
  const vc = GRAD_X[g01] * fx + GRAD_Z[g01] * (fz - 1);
  const vd = GRAD_X[g11] * (fx - 1) + GRAD_Z[g11] * (fz - 1);

  const k1 = vb - va;
  const k2 = vc - va;
  const k4 = va - vb - vc + vd;
  return (va + k1 * ux + k2 * uz + k4 * ux * uz) * 1.4142;
}

export interface GradSample {
  v: number;
  dx: number;
  dz: number;
}

const _gScratch: GradSample = { v: 0, dx: 0, dz: 0 };

/**
 * Evaluates 2D Quintic Hermite (C2 continuous) gradient noise in [-1, 1]
 * together with exact analytical partial derivatives (dv/dx, dv/dz).
 */
export function gradNoise2D(
  seed: number,
  x: number,
  z: number,
  out: GradSample = _gScratch,
): GradSample {
  const ix = Math.floor(x) | 0;
  const iz = Math.floor(z) | 0;
  const fx = x - ix;
  const fz = z - iz;

  const ux = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
  const uz = fz * fz * fz * (fz * (fz * 6 - 15) + 10);
  const dux = 30 * fx * fx * (fx * (fx - 2) + 1);
  const duz = 30 * fz * fz * (fz * (fz - 2) + 1);

  const g00 = hashGrid(seed, ix, iz);
  const g10 = hashGrid(seed, ix + 1, iz);
  const g01 = hashGrid(seed, ix, iz + 1);
  const g11 = hashGrid(seed, ix + 1, iz + 1);

  const gx00 = GRAD_X[g00], gz00 = GRAD_Z[g00];
  const gx10 = GRAD_X[g10], gz10 = GRAD_Z[g10];
  const gx01 = GRAD_X[g01], gz01 = GRAD_Z[g01];
  const gx11 = GRAD_X[g11], gz11 = GRAD_Z[g11];

  const va = gx00 * fx + gz00 * fz;
  const vb = gx10 * (fx - 1) + gz10 * fz;
  const vc = gx01 * fx + gz01 * (fz - 1);
  const vd = gx11 * (fx - 1) + gz11 * (fz - 1);

  const k1 = vb - va;
  const k2 = vc - va;
  const k4 = va - vb - vc + vd;

  const igx = gx00 + (gx10 - gx00) * ux + (gx01 - gx00) * uz + (gx00 - gx10 - gx01 + gx11) * ux * uz;
  const igz = gz00 + (gz10 - gz00) * ux + (gz01 - gz00) * uz + (gz00 - gz10 - gz01 + gz11) * ux * uz;

  out.v = (va + k1 * ux + k2 * uz + k4 * ux * uz) * 1.4142;
  out.dx = (igx + dux * (k1 + k4 * uz)) * 1.4142;
  out.dz = (igz + duz * (k2 + k4 * ux)) * 1.4142;
  return out;
}

/** Rotated-octave C2 fBM using fast value-only Quintic evaluator. */
function fbmC2(seed: number, x: number, z: number, octaves = 4, gain = 0.5): number {
  let sum = 0;
  let norm = 0;
  let amp = 1;
  let px = x;
  let pz = z;
  for (let i = 0; i < octaves; i++) {
    sum += gradVal2D((seed + i * 1319) | 0, px, pz) * amp;
    norm += amp;
    amp *= gain;
    const rx = (0.8 * px - 0.6 * pz) * 2.02;
    const rz = (0.6 * px + 0.8 * pz) * 2.02;
    px = rx;
    pz = rz;
  }
  return sum / (norm || 1);
}

/**
 * Inigo Quilez Analytical-Derivative Pseudo-Erosion + Ridged Multifractal Mountain Evaluator.
 */
function erodedAlpineMassif(
  seed: number,
  x: number,
  z: number,
  wavelength: number,
  octaves = 6,
): number {
  let sum = 0;
  let norm = 0;
  let amp = 1.0;
  let dxAcc = 0;
  let dzAcc = 0;
  const invWl = 1 / wavelength;
  let px = x * invWl;
  let pz = z * invWl;
  let m00 = 1, m01 = 0, m10 = 0, m11 = 1;

  for (let i = 0; i < octaves; i++) {
    const g = gradNoise2D((seed + i * 1997) | 0, px, pz, _gScratch);
    const wx = m00 * g.dx + m10 * g.dz;
    const wz = m01 * g.dx + m11 * g.dz;
    const wAmp = 0.45 + 0.55 * amp;
    dxAcc += wx * wAmp;
    dzAcc += wz * wAmp;

    const gradMag2 = dxAcc * dxAcc + dzAcc * dzAcc;
    const erosion = i === 0 ? 1.0 : 1.0 / (1.0 + 0.34 * gradMag2);

    const ridge = 1.0 - Math.sqrt(g.v * g.v + 0.01);
    const sculpted =
      (ridge * (0.62 + 0.38 * ridge) * 0.76 + (g.v * 0.5 + 0.5) * 0.24) * erosion;

    sum += sculpted * amp;
    norm += amp;
    amp *= 0.52;

    const rx = (0.8 * px - 0.6 * pz) * 2.04;
    const rz = (0.6 * px + 0.8 * pz) * 2.04;
    px = rx;
    pz = rz;

    const nm00 = 0.8 * m00 - 0.6 * m10;
    const nm01 = 0.8 * m01 - 0.6 * m11;
    const nm10 = 0.6 * m00 + 0.8 * m10;
    const nm11 = 0.6 * m01 + 0.8 * m11;
    m00 = nm00;
    m01 = nm01;
    m10 = nm10;
    m11 = nm11;
  }

  return sum / (norm || 1);
}

/** Rotated C2 Ridged Multifractal in [0, 1] (zero lattice creases). */
export function sharpRidged2(
  seed: number,
  x: number,
  z: number,
  wavelength: number,
  octaves = 4,
): number {
  let sum = 0;
  let norm = 0;
  let amp = 1;
  let weight = 1;
  let px = x / wavelength;
  let pz = z / wavelength;
  for (let i = 0; i < octaves; i++) {
    const v = gradVal2D((seed + i * 1013) | 0, px, pz);
    const n = 1 - Math.sqrt(v * v + 0.008);
    const crisp = n * n * weight;
    weight = crisp * 1.8;
    if (weight > 1) weight = 1;
    else if (weight < 0.18) weight = 0.18;
    sum += crisp * amp;
    norm += amp;
    amp *= 0.5;
    const rx = (0.8 * px - 0.6 * pz) * 2.05;
    const rz = (0.6 * px + 0.8 * pz) * 2.05;
    px = rx;
    pz = rz;
  }
  return sum / (norm || 1);
}

/** Precomputed child seeds per `seedInt` so inner vertex loops perform ZERO string hashing! */
interface SeedBank {
  seedInt: number;
  sCont: number;
  sRidge: number;
  sDetail: number;
}

const _seedBankCache = new Map<number, SeedBank>();

function getSeedBank(seedInt: number): SeedBank {
  let bank = _seedBankCache.get(seedInt);
  if (!bank) {
    if (_seedBankCache.size > 64) _seedBankCache.clear();
    bank = {
      seedInt,
      sCont: childSeed(seedInt, "continent"),
      sRidge: childSeed(seedInt, "ridge"),
      sDetail: childSeed(seedInt, "detail"),
    };
    _seedBankCache.set(seedInt, bank);
  }
  return bank;
}

// Precomputed SE Cove unit direction for theta = 1.42 rad (`cos(1.42)`, `sin(1.42)`)
const COVE_DIR_X = Math.cos(1.42);
const COVE_DIR_Z = Math.sin(1.42);
// Precomputed harmonic rotation constants for Oasis & Lake lobes (avoids atan2/sin/cos!)
const COS_05 = Math.cos(0.5);
const SIN_05 = Math.sin(0.5);
const COS_08 = Math.cos(0.8);
const SIN_08 = Math.sin(0.8);
const COS_07 = Math.cos(0.7);
const SIN_07 = Math.sin(0.7);
const COS_12 = Math.cos(1.2);
const SIN_12 = Math.sin(1.2);

/** Fast C1 approximation to `x^1.35` on `x in [0, 1.5]` avoiding slow libm `Math.pow`. */
function fastPow135(x: number): number {
  if (x <= 0) return 0;
  return x * Math.sqrt(Math.sqrt(x)) * (0.94 + 0.06 * x);
}

export interface RoadNode2D {
  x: number;
  z: number;
}

export interface ZonePlacement {
  id: string;
  code: ZoneCode;
  x: number;
  y: number;
  z: number;
  rot: number;
  r: number;
}

export interface ClutterInstance {
  x: number;
  y: number;
  z: number;
  scale: number;
  rotY: number;
  tint: number;
}

export interface InlandWaterBody {
  id: string;
  centerX: number;
  centerZ: number;
  spanX: number;
  spanZ: number;
  rx: number;
  rz: number;
  levelY: number;
  segments: number;
  style: "lake" | "oasis";
}

export interface TerrainChunkBuilt {
  key: string;
  cx: number;
  cz: number;
  size: number;
  segments: number;
  centerX: number;
  centerZ: number;
  /** Row-major `(segments + 1)^2` heights for `createHeightfieldGeometry(..., "row-major")` */
  heights: Float32Array;
  /** Column-major `(segments + 1)^2` heights for `@khr3/core` `<KhrHeightfield>` */
  rapierHeights: Float32Array;
  /** Seamless cross-chunk central-difference normals `(segments + 1)^2 * 3` */
  normals: Float32Array;
  roadMask: Float32Array;
  /** Per-vertex hydrological & geological splat weights `[desert, oasis, lake, snow]` */
  biomeData: Float32Array;
  /** Per-vertex crater scorch weight `[0..1]` (`aScorch`) */
  scorch: Float32Array;
}

export interface CausewaySpan {
  startZ: number;
  endZ: number;
  deckY: number;
  halfWidth: number;
}

export interface BuiltWorld {
  chunks: TerrainChunkBuilt[];
  worldSpanX: number;
  worldSpanZ: number;
  inlandWaters: InlandWaterBody[];
  river: IslandRiverSpline | null;
  cliffs: CliffOutcropInstance[];
  road: RoadLike | null;
  roadSamples: RoadSamplePoint[];
  secondaryRoadSamples: RoadSamplePoint[];
  roadBranches: RoadBranchBuilt[];
  roadGores: RoadSplitGoreSpec[];
  roadSigns: RoadSignInstance[];
  roadHalfWidth: number;
  roadClosed: boolean;
  roadNodes: RoadNode2D[];
  causeway: CausewaySpan | null;
  portalPose: { pos: [number, number, number]; rotY: number } | null;
  boatSpawn: { pos: [number, number, number]; rotY: number } | null;
  spawnPoint: [number, number, number];
  zones: ZonePlacement[];
  c12Pieces: PlacedPiece[];
  c12Batches: InstanceBatch[];
  rciNetwork: PlannedRciNetwork;
  trees: ClutterInstance[];
  boulders: ClutterInstance[];
  sampleSeabedOrGround: (x: number, z: number) => number;
  evaluateMacroHorizonHeight: (x: number, z: number) => number;
}

interface IslandEvalOut {
  h: number;
  desert: number;
  oasis: number;
  lake: number;
  snow: number;
}

const _islandOut: IslandEvalOut = { h: 0, desert: 0, oasis: 0, lake: 0, snow: 0 };

/**
 * Trig-free, bank-cached geological evaluator for the 4,500m Island:
 * - Zero `childSeed` string hashing per vertex
 * - Zero `atan2` / `cos` / `sin` per vertex (uses unit-vector Chebyshev polynomials!)
 * - Spatial early-outs on offshore ocean, foothills, mountain massif, desert erg, lake, and oasis.
 */
function evaluateIslandGeologyFast(
  bank: SeedBank,
  x: number,
  z: number,
  out: IslandEvalOut,
): IslandEvalOut {
  const { sCont, sRidge, sDetail } = bank;

  const r2 = x * x + z * z;
  const r = Math.sqrt(r2);
  const invR = r > 1e-6 ? 1 / r : 0;
  const ux = r > 1e-6 ? x * invR : 1;
  const uz = r > 1e-6 ? z * invR : 0;

  // Fast offshore abyss early-out (max possible coastR is 2235 + 255 + 145 = 2635m)
  if (r > 3350) {
    const seaBedRipples = fbmC2(sDetail, x * 0.004, z * 0.004, 2) * 1.4;
    out.h = -44.85 + seaBedRipples;
    out.desert = 0;
    out.oasis = 0;
    out.lake = 0;
    out.snow = 0;
    return out;
  }

  const coastMacro = fbmC2(sCont, x * 0.00062 + 2.4, z * 0.00062 - 1.9, 4, 0.52) * 255.0;
  const coastBays = fbmC2(sCont + 97, ux * 2.1, uz * 2.1, 3, 0.5) * 145.0;

  // Exact dot product `cos(theta - 1.42) = ux * COVE_DIR_X + uz * COVE_DIR_Z`
  const coveCos = ux * COVE_DIR_X + uz * COVE_DIR_Z;
  let seCoveIndent = 0;
  if (coveCos > 0.82) {
    // 2 * (1 - cos(dTheta)) = dTheta^2 * (1 - dTheta^2/12 + ...), accurate to <0.2% inside the cove!
    const angleDiff2 = 2.0 * (1.0 - coveCos);
    seCoveIndent = Math.exp(-angleDiff2 / 0.045) * 290.0;
  }

  const coastR = 2235.0 + coastMacro + coastBays - seCoveIndent;
  const distInland = coastR - r;

  if (distInland <= 0) {
    const offDist = -distInland;
    const lagoonShelf = smoothstep(0, 180, offDist) * 8.5;
    const abyssDrop = smoothstep(110, 680, offDist) * 36.0;
    const seaBedRipples = fbmC2(sDetail, x * 0.004, z * 0.004, 3) * 1.4;
    out.h = -0.35 - lagoonShelf - abyssDrop + seaBedRipples;
    out.desert = 0;
    out.oasis = 0;
    out.lake = 0;
    out.snow = 0;
    return out;
  }

  const beachEase = smoothstep(0, 145, distInland);
  const inlandEase = smoothstep(95, 720, distInland);
  const valleyCarve = fbmC2(sDetail + 59, x * 0.0016, z * 0.0016, 2, 0.48);

  let inlandRelief = 0;
  if (inlandEase > 0) {
    const rollingHills = fbmC2(sCont + 307, x * 0.0008, z * 0.0008, 3, 0.48) * 14.5;
    const foothillRidges = erodedAlpineMassif(sRidge + 503, x - 210, z + 140, 540, 3);
    inlandRelief = inlandEase * (18.5 + rollingHills + fastPow135(foothillRidges) * 56.0);
  }

  let h =
    0.4 +
    distInland * 0.014 * (1.0 - inlandEase * 0.55) +
    beachEase * 11.2 +
    inlandRelief +
    beachEase * valleyCarve * 4.2;

  // 1 & 2. Spline-Guided Tectonic Alpine Cordillera (Branched 3D Arêtes + Asymmetric Cliffs + Glacial Cirques)
  if (distInland > 32) {
    const massif = getIslandTectonicMassif(bank.seedInt);
    if (x >= massif.minX && x <= massif.maxX && z >= massif.minZ && z <= massif.maxZ) {
      const mtnCoast = smoothstep(32, 340, distInland);
      const eroded = erodedAlpineMassif(sRidge, x + 420, z - 280, 520, 5);
      const strataDetail = fbmC2(sDetail + 313, x * 0.0055, z * 0.0055, 2);
      const areteRelief = evaluateTectonicMassifRelief(massif, x, z, eroded, strataDetail);
      if (areteRelief > 0) {
        h += areteRelief * mtnCoast;
      }
    }
  }

  // 4. Flat, Wide, High-Speed Driveable Rust-Style Arid Alkali Playa & Sweeping Sand Sheet
  let desertMask = 0;
  const dxDes0 = (x - 980.0) * (1 / 1480.0);
  const dzDes0 = (z - 640.0) * (1 / 1340.0);
  const rawDesertR2 = dxDes0 * dxDes0 + dzDes0 * dzDes0;
  if (rawDesertR2 < 2.45 && h < 285.0) {
    const desertWarp1 = fbmC2(sCont + 419, x * 0.00095, z * 0.00095, 3) * 0.30;
    const desertWarp2 = fbmC2(sDetail + 461, x * 0.0024, z * 0.0024, 2) * 0.10;
    const dDesert = Math.sqrt(rawDesertR2) + desertWarp1 + desertWarp2;
    const desertHeightBlend =
      (1.0 - smoothstep(0.56, 1.08, dDesert)) *
      smoothstep(0, 90, distInland) *
      (1.0 - smoothstep(145.0, 275.0, h));

    desertMask =
      (1.0 - smoothstep(0.76, 0.94, dDesert)) *
      smoothstep(8, 55, distInland) *
      (1.0 - smoothstep(155.0, 215.0, h));

    if (desertHeightBlend > 0.001) {
      // Silky-smooth open desert plain (+24.2m .. +27.6m, < 1.8% slope) — zero punishing waffle ridges!
      const broadSwell = fbmC2(sCont + 787, x * 0.0015, z * 0.0015, 2, 0.45) * 1.55;
      const windSheet =
        fbmC2(
          sDetail + 811,
          (x * 0.82 + z * 0.57) * 0.0031,
          (-x * 0.57 + z * 0.82) * 0.0021,
          2,
          0.4,
        ) * 0.48;
      const coastPlainTaper = smoothstep(6, 155, distInland);
      const playaTarget = 3.0 + coastPlainTaper * (22.8 + broadSwell + windSheet);
      h = h + (playaTarget - h) * (desertHeightBlend * 0.95);
    }
  }

  // 5. Recessed Artesian Oasis (`(+920, +540)`, Water Level +16.5m, smooth drive-in banks & watertight +25.4m rim)
  let oasisMask = 0;
  const dxO = (x - 920.0) * (1 / 170.0);
  const dzO = (z - 540.0) * (1 / 150.0);
  const rawROasis2 = dxO * dxO + dzO * dzO;
  if (rawROasis2 < 2.25 * 2.25) {
    const rawROasis = Math.sqrt(rawROasis2);
    const invRO = rawROasis > 1e-6 ? 1 / rawROasis : 0;
    const cx = rawROasis > 1e-6 ? dxO * invRO : 1;
    const sz = rawROasis > 1e-6 ? dzO * invRO : 0;
    const cos2 = cx * cx - sz * sz;
    const sin2 = 2 * cx * sz;
    const cos3 = cx * (cx * cx - 3 * sz * sz);
    const sin3 = sz * (3 * cx * cx - sz * sz);
    const oasisLobe =
      0.06 * (cos2 * COS_05 - sin2 * SIN_05) + 0.035 * (sin3 * COS_08 - cos3 * SIN_08);
    const oasisWarp = fbmC2(sDetail + 911, x * 0.0046, z * 0.0046, 2) * 0.08 + oasisLobe;
    const rOasis = rawROasis + oasisWarp;

    if (rOasis < 1.95) {
      // Gentle natural +25.4m .. +26.4m rim flush with the surrounding +25.8m desert plain (zero volcano lip!)
      const rimTarget = Math.max(h, 25.4 + fbmC2(sDetail + 947, x * 0.005, z * 0.005, 2) * 0.85);
      const rimSupport = smoothstep(1.95, 1.18, rOasis);
      h = h + (rimTarget - h) * rimSupport;

      if (rOasis < 1.06) {
        const shoreBlend = smoothstep(1.06, 0.80, rOasis);
        const bowlNorm = Math.min(1, rOasis / 0.88);
        const springBed =
          15.8 -
          8.8 * Math.pow(Math.max(0, 1.0 - bowlNorm * bowlNorm), 0.76) +
          fbmC2(sDetail + 977, x * 0.014, z * 0.014, 2) * 0.35;
        h = h + (springBed - h) * shoreBlend;
      }

      oasisMask = (1.0 - smoothstep(0.96, 1.14, rOasis)) * smoothstep(0.52, 0.76, rOasis + 0.22);
    }
  }

  // 3. Perched Highland Glacial Cirque Lake (`(-880, +360)`, Water Level +76.0m)
  let lakeMask = 0;
  const dxL = (x + 880.0) * (1 / 470.0);
  const dzL = (z - 360.0) * (1 / 390.0);
  const rawRLake2 = dxL * dxL + dzL * dzL;
  if (rawRLake2 < 2.25 * 2.25) {
    const rawRLake = Math.sqrt(rawRLake2);
    const invRL = rawRLake > 1e-6 ? 1 / rawRLake : 0;
    const cx = rawRLake > 1e-6 ? dxL * invRL : 1;
    const sz = rawRLake > 1e-6 ? dzL * invRL : 0;
    const cos2 = cx * cx - sz * sz;
    const sin2 = 2 * cx * sz;
    const cos3 = cx * (cx * cx - 3 * sz * sz);
    const sin3 = sz * (3 * cx * cx - sz * sz);
    // cos(2t - 0.7) = cos2*COS_07 + sin2*SIN_07; sin(3t + 1.2) = sin3*COS_12 + cos3*SIN_12
    const bayMod =
      (1.0 - smoothstep(0.85, 1.22, rawRLake)) *
      (0.09 * (cos2 * COS_07 + sin2 * SIN_07) + 0.06 * (sin3 * COS_12 + cos3 * SIN_12));
    const lakeWarp = fbmC2(sCont + 613, x * 0.0022, z * 0.0022, 3) * 0.12 + bayMod;
    const rLake = rawRLake + lakeWarp;

    if (rLake < 1.95) {
      const moraineBench = 89.5 + fbmC2(sDetail + 641, x * 0.0042, z * 0.0042, 3) * 4.2;

      if (h > moraineBench) {
        const valleyGrade = smoothstep(1.95, 1.18, rLake);
        const headwallTarget = moraineBench + (h - moraineBench) * 0.14;
        h = h + (headwallTarget - h) * valleyGrade;
      } else {
        const rimRaise = smoothstep(1.72, 1.26, rLake);
        h = h + (moraineBench - h) * rimRaise;
      }

      if (rLake < 1.16) {
        const shoreBlend = smoothstep(1.16, 0.90, rLake);
        const tarnNorm = Math.min(1, rLake / 0.95);
        const tarnFloor =
          74.2 -
          29.0 * Math.pow(Math.max(0, 1.0 - tarnNorm * tarnNorm), 0.80) +
          fbmC2(sDetail + 677, x * 0.0085, z * 0.0085, 3) * 1.45;
        h = h + (tarnFloor - h) * shoreBlend;
      }

      lakeMask = 1.0 - smoothstep(0.90, 1.28, rLake);
    }
  }

  // 3b. Monotonic Downhill Alpine River Gorge draining the +76.0m Cirque Lake into the Sea
  const riverHit = getIslandAlpineRiver(bank.seedInt, LAKE_WATER_LEVEL).evaluateCarve(x, z, h);
  if (riverHit.inInfluence) {
    h = riverHit.bedY;
    lakeMask = Math.max(lakeMask, riverHit.channelMask * 0.85);
    desertMask *= 1.0 - riverHit.bankBlend * 0.85;
  }

  let snowMask = 0;
  if (h > 195.0 && desertMask < 0.999) {
    const northCoolBias = smoothstep(-250, -950, z) * 48.0;
    const snowNoise = fbmC2(sDetail + 1201, x * 0.0035, z * 0.0035, 3) * 28.0;
    const effectiveAlt = h + northCoolBias + snowNoise;
    snowMask = smoothstep(275.0, 395.0, effectiveAlt) * (1.0 - desertMask);
  }

  out.h = h;
  out.desert = desertMask * (1.0 - oasisMask * 0.85);
  out.oasis = oasisMask;
  out.lake = lakeMask;
  out.snow = snowMask;
  return out;
}

/**
 * Fast macro-scale Mojave / Great Basin / Colorado Plateau horizon evaluator (`±240 km`)
 * surrounding Forever Road (`highway`) so `NOFOG` views from ground level up to `90 km` orbital zoom
 * reveal endless desert basins, sandstone mesas, and snow-crested cordillera chains with zero border cutoffs.
 */
function evaluateForeverMacroHorizonFast(bank: SeedBank, x: number, z: number): number {
  const { sCont, sRidge, sDetail } = bank;
  const basin =
    11.0 +
    fbmC2(sCont, x * 0.00075, z * 0.00075, 2, 0.45) * 2.5 +
    fbmC2(sCont + 71, x * 0.002, z * 0.002, 2, 0.4) * 0.42;

  const absX = Math.abs(x);
  if (absX <= 420) return basin;

  const mesaRise = smoothstep(420, 980, absX);
  const rangeRise = smoothstep(1600, 7400, absX);
  const farContinent = smoothstep(1600, 16500, absX);

  const eroded = erodedAlpineMassif(sRidge, x + 180, z - 90, 620, 4);
  const rawBench = eroded * 4.2;
  const benchIdx = Math.floor(rawBench);
  const benchFrac = rawBench - benchIdx;
  const terraced = (benchIdx + smoothstep(0.18, 0.78, benchFrac)) / 4.2;

  // Basin-and-Range province modulation across ±240 km so distant terrain alternates broad desert valleys and mountain chains
  const province = 0.5 + 0.5 * fbmC2(sCont + 313, x * 0.000065, z * 0.000065, 3, 0.48);
  const rangeBelt = smoothstep(0.32, 0.78, province);
  const macroBasinSwell =
    farContinent * (fbmC2(sCont + 977, x * 0.000024, z * 0.000024, 2, 0.5) * 38.0 + 24.0);

  const cordillera = erodedAlpineMassif(sRidge + 733, x * 0.45 - 600, z * 0.45 + 340, 1450, 4);
  const ultraRange =
    farContinent > 0
      ? erodedAlpineMassif(sRidge + 1907, x * 0.14 + 2400, z * 0.14 - 1800, 2600, 3)
      : 0;
  const nearPeaks = fastPow135(cordillera) * 680.0;
  const continentalPeaks =
    (nearPeaks * (0.35 + 0.85 * rangeBelt) + fastPow135(ultraRange) * 740.0 * rangeBelt);
  const blendedPeaks = nearPeaks + (continentalPeaks - nearPeaks) * farContinent;
  const talus = fbmC2(sDetail, x * 0.0025, z * 0.0025, 2) * 8.5;

  return (
    basin +
    macroBasinSwell +
    mesaRise * (terraced * (138.0 - 46.0 * farContinent * (1.0 - rangeBelt)) + talus) +
    rangeRise * blendedPeaks
  );
}

/**
 * Evaluates flat, high-speed driveable Mojave / Alkali desert basin floor elevation at `(x, z)`.
 */
function evaluateDesertBasinFloorFast(bank: SeedBank, x: number, z: number): number {
  const { sCont } = bank;
  return (
    11.0 +
    fbmC2(sCont, x * 0.00075, z * 0.00075, 2, 0.45) * 2.5 +
    fbmC2(sCont + 71, x * 0.0020, z * 0.0020, 2, 0.4) * 0.42
  );
}

/** Deterministic endless highway trunk X(z) & terrain-conformed Y(z) for Forever Road (`highway`). */
export function evaluateInfiniteHighwayX(seedInt: number, z: number): number {
  const bank = getSeedBank(seedInt);
  const evalBasin = (bx: number, bz: number) => evaluateDesertBasinFloorFast(bank, bx, bz);
  const k = Math.floor(z / FOREVER_SECTOR_LEN);
  const g0 = evaluateForeverSectorGate(seedInt, k, evalBasin);
  const g1 = evaluateForeverSectorGate(seedInt, k + 1, evalBasin);
  const u = (z - k * FOREVER_SECTOR_LEN) / FOREVER_SECTOR_LEN;
  return g0.x + (g1.x - g0.x) * (u * u * (3 - 2 * u));
}

export function evaluateInfiniteHighwayY(seedInt: number, z: number): number {
  const bank = getSeedBank(seedInt);
  const zM = z - 36;
  const zP = z + 36;
  const yM = evaluateDesertBasinFloorFast(bank, evaluateInfiniteHighwayX(seedInt, zM), zM);
  const y0 = evaluateDesertBasinFloorFast(bank, evaluateInfiniteHighwayX(seedInt, z), z);
  const yP = evaluateDesertBasinFloorFast(bank, evaluateInfiniteHighwayX(seedInt, zP), zP);
  return 0.25 * yM + 0.5 * y0 + 0.25 * yP + 0.42;
}

function evaluateWildLandFast(bank: SeedBank, mode: MapTopology, x: number, z: number): number {
  if (mode === "island") {
    return evaluateIslandGeologyFast(bank, x, z, _islandOut).h;
  }

  const { seedInt, sCont, sRidge, sDetail } = bank;

  if (mode === "highway") {
    const basin = evaluateDesertBasinFloorFast(bank, x, z);
    const corr = evaluateForeverCorridor(seedInt, x, z, (bx, bz) =>
      evaluateDesertBasinFloorFast(bank, bx, bz),
    );

    let h = basin + corr.eastBenchBoost;
    if (corr.medianButteH > 0) {
      const crag = 0.72 + 0.45 * erodedAlpineMassif(sRidge, x + 60, z - 40, 140, 3);
      h += corr.medianButteH * crag;
    }

    const distOutside =
      x < corr.minX ? corr.minX - x : x > corr.maxX ? x - corr.maxX : 0;

    if (distOutside <= 92) return h;

    const mesaRise = smoothstep(92, 290, distOutside);
    const eroded = erodedAlpineMassif(sRidge, x + 180, z - 90, 380, 4);
    const rawBench = eroded * 4.2;
    const benchIdx = Math.floor(rawBench);
    const benchFrac = rawBench - benchIdx;
    const terraced = (benchIdx + smoothstep(0.18, 0.78, benchFrac)) / 4.2;
    const talus = fbmC2(sDetail, x * 0.0085, z * 0.0085, 3) * 3.8;
    return h + mesaRise * (terraced * 128.0 + talus);
  }

  if (mode === "racetrack") {
    const r = Math.hypot(x, z);
    const invR = r > 1e-6 ? 1 / r : 0;
    const ux = r > 1e-6 ? x * invR : 1;
    const uz = r > 1e-6 ? z * invR : 0;
    const coastWarp = fbmC2(sCont, ux * 1.4, uz * 1.4, 3) * 38;
    const coastR = 408 + coastWarp;
    if (r > coastR) {
      const offDist = r - coastR;
      const shoalDrop = smoothstep(0, 48, offDist) * 4.2;
      const deepDrop = smoothstep(32, 165, offDist) * 20.0;
      return -0.28 - shoalDrop - deepDrop;
    }
    const valley = 9.2 + fbmC2(sCont, x * 0.0026, z * 0.0026, 4) * 5.0;
    const rim = smoothstep(285, 368, r);
    const coastFade = smoothstep(0, 56, coastR - r);
    const alpine = rim > 0 ? fastPow135(erodedAlpineMassif(sRidge, x, z, 280, 4)) * 68.0 : 0;
    return (valley + rim * alpine) * coastFade + 0.35 * (1 - coastFade);
  }

  // `c12`: SimCity Cyclotomic Coastal Island centered at (-160, -160)
  const dx = x + 160;
  const dz = z + 160;
  const r = Math.hypot(dx, dz);
  const invR = r > 1e-6 ? 1 / r : 0;
  const ux = r > 1e-6 ? dx * invR : 1;
  const uz = r > 1e-6 ? dz * invR : 0;
  const coastWarp = fbmC2(sCont, ux * 1.2, uz * 1.2, 3) * 30;
  const coastR = 268 + coastWarp;
  if (r > coastR) {
    const offDist = r - coastR;
    const shoalDrop = smoothstep(0, 38, offDist) * 3.8;
    const deepDrop = smoothstep(24, 135, offDist) * 19.0;
    return -0.28 - shoalDrop - deepDrop;
  }
  const coastEase = smoothstep(0, 46, coastR - r);
  const backdrop =
    dz < -85
      ? Math.pow(smoothstep(-85, -235, dz), 1.25) *
        fastPow135(erodedAlpineMassif(sRidge, x, z, 240, 4)) *
        58
      : 0;
  return (
    0.35 +
    coastEase *
      (5.8 +
        fbm2(sCont, x, z, { wavelength: 420, octaves: 2, gain: 0.45, lacunarity: 2 }) * 1.8 +
        backdrop)
  );
}

/**
 * Evaluates geological height at `(x, z)` in SI metres (`WATER_LEVEL = 0`).
 */
export function evaluateWildLand(seedInt: number, mode: MapTopology, x: number, z: number): number {
  return evaluateWildLandFast(getSeedBank(seedInt), mode, x, z);
}

/** Pluggable `RoadLike` adapter over the endless Forever Road trunk curve over `[zMin, zMax]`. */
export function createHighwayWindowRoad(
  seedInt: number,
  zMin: number,
  zMax: number,
  step = 3.5,
): Road {
  const pts: V3[] = [];
  const zStart = Math.floor(zMin / 32) * 32;
  const zEnd = Math.ceil(zMax / 32) * 32;
  for (let z = zStart; z <= zEnd; z += 32) {
    pts.push([evaluateInfiniteHighwayX(seedInt, z), evaluateInfiniteHighwayY(seedInt, z), z]);
  }
  return roadFromPoints(pts, C12_ROAD_HALF_WIDTH, step);
}

/** Builds a smooth C2 periodic closed `RoadLike` loop (and `@khr3/roads` `Road`-compatible shape). */
export function closedRoadFromPoints(points: readonly V3[], halfWidth: number, step = 3.0): Road {
  const periodic = createPeriodicSplineRoad(points, halfWidth);
  const densePts: V3[] = [];
  const n = Math.max(8, Math.ceil(periodic.length / Math.max(2.0, step * 2)));
  for (let i = 0; i <= n; i++) {
    const s = i === n ? 0 : (i / n) * periodic.length;
    const p = periodic.at(s).pos;
    densePts.push([p[0], p[1], p[2]]);
  }
  return roadFromPoints(densePts, halfWidth, step);
}

export function generateDefaultRoadNodes(seedInt: number, mode: MapTopology): RoadNode2D[] {
  const rng = mulberry32(childSeed(seedInt, `nodes-${mode}`));

  if (mode === "island") {
    return generateIslandRingNodes2D(seedInt);
  }

  if (mode === "racetrack") {
    const count = 12;
    const nodes: RoadNode2D[] = [];
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2;
      const sectorWave = i % 3 === 0 ? 1.16 : i % 3 === 1 ? 0.74 : 0.96;
      const rad = (242 + (rng() - 0.5) * 40) * sectorWave;
      nodes.push({ x: Math.cos(a) * rad, z: Math.sin(a) * rad * 0.86 });
    }
    return nodes;
  }

  if (mode === "c12") {
    return [
      { x: -160, z: -285 },
      { x: -160, z: -180 },
      { x: -160, z: -75 },
      { x: -160, z: 36 },
    ];
  }

  return [];
}

interface IndexedRoadEntry {
  samples: RoadSamplePoint[];
  segAx: Float64Array;
  segAz: Float64Array;
  segInvLen2: Float64Array;
  segDy: Float64Array;
  halfWidth: number;
  closed: boolean;
}

interface NearestRoadHit {
  /** Signed distance from flat carriageway + verge edge (`<= 0` means on flat roadbed/junction!). */
  sdf: number;
  /** Smoothed roadbed elevation `y` (using polynomial `smin` across Y-splits!). */
  y: number;
  /** Closest single-branch centerline distance (for C12 building clearance checks). */
  rawDist: number;
  halfWidth: number;
}

const _sminScratch: SmoothMinOut = { d: 0, t: 0 };
const _roadHitScratch: NearestRoadHit = {
  sdf: Infinity,
  y: 0,
  rawDist: Infinity,
  halfWidth: C12_ROAD_HALF_WIDTH,
};

/**
 * Zero-Allocation Integer-Hashed Multi-Road Spatial Index with Polynomial `smin` Split Blending!
 * - Uses `FlatSpatialGrid` (zero string allocations, zero Map lookups across 600k+ vertices!)
 * - Projects `(x, z)` continuously onto adjacent spline segments
 * - Blends Y-split forks & junctions via Inigo Quilez `sminPoly(..., k = 5.2m)` so diverging
 *   carriageways and gore wedges grade into a single C1-smooth junction pad with zero steps!
 */
function buildMultiRoadSpatialIndex(
  roads: ReadonlyArray<{ road: RoadLike; closed: boolean }>,
  verge: number,
  step = 3.5,
) {
  const cell = 96;
  const entries: IndexedRoadEntry[] = [];
  let totalSamples = 0;

  const rawSamplesPerRoad: RoadSamplePoint[][] = [];
  for (let rIdx = 0; rIdx < roads.length; rIdx++) {
    const { road, closed } = roads[rIdx];
    const samples: RoadSamplePoint[] = [];
    for (let s = 0; s <= road.length + 1e-6; s += step) {
      const smp = road.at(Math.min(s, road.length));
      samples.push({
        x: smp.pos[0],
        y: smp.pos[1],
        z: smp.pos[2],
        tx: smp.tangent[0],
        tz: smp.tangent[2],
      });
      if (s >= road.length) break;
    }
    rawSamplesPerRoad.push(samples);
    totalSamples += samples.length;
  }

  const grid = new FlatSpatialGrid(cell, Math.max(64, (totalSamples >> 2) + 32), totalSamples + 16);
  // Pack `(rIdx, sIdx)` into single 32-bit integer: `(rIdx << 20) | sIdx`
  for (let rIdx = 0; rIdx < roads.length; rIdx++) {
    const samples = rawSamplesPerRoad[rIdx];
    const { road, closed } = roads[rIdx];
    const n = samples.length;
    const segAx = new Float64Array(n);
    const segAz = new Float64Array(n);
    const segInvLen2 = new Float64Array(n);
    const segDy = new Float64Array(n);

    for (let i = 0; i < n; i++) {
      const p = samples[i];
      grid.insertPoint(p.x, p.z, (rIdx << 20) | i);

      let nextIdx = i + 1;
      if (nextIdx >= n) {
        nextIdx = closed && n > 2 ? 0 : i;
      }
      const b = samples[nextIdx];
      const ax = b.x - p.x;
      const az = b.z - p.z;
      const len2 = ax * ax + az * az;
      segAx[i] = ax;
      segAz[i] = az;
      segInvLen2[i] = len2 > 1e-6 ? 1 / len2 : 0;
      segDy[i] = b.y - p.y;
    }

    entries.push({
      samples,
      segAx,
      segAz,
      segInvLen2,
      segDy,
      halfWidth: road.halfWidth,
      closed,
    });
  }

  const roadCount = entries.length;
  const bestPerRoad = new Int32Array(roadCount);
  const bestD2PerRoad = new Float64Array(roadCount);
  const touchedRoads = new Int32Array(roadCount);

  const nearest = (x: number, z: number, out: NearestRoadHit = _roadHitScratch): NearestRoadHit | null => {
    if (roadCount === 0) return null;

    const cx = Math.floor(x * grid.invCell);
    const cz = Math.floor(z * grid.invCell);
    let touchedCount = 0;

    for (let dx = -1; dx <= 1; dx++) {
      const gx = cx + dx;
      for (let dz = -1; dz <= 1; dz++) {
        let ptr = grid.getHead(gx, cz + dz);
        while (ptr !== -1) {
          const packed = grid.getItem(ptr);
          const rIdx = packed >>> 20;
          const sIdx = packed & 0xfffff;
          const p = entries[rIdx].samples[sIdx];
          const ddx = p.x - x;
          const ddz = p.z - z;
          const d2 = ddx * ddx + ddz * ddz;

          if (bestPerRoad[rIdx] === 0) {
            // Note: store `sIdx + 1` in `bestPerRoad` so `0` means untouched without `.fill(-1)` across all roads!
            touchedRoads[touchedCount++] = rIdx;
            bestPerRoad[rIdx] = sIdx + 1;
            bestD2PerRoad[rIdx] = d2;
          } else if (d2 < bestD2PerRoad[rIdx]) {
            bestD2PerRoad[rIdx] = d2;
            bestPerRoad[rIdx] = sIdx + 1;
          }
          ptr = grid.getNext(ptr);
        }
      }
    }

    if (touchedCount === 0) return null;

    let combinedSdf = Infinity;
    let combinedY = 0;
    let minRawDist = Infinity;
    let minHw = C12_ROAD_HALF_WIDTH;

    for (let tIdx = 0; tIdx < touchedCount; tIdx++) {
      const rIdx = touchedRoads[tIdx];
      const best = bestPerRoad[rIdx] - 1;
      bestPerRoad[rIdx] = 0; // Reset only touched slot!

      const entry = entries[rIdx];
      const smps = entry.samples;
      const n = smps.length;

      let rDist2 = bestD2PerRoad[rIdx];
      let rY = smps[best].y;

      for (let k = -1; k <= 0; k++) {
        let j0 = best + k;
        if (entry.closed && n > 2) {
          j0 = ((j0 % n) + n) % n;
        } else if (j0 < 0 || j0 >= n - 1) {
          continue;
        }
        const invLen2 = entry.segInvLen2[j0];
        if (invLen2 === 0) continue;

        const a = smps[j0];
        const ax = entry.segAx[j0];
        const az = entry.segAz[j0];
        let u = ((x - a.x) * ax + (z - a.z) * az) * invLen2;
        if (u < 0) u = 0;
        else if (u > 1) u = 1;

        const dpx = x - (a.x + ax * u);
        const dpz = z - (a.z + az * u);
        const d2 = dpx * dpx + dpz * dpz;
        if (d2 < rDist2) {
          rDist2 = d2;
          rY = a.y + entry.segDy[j0] * u;
        }
      }

      const rDist = Math.sqrt(rDist2);
      const rSdf = rDist - (entry.halfWidth + verge);

      if (rDist < minRawDist) {
        minRawDist = rDist;
        minHw = entry.halfWidth;
      }

      if (combinedSdf === Infinity) {
        combinedSdf = rSdf;
        combinedY = rY;
      } else {
        // Smoothly fillet converging/diverging roadbeds at splits (`k = 5.2m`)
        sminPoly(combinedSdf, rSdf, 5.2, _sminScratch);
        combinedSdf = _sminScratch.d;
        combinedY = combinedY + (rY - combinedY) * _sminScratch.t;
      }
    }

    out.sdf = combinedSdf;
    out.y = combinedY;
    out.rawDist = minRawDist;
    out.halfWidth = minHw;
    return out;
  };

  return { entries, nearest };
}

interface LotPadOBB {
  cx: number;
  cz: number;
  ux: number;
  uz: number;
  vx: number;
  vz: number;
  hw: number;
  hd: number;
  groundY: number;
  reach: number;
  reach2: number;
}

/**
 * Zero-Allocation `FlatSpatialGrid` OBB Index for automatic level lot-pad grading
 * under every `@khr3/c12` `Building` and `Street` tile.
 */
function buildLotPadSpatialIndex(pads: readonly LotPadOBB[]) {
  if (pads.length === 0) {
    return (_x: number, _z: number, wildH: number, _maxSlopeTan: number): number => wildH;
  }

  const cell = 48;
  const grid = new FlatSpatialGrid(cell, Math.max(32, pads.length * 2), pads.length * 6);
  for (let i = 0; i < pads.length; i++) {
    const p = pads[i];
    grid.insertAABB(p.cx - p.reach, p.cz - p.reach, p.cx + p.reach, p.cz + p.reach, i);
  }

  return (x: number, z: number, wildH: number, maxSlopeTan: number): number => {
    let ptr = grid.getHead(Math.floor(x * grid.invCell), Math.floor(z * grid.invCell));
    if (ptr === -1) return wildH;

    let bestWeight = 0;
    let weightedTarget = wildH;

    while (ptr !== -1) {
      const p = pads[grid.getItem(ptr)];
      ptr = grid.getNext(ptr);

      const dx = x - p.cx;
      const dz = z - p.cz;
      if (dx * dx + dz * dz > p.reach2) continue;

      const ox = Math.max(0, Math.abs(dx * p.ux + dz * p.uz) - p.hw);
      const oz = Math.max(0, Math.abs(dx * p.vx + dz * p.vz) - p.hd);
      const distOut = Math.sqrt(ox * ox + oz * oz);

      if (distOut <= 0) {
        return p.groundY;
      }

      const shoulder = Math.max(6.5, (SHOULDER_K * Math.abs(wildH - p.groundY)) / maxSlopeTan);
      if (distOut < shoulder) {
        const w = 1 - smoothstep(0, 1, distOut / shoulder);
        if (w > bestWeight) {
          bestWeight = w;
          weightedTarget = p.groundY;
        }
      }
    }

    return bestWeight > 0 ? wildH + (weightedTarget - wildH) * bestWeight : wildH;
  };
}

function appendBuildingPad(pads: LotPadOBB[], b: Building) {
  const f = poseToFloat(b.pose);
  const c = Math.cos(f.yaw);
  const s = Math.sin(f.yaw);
  const hw = b.width * SIDE_METRES * 0.5 + 1.1;
  const hd = b.depth * SIDE_METRES * 0.5 + 1.1;
  const reach = Math.hypot(hw, hd) + 22;
  pads.push({
    cx: f.position[0],
    cz: f.position[2],
    ux: c,
    uz: -s,
    vx: s,
    vz: c,
    hw,
    hd,
    groundY: f.position[1],
    reach,
    reach2: reach * reach,
  });
}

function appendStreetPad(pads: LotPadOBB[], st: PlacedPiece) {
  const f = poseToFloat(st.pose);
  const c = Math.cos(f.yaw);
  const s = Math.sin(f.yaw);
  const hw = SIDE_METRES * 0.5 + 0.65;
  const hd = SIDE_METRES * 0.5 + 0.65;
  const reach = Math.hypot(hw, hd) + 16;
  pads.push({
    cx: f.position[0],
    cz: f.position[2],
    ux: c,
    uz: -s,
    vx: s,
    vz: c,
    hw,
    hd,
    groundY: f.position[1],
    reach,
    reach2: reach * reach,
  });
}

/**
 * Appends a planned C12 settlement while filtering out any building or street slab
 * that collides with a sibling road branch at a Y-split junction!
 * Guarantees 0 road obstructions and < 0.05m foundation pad accuracy everywhere.
 */
function appendFilteredSettlement(
  settlement: ReturnType<typeof planSettlement>,
  roadNearest: ((x: number, z: number) => NearestRoadHit | null) | null,
  lotPads: LotPadOBB[],
  outPieces: PlacedPiece[] | null,
  visBounds?: { minX: number; maxX: number; minZ: number; maxZ: number },
) {
  for (const b of settlement.buildings) {
    const f = poseToFloat(b.pose);
    const bx = f.position[0];
    const bz = f.position[2];
    const halfDiag = Math.hypot(b.width, b.depth) * SIDE_METRES * 0.5;
    if (roadNearest) {
      const hit = roadNearest(bx, bz);
      if (hit && hit.rawDist < hit.halfWidth + halfDiag + 1.2) {
        continue;
      }
    }
    appendBuildingPad(lotPads, b);
    const insideVis =
      !visBounds ||
      (bx - halfDiag >= visBounds.minX &&
        bx + halfDiag <= visBounds.maxX &&
        bz - halfDiag >= visBounds.minZ &&
        bz + halfDiag <= visBounds.maxZ);
    if (outPieces && insideVis) outPieces.push(...b.pieces);
  }

  for (const st of settlement.streets) {
    const f = poseToFloat(st.pose);
    const sx = f.position[0];
    const sz = f.position[2];
    if (roadNearest) {
      const hit = roadNearest(sx, sz);
      if (hit && hit.rawDist < hit.halfWidth + SIDE_METRES * 0.5 + 0.4) {
        continue;
      }
    }
    appendStreetPad(lotPads, st);
    const insideVis =
      !visBounds ||
      (sx - SIDE_METRES >= visBounds.minX &&
        sx + SIDE_METRES <= visBounds.maxX &&
        sz - SIDE_METRES >= visBounds.minZ &&
        sz + SIDE_METRES <= visBounds.maxZ);
    if (outPieces && insideVis) outPieces.push(st);
  }
}

interface SurfaceSample {
  h: number;
  roadMask: number;
  desert: number;
  oasis: number;
  lake: number;
  snow: number;
}

const _surfScratch: SurfaceSample = {
  h: 0,
  roadMask: 0,
  desert: 0,
  oasis: 0,
  lake: 0,
  snow: 0,
};

/* ── Bounded LRU Chunk Memoization Cache (Incremental Sculpt + Streaming!) ── */
const MAX_CACHED_CHUNKS = 192;
const _chunkCache = new Map<string, TerrainChunkBuilt>();

function getCachedChunk(cacheKey: string): TerrainChunkBuilt | undefined {
  const hit = _chunkCache.get(cacheKey);
  if (hit) {
    // Refresh LRU order
    _chunkCache.delete(cacheKey);
    _chunkCache.set(cacheKey, hit);
  }
  return hit;
}

function setCachedChunk(cacheKey: string, chunk: TerrainChunkBuilt): void {
  if (_chunkCache.size >= MAX_CACHED_CHUNKS) {
    const oldestKey = _chunkCache.keys().next().value;
    if (oldestKey !== undefined) _chunkCache.delete(oldestKey);
  }
  _chunkCache.set(cacheKey, chunk);
}

/**
 * Computes a compact local op signature for chunk `(cx, cz)` considering ONLY:
 * - Global road edits (`t === "road"`)
 * - `sculpt` / `zone` ops whose bounding radius overlaps this chunk's padded AABB!
 * Thus sculpting on the 4,500m island only invalidates the 1-2 touched chunks instead of all 16!
 */
function buildChunkLocalOpsKey(
  ops: readonly MapOp[],
  minX: number,
  minZ: number,
  maxX: number,
  maxZ: number,
): string {
  if (ops.length === 0) return "clean";
  let parts = "";
  for (let i = 0; i < ops.length; i++) {
    const op = ops[i];
    if (op.t === "road") {
      parts += `|R${op.i}:${op.x},${op.z}`;
    } else if (op.t === "spline_spur") {
      parts += `|SP${op.id}:${op.points.length}`;
    } else if (op.t === "c12_tier") {
      const reach = 920;
      if (
        op.x + reach >= minX &&
        op.x - reach <= maxX &&
        op.z + reach >= minZ &&
        op.z - reach <= maxZ
      ) {
        parts += `|CT${op.id}:${op.tier},${op.x},${op.z},${op.yawStep}`;
      }
    } else if (op.t === "sculpt") {
      const reach = op.r + 4;
      if (
        op.x + reach >= minX &&
        op.x - reach <= maxX &&
        op.z + reach >= minZ &&
        op.z - reach <= maxZ
      ) {
        parts += `|S${op.x},${op.z},${op.r},${op.d}`;
      }
    } else if (op.t === "valheim_stroke") {
      const reach = op.r + 6;
      for (let k = 0; k < op.points.length; k++) {
        const pt = op.points[k]!;
        if (
          pt[0] + reach >= minX &&
          pt[0] - reach <= maxX &&
          pt[1] + reach >= minZ &&
          pt[1] - reach <= maxZ
        ) {
          parts += `|VS${op.id}`;
          break;
        }
      }
    } else if (op.t === "crater") {
      const reach = op.r * 1.3 + 6;
      if (
        op.x + reach >= minX &&
        op.x - reach <= maxX &&
        op.z + reach >= minZ &&
        op.z - reach <= maxZ
      ) {
        parts += `|CR${op.id}:${op.x},${op.z},${op.r},${op.depth}`;
      }
    } else if (op.t === "zone") {
      const reach = op.r + 36;
      if (
        op.x + reach >= minX &&
        op.x - reach <= maxX &&
        op.z + reach >= minZ &&
        op.z - reach <= maxZ
      ) {
        parts += `|Z${op.code},${op.x},${op.z},${op.rot},${op.yawStep ?? 0}`;
      }
    } else if (op.t === "rci_zone") {
      const reach = Math.hypot(op.widthCells, op.depthCells) * RCI_CELL_METRES * 0.5 + 48;
      if (
        op.cx + reach >= minX &&
        op.cx - reach <= maxX &&
        op.cz + reach >= minZ &&
        op.cz - reach <= maxZ
      ) {
        parts += `|RCI${op.id}:${op.cx},${op.cz},${op.yawStep},${op.widthCells},${op.depthCells}`;
      }
    } else if (op.t === "city_fn") {
      const reach = 220;
      if (
        op.cx + reach >= minX &&
        op.cx - reach <= maxX &&
        op.cz + reach >= minZ &&
        op.cz - reach <= maxZ
      ) {
        parts += `|CF${op.id}:${op.preset},${op.cx},${op.cz},${op.yawStep}`;
      }
    }
  }
  return parts || "clean";
}

export interface BuildKolmogorovOptions {
  /** Optional explicit subset of `[cx, cz]` chunk coordinates to build (used by Web Worker streaming). */
  onlyChunks?: ReadonlyArray<readonly [number, number]>;
}

/**
 * Deterministic Multi-Chunk Kolmogorov World Evaluator.
 * Unifies:
 * - Trig-free & seed-cached geological noise evaluation
 * - Island Ring Road + 3 Real Tangential Y-Split Spurs (`island`)
 * - Forever Road Macro-Sector Real Diamond & Spur Splits (`highway`)
 * - Zero-allocation `FlatSpatialGrid` + Inigo Quilez `sminPoly` SDF junction grading
 * - Chunk-level LRU memoization cache for sub-10ms sculpting & hitch-free chunk streaming!
 */
export function buildKolmogorovWorld(
  rawSeed: string,
  mode: MapTopology,
  ops: readonly MapOp[],
  activeChunkZ = 0,
  customRoad?: RoadLike,
  options?: BuildKolmogorovOptions,
): BuiltWorld {
  const seed = sanitizeSeed(rawSeed) || "K7M9P2QR";
  const seedInt = seedFrom(seed);
  const bank = getSeedBank(seedInt);

  const roadHalfWidth = mode === "racetrack" ? TRACK_HALF_WIDTH : C12_ROAD_HALF_WIDTH;
  const roadClosed = mode === "racetrack" || mode === "island";
  const roadNodes = generateDefaultRoadNodes(seedInt, mode);

  for (const op of ops) {
    if (op.t === "road" && op.i >= 0 && op.i < roadNodes.length) {
      roadNodes[op.i] = { x: op.x, z: op.z };
    }
  }

  // 1. Construct Road Network (Ring Road + Splits, Forever Road + Splits, Racetrack, or C12 Avenues)
  let primaryRoad: RoadLike | null = customRoad ?? null;
  let secondaryRoad: RoadLike | null = null;
  const roadBranches: RoadBranchBuilt[] = [];
  let roadGores: RoadSplitGoreSpec[] = [];
  let roadSigns: RoadSignInstance[] = [];

  if (customRoad) {
    roadBranches.push({
      id: "custom-primary",
      road: customRoad,
      samples: sampleRoadPoints(customRoad, 3.5, roadClosed),
      halfWidth: customRoad.halfWidth,
      closed: roadClosed,
      layerOrder: 0,
      startSplitTaperM: 0,
      endSplitTaperM: 0,
      innerSide: "none",
      allowSettlement: true,
    });
  } else if (mode === "island") {
    const ringNet = buildIslandRingNetwork(
      roadNodes,
      (x, z) => evaluateWildLandFast(bank, "island", x, z),
      C12_ROAD_HALF_WIDTH,
    );
    primaryRoad = ringNet.primaryBranch?.road ?? null;
    roadBranches.push(...ringNet.branches);
    roadGores = ringNet.gores;
    roadSigns = ringNet.signs;
  } else if (mode === "highway") {
    // Generous padded Z window across deterministic 960m macro-sectors -> 100% chunk-invariant heights!
    const zMin = (activeChunkZ - 2) * CHUNK_SIZE;
    const zMax = (activeChunkZ + 5) * CHUNK_SIZE;
    const foreverNet = buildForeverRoadNetwork(
      seedInt,
      zMin,
      zMax,
      (bx, bz) => evaluateDesertBasinFloorFast(bank, bx, bz),
      C12_ROAD_HALF_WIDTH,
    );
    primaryRoad = foreverNet.primaryBranch?.road ?? null;
    roadBranches.push(...foreverNet.branches);
    roadGores = foreverNet.gores;
    roadSigns = foreverNet.signs;
  } else if (roadNodes.length >= 2) {
    const pts3d: V3[] = roadNodes.map((pt) => {
      const rawY = evaluateWildLandFast(bank, mode, pt.x, pt.z);
      const clampedY = mode === "racetrack" ? Math.max(7.5, Math.min(22.0, rawY)) : 6.4;
      return [pt.x, clampedY, pt.z];
    });
    primaryRoad = roadClosed
      ? closedRoadFromPoints(pts3d, roadHalfWidth, 3.0)
      : roadFromPoints(pts3d, roadHalfWidth, 3.0);

    roadBranches.push({
      id: `${mode}-primary`,
      road: primaryRoad,
      samples: sampleRoadPoints(primaryRoad, 3.0, roadClosed),
      halfWidth: roadHalfWidth,
      closed: roadClosed,
      layerOrder: 0,
      startSplitTaperM: 0,
      endSplitTaperM: 0,
      innerSide: "none",
      allowSettlement: mode === "c12",
    });
  }

  if (mode === "c12") {
    secondaryRoad = roadFromPoints(
      [
        [-304, 6.4, -140],
        [-160, 6.4, -140],
        [-16, 6.4, -140],
      ],
      C12_ROAD_HALF_WIDTH,
      3.0,
    );
    roadBranches.push({
      id: "c12-secondary",
      road: secondaryRoad,
      samples: sampleRoadPoints(secondaryRoad, 3.0, false),
      halfWidth: C12_ROAD_HALF_WIDTH,
      closed: false,
      layerOrder: 1,
      startSplitTaperM: 0,
      endSplitTaperM: 0,
      innerSide: "none",
      allowSettlement: true,
    });
  }

  // User-authored `@khr3/roads` `roadFromPoints` spline spurs (`t === "spline_spur"`)
  const spurOps = ops.filter(
    (o): o is Extract<MapOp, { t: "spline_spur" }> => o.t === "spline_spur" && o.points.length >= 2,
  );
  for (let sIdx = 0; sIdx < spurOps.length; sIdx++) {
    const sp = spurOps[sIdx]!;
    const spurRoad = roadFromPoints(sp.points, sp.halfWidth, 3.0);
    roadBranches.push({
      id: `user-spur-${sp.id}`,
      road: spurRoad,
      samples: sampleRoadPoints(spurRoad, 3.0, false),
      halfWidth: sp.halfWidth,
      closed: false,
      layerOrder: 2 + sIdx,
      startSplitTaperM: 0,
      endSplitTaperM: 0,
      innerSide: "none",
      allowSettlement: true,
    });
  }

  const verge = mode === "island" ? 8.2 : mode === "racetrack" ? 2.8 : 2.4;
  const minShoulder = mode === "island" ? 24.0 : 12.0;
  const maxSlopeTan = Math.tan(mode === "island" ? 0.44 : 0.54);

  const indexedRoads = roadBranches.map((b) => ({ road: b.road, closed: b.closed }));
  const roadIndex =
    indexedRoads.length > 0 ? buildMultiRoadSpatialIndex(indexedRoads, verge, 3.5) : null;

  // 2. Plan `@khr3/c12` settlements & CGA Split-Grammar Procedural Cities (`generateProceduralCity`)!
  let c12Pieces: PlacedPiece[] = [];
  const zones: ZonePlacement[] = [];
  const lotPads: LotPadOBB[] = [];
  const cityInstances: RciGlbPlacement[] = [];
  const cityColliders: RciColliderBox[] = [];
  const cityLotOverlays: RciLotOverlayDecal[] = [];
  const emitCityVisuals = !options?.onlyChunks;

  const appendGeneratedCity = (city: GeneratedCityResult, includeVisuals: boolean) => {
    const hw = city.pad.halfU;
    const hd = city.pad.halfV;
    const reach = Math.hypot(hw, hd) + city.pad.blendM + 18;
    lotPads.push({
      cx: city.pad.cx,
      cz: city.pad.cz,
      ux: city.pad.ux,
      uz: city.pad.uz,
      vx: city.pad.vx,
      vz: city.pad.vz,
      hw,
      hd,
      groundY: city.pad.y,
      reach,
      reach2: reach * reach,
    });

    if (!includeVisuals) return;

    // Filter out any procedural city street/building instance or collider that overlaps primary road asphalt
    const blockedZones = new Set<string>();
    for (let i = 0; i < city.network.colliders.length; i++) {
      const col = city.network.colliders[i]!;
      if (roadIndex) {
        const hit = roadIndex.nearest(col.x, col.z, _roadHitScratch);
        if (hit && hit.rawDist < hit.halfWidth + Math.hypot(col.hx, col.hz) + 1.0) {
          blockedZones.add(`${Math.round(col.x)}_${Math.round(col.z)}`);
          continue;
        }
      }
      cityColliders.push(col);
    }

    for (let i = 0; i < city.network.instances.length; i++) {
      const inst = city.network.instances[i]!;
      if (roadIndex) {
        const hit = roadIndex.nearest(inst.x, inst.z, _roadHitScratch);
        const minClear =
          inst.subStyle === "street" || inst.subStyle === "sidewalk" ? 1.8 : 3.2;
        if (hit && hit.rawDist < hit.halfWidth + minClear) {
          continue;
        }
      }
      if (blockedZones.size > 0 && blockedZones.has(`${Math.round(inst.x)}_${Math.round(inst.z)}`)) {
        continue;
      }
      cityInstances.push(inst);
    }

    for (let i = 0; i < city.network.lotOverlays.length; i++) {
      const ov = city.network.lotOverlays[i]!;
      if (roadIndex) {
        const hit = roadIndex.nearest(ov.x, ov.z, _roadHitScratch);
        if (hit && hit.rawDist < hit.halfWidth + Math.min(ov.widthM, ov.depthM) * 0.45) {
          continue;
        }
      }
      cityLotOverlays.push(ov);
    }
  };

  if (mode === "c12") {
    // 4-Quadrant Flagship Split-Grammar Metropolis surrounding the (-160, -140) C12 Crossroads!
    const c12Districts: Array<{
      id: string;
      preset: CityPresetId;
      cx: number;
      cz: number;
      yawStep: number;
      blocksU: number;
      blocksV: number;
    }> = [
      { id: "c12-ne-metro", preset: "metropolis", cx: -102, cz: -84, yawStep: 0, blocksU: 2, blocksV: 2 },
      { id: "c12-nw-town", preset: "coastal_town", cx: -216, cz: -84, yawStep: 0, blocksU: 2, blocksV: 2 },
      { id: "c12-se-suburb", preset: "suburb", cx: -102, cz: -180, yawStep: 0, blocksU: 2, blocksV: 1 },
      { id: "c12-sw-oasis", preset: "highway_oasis", cx: -216, cz: -180, yawStep: 0, blocksU: 2, blocksV: 1 },
    ];
    const cityPadRects: Array<{ cx: number; cz: number; hu: number; hv: number }> = [];
    for (const d of c12Districts) {
      const builtCity = generateProceduralCity({
        id: d.id,
        seedInt: childSeed(seedInt, d.id),
        preset: d.preset,
        cx: d.cx,
        cz: d.cz,
        yawStep: d.yawStep,
        groundY: 6.4,
        blocksU: d.blocksU,
        blocksV: d.blocksV,
      });
      appendGeneratedCity(builtCity, emitCityVisuals);
      cityPadRects.push({
        cx: builtCity.pad.cx,
        cz: builtCity.pad.cz,
        hu: builtCity.pad.halfU + 2.0,
        hv: builtCity.pad.halfV + 2.0,
      });
    }

    // Compact @khr3/c12 socket-piece outpost along the central crossroads avenue (filtered outside Split-Grammar city pads)
    const crossroadsAvenue = roadFromPoints(
      [
        [-160, 6.4, -162],
        [-160, 6.4, -138],
        [-160, 6.4, -114],
      ],
      C12_ROAD_HALF_WIDTH,
      3.0,
    );
    const crossroadsOutpost = planSettlement(
      crossroadsAvenue,
      "village",
      childSeed(seedInt, "c12-crossroads-outpost"),
      { setback: 2.5 },
    );
    const rawPieces: PlacedPiece[] = [];
    appendFilteredSettlement(crossroadsOutpost, roadIndex?.nearest ?? null, lotPads, rawPieces);
    for (const pc of rawPieces) {
      const fl = poseToFloat(pc.pose);
      const px = fl.position[0];
      const pz = fl.position[2];
      const overlapsCity = cityPadRects.some(
        (r) => Math.abs(px - r.cx) <= r.hu && Math.abs(pz - r.cz) <= r.hv,
      );
      if (!overlapsCity) {
        c12Pieces.push(pc);
      }
    }
  } else if (mode === "island") {
    // Roadside C12 Coastal Outpost along any Island Ring Road Bypass Split
    for (const branch of roadBranches) {
      if (branch.allowSettlement && branch.road.length >= 220) {
        const outpost = planSettlement(
          branch.road,
          "village",
          childSeed(seedInt, `isl-${branch.id}`),
          { setback: 3.0 },
        );
        appendFilteredSettlement(outpost, roadIndex?.nearest ?? null, lotPads, c12Pieces);
      }
    }

    // 3 Scenic Split-Grammar Ring-Road Towns & Highway Oasis anchored along flat Ring Road tangents!
    if (primaryRoad && primaryRoad.length > 400) {
      const ringTargets: Array<{
        id: string;
        preset: CityPresetId;
        tx: number;
        tz: number;
        blocksU: number;
        blocksV: number;
      }> = [
        { id: "isl-ring-town", preset: "coastal_town", tx: 1555, tz: -230, blocksU: 2, blocksV: 2 },
        { id: "isl-desert-oasis", preset: "highway_oasis", tx: 1360, tz: 640, blocksU: 2, blocksV: 1 },
        { id: "isl-south-suburb", preset: "suburb", tx: 260, tz: 1490, blocksU: 2, blocksV: 2 },
      ];
      for (const rt of ringTargets) {
        let bestS = 0;
        let bestD2 = Infinity;
        const steps = 160;
        for (let i = 0; i < steps; i++) {
          const s = (i / steps) * primaryRoad.length;
          const p = primaryRoad.at(s).pos;
          const d2 = (p[0] - rt.tx) * (p[0] - rt.tx) + (p[2] - rt.tz) * (p[2] - rt.tz);
          if (d2 < bestD2) {
            bestD2 = d2;
            bestS = s;
          }
        }
        const smp = primaryRoad.at(bestS);
        const tLen = Math.hypot(smp.tangent[0], smp.tangent[2]) || 1;
        const nx = -smp.tangent[2] / tLen;
        const nz = smp.tangent[0] / tLen;
        const halfD = rt.blocksV === 1 ? 18 : 39;
        const halfW = 39;
        const setback = halfD + 24;

        let chosenCx = 0;
        let chosenCz = 0;
        let chosenSide = 0;
        let bestScore = Infinity;

        for (const side of [1, -1]) {
          const candX = Math.round((smp.pos[0] + nx * side * setback) / 6) * 6;
          const candZ = Math.round((smp.pos[2] + nz * side * setback) / 6) * 6;
          const wildH = evaluateWildLandFast(bank, "island", candX, candZ);
          if (wildH < 2.2 || wildH > 54.0) continue;
          const hit = roadIndex?.nearest(candX, candZ, _roadHitScratch);
          if (hit && hit.rawDist < halfD + hit.halfWidth + 8.0) continue;
          const dh = Math.abs(wildH - smp.pos[1]);
          if (dh < bestScore) {
            bestScore = dh;
            chosenCx = candX;
            chosenCz = candZ;
            chosenSide = side;
          }
        }

        if (chosenSide !== 0) {
          const faceX = -nx * chosenSide;
          const faceZ = -nz * chosenSide;
          const yawStep = snapRoadTangentToC12Yaw(faceX, faceZ);
          const groundY = Math.max(2.5, Math.round(smp.pos[1] * 4) * 0.25);
          const city = generateProceduralCity({
            id: rt.id,
            seedInt: childSeed(seedInt, rt.id),
            preset: rt.preset,
            cx: chosenCx,
            cz: chosenCz,
            yawStep,
            groundY,
            blocksU: rt.blocksU,
            blocksV: rt.blocksV,
            withEntrySpurV: true,
          });
          appendGeneratedCity(city, emitCityVisuals && halfW > 0);
        }
      }
    }
  } else if (mode === "highway") {
    // Deterministic sector-local roadside C12 villages along Forever Road valley & outpost branches
    const visMinZ = (activeChunkZ - 1) * CHUNK_SIZE;
    const visMaxZ = (activeChunkZ + 4) * CHUNK_SIZE;
    const visBounds = {
      minX: -2 * CHUNK_SIZE + 8,
      maxX: 2 * CHUNK_SIZE - 8,
      minZ: visMinZ + 8,
      maxZ: visMaxZ - 8,
    };
    for (const branch of roadBranches) {
      if (!branch.allowSettlement || branch.road.length < 220) continue;
      const midPos = branch.road.at(branch.road.length * 0.5).pos;
      const inVisWindow = midPos[2] >= visMinZ - 320 && midPos[2] <= visMaxZ + 320;
      const village = planSettlement(
        branch.road,
        "village",
        childSeed(seedInt, `vil-${branch.id}`),
        { setback: 2.8 },
      );
      appendFilteredSettlement(
        village,
        roadIndex?.nearest ?? null,
        lotPads,
        inVisWindow ? c12Pieces : null,
        visBounds,
      );
    }

    // Endless Forever-Drive Split-Grammar Cities & Gas-Diner-Hotel Oases in EVERY 960m Sector k ∈ (-∞, +∞)!
    const padZMin = (activeChunkZ - 2) * CHUNK_SIZE - 180;
    const padZMax = (activeChunkZ + 5) * CHUNK_SIZE + 180;
    const kStart = Math.floor(padZMin / FOREVER_SECTOR_LEN);
    const kEnd = Math.floor(padZMax / FOREVER_SECTOR_LEN);
    const foreverPresets: readonly CityPresetId[] = [
      "highway_oasis",
      "coastal_town",
      "suburb",
      "metropolis",
      "industrial_hub",
    ];

    for (let k = kStart; k <= kEnd; k++) {
      const sRng = mulberry32(childSeed(seedInt, `forever-city-sec-${k}`));
      for (let slot = 0; slot < 2; slot++) {
        const presetIdx =
          (((k * 2 + slot) % foreverPresets.length) + foreverPresets.length) %
          foreverPresets.length;
        const preset = foreverPresets[presetIdx]!;
        const blocksU = 2;
        const blocksV = preset === "highway_oasis" ? 1 : 2;
        const halfW = 39; // (2*12 + 2)*3 * 0.5 = 39m
        const halfD = blocksV === 1 ? 18 : 39;

        const zOffset =
          slot === 0
            ? 168 + sRng() * 66
            : 558 + sRng() * 144;
        const cz = Math.round((k * FOREVER_SECTOR_LEN + zOffset) / 6) * 6;
        const hwyX = evaluateInfiniteHighwayX(seedInt, cz);
        const hwyY = evaluateInfiniteHighwayY(seedInt, cz);
        const prefSide = ((k + slot) & 1) === 0 ? 1 : -1;

        let placedCx: number | null = null;
        let placedSide = prefSide;
        let placedRoadY = hwyY;

        for (const side of [prefSide, -prefSide]) {
          if (placedCx !== null) break;
          for (const extra of [22, 48, 78, 112]) {
            const candX = Math.round((hwyX + side * (halfD + extra)) / 6) * 6;
            if (candX - halfW < -604 || candX + halfW > 604) continue;
            let clear = true;
            let nearBranchY = hwyY;
            if (roadIndex) {
              const centerHit = roadIndex.nearest(candX, cz, _roadHitScratch);
              if (centerHit) {
                nearBranchY = centerHit.y;
              }
              const probes: Array<[number, number]> = [
                [candX, cz],
                [candX - halfW, cz - halfD],
                [candX + halfW, cz - halfD],
                [candX - halfW, cz + halfD],
                [candX + halfW, cz + halfD],
                [candX, cz - halfD],
                [candX, cz + halfD],
              ];
              for (let p = 0; p < probes.length; p++) {
                const hit = roadIndex.nearest(probes[p]![0], probes[p]![1], _roadHitScratch);
                if (hit && hit.rawDist < hit.halfWidth + 8.5) {
                  clear = false;
                  break;
                }
              }
            }
            if (clear) {
              const padMargin = Math.hypot(halfW, halfD) + 10;
              for (let lp = 0; lp < lotPads.length; lp++) {
                const pad = lotPads[lp]!;
                const padR = Math.hypot(pad.hw, pad.hd);
                if (Math.hypot(candX - pad.cx, cz - pad.cz) < padMargin + padR) {
                  clear = false;
                  break;
                }
              }
            }
            if (clear) {
              placedCx = candX;
              placedSide = side;
              placedRoadY = nearBranchY;
              break;
            }
          }
        }

        if (placedCx !== null) {
          // yawStep 9 (-X) faces highway when placed on +X side; yawStep 3 (+X) faces highway when placed on -X side
          const yawStep = placedSide > 0 ? 9 : 3;
          const groundY = Math.max(2.5, Math.round(placedRoadY * 4) * 0.25);
          const inVis = cz + halfW + 18 >= visMinZ && cz - halfW - 18 <= visMaxZ;
          const city = generateProceduralCity({
            id: `forever-city-${k}-${slot}`,
            seedInt: childSeed(seedInt, `forever-city-gen-${k}-${slot}`),
            preset,
            cx: placedCx,
            cz,
            yawStep,
            groundY,
            blocksU,
            blocksV,
            withEntrySpurV: true,
          });
          appendGeneratedCity(city, emitCityVisuals && inVis);
        }
      }
    }
  }

  // User-stamped Cities-as-Functions (`t === "city_fn"` via `generateProceduralCity`)
  const cityFnOps = ops.filter((o): o is Extract<MapOp, { t: "city_fn" }> => o.t === "city_fn");
  for (const cf of cityFnOps) {
    let rawY = evaluateWildLandFast(bank, mode, cf.cx, cf.cz);
    if (roadIndex) {
      const nearRoad = roadIndex.nearest(cf.cx, cf.cz, _roadHitScratch);
      if (nearRoad && nearRoad.rawDist <= 84) {
        rawY = nearRoad.y;
      }
    }
    const groundY = Math.max(2.0, Math.round(rawY * 4) * 0.25);
    const userCity = generateProceduralCity({
      id: cf.id,
      seedInt: childSeed(seedInt, `user-city-${cf.id}`),
      preset: cf.preset,
      cx: cf.cx,
      cz: cf.cz,
      yawStep: cf.yawStep,
      groundY,
    });
    appendGeneratedCity(userCity, emitCityVisuals);
  }

  // User-stamped `@khr3/c12` Settlement Tiers (`t === "c12_tier"` via `planSettlement`)
  const tierOps = ops.filter((o): o is Extract<MapOp, { t: "c12_tier" }> => o.t === "c12_tier");
  for (const to of tierOps) {
    const yawRad = (((to.yawStep % 12) + 12) % 12) * (Math.PI / 6);
    const tx = Math.sin(yawRad);
    const tz = Math.cos(yawRad);
    const span = to.tier === "village" ? 180 : to.tier === "town" ? 260 : 340;
    const halfSpan = span * 0.5;
    const pts: V3[] = [];
    for (let s = -halfSpan; s <= halfSpan; s += 24) {
      const px = to.x + tx * s;
      const pz = to.z + tz * s;
      const py = Math.max(1.8, evaluateWildLandFast(bank, mode, px, pz));
      pts.push([px, py, pz]);
    }
    const localAvenue = roadFromPoints(pts, C12_ROAD_HALF_WIDTH, 3.5);
    const planned = planSettlement(localAvenue, to.tier, childSeed(seedInt, `tier-${to.id}`), {
      setback: 2.5,
    });
    appendFilteredSettlement(planned, roadIndex?.nearest ?? null, lotPads, c12Pieces);
    for (const st of planned.streets) {
      appendStreetPad(lotPads, st);
    }
  }

  // User-zoned SimCity RCI Districts (`t === "rci_zone"`): flat C12 cyclotomic street + lot grading
  const rciZoneOps = ops.filter(
    (o): o is Extract<MapOp, { t: "rci_zone" }> => o.t === "rci_zone",
  );
  const rciZoneInputs: RciZoneOpInput[] = [];
  for (const rz of rciZoneOps) {
    const basis = getC12CyclotomicBasis(rz.yawStep);
    const hwCore = rz.widthCells * RCI_CELL_METRES * 0.5;
    const hdCore = rz.depthCells * RCI_CELL_METRES * 0.5;

    const sCenter = evaluateWildLandFast(bank, mode, rz.cx, rz.cz);
    const sA = evaluateWildLandFast(
      bank,
      mode,
      rz.cx + basis.ux * hwCore * 0.5,
      rz.cz + basis.uz * hwCore * 0.5,
    );
    const sB = evaluateWildLandFast(
      bank,
      mode,
      rz.cx - basis.ux * hwCore * 0.5,
      rz.cz - basis.uz * hwCore * 0.5,
    );
    const sC = evaluateWildLandFast(
      bank,
      mode,
      rz.cx + basis.vx * hdCore * 0.5,
      rz.cz + basis.vz * hdCore * 0.5,
    );
    const sD = evaluateWildLandFast(
      bank,
      mode,
      rz.cx - basis.vx * hdCore * 0.5,
      rz.cz - basis.vz * hdCore * 0.5,
    );
    let rawY = (sCenter * 2 + sA + sB + sC + sD) / 6;

    if (roadIndex) {
      const nearRoad = roadIndex.nearest(rz.cx, rz.cz, _roadHitScratch);
      if (nearRoad && nearRoad.rawDist <= Math.hypot(hwCore, hdCore) + nearRoad.halfWidth + 10) {
        rawY = nearRoad.y;
      }
    }

    let groundY = Math.max(2.0, Math.round(rawY * 4) * 0.25);

    for (let prevIdx = rciZoneInputs.length - 1; prevIdx >= 0; prevIdx--) {
      const prev = rciZoneInputs[prevIdx]!;
      if (prev.yawStep !== basis.yawStep) continue;
      const prevHw = prev.widthCells * RCI_CELL_METRES * 0.5;
      const prevHd = prev.depthCells * RCI_CELL_METRES * 0.5;
      const dx = rz.cx - prev.cx;
      const dz = rz.cz - prev.cz;
      const du = Math.abs(dx * basis.ux + dz * basis.uz);
      const dv = Math.abs(dx * basis.vx + dz * basis.vz);
      if (
        du <= hwCore + prevHw + 6.5 &&
        dv <= hdCore + prevHd + 6.5 &&
        Math.abs(prev.groundY - groundY) <= 5.5
      ) {
        groundY = prev.groundY;
        break;
      }
    }

    const hw = hwCore + 1.25;
    const hd = hdCore + 1.25;
    const reach = Math.hypot(hw, hd) + 30;
    lotPads.push({
      cx: rz.cx,
      cz: rz.cz,
      ux: basis.ux,
      uz: basis.uz,
      vx: basis.vx,
      vz: basis.vz,
      hw,
      hd,
      groundY,
      reach,
      reach2: reach * reach,
    });

    rciZoneInputs.push({
      id: rz.id,
      archetype: rz.archetype,
      style: rz.style,
      cx: rz.cx,
      cz: rz.cz,
      yawStep: basis.yawStep,
      widthCells: rz.widthCells,
      depthCells: rz.depthCells,
      groundY,
    });
  }

  // SimCity bulldozer rule: clear pre-existing procedural settlements & auto-city parcels inside newly zoned RCI OBBs
  if (rciZoneInputs.length > 0 && (c12Pieces.length > 0 || cityInstances.length > 0)) {
    const zoneObbs = rciZoneInputs.map((rz) => {
      const basis = getC12CyclotomicBasis(rz.yawStep);
      return {
        cx: rz.cx,
        cz: rz.cz,
        ux: basis.ux,
        uz: basis.uz,
        vx: basis.vx,
        vz: basis.vz,
        hw: rz.widthCells * RCI_CELL_METRES * 0.5 + 3.2,
        hd: rz.depthCells * RCI_CELL_METRES * 0.5 + 3.2,
      };
    });
    const insideAnyZonedObb = (px: number, pz: number): boolean => {
      for (let i = 0; i < zoneObbs.length; i++) {
        const obb = zoneObbs[i]!;
        const dx = px - obb.cx;
        const dz = pz - obb.cz;
        const du = Math.abs(dx * obb.ux + dz * obb.uz);
        const dv = Math.abs(dx * obb.vx + dz * obb.vz);
        if (du <= obb.hw && dv <= obb.hd) return true;
      }
      return false;
    };
    if (c12Pieces.length > 0) {
      c12Pieces = c12Pieces.filter((pc) => {
        const fl = poseToFloat(pc.pose);
        return !insideAnyZonedObb(fl.position[0], fl.position[2]);
      });
    }
    if (cityInstances.length > 0) {
      const keptInst = cityInstances.filter((inst) => !insideAnyZonedObb(inst.x, inst.z));
      cityInstances.length = 0;
      cityInstances.push(...keptInst);
      const keptCol = cityColliders.filter((col) => !insideAnyZonedObb(col.x, col.z));
      cityColliders.length = 0;
      cityColliders.push(...keptCol);
      const keptOv = cityLotOverlays.filter((ov) => !insideAnyZonedObb(ov.x, ov.z));
      cityLotOverlays.length = 0;
      cityLotOverlays.push(...keptOv);
    }
  }

  const sculptOps = ops.filter((o): o is Extract<MapOp, { t: "sculpt" }> => o.t === "sculpt");
  const valheimOps = ops.filter(
    (o): o is Extract<MapOp, { t: "valheim_stroke" }> => o.t === "valheim_stroke",
  );
  const craterOps = ops.filter((o): o is Extract<MapOp, { t: "crater" }> => o.t === "crater");
  const zoneOps = ops.filter((o): o is Extract<MapOp, { t: "zone" }> => o.t === "zone");
  const c12PieceOps = ops.filter(
    (o): o is Extract<MapOp, { t: "c12_piece" }> => o.t === "c12_piece",
  );
  const gradeLotPads = buildLotPadSpatialIndex(lotPads);

  const evaluateSurfaceInto = (
    x: number,
    z: number,
    out: SurfaceSample,
    localSculpts: ReadonlyArray<Extract<MapOp, { t: "sculpt" }>> = sculptOps,
    localZones: ReadonlyArray<Extract<MapOp, { t: "zone" }>> = zoneOps,
    includeValheimAndCraters = true,
  ): SurfaceSample => {
    let h = 0;
    let desert = 0;
    let oasis = 0;
    let lake = 0;
    let snow = 0;

    if (mode === "island") {
      evaluateIslandGeologyFast(bank, x, z, _islandOut);
      h = _islandOut.h;
      desert = _islandOut.desert;
      oasis = _islandOut.oasis;
      lake = _islandOut.lake;
      snow = _islandOut.snow;
    } else {
      h = evaluateWildLandFast(bank, mode, x, z);
      desert = mode === "highway" ? 1.0 : 0.0;
    }

    // 1. Multi-road SDF + polynomial `smin` junction carving (wide smooth roadbeds & drive-off shoulders)
    let roadMask = 0;
    let onAsphaltCore = false;
    if (roadIndex) {
      const nr = roadIndex.nearest(x, z, _roadHitScratch);
      if (nr) {
        onAsphaltCore = nr.rawDist <= nr.halfWidth + 1.15;
        if (nr.sdf <= 0) {
          h = nr.y;
          roadMask = nr.rawDist <= nr.halfWidth + 2.6 ? 1.0 : Math.max(0, 1.0 - (nr.rawDist - (nr.halfWidth + 2.6)) / 3.2);
        } else {
          const shoulder = Math.max(minShoulder, (SHOULDER_K * Math.abs(h - nr.y)) / maxSlopeTan);
          if (nr.sdf < shoulder) {
            const t = smoothstep(0, 1, nr.sdf / shoulder);
            h = nr.y + (h - nr.y) * t;
          }
          if (nr.rawDist < nr.halfWidth + 3.4) {
            roadMask = Math.max(0, 1.0 - (nr.rawDist - (nr.halfWidth + 1.0)) * (1 / 2.4));
          }
        }
      }
    }

    // 2. Flush C12 lot-pad grading outside active asphalt carriageways (guarantees 0.00m foundation error!)
    if (!onAsphaltCore && lotPads.length > 0) {
      h = gradeLotPads(x, z, h, maxSlopeTan);
    }

    // 3. Explicit legacy sculpt brushes
    for (let i = 0; i < localSculpts.length; i++) {
      const sc = localSculpts[i];
      const dx = x - sc.x;
      const dz = z - sc.z;
      const d2 = dx * dx + dz * dz;
      if (d2 < sc.r * sc.r) {
        const w = smoothstep(1, 0, Math.sqrt(d2) / sc.r);
        h += sc.d * w;
      }
    }

    // 4. Explicit user-stamped zone pads
    for (let i = 0; i < localZones.length; i++) {
      const zo = localZones[i];
      const reach = zo.r + 6;
      const dx = x - zo.x;
      const dz = z - zo.z;
      const d2 = dx * dx + dz * dz;
      if (d2 < reach * reach) {
        const d = Math.sqrt(d2);
        const targetY = Math.max(2.5, evaluateWildLandFast(bank, mode, zo.x, zo.z));
        const w = d <= zo.r ? 1 : smoothstep(6, 0, d - zo.r);
        h = h + (targetY - h) * w;
      }
    }

    // 5. Pointwise evaluation of Valheim strokes & Koota craters for `sampleSeabedOrGround` queries
    if (includeValheimAndCraters) {
      for (let i = 0; i < valheimOps.length; i++) {
        const vo = valheimOps[i]!;
        if (vo.mode === "smooth") continue;
        const r2 = vo.r * vo.r;
        const flattenRate = Math.min(0.92, Math.max(0.18, vo.strength * 0.1));
        for (let k = 0; k < vo.points.length; k++) {
          const pt = vo.points[k]!;
          const dx = x - pt[0];
          const dz = z - pt[1];
          const d2 = dx * dx + dz * dz;
          if (d2 >= r2) continue;
          const u = Math.sqrt(d2) / vo.r;
          if (vo.mode === "flatten") {
            const targetY = vo.targetY ?? h;
            const w = (u <= 0.52 ? 1.0 : 1.0 - smoothstep(0.52, 1.0, u)) * flattenRate;
            h = h + (targetY - h) * w;
          } else {
            const sign = vo.mode === "lower" ? -1 : 1;
            h += sign * vo.strength * (1.0 - smoothstep(0, 1, u));
          }
        }
      }
      for (let i = 0; i < craterOps.length; i++) {
        const cr = craterOps[i]!;
        const dist = Math.hypot(x - cr.x, z - cr.z);
        if (dist < cr.r * 1.24) {
          h += evaluateCraterProfile(dist, cr.r, cr.depth).heightDelta;
        }
      }
    }

    out.h = h;
    out.roadMask = roadMask;
    out.desert = desert;
    out.oasis = oasis;
    out.lake = lake;
    out.snow = snow;
    return out;
  };

  // Explicit user-stamped zones (placed after terrain + pad grading)
  for (const zo of zoneOps) {
    const groundY = evaluateSurfaceInto(zo.x, zo.z, _surfScratch).h;
    if (zo.code === "C12") {
      const xSteps = Math.round(zo.x / SIDE_METRES) * 12;
      const zSteps = Math.round(zo.z / SIDE_METRES) * 12;
      const ySteps = Math.round(groundY / 0.25);
      const yaw = (((zo.yawStep ?? 0) % 12) + 12) % 12;
      const b = buildFootprint(
        zo.id,
        latticePose(xSteps, zSteps, yaw, ySteps),
        zo.w ?? 3,
        zo.dCells ?? 3,
        zo.storeys ?? 3,
      );
      c12Pieces.push(...b.pieces);
    } else {
      zones.push({
        id: zo.id,
        code: zo.code,
        x: zo.x,
        y: groundY,
        z: zo.z,
        rot: zo.rot,
        r: zo.r,
      });
    }
  }

  // Explicit user-snapped modular `@khr3/c12` socket pieces (`t === "c12_piece"`)
  for (const po of c12PieceOps) {
    c12Pieces.push({
      id: po.pieceId,
      kind: po.kind,
      pose: poseFromJSON(po.pose),
    });
  }

  // Replay Koota crater structural collapse BFS over placed `@khr3/c12` pieces!
  if (craterOps.length > 0 && c12Pieces.length > 0) {
    for (const cr of craterOps) {
      const craterGroundY = evaluateSurfaceInto(cr.x, cr.z, _surfScratch).h;
      const solved = solveC12StructuralCollapse({
        pieces: c12Pieces,
        crater: { x: cr.x, y: craterGroundY, z: cr.z, radius: cr.r, depth: cr.depth },
        samplePostBlastGround: (gx, gz) => evaluateSurfaceInto(gx, gz, _surfScratch).h,
      });
      c12Pieces = solved.surviving;
    }
  }

  // 3. Determine active chunk grid and per-chunk resolution
  let chunkCoords: Array<[number, number]> = [];
  const chunkSize = mode === "island" ? ISLAND_CHUNK_SIZE : CHUNK_SIZE;
  const chunkSegs = mode === "island" ? ISLAND_CHUNK_SEGMENTS : CHUNK_SEGMENTS;
  const chunkVerts = chunkSegs + 1;
  let worldSpanX = 1280;
  let worldSpanZ = 1280;

  if (mode === "island") {
    worldSpanX = ISLAND_CHUNK_SIZE * 4;
    worldSpanZ = ISLAND_CHUNK_SIZE * 4;
    for (let cz = -2; cz < 2; cz++) {
      for (let cx = -2; cx < 2; cx++) chunkCoords.push([cx, cz]);
    }
  } else if (mode === "highway") {
    // 4x5 wide Mojave / Colorado Plateau streaming corridor (1,280m x 1,600m) enclosing all forks & spurs!
    worldSpanX = 1280;
    worldSpanZ = 1600;
    for (let cz = activeChunkZ - 1; cz <= activeChunkZ + 3; cz++) {
      chunkCoords.push([-2, cz], [-1, cz], [0, cz], [1, cz]);
    }
  } else if (mode === "racetrack") {
    worldSpanX = 960;
    worldSpanZ = 960;
    for (let cz = -1; cz <= 1; cz++) {
      for (let cx = -1; cx <= 1; cx++) chunkCoords.push([cx, cz]);
    }
  } else {
    worldSpanX = 960;
    worldSpanZ = 960;
    for (let cz = -2; cz <= 0; cz++) {
      for (let cx = -2; cx <= 0; cx++) chunkCoords.push([cx, cz]);
    }
  }

  if (options?.onlyChunks) {
    chunkCoords = options.onlyChunks.map(([cx, cz]) => [cx, cz]);
  }

  const padStride = chunkVerts + 2;
  const paddedH = new Float32Array(padStride * padStride);
  const stepM = chunkSize / chunkSegs;
  const invTwoStepM = 1 / (stepM * 2);
  const hasCustomRoad = Boolean(customRoad);

  const chunks: TerrainChunkBuilt[] = chunkCoords.map(([cx, cz]) => {
    const originX = cx * chunkSize;
    const originZ = cz * chunkSize;
    const padMinX = originX - stepM;
    const padMinZ = originZ - stepM;
    const padMaxX = originX + chunkSize + stepM;
    const padMaxZ = originZ + chunkSize + stepM;

    const localOpsKey = buildChunkLocalOpsKey(ops, padMinX, padMinZ, padMaxX, padMaxZ);
    const cacheKey = hasCustomRoad
      ? ""
      : `${seed}|${mode}|${cx},${cz}|${chunkSize}x${chunkSegs}|${localOpsKey}`;

    if (cacheKey) {
      const cached = getCachedChunk(cacheKey);
      if (cached) return cached;
    }

    // Pre-cull sculpt & zone ops to only those overlapping this chunk's padded bounds!
    const chunkSculpts =
      sculptOps.length > 0
        ? sculptOps.filter(
            (sc) =>
              sc.x + sc.r >= padMinX &&
              sc.x - sc.r <= padMaxX &&
              sc.z + sc.r >= padMinZ &&
              sc.z - sc.r <= padMaxZ,
          )
        : sculptOps;
    const chunkZones =
      zoneOps.length > 0
        ? zoneOps.filter(
            (zo) =>
              zo.x + zo.r + 8 >= padMinX &&
              zo.x - zo.r - 8 <= padMaxX &&
              zo.z + zo.r + 8 >= padMinZ &&
              zo.z - zo.r - 8 <= padMaxZ,
          )
        : zoneOps;

    const total = chunkVerts * chunkVerts;
    const heights = new Float32Array(total);
    const rapierHeights = new Float32Array(total);
    const normals = new Float32Array(total * 3);
    const roadMask = new Float32Array(total);
    const biomeData = new Float32Array(total * 4);
    const scorch = new Float32Array(total);

    for (let pi = 0; pi < padStride; pi++) {
      const z = originZ + (pi - 1) * stepM;
      const pRow = pi * padStride;
      const inRow = pi >= 1 && pi <= chunkVerts;
      const vi = pi - 1;
      const rowOffset = vi * chunkVerts;

      for (let pj = 0; pj < padStride; pj++) {
        const x = originX + (pj - 1) * stepM;
        evaluateSurfaceInto(x, z, _surfScratch, chunkSculpts, chunkZones, false);
        const h = _surfScratch.h;
        paddedH[pRow + pj] = h;

        if (inRow && pj >= 1 && pj <= chunkVerts) {
          const vj = pj - 1;
          const idx = rowOffset + vj;
          heights[idx] = h;
          rapierHeights[vj * chunkVerts + vi] = h;
          roadMask[idx] = _surfScratch.roadMask;
          const bOff = idx * 4;
          biomeData[bOff] = _surfScratch.desert;
          biomeData[bOff + 1] = _surfScratch.oasis;
          biomeData[bOff + 2] = _surfScratch.lake;
          biomeData[bOff + 3] = _surfScratch.snow;
        }
      }
    }

    // Replay grid-space Valheim strokes (`raise`, `lower`, `flatten`, `smooth`) & Koota `crater` ops cleanly!
    const hasLocalValheim = valheimOps.some((vo) =>
      vo.points.some(
        (pt) =>
          pt[0] + vo.r + 6 >= padMinX &&
          pt[0] - vo.r - 6 <= padMaxX &&
          pt[1] + vo.r + 6 >= padMinZ &&
          pt[1] - vo.r - 6 <= padMaxZ,
      ),
    );
    const hasLocalCraters = craterOps.some(
      (cr) =>
        cr.x + cr.r * 1.3 + 6 >= padMinX &&
        cr.x - cr.r * 1.3 - 6 <= padMaxX &&
        cr.z + cr.r * 1.3 + 6 >= padMinZ &&
        cr.z - cr.r * 1.3 - 6 <= padMaxZ,
    );

    if (hasLocalValheim || hasLocalCraters) {
      const deltaBuf = new Float32Array(total);
      const gridSpec = {
        originX,
        originZ,
        size: chunkSize,
        segments: chunkSegs,
      };
      for (const vo of valheimOps) {
        const targetY =
          vo.targetY ??
          (vo.points.length > 0
            ? evaluateSurfaceInto(vo.points[0]![0], vo.points[0]![1], _surfScratch, chunkSculpts, chunkZones, false).h
            : 0);
        for (let k = 0; k < vo.points.length; k++) {
          const pt = vo.points[k]!;
          applyValheimBrushToChunk({
            chunk: gridSpec,
            baseRowHeights: heights,
            deltaRowHeights: deltaBuf,
            mode: vo.mode,
            wx: pt[0],
            wz: pt[1],
            radiusM: vo.r,
            strength: vo.strength,
            targetY,
          });
        }
      }
      for (const cr of craterOps) {
        applyCraterToChunk({
          chunk: gridSpec,
          deltaRowHeights: deltaBuf,
          scorchWeights: scorch,
          wx: cr.x,
          wz: cr.z,
          radiusM: cr.r,
          depthM: cr.depth,
        });
      }
      for (let idx = 0; idx < total; idx++) {
        heights[idx] += deltaBuf[idx]!;
      }
      syncChunkRapierColumnHeights(heights, null, chunkSegs, rapierHeights);
      for (let i = 0; i < chunkVerts; i++) {
        const pRow = (i + 1) * padStride;
        const vRow = i * chunkVerts;
        for (let j = 0; j < chunkVerts; j++) {
          paddedH[pRow + j + 1] = heights[vRow + j]!;
        }
      }
    }

    for (let i = 0; i < chunkVerts; i++) {
      const pi = i + 1;
      const pRow = pi * padStride;
      const pRowD = (pi - 1) * padStride;
      const pRowU = (pi + 1) * padStride;
      const vRow = i * chunkVerts;
      for (let j = 0; j < chunkVerts; j++) {
        const pj = j + 1;
        const dhdx = (paddedH[pRow + pj + 1] - paddedH[pRow + pj - 1]) * invTwoStepM;
        const dhdz = (paddedH[pRowU + pj] - paddedH[pRowD + pj]) * invTwoStepM;
        const invLen = 1 / Math.sqrt(dhdx * dhdx + dhdz * dhdz + 1);

        const nOff = (vRow + j) * 3;
        normals[nOff] = -dhdx * invLen;
        normals[nOff + 1] = invLen;
        normals[nOff + 2] = -dhdz * invLen;
      }
    }

    const builtChunk: TerrainChunkBuilt = {
      key: `${cx}_${cz}`,
      cx,
      cz,
      size: chunkSize,
      segments: chunkSegs,
      centerX: originX + chunkSize * 0.5,
      centerZ: originZ + chunkSize * 0.5,
      heights,
      rapierHeights,
      normals,
      roadMask,
      biomeData,
      scorch,
    };

    if (cacheKey) {
      setCachedChunk(cacheKey, builtChunk);
    }
    return builtChunk;
  });

  // 4. Inland Hydrological Basins (Alpine Lake + Artesian Desert Oasis) & Boat Berth
  const inlandWaters: InlandWaterBody[] =
    mode === "island"
      ? [
          {
            id: "alpine-lake",
            centerX: -880,
            centerZ: 360,
            spanX: 1120,
            spanZ: 940,
            rx: 470,
            rz: 390,
            levelY: LAKE_WATER_LEVEL,
            segments: 56,
            style: "lake",
          },
          {
            id: "desert-oasis",
            centerX: 920,
            centerZ: 540,
            spanX: 430,
            spanZ: 380,
            rx: 170,
            rz: 150,
            levelY: OASIS_WATER_LEVEL,
            segments: 40,
            style: "oasis",
          },
        ]
      : [];

  const boatSpawn: { pos: [number, number, number]; rotY: number } | null =
    mode === "island"
      ? { pos: [320, WATER_LEVEL + 0.55, 2240], rotY: 0.25 }
      : mode === "c12"
        ? { pos: [-160, WATER_LEVEL + 0.55, 138], rotY: 0 }
        : mode === "racetrack"
          ? { pos: [0, WATER_LEVEL + 0.55, 445], rotY: 0 }
          : null;

  // 5. Spawn Point: Place vehicle on the SE Desert Ring Road (+Z aligned!) right beside the flat Golden Desert & Oasis!
  let spawnPoint: [number, number, number] = [0, 8, 0];
  if (mode === "island" && primaryRoad) {
    let bestS = 0;
    let bestD2 = Infinity;
    for (let i = 0; i < 180; i++) {
      const s = (i / 180) * primaryRoad.length;
      const p = primaryRoad.at(s).pos;
      const d2 = (p[0] - 1515) * (p[0] - 1515) + (p[2] - 280) * (p[2] - 280);
      if (d2 < bestD2) {
        bestD2 = d2;
        bestS = s;
      }
    }
    const sp = primaryRoad.at(bestS);
    spawnPoint = [sp.pos[0], sp.pos[1] + 1.45, sp.pos[2]];
  } else if (mode === "highway") {
    const z0 = activeChunkZ * CHUNK_SIZE + 44;
    const x0 = evaluateInfiniteHighwayX(seedInt, z0);
    const y0 = evaluateSurfaceInto(x0, z0, _surfScratch).h;
    spawnPoint = [x0, y0 + 1.45, z0];
  } else if (primaryRoad) {
    const s = primaryRoad.at(24);
    spawnPoint = [s.pos[0], s.pos[1] + 1.65, s.pos[2]];
  }

  let visibleBranches = roadBranches;
  let visibleGores = roadGores;
  let visibleSigns = roadSigns;
  let visibleC12Pieces = c12Pieces;

  if (mode === "highway") {
    const minX = -2 * CHUNK_SIZE + 1.5;
    const maxX = 2 * CHUNK_SIZE - 1.5;
    const minZ = (activeChunkZ - 1) * CHUNK_SIZE + 1.5;
    const maxZ = (activeChunkZ + 4) * CHUNK_SIZE - 1.5;

    const clippedBranches: RoadBranchBuilt[] = [];
    for (const br of roadBranches) {
      let run: RoadSamplePoint[] = [];
      let runStartsAtZero = false;
      let subIdx = 0;
      const flushRun = (endsAtLast: boolean) => {
        if (run.length >= 2) {
          clippedBranches.push({
            ...br,
            id: subIdx === 0 ? br.id : `${br.id}#${subIdx}`,
            samples: run,
            startSplitTaperM: runStartsAtZero ? br.startSplitTaperM : 0,
            endSplitTaperM: endsAtLast ? br.endSplitTaperM : 0,
          });
          subIdx++;
        }
        run = [];
      };
      for (let i = 0; i < br.samples.length; i++) {
        const sp = br.samples[i]!;
        const inside = sp.x >= minX && sp.x <= maxX && sp.z >= minZ && sp.z <= maxZ;
        if (inside) {
          if (run.length === 0) runStartsAtZero = i === 0;
          run.push(sp);
        } else {
          flushRun(false);
        }
      }
      flushRun(true);
    }

    visibleBranches = clippedBranches;
    visibleGores = roadGores.filter(
      (g) =>
        g.leftBranch.length >= 2 &&
        g.rightBranch.length >= 2 &&
        g.leftBranch.every((p) => p.x >= minX && p.x <= maxX && p.z >= minZ && p.z <= maxZ) &&
        g.rightBranch.every((p) => p.x >= minX && p.x <= maxX && p.z >= minZ && p.z <= maxZ),
    );
    visibleSigns = roadSigns.filter(
      (sg) => sg.x >= minX + 4 && sg.x <= maxX - 4 && sg.z >= minZ + 4 && sg.z <= maxZ - 4,
    );
    visibleC12Pieces = c12Pieces.filter((pc) => {
      const pos = poseToFloat(pc.pose).position;
      return pos[0] >= minX + 4 && pos[0] <= maxX - 4 && pos[2] >= minZ + 4 && pos[2] <= maxZ - 4;
    });
  }

  const river: IslandRiverSpline | null =
    mode === "island" ? getIslandAlpineRiver(seedInt, LAKE_WATER_LEVEL) : null;

  const cliffs: CliffOutcropInstance[] = options?.onlyChunks
    ? []
    : mode === "island"
      ? generateWorldCliffOutcrops({
          seedInt,
          isHighway: false,
          minX: -2250,
          maxX: 2250,
          minZ: -2250,
          maxZ: 2250,
          gridStepM: 125,
          maxOutcrops: 220,
          sampleHeightAndRoad: (x, z) => {
            evaluateSurfaceInto(x, z, _surfScratch);
            return {
              h: _surfScratch.h,
              roadMask: _surfScratch.roadMask,
              desert: _surfScratch.desert,
              snow: _surfScratch.snow,
            };
          },
        })
      : mode === "highway"
        ? generateWorldCliffOutcrops({
            seedInt,
            isHighway: true,
            minX: -620,
            maxX: 620,
            minZ: (activeChunkZ - 1) * CHUNK_SIZE + 20,
            maxZ: (activeChunkZ + 4) * CHUNK_SIZE - 20,
            gridStepM: 76,
            maxOutcrops: 110,
            sampleHeightAndRoad: (x, z) => {
              evaluateSurfaceInto(x, z, _surfScratch);
              return {
                h: _surfScratch.h,
                roadMask: _surfScratch.roadMask,
                desert: _surfScratch.desert,
                snow: _surfScratch.snow,
              };
            },
          })
        : [];

  const zonedRciNetwork: PlannedRciNetwork =
    options?.onlyChunks || rciZoneInputs.length === 0
      ? { instances: [], colliders: [], lotOverlays: [] }
      : planRciZoneNetwork(seedInt, rciZoneInputs, craterOps);

  // Filter procedural city instances & colliders against destructive Koota crater blasts
  const insideBlast = (wx: number, wz: number): boolean => {
    for (let i = 0; i < craterOps.length; i++) {
      const cr = craterOps[i]!;
      const dx = wx - cr.x;
      const dz = wz - cr.z;
      if (dx * dx + dz * dz <= cr.r * 0.92 * (cr.r * 0.92)) return true;
    }
    return false;
  };

  let rciNetwork: PlannedRciNetwork = options?.onlyChunks
    ? { instances: [], colliders: [], lotOverlays: [] }
    : {
        instances: [
          ...(craterOps.length > 0
            ? cityInstances.filter((i) => !insideBlast(i.x, i.z))
            : cityInstances),
          ...zonedRciNetwork.instances,
        ],
        colliders: [
          ...(craterOps.length > 0
            ? cityColliders.filter((c) => !insideBlast(c.x, c.z))
            : cityColliders),
          ...zonedRciNetwork.colliders,
        ],
        lotOverlays: [
          ...(craterOps.length > 0
            ? cityLotOverlays.filter((o) => !insideBlast(o.x, o.z))
            : cityLotOverlays),
          ...zonedRciNetwork.lotOverlays,
        ],
      };

  if (mode === "highway" && rciNetwork.instances.length > 0) {
    const minX = -2 * CHUNK_SIZE + 2;
    const maxX = 2 * CHUNK_SIZE - 2;
    const minZ = (activeChunkZ - 1) * CHUNK_SIZE + 2;
    const maxZ = (activeChunkZ + 4) * CHUNK_SIZE - 2;
    rciNetwork = {
      instances: rciNetwork.instances.filter(
        (i) => i.x >= minX && i.x <= maxX && i.z >= minZ && i.z <= maxZ,
      ),
      colliders: rciNetwork.colliders.filter(
        (c) => c.x >= minX && c.x <= maxX && c.z >= minZ && c.z <= maxZ,
      ),
      lotOverlays: rciNetwork.lotOverlays.filter(
        (o) => o.x >= minX && o.x <= maxX && o.z >= minZ && o.z <= maxZ,
      ),
    };
  }

  return {
    chunks,
    worldSpanX,
    worldSpanZ,
    inlandWaters,
    river,
    cliffs,
    road: primaryRoad,
    roadSamples: visibleBranches[0]?.samples ?? [],
    secondaryRoadSamples: mode === "c12" ? visibleBranches[1]?.samples ?? [] : [],
    roadBranches: visibleBranches,
    roadGores: visibleGores,
    roadSigns: visibleSigns,
    roadHalfWidth,
    roadClosed,
    roadNodes,
    causeway: null,
    portalPose: null,
    boatSpawn,
    spawnPoint,
    zones,
    c12Pieces: visibleC12Pieces,
    c12Batches: instanceBatches(visibleC12Pieces),
    rciNetwork,
    trees: [],
    boulders: [],
    sampleSeabedOrGround: (x, z) => evaluateSurfaceInto(x, z, _surfScratch).h,
    evaluateMacroHorizonHeight: (x, z) =>
      mode === "highway"
        ? evaluateForeverMacroHorizonFast(bank, x, z)
        : evaluateSurfaceInto(x, z, _surfScratch).h,
  };
}

/**
 * Builds 5-vertex Crowned + Beveled Gravel-Skirt 3D Road Ribbon `BufferGeometry`.
 */
export function buildRoadRibbonGeometry(
  samples: ReadonlyArray<RoadSamplePoint>,
  halfWidth: number,
  _closed: boolean,
): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  if (samples.length < 2) return geo;

  const count = samples.length;
  const vertsPerRow = 5;
  const positions = new Float32Array(count * vertsPerRow * 3);
  const uvs = new Float32Array(count * vertsPerRow * 2);
  const indices: number[] = [];

  const isTrack = halfWidth > 4.5;
  const skirt = halfWidth * (isTrack ? 0.24 : 0.38);
  const uEdgeL = isTrack ? 0.085 : 0.115;
  const uEdgeR = 1.0 - uEdgeL;

  const latOffsets = [halfWidth + skirt, halfWidth, 0, -halfWidth, -(halfWidth + skirt)];
  const yOffsets = [-0.18, 0.085, 0.125, 0.085, -0.18];
  const uCoords = [0.0, uEdgeL, 0.5, uEdgeR, 1.0];

  let arc = 0;
  for (let i = 0; i < count; i++) {
    const cur = samples[i];
    if (i > 0) {
      const prev = samples[i - 1];
      arc += Math.hypot(cur.x - prev.x, cur.z - prev.z);
    }
    const lx = cur.tz;
    const lz = -cur.tx;
    const vCoord = arc / (halfWidth * 2.2);

    for (let k = 0; k < vertsPerRow; k++) {
      const vIdx = (i * vertsPerRow + k) * 3;
      const lat = latOffsets[k];
      positions[vIdx] = cur.x + lx * lat;
      positions[vIdx + 1] = cur.y + yOffsets[k];
      positions[vIdx + 2] = cur.z + lz * lat;

      const uIdx = (i * vertsPerRow + k) * 2;
      uvs[uIdx] = uCoords[k];
      uvs[uIdx + 1] = vCoord;
    }
  }

  for (let i = 0; i < count - 1; i++) {
    const row0 = i * vertsPerRow;
    const row1 = (i + 1) * vertsPerRow;
    for (let k = 0; k < vertsPerRow - 1; k++) {
      const a = row0 + k;
      const b = a + 1;
      const c = row1 + k;
      const d = c + 1;
      indices.push(a, b, c, b, d, c);
    }
  }

  geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geo.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}

/** Allows pre-seeding the main-thread chunk cache from Web Worker streamed `TerrainChunkBuilt` payloads! */
export function ingestWorkerStreamedChunk(
  rawSeed: string,
  mode: MapTopology,
  ops: readonly MapOp[],
  chunk: TerrainChunkBuilt,
): void {
  const seed = sanitizeSeed(rawSeed) || "K7M9P2QR";
  const stepM = chunk.size / chunk.segments;
  const originX = chunk.cx * chunk.size;
  const originZ = chunk.cz * chunk.size;
  const localOpsKey = buildChunkLocalOpsKey(
    ops,
    originX - stepM,
    originZ - stepM,
    originX + chunk.size + stepM,
    originZ + chunk.size + stepM,
  );
  const cacheKey = `${seed}|${mode}|${chunk.cx},${chunk.cz}|${chunk.size}x${chunk.segments}|${localOpsKey}`;
  setCachedChunk(cacheKey, chunk);
}
