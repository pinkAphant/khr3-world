import * as THREE from "three";
import {
  childSeed,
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
  solveRciCraterDestruction,
  syncChunkRapierColumnHeights,
} from "./destruction";
import {
  generateWorldCliffOutcrops,
  getIslandAlpineRiver,
  type CliffOutcropInstance,
  type IslandRiverSpline,
} from "./geologySplines";
import {
  buildForeverRoadNetwork,
  buildIslandRingNetwork,
  createPeriodicSplineRoad,
  FOREVER_SECTOR_LEN,
  generateIslandRingNodes2D,
  sampleRoadPoints,
  type RoadBranchBuilt,
  type RoadSamplePoint,
  type RoadSignInstance,
  type RoadSplitGoreSpec,
} from "./roadNetwork";
import {
  buildLotPadSpatialIndex,
  buildMultiRoadSpatialIndex,
  type LotPadOBB,
  type NearestRoadHit,
} from "./spatialIndex";
import {
  getSeedBank,
  gradNoise2D,
  sharpRidged2,
  smoothstep,
  type GradSample,
  type SeedBank,
} from "./topologies/noise";
import {
  evaluateIslandGeologyFast,
  ISLAND_CAMERA_PRESETS,
  ISLAND_CHUNK_SEGMENTS,
  ISLAND_CHUNK_SIZE,
  ISLAND_DIAMETER,
  LAKE_WATER_LEVEL,
  OASIS_WATER_LEVEL,
  type IslandEvalOut,
  type IslandFocusId,
} from "./topologies/island";
import {
  evaluateDesertBasinFloorFast,
  evaluateForeverMacroHorizonFast,
  evaluateHighwayWildLandFast,
  evaluateInfiniteHighwayX,
  evaluateInfiniteHighwayY,
  planForeverSectorCityAnchors,
} from "./topologies/highway";
import {
  evaluateRacetrackWildLandFast,
  generateRacetrackRoadNodes,
  TRACK_HALF_WIDTH,
} from "./topologies/racetrack";
import {
  C12_ROAD_HALF_WIDTH,
  evaluateC12WildLandFast,
  generateC12RoadNodes,
} from "./topologies/c12";

export type { RoadSamplePoint, RoadSignInstance, RoadSplitGoreSpec } from "./roadNetwork";
export {
  C12_ROAD_HALF_WIDTH,
  evaluateInfiniteHighwayX,
  evaluateInfiniteHighwayY,
  gradNoise2D,
  ISLAND_CAMERA_PRESETS,
  ISLAND_CHUNK_SEGMENTS,
  ISLAND_CHUNK_SIZE,
  ISLAND_DIAMETER,
  LAKE_WATER_LEVEL,
  OASIS_WATER_LEVEL,
  sharpRidged2,
  TRACK_HALF_WIDTH,
};
export type { GradSample, IslandFocusId };

export const CHUNK_SIZE = 320;
export const CHUNK_SEGMENTS = 64; // 5.0m exact SI grid step
export const CHUNK_VERTS = CHUNK_SEGMENTS + 1;
export const WATER_LEVEL = 0.0;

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
  for (let i = 0; i < 8; i++) out += SEED_ALPHABET[buf[i]! % SEED_ALPHABET.length];
  return out;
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

const _islandOut: IslandEvalOut = { h: 0, desert: 0, oasis: 0, lake: 0, snow: 0 };
const _roadHitScratch: NearestRoadHit = {
  sdf: Infinity,
  y: 0,
  rawDist: Infinity,
  halfWidth: C12_ROAD_HALF_WIDTH,
};

function evaluateWildLandFast(bank: SeedBank, mode: MapTopology, x: number, z: number): number {
  if (mode === "island") return evaluateIslandGeologyFast(bank, x, z, _islandOut).h;
  if (mode === "highway") return evaluateHighwayWildLandFast(bank, x, z);
  if (mode === "racetrack") return evaluateRacetrackWildLandFast(bank, x, z);
  return evaluateC12WildLandFast(bank, x, z);
}

/** Evaluates geological height at `(x, z)` in SI metres (`WATER_LEVEL = 0`). */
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
  if (mode === "island") return generateIslandRingNodes2D(seedInt);
  if (mode === "racetrack") return generateRacetrackRoadNodes(seedInt);
  if (mode === "c12") return generateC12RoadNodes();
  return [];
}

