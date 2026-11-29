import * as THREE from "three";
import { transposeHeightfieldForRapier } from "@khr3/core";
import { childSeed, mulberry32, seedFrom } from "@khr3/roads";
import {
  buildFootprint,
  instanceBatches,
  latticePose,
  planSettlement,
  SIDE_METRES,
  type InstanceBatch,
  type PlacedPiece,
  type RoadLike,
  type RoadSampleLike,
} from "@khr3/c12";
import type { MapOp, MapTopology, ZoneCode } from "../types/protocol";

export const MAP_SIZE = 256; // SI metres
export const GRID_RES = 160; // 160x160 cells -> 25,921 vertices
export const VERTS = GRID_RES + 1;
export const WATER_LEVEL = 1.6;
/** Exact 6.0m road width = 2x C12 3.0m (SIDE_METRES) cyclotomic tiles */
export const C12_ROAD_HALF_WIDTH = SIDE_METRES; // 3.0m halfWidth => 6.0m road
export const TRACK_HALF_WIDTH = 5.2; // 10.4m racetrack width

const ALPHABET = "123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ"; // Base35 (no '0')

export function sanitizeSeed(raw: string): string {
  return raw
    .toUpperCase()
    .replace(/0/g, "O")
    .replace(/[^1-9A-Z]/g, "")
    .slice(0, 8);
}

export function randomSeed(): string {
  let out = "";
  for (let i = 0; i < 8; i++) {
    out += ALPHABET[Math.floor(Math.random() * ALPHABET.length)];
  }
  return out;
}

export class SeededNoise2D {
  private perm = new Uint8Array(512);
  private gradX = new Float32Array(256);
  private gradY = new Float32Array(256);

  constructor(seedInt: number) {
    const rng = mulberry32(seedInt);
    const p = new Uint8Array(256);
    for (let i = 0; i < 256; i++) {
      p[i] = i;
      const a = rng() * Math.PI * 2;
      this.gradX[i] = Math.cos(a);
      this.gradY[i] = Math.sin(a);
    }
    for (let i = 255; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      const tmp = p[i];
      p[i] = p[j];
      p[j] = tmp;
    }
    for (let i = 0; i < 512; i++) this.perm[i] = p[i & 255];
  }

  sample(x: number, y: number): number {
    const X = Math.floor(x);
    const Y = Math.floor(y);
    const xf = x - X;
    const yf = y - Y;
    const u = xf * xf * xf * (xf * (xf * 6 - 15) + 10);
    const v = yf * yf * yf * (yf * (yf * 6 - 15) + 10);

    const aa = this.perm[(this.perm[X & 255] + (Y & 255)) & 255];
    const ab = this.perm[(this.perm[X & 255] + ((Y + 1) & 255)) & 255];
    const ba = this.perm[(this.perm[(X + 1) & 255] + (Y & 255)) & 255];
    const bb = this.perm[(this.perm[(X + 1) & 255] + ((Y + 1) & 255)) & 255];

    const d00 = this.gradX[aa] * xf + this.gradY[aa] * yf;
    const d10 = this.gradX[ba] * (xf - 1) + this.gradY[ba] * yf;
    const d01 = this.gradX[ab] * xf + this.gradY[ab] * (yf - 1);
    const d11 = this.gradX[bb] * (xf - 1) + this.gradY[bb] * (yf - 1);

    const x1 = d00 + u * (d10 - d00);
    const x2 = d01 + u * (d11 - d01);
    return x1 + v * (x2 - x1);
  }

  fbm(x: number, y: number, octaves = 5): number {
    let sum = 0;
    let amp = 0.5;
    let freq = 1;
    let norm = 0;
    for (let i = 0; i < octaves; i++) {
      sum += this.sample(x * freq, y * freq) * amp;
      norm += amp;
      amp *= 0.5;
      freq *= 2.03;
    }
    return sum / norm;
  }