function appendBuildingPad(pads: LotPadOBB[], b: Building) {
  const f = poseToFloat(b.pose);
  const c = Math.cos(f.yaw);
  const s = Math.sin(f.yaw);
  const hw = b.width * SIDE_METRES * 0.5 + 1.1;
  const hd = b.depth * SIDE_METRES * 0.5 + 1.1;
  const reach = Math.hypot(hw, hd) + 28;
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
    minApronM: 12,
    maxEmbankmentTan: 0.42,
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
  const reach = Math.hypot(hw, hd) + 20;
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
    minApronM: 10,
    maxEmbankmentTan: 0.42,
    reach,
    reach2: reach * reach,
  });
}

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

/* ── Bounded LRU Chunk Memoization Cache (Incremental Sculpt + 2D Streaming) ── */
const MAX_CACHED_CHUNKS = 224;
const _chunkCache = new Map<string, TerrainChunkBuilt>();

function getCachedChunk(cacheKey: string): TerrainChunkBuilt | undefined {
  const hit = _chunkCache.get(cacheKey);
  if (hit) {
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
    const op = ops[i]!;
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
      const reach = Math.hypot(op.widthCells, op.depthCells) * RCI_CELL_METRES * 0.5 + 56;
      if (
        op.cx + reach >= minX &&
        op.cx - reach <= maxX &&
        op.cz + reach >= minZ &&
        op.cz - reach <= maxZ
      ) {
        parts += `|RCI${op.id}:${op.cx},${op.cz},${op.yawStep},${op.widthCells},${op.depthCells}`;
      }
    } else if (op.t === "city_fn") {
      const reach = 240;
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
  /** Active X chunk coordinate for 2D `(X, Z)` Forever Road streaming (default `0`). */
  activeChunkX?: number;
  /** Optional explicit subset of `[cx, cz]` chunk coordinates to build (used by Web Worker streaming). */
  onlyChunks?: ReadonlyArray<readonly [number, number]>;
}

/**
 * Deterministic Multi-Chunk Kolmogorov World Evaluator.
 * Supports full 2D `(activeChunkX, activeChunkZ)` streaming on Forever Road (`highway`),
 * smooth C1 cut/fill lot-pad embankments (`maxEmbankmentTan <= 0.35`), and unified Koota
 * crater structural collapse across both `@khr3/c12` pieces and split-grammar `.glb` cities.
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
  const activeChunkX = options?.activeChunkX ?? 0;

  const roadHalfWidth = mode === "racetrack" ? TRACK_HALF_WIDTH : C12_ROAD_HALF_WIDTH;
  const roadClosed = mode === "racetrack" || mode === "island";
  const roadNodes = generateDefaultRoadNodes(seedInt, mode);

  for (const op of ops) {
    if (op.t === "road" && op.i >= 0 && op.i < roadNodes.length) {
      roadNodes[op.i] = { x: op.x, z: op.z };
    }
  }

  const craterOps = ops.filter((o): o is Extract<MapOp, { t: "crater" }> => o.t === "crater");

  // 1. Construct Road Network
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
  const minShoulder = mode === "island" ? 24.0 : 14.0;
  const maxSlopeTan = Math.tan(mode === "island" ? 0.44 : 0.50);

  const indexedRoads = roadBranches.map((b) => ({ road: b.road, closed: b.closed }));
  const roadIndex =
    indexedRoads.length > 0 ? buildMultiRoadSpatialIndex(indexedRoads, verge, 3.5) : null;

  // 2. Plan `@khr3/c12` settlements & Split-Grammar Procedural Cities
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
    // Wide C1 smoothstep embankment apron (`minApronM = 28`, `maxEmbankmentTan = 0.34`, `reach = diag + 96`)
    const reach = Math.hypot(hw, hd) + Math.max(city.pad.blendM, 72) + 24;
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
      minApronM: 28,
      maxEmbankmentTan: 0.34,
      reach,
      reach2: reach * reach,
    });

    if (!includeVisuals) return;

    const blockedBuildingIds = new Set<string>();
    const blockedZones = new Set<string>();
    for (let i = 0; i < city.network.colliders.length; i++) {
      const col = city.network.colliders[i]!;
      if (!col.isGroundSlab && roadIndex) {
        const hit = roadIndex.nearest(col.x, col.z, _roadHitScratch);
        if (hit && hit.rawDist < hit.halfWidth + Math.hypot(col.hx, col.hz) + 1.0) {
          if (col.buildingId) blockedBuildingIds.add(col.buildingId);
          blockedZones.add(`${Math.round(col.x)}_${Math.round(col.z)}`);
          continue;
        }
      }
      cityColliders.push(col);
    }

    if (blockedBuildingIds.size > 0) {
      for (let i = cityColliders.length - 1; i >= 0; i--) {
        const bid = cityColliders[i]?.buildingId;
        if (bid && blockedBuildingIds.has(bid)) {
          cityColliders.splice(i, 1);
        }
      }
    }

    for (let i = 0; i < city.network.instances.length; i++) {
      const inst = city.network.instances[i]!;
      if (inst.buildingId && blockedBuildingIds.has(inst.buildingId)) continue;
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
      if (ov.buildingId && blockedBuildingIds.has(ov.buildingId)) continue;
      if (roadIndex) {
        const hit = roadIndex.nearest(ov.x, ov.z, _roadHitScratch);
        if (hit && hit.rawDist < hit.halfWidth + Math.min(ov.widthM, ov.depthM) * 0.45) {
          continue;
        }
      }
      cityLotOverlays.push(ov);
    }
  };

  const highwayMinActX = (activeChunkX - 2) * CHUNK_SIZE;
  const highwayMaxActX = (activeChunkX + 2) * CHUNK_SIZE;
  const highwayMinActZ = (activeChunkZ - 1) * CHUNK_SIZE;
  const highwayMaxActZ = (activeChunkZ + 4) * CHUNK_SIZE;

  if (mode === "c12") {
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
        craters: craterOps,
      });
      appendGeneratedCity(builtCity, emitCityVisuals);
      cityPadRects.push({
        cx: builtCity.pad.cx,
        cz: builtCity.pad.cz,
        hu: builtCity.pad.halfU + 2.0,
        hv: builtCity.pad.halfV + 2.0,
      });
    }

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
        const setback = halfD + 24;

        let chosenCx = 0;
        let chosenCz = 0;
        let chosenSide = 0;
        let bestScore = Infinity;

        for (const side of [1, -1]) {
          const candX = Math.round((smp.pos[0] + nx * side * setback) / 6) * 6;
          const candZ = Math.round((smp.pos[2] + nz * side * setback) / 6) * 6;
          const wildH = evaluateWildLandFast(bank, "island", candX, candZ);
          if (wildH < 2.2 || wildH > 42.0) continue;
          const hit = roadIndex?.nearest(candX, candZ, _roadHitScratch);
          if (hit && hit.rawDist < halfD + hit.halfWidth + 8.0) continue;

          let maxCornerDiff = Math.abs(wildH - smp.pos[1]);
          let underwaterOrCliff = false;
          for (const sx of [-1, 1]) {
            for (const sz of [-1, 1]) {
              const ch = evaluateWildLandFast(
                bank,
                "island",
                candX + sx * halfD * 0.85,
                candZ + sz * halfD * 0.85,
              );
              if (ch < 1.6 || ch > 48.0) underwaterOrCliff = true;
              maxCornerDiff = Math.max(maxCornerDiff, Math.abs(ch - smp.pos[1]));
            }
          }
          if (underwaterOrCliff) continue;

          if (maxCornerDiff < bestScore) {
            bestScore = maxCornerDiff;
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
            craters: craterOps,
          });
          appendGeneratedCity(city, emitCityVisuals);
        }
      }
    }
  } else if (mode === "highway") {
    const visBounds = {
      minX: highwayMinActX + 8,
      maxX: highwayMaxActX - 8,
      minZ: highwayMinActZ + 8,
      maxZ: highwayMaxActZ - 8,
    };
    for (const branch of roadBranches) {
      if (!branch.allowSettlement || branch.road.length < 220) continue;
      const midPos = branch.road.at(branch.road.length * 0.5).pos;
      const inVisWindow =
        midPos[0] >= highwayMinActX - 320 &&
        midPos[0] <= highwayMaxActX + 320 &&
        midPos[2] >= highwayMinActZ - 320 &&
        midPos[2] <= highwayMaxActZ + 320;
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

    const padZMin = (activeChunkZ - 2) * CHUNK_SIZE - 180;
    const padZMax = (activeChunkZ + 5) * CHUNK_SIZE + 180;
    const kStart = Math.floor(padZMin / FOREVER_SECTOR_LEN);
    const kEnd = Math.floor(padZMax / FOREVER_SECTOR_LEN);

    const anchors = planForeverSectorCityAnchors({
      seedInt,
      bank,
      kStart,
      kEnd,
      roadIndex,
      existingPads: lotPads,
    });

    for (const anchor of anchors) {
      const margin = Math.max(anchor.halfW, anchor.halfD) + 18;
      const inVis =
        anchor.cx + margin >= highwayMinActX &&
        anchor.cx - margin <= highwayMaxActX &&
        anchor.cz + margin >= highwayMinActZ &&
        anchor.cz - margin <= highwayMaxActZ;
      const city = generateProceduralCity({
        id: anchor.id,
        seedInt: anchor.seedInt,
        preset: anchor.preset,
        cx: anchor.cx,
        cz: anchor.cz,
        yawStep: anchor.yawStep,
        groundY: anchor.groundY,
        blocksU: anchor.blocksU,
        blocksV: anchor.blocksV,
        withEntrySpurV: true,
        craters: craterOps,
      });
      appendGeneratedCity(city, emitCityVisuals && inVis);
    }
  }

  // User-stamped Cities-as-Functions (`t === "city_fn"`)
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
      craters: craterOps,
    });
    appendGeneratedCity(userCity, emitCityVisuals);
  }

  // User-stamped `@khr3/c12` Settlement Tiers (`t === "c12_tier"`)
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

  // User-zoned SimCity RCI Districts (`t === "rci_zone"`)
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
    const reach = Math.hypot(hw, hd) + 56;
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
      minApronM: 20,
      maxEmbankmentTan: 0.36,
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

  // SimCity bulldozer rule: clear pre-existing settlements inside newly zoned RCI OBBs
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
      const bulldozedIds = new Set<string>();
      for (const ov of cityLotOverlays) {
        if (ov.buildingId && insideAnyZonedObb(ov.x, ov.z)) bulldozedIds.add(ov.buildingId);
      }
      const keptInst = cityInstances.filter(
        (inst) =>
          !(inst.buildingId && bulldozedIds.has(inst.buildingId)) &&
          !insideAnyZonedObb(inst.x, inst.z),
      );
      cityInstances.length = 0;
      cityInstances.push(...keptInst);
      const keptCol = cityColliders.filter(
        (col) =>
          !(col.buildingId && bulldozedIds.has(col.buildingId)) &&
          !insideAnyZonedObb(col.x, col.z),
      );
      cityColliders.length = 0;
      cityColliders.push(...keptCol);
      const keptOv = cityLotOverlays.filter(
        (ov) =>
          !(ov.buildingId && bulldozedIds.has(ov.buildingId)) &&
          !insideAnyZonedObb(ov.x, ov.z),
      );
      cityLotOverlays.length = 0;
      cityLotOverlays.push(...keptOv);
    }
  }

  const sculptOps = ops.filter((o): o is Extract<MapOp, { t: "sculpt" }> => o.t === "sculpt");
  const valheimOps = ops.filter(
    (o): o is Extract<MapOp, { t: "valheim_stroke" }> => o.t === "valheim_stroke",
  );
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
      if (mode === "highway") {
        desert = h > 560 ? 1.0 - smoothstep(560, 680, h) : 1.0;
        snow = h > 540 ? smoothstep(540, 680, h) : 0.0;
      }
    }

    let roadMask = 0;
    let onAsphaltCore = false;
    if (roadIndex) {
      const nr = roadIndex.nearest(x, z, _roadHitScratch);
      if (nr) {
        onAsphaltCore = nr.rawDist <= nr.halfWidth + 1.15;
        if (nr.sdf <= 0) {
          h = nr.y;
          roadMask =
            nr.rawDist <= nr.halfWidth + 2.6
              ? 1.0
              : Math.max(0, 1.0 - (nr.rawDist - (nr.halfWidth + 2.6)) / 3.2);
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

    if (!onAsphaltCore && lotPads.length > 0) {
      h = gradeLotPads(x, z, h, maxSlopeTan);
    }

    for (let i = 0; i < localSculpts.length; i++) {
      const sc = localSculpts[i]!;
      const dx = x - sc.x;
      const dz = z - sc.z;
      const d2 = dx * dx + dz * dz;
      if (d2 < sc.r * sc.r) {
        const w = smoothstep(1, 0, Math.sqrt(d2) / sc.r);
        h += sc.d * w;
      }
    }

    for (let i = 0; i < localZones.length; i++) {
      const zo = localZones[i]!;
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

  for (const po of c12PieceOps) {
    c12Pieces.push({
      id: po.pieceId,
      kind: po.kind,
      pose: poseFromJSON(po.pose),
    });
  }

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

  // 3. Determine active chunk grid (including 2D `[activeChunkX - 2 .. activeChunkX + 1] × [activeChunkZ - 1 .. activeChunkZ + 3]` on Forever Road!)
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
    worldSpanX = 1280;
    worldSpanZ = 1600;
    for (let cz = activeChunkZ - 1; cz <= activeChunkZ + 3; cz++) {
      for (let cx = activeChunkX - 2; cx <= activeChunkX + 1; cx++) {
        chunkCoords.push([cx, cz]);
      }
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
            ? evaluateSurfaceInto(
                vo.points[0]![0],
                vo.points[0]![1],
                _surfScratch,
                chunkSculpts,
                chunkZones,
                false,
              ).h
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
        const dhdx = (paddedH[pRow + pj + 1]! - paddedH[pRow + pj - 1]!) * invTwoStepM;
        const dhdz = (paddedH[pRowU + pj]! - paddedH[pRowD + pj]!) * invTwoStepM;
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

  // 4. Inland Hydrological Basins & Boat Berth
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

  // 5. Spawn Point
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
    const rawHwyX = evaluateInfiniteHighwayX(seedInt, z0);
    const x0 =
      rawHwyX >= highwayMinActX + 24 && rawHwyX <= highwayMaxActX - 24
        ? rawHwyX
        : activeChunkX * CHUNK_SIZE;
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
    const minX = highwayMinActX + 1.5;
    const maxX = highwayMaxActX - 1.5;
    const minZ = highwayMinActZ + 1.5;
    const maxZ = highwayMaxActZ - 1.5;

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
            minX: highwayMinActX + 20,
            maxX: highwayMaxActX - 20,
            minZ: highwayMinActZ + 20,
            maxZ: highwayMaxActZ - 20,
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

  const combinedCityAndRci: PlannedRciNetwork = options?.onlyChunks
    ? { instances: [], colliders: [], lotOverlays: [] }
    : {
        instances: [...cityInstances, ...zonedRciNetwork.instances],
        colliders: [...cityColliders, ...zonedRciNetwork.colliders],
        lotOverlays: [...cityLotOverlays, ...zonedRciNetwork.lotOverlays],
      };

  // Whole-building structural collapse across Split-Grammar & RCI `.glb` buildings on Koota craters!
  let rciNetwork: PlannedRciNetwork =
    craterOps.length > 0 && !options?.onlyChunks
      ? solveRciCraterDestruction(combinedCityAndRci, craterOps).surviving
      : combinedCityAndRci;

  if (mode === "highway" && rciNetwork.instances.length > 0) {
    const minX = highwayMinActX + 2;
    const maxX = highwayMaxActX - 2;
    const minZ = highwayMinActZ + 2;
    const maxZ = highwayMaxActZ - 2;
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
    const cur = samples[i]!;
    if (i > 0) {
      const prev = samples[i - 1]!;
      arc += Math.hypot(cur.x - prev.x, cur.z - prev.z);
    }
    const lx = cur.tz;
    const lz = -cur.tx;
    const vCoord = arc / (halfWidth * 2.2);

    for (let k = 0; k < vertsPerRow; k++) {
      const vIdx = (i * vertsPerRow + k) * 3;
      const lat = latOffsets[k]!;
      positions[vIdx] = cur.x + lx * lat;
      positions[vIdx + 1] = cur.y + yOffsets[k]!;
      positions[vIdx + 2] = cur.z + lz * lat;

      const uIdx = (i * vertsPerRow + k) * 2;
      uvs[uIdx] = uCoords[k]!;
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

/** Pre-seeds the main-thread chunk cache from Web Worker streamed `TerrainChunkBuilt` payloads. */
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