  ridged(x: number, y: number, octaves = 4): number {
    let sum = 0;
    let amp = 0.5;
    let freq = 1;
    let weight = 1;
    for (let i = 0; i < octaves; i++) {
      let n = 1.0 - Math.abs(this.sample(x * freq, y * freq));
      n = n * n * weight;
      weight = Math.min(1, Math.max(0, n * 1.8));
      sum += n * amp;
      freq *= 2.12;
      amp *= 0.48;
    }
    return sum;
  }
}

export interface RoadNode2D {
  x: number;
  z: number;
}

export interface ZonePlacement {
  id: string;
  code: ZoneCode;
  x: number;
  z: number;
  y: number;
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

export interface BuiltTerrain {
  heights: Float32Array;
  roadMask: Float32Array;
  zoneMask: Float32Array;
  rapierHeights: Float32Array;
  roadSamples: THREE.Vector3[];
  roadHalfWidth: number;
  roadClosed: boolean;
  roadLike: RoadLike;
  roadNodes: RoadNode2D[];
  causewaySamples: THREE.Vector3[];
  portalPose: { pos: [number, number, number]; rotY: number } | null;
  c12Batches: InstanceBatch[];
  zones: ZonePlacement[];
  trees: ClutterInstance[];
  boulders: ClutterInstance[];
  spawnPoint: [number, number, number];
}

function smoothstep(e0: number, e1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

/**
 * Wraps any sampled 3D spline into @khr3/c12's standard `RoadLike` contract
 * so arbitrary external road or racetrack splines plug directly into C12 settlements and terrain grading.
 */
export function createSplineRoadLike(
  samples: readonly THREE.Vector3[],
  halfWidth: number,
  closed: boolean,
): RoadLike {
  const cumLen: number[] = [0];
  for (let i = 1; i < samples.length; i++) {
    cumLen.push(cumLen[i - 1] + samples[i].distanceTo(samples[i - 1]));
  }
  const totalLen = Math.max(1e-3, cumLen[cumLen.length - 1] ?? 1);

  return {
    halfWidth,
    length: totalLen,
    at(sRaw: number): RoadSampleLike {
      const s = closed
        ? ((sRaw % totalLen) + totalLen) % totalLen
        : Math.max(0, Math.min(totalLen, sRaw));

      let lo = 0;
      let hi = cumLen.length - 1;
      while (lo < hi - 1) {
        const mid = (lo + hi) >> 1;
        if (cumLen[mid] <= s) lo = mid;
        else hi = mid;
      }

      const segLen = Math.max(1e-5, cumLen[hi] - cumLen[lo]);
      const t = (s - cumLen[lo]) / segLen;
      const a = samples[lo];
      const b = samples[hi];

      const px = a.x + (b.x - a.x) * t;
      const py = a.y + (b.y - a.y) * t;
      const pz = a.z + (b.z - a.z) * t;

      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const dHorizontal = Math.hypot(dx, dz) || 1;
      const tx = dx / dHorizontal;
      const tz = dz / dHorizontal;
      // Right-handed +Y up: yaw=0 faces +Z with left toward +X => left = [tz, 0, -tx]
      return {
        s,
        pos: [px, py, pz],
        tangent: [tx, 0, tz],
        left: [tz, 0, -tx],
      };
    },
  };
}

export function generateDefaultRoadNodes(seed: string, mode: MapTopology): RoadNode2D[] {
  const rng = mulberry32(childSeed(seedFrom(seed), `spline-${mode}`));

  if (mode === "highway") {
    // Infinite deterministic straight-forever highway spline
    const nodes: RoadNode2D[] = [];
    const count = 9;
    for (let i = 0; i < count; i++) {
      const t = i / (count - 1);
      const z = (t - 0.5) * (MAP_SIZE * 0.98);
      const x = (rng() - 0.5) * 4.2 * Math.sin(t * Math.PI);
      nodes.push({ x, z });
    }
    return nodes;
  }

  if (mode === "c12") {
    // C12 SimCity straight central 6m avenue (2x3m C12 tiles) aligned on lattice
    const nodes: RoadNode2D[] = [];
    const count = 7;
    for (let i = 0; i < count; i++) {
      const t = i / (count - 1);
      nodes.push({ x: 0, z: (t - 0.5) * 210 });
    }
    return nodes;
  }

  if (mode === "racetrack") {
    // Technical GP racetrack with long main straight, hairpin, S-chicane, and sweeper
    const count = 12;
    const nodes: RoadNode2D[] = [];
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2;
      const harmonic = 1 + 0.24 * Math.cos(2 * a) + 0.14 * Math.sin(3 * a + rng() * 1.5);
      const r = 74 * harmonic + (rng() - 0.5) * 14;
      nodes.push({ x: Math.cos(a) * r, z: Math.sin(a) * r });
    }
    return nodes;
  }

  // 'island' (and fallback) -> Tutorial / Home Hub Island closed ring road
  const count = 12;
  const baseR = MAP_SIZE * 0.275;
  const nodes: RoadNode2D[] = [];
  for (let i = 0; i < count; i++) {
    const a = (i / count) * Math.PI * 2 - Math.PI * 0.5; // Node 0 at due north (0, -R)
    const radialJitter = i === 0 ? baseR : baseR + (rng() - 0.5) * 22;
    const angJitter = i === 0 ? a : a + (rng() - 0.5) * 0.14;
    nodes.push({
      x: Math.cos(angJitter) * radialJitter,
      z: Math.sin(angJitter) * radialJitter,
    });
  }
  return nodes;
}

export function evaluateBaseHeight(
  noise: SeededNoise2D,
  wx: number,
  wz: number,
  mode: MapTopology,
  scrollZ = 0,
): number {
  if (mode === "c12") {
    // Gentle terrace basin for SimCity C12 cyclotomic urban planning
    const edgeRise = smoothstep(78, 124, Math.max(Math.abs(wx), Math.abs(wz))) * 9.5;
    return 3.0 + noise.fbm(wx * 0.01, wz * 0.01, 3) * 0.45 + edgeRise;
  }

  const z = wz + scrollZ;
  const warpX = noise.fbm(wx * 0.0085 + 11.3, z * 0.0085 - 7.1, 3) * 24;
  const warpZ = noise.fbm(wx * 0.0085 - 5.4, z * 0.0085 + 19.7, 3) * 24;
  const px = wx + warpX;
  const pz = z + warpZ;

  if (mode === "highway") {
    // The Long Drive: deterministic infinite desert/mesa corridor along Z
    const corridor = smoothstep(9, 54, Math.abs(wx));
    const rolling = noise.fbm(px * 0.011, pz * 0.011, 5) * 9.0;
    const ridges = noise.ridged(px * 0.0095, pz * 0.0095, 4) * 24.5;
    const rawMesa = Math.max(0, rolling + ridges * corridor);
    const mod = ((rawMesa % 4.5) + 4.5) % 4.5;
    const terrace = Math.floor(rawMesa / 4.5) * 4.5 + smoothstep(0.15, 0.85, mod / 4.5) * 4.5;
    const desertFloor = 3.2 + noise.fbm(wx * 0.014, z * 0.014, 3) * 2.4;
    return desertFloor + (terrace * 0.65 + rawMesa * 0.35) * corridor;
  }

  if (mode === "racetrack") {
    // Rolling alpine motorsport valley
    const radial = Math.hypot(wx, wz) / (MAP_SIZE * 0.48);
    const bowl = smoothstep(0.62, 1.05, radial) * 18.0;
    const hills = (noise.fbm(px * 0.009, pz * 0.009, 4) * 0.5 + 0.5) * 8.5;
    return 3.4 + hills * 0.65 + bowl;
  }

  // 'island' -> Home Hub / Tutorial Island surrounded by ocean
  const nx = wx / (MAP_SIZE * 0.46);
  const nz = z / (MAP_SIZE * 0.46);
  const dist = Math.sqrt(nx * nx + nz * nz);
  const coastNoise = noise.fbm(wx * 0.014 + 3.1, z * 0.014 - 2.7, 4) * 0.22;
  const islandMask = 1.0 - smoothstep(0.56, 1.0, dist + coastNoise);

  const foothills = (noise.fbm(px * 0.011, pz * 0.011, 5) * 0.5 + 0.5) * 14.0;
  const centralMask = 1.0 - smoothstep(0.1, 0.58, dist);
  const alpine = noise.ridged(px * 0.0125, pz * 0.0125, 4) * 30.0 * (0.22 + 0.78 * centralMask);
  const combined = foothills + alpine;
  const terraced = combined * 0.8 + (Math.round(combined * 0.35) / 0.35) * 0.2;

  const seabed = -4.6;
  return seabed + (terraced + 4.6) * islandMask;
}

function gradeSplineIntoTerrain(
  samples: readonly THREE.Vector3[],
  halfWidth: number,
  shoulder: number,
  heights: Float32Array,
  roadMask: Float32Array,
) {
  const half = MAP_SIZE * 0.5;
  const step = MAP_SIZE / GRID_RES;
  const totalInfluence = halfWidth + shoulder;
  const infSq = totalInfluence * totalInfluence;

  for (let s = 0; s < samples.length - 1; s++) {
    const a = samples[s];
    const b = samples[s + 1];
    const abx = b.x - a.x;
    const abz = b.z - a.z;
    const abLenSq = abx * abx + abz * abz + 1e-6;

    const minX = Math.max(0, Math.floor((Math.min(a.x, b.x) - totalInfluence + half) / step));
    const maxX = Math.min(GRID_RES, Math.ceil((Math.max(a.x, b.x) + totalInfluence + half) / step));
    const minZ = Math.max(0, Math.floor((Math.min(a.z, b.z) - totalInfluence + half) / step));
    const maxZ = Math.min(GRID_RES, Math.ceil((Math.max(a.z, b.z) + totalInfluence + half) / step));

    for (let iz = minZ; iz <= maxZ; iz++) {
      const wz = -half + iz * step;
      for (let ix = minX; ix <= maxX; ix++) {
        const wx = -half + ix * step;
        const t = Math.max(0, Math.min(1, ((wx - a.x) * abx + (wz - a.z) * abz) / abLenSq));
        const cx = a.x + abx * t;
        const cz = a.z + abz * t;
        const dSq = (wx - cx) * (wx - cx) + (wz - cz) * (wz - cz);
        if (dSq >= infSq) continue;

        const dist = Math.sqrt(dSq);
        const blend = 1.0 - smoothstep(halfWidth * 0.88, totalInfluence, dist);
        const idx = iz * VERTS + ix;
        if (blend > roadMask[idx]) {
          const targetY = a.y + (b.y - a.y) * t - 0.04;
          heights[idx] = heights[idx] * (1 - blend) + targetY * blend;
          roadMask[idx] = blend;
        }
      }
    }
  }
}

export function buildKolmogorovTerrain(
  seed: string,
  mode: MapTopology,
  ops: MapOp[],
  scrollZ = 0,
  externalRoadPlugin?: RoadLike,
): BuiltTerrain {
  const cleanSeed = sanitizeSeed(seed) || "K7M9P2QR";
  const baseSeedInt = seedFrom(cleanSeed);
  const noise = new SeededNoise2D(baseSeedInt);

  const heights = new Float32Array(VERTS * VERTS);
  const roadMask = new Float32Array(VERTS * VERTS);
  const zoneMask = new Float32Array(VERTS * VERTS);

  const half = MAP_SIZE * 0.5;
  const step = MAP_SIZE / GRID_RES;

  for (let iz = 0; iz < VERTS; iz++) {
    const wz = -half + iz * step;
    for (let ix = 0; ix < VERTS; ix++) {
      const wx = -half + ix * step;
      heights[iz * VERTS + ix] = evaluateBaseHeight(noise, wx, wz, mode, scrollZ);
    }
  }

  const roadNodes = generateDefaultRoadNodes(cleanSeed, mode);
  const rawZones: Array<Extract<MapOp, { t: "zone" }>> = [];

  for (const op of ops) {
    if (op.t === "sculpt") {
      const rSq = op.r * op.r;
      const minX = Math.max(0, Math.floor((op.x - op.r + half) / step));
      const maxX = Math.min(GRID_RES, Math.ceil((op.x + op.r + half) / step));
      const minZ = Math.max(0, Math.floor((op.z - op.r + half) / step));
      const maxZ = Math.min(GRID_RES, Math.ceil((op.z + op.r + half) / step));
      for (let iz = minZ; iz <= maxZ; iz++) {
        const wz = -half + iz * step;
        const dz = wz - op.z;
        for (let ix = minX; ix <= maxX; ix++) {
          const wx = -half + ix * step;
          const dx = wx - op.x;
          const dSq = dx * dx + dz * dz;
          if (dSq < rSq) {
            const w = 1 - Math.sqrt(dSq) / op.r;
            heights[iz * VERTS + ix] += op.d * w * w * (3 - 2 * w);
          }
        }
      }
    } else if (op.t === "road") {
      if (roadNodes[op.i]) roadNodes[op.i] = { x: op.x, z: op.z };
    } else if (op.t === "zone") {
      rawZones.push(op);
    }
  }

  const sampleGridHeight = (wx: number, wz: number): number => {
    const fx = Math.max(0, Math.min(GRID_RES - 0.001, (wx + half) / step));
    const fz = Math.max(0, Math.min(GRID_RES - 0.001, (wz + half) / step));
    const x0 = Math.floor(fx);
    const z0 = Math.floor(fz);
    const tx = fx - x0;
    const tz = fz - z0;
    const h00 = heights[z0 * VERTS + x0];
    const h10 = heights[z0 * VERTS + x0 + 1];
    const h01 = heights[(z0 + 1) * VERTS + x0];
    const h11 = heights[(z0 + 1) * VERTS + x0 + 1];
    return (h00 * (1 - tx) + h10 * tx) * (1 - tz) + (h01 * (1 - tx) + h11 * tx) * tz;
  };

  const roadClosed = mode === "island" || mode === "racetrack";
  const roadHalfWidth =
    externalRoadPlugin?.halfWidth ??
    (mode === "racetrack" ? TRACK_HALF_WIDTH : C12_ROAD_HALF_WIDTH);

  let roadSamples: THREE.Vector3[];
  if (externalRoadPlugin) {
    const count = 200;
    roadSamples = [];
    for (let i = 0; i <= count; i++) {
      const s = (i / count) * externalRoadPlugin.length;
      const pt = externalRoadPlugin.at(s).pos;
      roadSamples.push(new THREE.Vector3(pt[0], pt[1], pt[2]));
    }
  } else {
    const ctrlPts = roadNodes.map((n) => new THREE.Vector3(n.x, 0, n.z));
    const curve = new THREE.CatmullRomCurve3(ctrlPts, roadClosed, "centripetal", 0.5);
    const sampleCount = roadClosed ? 220 : 180;
    roadSamples = curve.getSpacedPoints(sampleCount);

    const minRoadY = WATER_LEVEL + 1.0;
    let smoothY = roadSamples.map((p) =>
      mode === "c12" ? 3.0 : Math.max(minRoadY, sampleGridHeight(p.x, p.z)),
    );
    const passes = mode === "racetrack" ? 8 : 5;
    const len = smoothY.length;
    for (let pass = 0; pass < passes; pass++) {
      const next = new Array<number>(len);
      for (let i = 0; i < len; i++) {
        let acc = 0;
        let count = 0;
        for (let k = -4; k <= 4; k++) {
          const idx = roadClosed
            ? (i + k + len) % len
            : Math.max(0, Math.min(len - 1, i + k));
          acc += smoothY[idx];
          count++;
        }
        next[i] = Math.max(minRoadY, acc / count);
      }
      smoothY = next;
    }
    for (let i = 0; i < len; i++) roadSamples[i].y = smoothY[i];
  }

  gradeSplineIntoTerrain(roadSamples, roadHalfWidth, 5.4, heights, roadMask);

  // Island Causeway Bridge & Portal linking Home Hub Island -> Forever Highway ("The Long Drive")
  const causewaySamples: THREE.Vector3[] = [];
  let portalPose: { pos: [number, number, number]; rotY: number } | null = null;
  if (mode === "island" && roadSamples.length > 0) {
    const start = roadSamples[0];
    const end = new THREE.Vector3(0, WATER_LEVEL + 2.4, -108);
    for (let i = 0; i <= 28; i++) {
      const t = i / 28;
      causewaySamples.push(
        new THREE.Vector3(
          start.x + (end.x - start.x) * t,
          start.y + (end.y - start.y) * smoothstep(0, 1, t),
          start.z + (end.z - start.z) * t,
        ),
      );
    }
    gradeSplineIntoTerrain(causewaySamples, C12_ROAD_HALF_WIDTH, 4.2, heights, roadMask);
    portalPose = { pos: [end.x, end.y, end.z], rotY: 0 };
  }

  const roadLike = externalRoadPlugin ?? createSplineRoadLike(roadSamples, roadHalfWidth, roadClosed);

  // @khr3/c12 Procedural Settlement + Stamped SimCity C12 Buildings
  const c12Pieces: PlacedPiece[] = [];
  if (mode === "c12") {
    const settlement = planSettlement(roadLike, "town", baseSeedInt, { setback: 3 });
    for (const p of settlement.pieces) {
      c12Pieces.push(p);
    }
  }

  const effectiveRawZones: Array<Extract<MapOp, { t: "zone" }>> =
    rawZones.length > 0
      ? rawZones
      : mode === "island"
        ? [
            {
              id: "hub-khr3-c12",
              t: "zone",
              code: "KHR3-C12",
              x: 24,
              z: 18,
              rot: Math.atan2(-24, -18),
              r: 14,
            },
          ]
        : [];

  const zones: ZonePlacement[] = [];
  for (const zop of effectiveRawZones) {
    if (zop.code === "C12") {
      // Snap to 0.25m C12 lattice and 30-deg SO(3) yaw (0..11)
      const baseY = mode === "c12" ? 3.0 : Math.max(WATER_LEVEL + 1.2, Math.round(sampleGridHeight(zop.x, zop.z) * 4) / 4);
      const xSteps = Math.round(zop.x / 0.25);
      const zSteps = Math.round(zop.z / 0.25);
      const ySteps = Math.round(baseY / 0.25);
      const yawIdx = (((Math.round((zop.rot / (Math.PI / 6))) % 12) + 12) % 12);
      const storeys = 1 + (Math.abs(xSteps + zSteps) % 3);
      const bldg = buildFootprint(zop.id, latticePose(xSteps - 6, zSteps - 6, yawIdx, ySteps), 2, 2, storeys);
      for (const p of bldg.pieces) c12Pieces.push(p);

      // Level terrain pad under stamped C12 building
      const padR = 8.5;
      const outerR = 13.5;
      const minX = Math.max(0, Math.floor((zop.x - outerR + half) / step));
      const maxX = Math.min(GRID_RES, Math.ceil((zop.x + outerR + half) / step));
      const minZ = Math.max(0, Math.floor((zop.z - outerR + half) / step));
      const maxZ = Math.min(GRID_RES, Math.ceil((zop.z + outerR + half) / step));
      for (let iz = minZ; iz <= maxZ; iz++) {
        const wz = -half + iz * step;
        for (let ix = minX; ix <= maxX; ix++) {
          const wx = -half + ix * step;
          const dist = Math.hypot(wx - zop.x, wz - zop.z);
          if (dist >= outerR) continue;
          const blend = 1.0 - smoothstep(padR, outerR, dist);
          const idx = iz * VERTS + ix;
          heights[idx] = heights[idx] * (1 - blend) + baseY * blend;
          zoneMask[idx] = Math.max(zoneMask[idx], blend);
        }
      }
      continue;
    }

    const baseY = Math.max(WATER_LEVEL + 1.4, sampleGridHeight(zop.x, zop.z));
    zones.push({ id: zop.id, code: zop.code, x: zop.x, z: zop.z, y: baseY, rot: zop.rot, r: zop.r });

    const padR = zop.r;
    const outerR = padR + 7.0;
    const cosR = Math.cos(-zop.rot);
    const sinR = Math.sin(-zop.rot);
    const minX = Math.max(0, Math.floor((zop.x - outerR + half) / step));
    const maxX = Math.min(GRID_RES, Math.ceil((zop.x + outerR + half) / step));
    const minZ = Math.max(0, Math.floor((zop.z - outerR + half) / step));
    const maxZ = Math.min(GRID_RES, Math.ceil((zop.z + outerR + half) / step));

    for (let iz = minZ; iz <= maxZ; iz++) {
      const wz = -half + iz * step;
      for (let ix = minX; ix <= maxX; ix++) {
        const wx = -half + ix * step;
        const dx = wx - zop.x;
        const dz = wz - zop.z;
        const dist = Math.hypot(dx, dz);
        if (dist >= outerR) continue;

        const blend = 1.0 - smoothstep(padR * 0.74, outerR, dist);
        const idx = iz * VERTS + ix;
        const lx = dx * cosR - dz * sinR;
        const lz = dx * sinR + dz * cosR;

        let targetH = baseY;
        if ((zop.code === "KHR3" || zop.code === "KHR3-C12") && lz < -1.5 && Math.abs(lx) < 4.8) {
          targetH = baseY - smoothstep(-1.5, -padR * 0.85, lz) * (zop.code === "KHR3-C12" ? 6.2 : 4.2);
        } else if (zop.code === "SHAFT" && dist < padR * 0.45) {
          targetH = baseY - 7.5 * (1 - dist / (padR * 0.45));
        }

        heights[idx] = heights[idx] * (1 - blend) + targetH * blend;
        zoneMask[idx] = Math.max(zoneMask[idx], blend);
      }
    }
  }

  const c12Batches = c12Pieces.length > 0 ? instanceBatches(c12Pieces) : [];

  // Deterministic biome clutter (outside road, zone, and C12 urban core)
  const trees: ClutterInstance[] = [];
  const boulders: ClutterInstance[] = [];
  if (mode !== "c12") {
    const clutterRng = mulberry32(childSeed(baseSeedInt, `clutter-${Math.round(scrollZ)}`));
    const treeAttempts = mode === "island" ? 300 : mode === "racetrack" ? 180 : 120;
    for (let i = 0; i < treeAttempts; i++) {
      const wx = (clutterRng() - 0.5) * (MAP_SIZE * 0.9);
      const wz = (clutterRng() - 0.5) * (MAP_SIZE * 0.9);
      const fx = Math.round(((wx + half) / MAP_SIZE) * GRID_RES);
      const fz = Math.round(((wz + half) / MAP_SIZE) * GRID_RES);
      const idx = Math.max(0, Math.min(VERTS * VERTS - 1, fz * VERTS + fx));
      if (roadMask[idx] > 0.04 || zoneMask[idx] > 0.04) continue;

      const y = sampleGridHeight(wx, wz);
      const slope =
        Math.hypot(sampleGridHeight(wx + 1.5, wz) - y, sampleGridHeight(wx, wz + 1.5) - y) / 1.5;

      if (mode !== "highway" && y > WATER_LEVEL + 2.4 && y < 21.5 && slope < 0.55) {
        trees.push({
          x: wx,
          y,
          z: wz,
          scale: 0.8 + clutterRng() * 0.45,
          rotY: clutterRng() * Math.PI * 2,
          tint: (clutterRng() - 0.5) * 0.14,
        });
      } else if (mode === "highway" && Math.abs(wx) > 16 && y > 3.0 && y < 14.0 && slope < 0.45) {
        trees.push({
          x: wx,
          y,
          z: wz,
          scale: 0.65 + clutterRng() * 0.35,
          rotY: clutterRng() * Math.PI * 2,
          tint: 0.08 + clutterRng() * 0.1,
        });
      }
    }

    for (let i = 0; i < 130; i++) {
      const wx = (clutterRng() - 0.5) * (MAP_SIZE * 0.92);
      const wz = (clutterRng() - 0.5) * (MAP_SIZE * 0.92);
      const fx = Math.round(((wx + half) / MAP_SIZE) * GRID_RES);
      const fz = Math.round(((wz + half) / MAP_SIZE) * GRID_RES);
      const idx = Math.max(0, Math.min(VERTS * VERTS - 1, fz * VERTS + fx));
      if (roadMask[idx] > 0.06 || zoneMask[idx] > 0.06) continue;
      const y = sampleGridHeight(wx, wz);
      if (y > WATER_LEVEL - 0.3 && y < 26.0) {
        boulders.push({
          x: wx,
          y: y - 0.15,
          z: wz,
          scale: 0.7 + clutterRng() * 1.2,
          rotY: clutterRng() * Math.PI * 2,
          tint: (clutterRng() - 0.5) * 0.12,
        });
      }
    }
  }

  const rapierHeights = transposeHeightfieldForRapier(heights, GRID_RES, GRID_RES);
  const sp = roadSamples[Math.floor(roadSamples.length * 0.5)] ?? new THREE.Vector3(0, 4, 0);
  const spawnPoint: [number, number, number] = [sp.x, sp.y + 1.8, sp.z];

  return {
    heights,
    roadMask,
    zoneMask,
    rapierHeights,
    roadSamples,
    roadHalfWidth,
    roadClosed,
    roadLike,
    roadNodes,
    causewaySamples,
    portalPose,
    c12Batches,
    zones,
    trees,
    boulders,
    spawnPoint,
  };
}

export function buildRoadRibbonGeometry(
  samples: readonly THREE.Vector3[],
  halfWidth: number,
  closed: boolean,
): THREE.BufferGeometry {
  const n = samples.length;
  const positions = new Float32Array(n * 2 * 3);
  const normals = new Float32Array(n * 2 * 3);
  const uvs = new Float32Array(n * 2 * 2);
  const indices: number[] = [];

  const up = new THREE.Vector3(0, 1, 0);
  const tangent = new THREE.Vector3();
  const side = new THREE.Vector3();
  let distAccum = 0;

  for (let i = 0; i < n; i++) {
    const prev = samples[i === 0 ? (closed ? n - 2 : 0) : i - 1];
    const curr = samples[i];
    const next = samples[i === n - 1 ? (closed ? 1 : n - 1) : i + 1];
    if (i > 0) distAccum += curr.distanceTo(samples[i - 1]);

    tangent.subVectors(next, prev).normalize();
    side.crossVectors(up, tangent).normalize();

    const yLift = curr.y + 0.09;
    const vIdx = i * 2;
    positions[vIdx * 3] = curr.x - side.x * halfWidth;
    positions[vIdx * 3 + 1] = yLift;
    positions[vIdx * 3 + 2] = curr.z - side.z * halfWidth;

    positions[(vIdx + 1) * 3] = curr.x + side.x * halfWidth;
    positions[(vIdx + 1) * 3 + 1] = yLift;
    positions[(vIdx + 1) * 3 + 2] = curr.z + side.z * halfWidth;

    normals[vIdx * 3 + 1] = 1;
    normals[(vIdx + 1) * 3 + 1] = 1;

    uvs[vIdx * 2] = 0;
    uvs[vIdx * 2 + 1] = distAccum * 0.14;
    uvs[(vIdx + 1) * 2] = 1;
    uvs[(vIdx + 1) * 2 + 1] = distAccum * 0.14;

    if (i < n - 1) {
      const a = vIdx;
      const b = vIdx + 1;
      const c = vIdx + 2;
      const d = vIdx + 3;
      indices.push(a, c, b, b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geo.setAttribute("normal", new THREE.BufferAttribute(normals, 3));
  geo.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return geo;
}
