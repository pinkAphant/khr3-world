import {
  poseToFloat,
  toFloat,
  worldSockets,
  type PieceKind,
  type PlacedPiece,
} from "@khr3/c12";
import type { DirtyGridRegion } from "./heightfield";
import type {
  PlannedRciNetwork,
  RciColliderBox,
  RciGlbPlacement,
  RciLotOverlayDecal,
} from "./rciZoning";
import type { ValheimBrushMode } from "../types/protocol";

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = (x - edge0) / (edge1 - edge0);
  const c = t < 0 ? 0 : t > 1 ? 1 : t;
  return c * c * (3 - 2 * c);
}

/* ── 1. Analytical Crater & Ejecta Rim Profile ───────────────────────────── */

export interface CraterSample {
  heightDelta: number;
  scorch: number;
}

const _craterScratch: CraterSample = { heightDelta: 0, scorch: 0 };

/**
 * Evaluates a physical explosive crater bowl (`-depth * (1 - u^2)` inside `u < 0.82`)
 * surrounded by a raised ejecta lip (`0.82 <= u < 1.24`) and radial scorch falloff (`[0..1]`).
 */
export function evaluateCraterProfile(
  distM: number,
  radiusM: number,
  depthM: number,
  out: CraterSample = _craterScratch,
): CraterSample {
  const outer = radiusM * 1.24;
  if (radiusM <= 0.1 || distM >= outer) {
    out.heightDelta = 0;
    out.scorch = 0;
    return out;
  }

  const u = distM / radiusM;
  if (u < 0.82) {
    const t = u / 0.82;
    // Smooth parabolic-quartic bowl with flat floor transition into steep crater wall
    const bowl = 1.0 - t * t * (0.65 + 0.35 * t * t);
    const lipJoin = smoothstep(0.68, 0.82, u) * (depthM * 0.19);
    out.heightDelta = -depthM * bowl + lipJoin;
  } else {
    const rimT = (u - 0.82) / 0.42; // [0..1] across ejecta lip
    const rimWave = Math.sin(Math.PI * Math.min(1, Math.max(0, rimT)));
    out.heightDelta = depthM * 0.19 * rimWave * (1.0 - 0.35 * rimT);
  }

  out.scorch = Math.max(0, Math.min(1, 1.0 - smoothstep(0.18, 1.16, u)));
  return out;
}

/* ── 2. Localized Per-Chunk Valheim Brush & Crater Delta Operators ───────── */

export interface ChunkGridSpec {
  originX: number;
  originZ: number;
  size: number;
  segments: number;
}

function computeChunkBrushBounds(
  chunk: ChunkGridSpec,
  wx: number,
  wz: number,
  reachM: number,
): DirtyGridRegion | null {
  const step = chunk.size / chunk.segments;
  const minCol = Math.max(0, Math.floor((wx - reachM - chunk.originX) / step));
  const maxCol = Math.min(chunk.segments, Math.ceil((wx + reachM - chunk.originX) / step));
  const minRow = Math.max(0, Math.floor((wz - reachM - chunk.originZ) / step));
  const maxRow = Math.min(chunk.segments, Math.ceil((wz + reachM - chunk.originZ) / step));
  if (minCol > maxCol || minRow > maxRow) return null;
  return { minCol, maxCol, minRow, maxRow };
}

let _smoothScratch = new Float32Array(128 * 128);

/**
 * Applies a single Valheim-style localized height-delta stamp (`raise`, `lower`, `flatten`, `smooth`)
 * directly into `deltaRowHeights` over the `1..4` overlapping chunks (`< 0.3 ms` per stamp).
 * Returns the dirty vertex rectangle if any vertex inside `chunk` was touched, or `null` otherwise.
 */
export function applyValheimBrushToChunk(params: {
  chunk: ChunkGridSpec;
  baseRowHeights: Float32Array;
  deltaRowHeights: Float32Array;
  mode: ValheimBrushMode;
  wx: number;
  wz: number;
  radiusM: number;
  strength: number;
  targetY: number;
}): DirtyGridRegion | null {
  const {
    chunk,
    baseRowHeights,
    deltaRowHeights,
    mode,
    wx,
    wz,
    radiusM,
    strength,
    targetY,
  } = params;
  if (radiusM <= 0.1) return null;

  const region = computeChunkBrushBounds(chunk, wx, wz, radiusM);
  if (!region) return null;

  const stride = chunk.segments + 1;
  const step = chunk.size / chunk.segments;
  const r2 = radiusM * radiusM;

  if (mode === "smooth") {
    const total = stride * stride;
    if (_smoothScratch.length < total) {
      _smoothScratch = new Float32Array(total);
    }
    const padMinR = Math.max(0, region.minRow - 1);
    const padMaxR = Math.min(chunk.segments, region.maxRow + 1);
    const padMinC = Math.max(0, region.minCol - 1);
    const padMaxC = Math.min(chunk.segments, region.maxCol + 1);

    for (let r = padMinR; r <= padMaxR; r++) {
      const rowOff = r * stride;
      for (let c = padMinC; c <= padMaxC; c++) {
        const idx = rowOff + c;
        _smoothScratch[idx] = (baseRowHeights[idx] ?? 0) + (deltaRowHeights[idx] ?? 0);
      }
    }

    const blendRate = Math.min(0.85, Math.max(0.08, strength * 0.08));
    let touched = false;
    for (let r = region.minRow; r <= region.maxRow; r++) {
      const vz = chunk.originZ + r * step;
      const dz = vz - wz;
      const rowOff = r * stride;
      const rD = Math.max(0, r - 1) * stride;
      const rU = Math.min(chunk.segments, r + 1) * stride;
      for (let c = region.minCol; c <= region.maxCol; c++) {
        const vx = chunk.originX + c * step;
        const dx = vx - wx;
        const d2 = dx * dx + dz * dz;
        if (d2 >= r2) continue;

        const w = (1.0 - smoothstep(0.0, 1.0, Math.sqrt(d2) / radiusM)) * blendRate;
        const cL = Math.max(0, c - 1);
        const cR = Math.min(chunk.segments, c + 1);
        const avg =
          (_smoothScratch[rD + cL]! +
            _smoothScratch[rD + c]! * 2 +
            _smoothScratch[rD + cR]! +
            _smoothScratch[rowOff + cL]! * 2 +
            _smoothScratch[rowOff + c]! * 4 +
            _smoothScratch[rowOff + cR]! * 2 +
            _smoothScratch[rU + cL]! +
            _smoothScratch[rU + c]! * 2 +
            _smoothScratch[rU + cR]!) *
          (1 / 16);

        const idx = rowOff + c;
        const curH = _smoothScratch[idx]!;
        const nextH = curH + (avg - curH) * w;
        deltaRowHeights[idx] = nextH - (baseRowHeights[idx] ?? 0);
        touched = true;
      }
    }
    return touched ? region : null;
  }

  let touched = false;
  const flattenRate = Math.min(0.92, Math.max(0.18, strength * 0.1));

  for (let r = region.minRow; r <= region.maxRow; r++) {
    const vz = chunk.originZ + r * step;
    const dz = vz - wz;
    const rowOff = r * stride;
    for (let c = region.minCol; c <= region.maxCol; c++) {
      const vx = chunk.originX + c * step;
      const dx = vx - wx;
      const d2 = dx * dx + dz * dz;
      if (d2 >= r2) continue;

      const u = Math.sqrt(d2) / radiusM;
      const idx = rowOff + c;
      const baseH = baseRowHeights[idx] ?? 0;
      const curH = baseH + (deltaRowHeights[idx] ?? 0);

      if (mode === "flatten") {
        // Valheim Hoe Level: flat inner terrace (`u <= 0.52`) + smooth outer ramp shoulder
        const w = (u <= 0.52 ? 1.0 : 1.0 - smoothstep(0.52, 1.0, u)) * flattenRate;
        const nextH = curH + (targetY - curH) * w;
        deltaRowHeights[idx] = nextH - baseH;
      } else {
        const sign = mode === "lower" ? -1 : 1;
        const falloff = 1.0 - smoothstep(0.0, 1.0, u);
        deltaRowHeights[idx] = (deltaRowHeights[idx] ?? 0) + sign * strength * falloff;
      }
      touched = true;
    }
  }

  return touched ? region : null;
}

/**
 * Carves an analytical Koota explosive crater + raised ejecta rim + scorch weight mask into a chunk's
 * `deltaRowHeights` and `scorchWeights` buffers.
 */
export function applyCraterToChunk(params: {
  chunk: ChunkGridSpec;
  deltaRowHeights: Float32Array;
  scorchWeights: Float32Array;
  wx: number;
  wz: number;
  radiusM: number;
  depthM: number;
}): DirtyGridRegion | null {
  const { chunk, deltaRowHeights, scorchWeights, wx, wz, radiusM, depthM } = params;
  const outer = radiusM * 1.25;
  const region = computeChunkBrushBounds(chunk, wx, wz, outer);
  if (!region) return null;

  const stride = chunk.segments + 1;
  const step = chunk.size / chunk.segments;
  let touched = false;

  for (let r = region.minRow; r <= region.maxRow; r++) {
    const vz = chunk.originZ + r * step;
    const dz = vz - wz;
    const rowOff = r * stride;
    for (let c = region.minCol; c <= region.maxCol; c++) {
      const vx = chunk.originX + c * step;
      const dx = vx - wx;
      const dist = Math.hypot(dx, dz);
      if (dist >= outer) continue;

      const prof = evaluateCraterProfile(dist, radiusM, depthM, _craterScratch);
      const idx = rowOff + c;
      deltaRowHeights[idx] = (deltaRowHeights[idx] ?? 0) + prof.heightDelta;
      scorchWeights[idx] = Math.min(1, Math.max(scorchWeights[idx] ?? 0, prof.scorch));
      touched = true;
    }
  }

  return touched ? region : null;
}

/**
 * Syncs `baseRowHeights + deltaRowHeights` into a column-major `Float32Array` ready for
 * `@khr3/core` `<KhrHeightfield>` Rapier physics collider updates.
 */
export function syncChunkRapierColumnHeights(
  baseRowHeights: Float32Array,
  deltaRowHeights: Float32Array | null,
  segments: number,
  outColMajor?: Float32Array,
): Float32Array {
  const stride = segments + 1;
  const total = stride * stride;
  const dst = outColMajor && outColMajor.length === total ? outColMajor : new Float32Array(total);
  for (let zRow = 0; zRow <= segments; zRow++) {
    const rowBase = zRow * stride;
    for (let xCol = 0; xCol <= segments; xCol++) {
      const idx = rowBase + xCol;
      dst[xCol * stride + zRow] =
        (baseRowHeights[idx] ?? 0) + (deltaRowHeights ? (deltaRowHeights[idx] ?? 0) : 0);
    }
  }
  return dst;
}

/* ── 3. @khr3/c12 Socket Foundation-Support BFS Structural Collapse ──────── */

export interface CollapsedDebrisPiece {
  id: string;
  kind: PieceKind;
  position: [number, number, number];
  yawRad: number;
  linvel: [number, number, number];
  angvel: [number, number, number];
}

export interface C12CollapseResult {
  surviving: PlacedPiece[];
  collapsed: CollapsedDebrisPiece[];
}

function isGroundFoundationKind(kind: PieceKind): boolean {
  return kind === "FoundationSquare" || kind === "FoundationTriangle" || kind === "Street";
}

function quantSocketKey(x: number, y: number, z: number): string {
  // 0.35m spatial bucket for exact cyclotomic C12 socket coincidence
  const qx = Math.round(x / 0.35);
  const qy = Math.round(y / 0.35);
  const qz = Math.round(z / 0.35);
  return `${qx},${qy},${qz}`;
}

/**
 * Solves structural integrity across placed `@khr3/c12` pieces after a destructive crater blast:
 * 1. Pieces inside the primary blast core (`dist <= crater.radius * 0.92`) detach immediately.
 * 2. Builds a socket-coincidence & vertical-load adjacency graph across remaining pieces using
 *    `@khr3/c12` `worldSockets(piece.kind, piece.pose)`.
 * 3. Runs BFS starting from ground-supported foundations (`FoundationSquare`, `FoundationTriangle`,
 *    `Street`, or ground-seated walls/stairs) whose underlying terrain has NOT been excavated away
 *    by `> 0.32 m`.
 * 4. Any piece unreachable from an intact ground foundation collapses into dynamic physics debris
 *    with deterministic radial blast impulse & tumble spin.
 */
export function solveC12StructuralCollapse(params: {
  pieces: readonly PlacedPiece[];
  crater: { x: number; y: number; z: number; radius: number; depth: number };
  samplePostBlastGround: (x: number, z: number) => number;
}): C12CollapseResult {
  const { pieces, crater, samplePostBlastGround } = params;
  if (pieces.length === 0) return { surviving: [], collapsed: [] };

  const n = pieces.length;
  const posX = new Float64Array(n);
  const posY = new Float64Array(n);
  const posZ = new Float64Array(n);
  const yawRad = new Float64Array(n);
  const destroyedByBlast = new Uint8Array(n);

  const blastCoreR = crater.radius * 0.92;
  const influenceR = crater.radius * 2.8 + 24.0;
  let anyNearBlast = false;

  for (let i = 0; i < n; i++) {
    const p = pieces[i]!;
    const f = poseToFloat(p.pose);
    posX[i] = f.position[0];
    posY[i] = f.position[1];
    posZ[i] = f.position[2];
    yawRad[i] = f.yaw;

    const dx = f.position[0] - crater.x;
    const dz = f.position[2] - crater.z;
    const dy = f.position[1] - crater.y;
    const dXZ = Math.hypot(dx, dz);
    const d3 = Math.hypot(dXZ, dy * 0.65);

    if (dXZ <= influenceR) anyNearBlast = true;
    if (d3 <= blastCoreR) {
      destroyedByBlast[i] = 1;
    }
  }

  if (!anyNearBlast) {
    return { surviving: pieces.slice(), collapsed: [] };
  }

  // Only graph-solve pieces inside `influenceR` (faraway settlements stay untouched in O(1))
  const activeIndices: number[] = [];
  const farSurviving: PlacedPiece[] = [];
  for (let i = 0; i < n; i++) {
    const dXZ = Math.hypot(posX[i]! - crater.x, posZ[i]! - crater.z);
    if (dXZ > influenceR) {
      farSurviving.push(pieces[i]!);
    } else {
      activeIndices.push(i);
    }
  }

  const m = activeIndices.length;
  const adj: number[][] = Array.from({ length: m }, () => []);
  const socketBuckets = new Map<string, number[]>();
  const cellColumnBuckets = new Map<string, number[]>();

  const linkPair = (aLocal: number, bLocal: number) => {
    if (aLocal === bLocal) return;
    const listA = adj[aLocal]!;
    if (!listA.includes(bLocal)) {
      listA.push(bLocal);
      adj[bLocal]!.push(aLocal);
    }
  };

  for (let li = 0; li < m; li++) {
    const gi = activeIndices[li]!;
    if (destroyedByBlast[gi]) continue;
    const piece = pieces[gi]!;

    // 1. Exact @khr3/c12 worldSockets coincidence (connects Foundation <-> Wall <-> Floor <-> Roof <-> Doorway)
    const socks = worldSockets(piece.kind, piece.pose);
    for (let s = 0; s < socks.length; s++) {
      const mid = socks[s]!.mid;
      const sx = toFloat(mid.x);
      const sy = toFloat(mid.y);
      const sz = toFloat(mid.z);
      const key = quantSocketKey(sx, sy, sz);
      let bucket = socketBuckets.get(key);
      if (!bucket) {
        bucket = [];
        socketBuckets.set(key, bucket);
      } else {
        for (let k = 0; k < bucket.length; k++) {
          linkPair(li, bucket[k]!);
        }
      }
      bucket.push(li);
    }

    // 2.Piece origin + vertical 3m storey column coupling (connects DoorLeaf/Stairs/Roof to supporting cell)
    const colKey = `${Math.round(posX[gi]! / 1.5)},${Math.round(posZ[gi]! / 1.5)}`;
    let colBucket = cellColumnBuckets.get(colKey);
    if (!colBucket) {
      colBucket = [];
      cellColumnBuckets.set(colKey, colBucket);
    } else {
      for (let k = 0; k < colBucket.length; k++) {
        const otherLocal = colBucket[k]!;
        const otherGlobal = activeIndices[otherLocal]!;
        if (Math.abs(posY[gi]! - posY[otherGlobal]!) <= 3.35) {
          linkPair(li, otherLocal);
        }
      }
    }
    colBucket.push(li);
  }

  // Seed BFS from surviving ground-anchored foundations whose underlying soil wasn't excavated away!
  const supported = new Uint8Array(m);
  const queue: number[] = [];

  for (let li = 0; li < m; li++) {
    const gi = activeIndices[li]!;
    if (destroyedByBlast[gi]) continue;
    const piece = pieces[gi]!;
    const groundY = samplePostBlastGround(posX[gi]!, posZ[gi]!);
    const gapAboveGround = posY[gi]! - groundY;

    // Grounded if piece sits within 0.38m of post-blast terrain (if crater dropped ground >0.38m, anchor is lost!)
    const hasIntactSoilSupport = gapAboveGround >= -1.6 && gapAboveGround <= 0.38;
    if (hasIntactSoilSupport && (isGroundFoundationKind(piece.kind) || gapAboveGround <= 0.22)) {
      supported[li] = 1;
      queue.push(li);
    }
  }

  let qHead = 0;
  while (qHead < queue.length) {
    const cur = queue[qHead++]!;
    const neighbors = adj[cur]!;
    for (let k = 0; k < neighbors.length; k++) {
      const nb = neighbors[k]!;
      if (!supported[nb]) {
        supported[nb] = 1;
        queue.push(nb);
      }
    }
  }

  const surviving = farSurviving;
  const collapsed: CollapsedDebrisPiece[] = [];

  for (let li = 0; li < m; li++) {
    const gi = activeIndices[li]!;
    const piece = pieces[gi]!;
    if (!destroyedByBlast[gi] && supported[li]) {
      surviving.push(piece);
      continue;
    }

    const px = posX[gi]!;
    const py = posY[gi]!;
    const pz = posZ[gi]!;
    const dx = px - crater.x;
    const dz = pz - crater.z;
    const dXZ = Math.hypot(dx, dz);
    const dirX = dXZ > 0.05 ? dx / dXZ : Math.cos(gi * 2.399);
    const dirZ = dXZ > 0.05 ? dz / dXZ : Math.sin(gi * 2.399);

    const proximity = Math.max(0, 1.0 - dXZ / Math.max(1, crater.radius * 1.65));
    const directBlast = destroyedByBlast[gi] === 1;
    const speedOut = directBlast ? 4.5 + proximity * 13.5 : 1.4 + proximity * 3.8;
    const speedUp = directBlast ? 4.2 + proximity * 10.5 : 0.8 + proximity * 2.2;

    // Deterministic angular tumble from piece index + blast radial cross product
    const spinScale = directBlast ? 3.4 : 1.6;
    const angX = -dirZ * spinScale + Math.sin(gi * 1.7) * 0.8;
    const angY = Math.cos(gi * 3.1) * 1.4;
    const angZ = dirX * spinScale + Math.cos(gi * 2.3) * 0.8;

    collapsed.push({
      id: piece.id,
      kind: piece.kind,
      position: [px, py + 0.35, pz],
      yawRad: yawRad[gi]!,
      linvel: [dirX * speedOut, speedUp, dirZ * speedOut],
      angvel: [angX, angY, angZ],
    });
  }

  return { surviving, collapsed };
}

/* ── 4. Split-Grammar & SimCity RCI `.glb` Building Crater Destruction ─────── */

export interface RciDebrisFragment {
  id: string;
  asset: string;
  position: [number, number, number];
  rotY: number;
  hx: number;
  hy: number;
  hz: number;
  color: string;
  linvel: [number, number, number];
  angvel: [number, number, number];
}

export interface RciCraterDestructionResult {
  surviving: PlannedRciNetwork;
  collapsedFragments: RciDebrisFragment[];
}

function clipGroundSlabColliderAgainstCrater(
  slab: RciColliderBox,
  cr: { x: number; z: number; r: number },
): RciColliderBox[] {
  const c = Math.cos(slab.rotY);
  const s = Math.sin(slab.rotY);
  const dx = cr.x - slab.x;
  const dz = cr.z - slab.z;
  // Project crater center into slab local frame (X = longitudinal/width, Z = lateral/depth)
  const lx = dx * c - dz * s;
  const lz = dx * s + dz * c;
  const holeR = cr.r * 0.96;

  if (slab.hx >= slab.hz) {
    if (Math.abs(lz) > slab.hz + holeR || Math.abs(lx) > slab.hx + holeR) {
      return [slab];
    }
    const halfCut = Math.sqrt(
      Math.max(0, (holeR + slab.hz * 0.35) * (holeR + slab.hz * 0.35) - lz * lz * 0.5),
    );
    const cutStart = lx - halfCut;
    const cutEnd = lx + halfCut;
    const out: RciColliderBox[] = [];
    if (cutStart - -slab.hx >= 1.2) {
      const a0 = -slab.hx;
      const a1 = Math.min(slab.hx, cutStart);
      const mid = (a0 + a1) * 0.5;
      out.push({
        ...slab,
        x: slab.x + c * mid,
        z: slab.z - s * mid,
        hx: (a1 - a0) * 0.5,
      });
    }
    if (slab.hx - cutEnd >= 1.2) {
      const b0 = Math.max(-slab.hx, cutEnd);
      const b1 = slab.hx;
      const mid = (b0 + b1) * 0.5;
      out.push({
        ...slab,
        x: slab.x + c * mid,
        z: slab.z - s * mid,
        hx: (b1 - b0) * 0.5,
      });
    }
    return out;
  } else {
    if (Math.abs(lx) > slab.hx + holeR || Math.abs(lz) > slab.hz + holeR) {
      return [slab];
    }
    const halfCut = Math.sqrt(
      Math.max(0, (holeR + slab.hx * 0.35) * (holeR + slab.hx * 0.35) - lx * lx * 0.5),
    );
    const cutStart = lz - halfCut;
    const cutEnd = lz + halfCut;
    const out: RciColliderBox[] = [];
    if (cutStart - -slab.hz >= 1.2) {
      const a0 = -slab.hz;
      const a1 = Math.min(slab.hz, cutStart);
      const mid = (a0 + a1) * 0.5;
      out.push({
        ...slab,
        x: slab.x + s * mid,
        z: slab.z + c * mid,
        hz: (a1 - a0) * 0.5,
      });
    }
    if (slab.hz - cutEnd >= 1.2) {
      const b0 = Math.max(-slab.hz, cutEnd);
      const b1 = slab.hz;
      const mid = (b0 + b1) * 0.5;
      out.push({
        ...slab,
        x: slab.x + s * mid,
        z: slab.z + c * mid,
        hz: (b1 - b0) * 0.5,
      });
    }
    return out;
  }
}

function estimateFragmentHalfExtents(inst: RciGlbPlacement): [number, number, number, string] {
  const a = inst.asset;
  if (a.includes("floor_9x9")) return [2.4, 0.22, 2.4, "#8a9199"];
  if (a.includes("floor_6x6")) return [1.8, 0.22, 1.8, "#8e969e"];
  if (a.includes("curtain") || a.includes("glass")) return [1.35, 1.25, 0.22, "#6c8ea8"];
  if (a.includes("wall") || a.includes("door")) return [1.35, 1.25, 0.24, "#b9a894"];
  if (a.includes("roof")) return [1.35, 0.35, 1.35, "#5c646d"];
  if (a.startsWith("R_") || a.startsWith("S_")) return [1.4, 0.16, 1.4, "#4b5158"];
  if (inst.archetype === "industrial") return [1.4, 0.95, 1.2, "#8f7a66"];
  if (inst.archetype === "commercial") return [1.25, 0.9, 1.1, "#7b8fa1"];
  return [1.15, 0.85, 1.05, "#b39c82"];
}

/**
 * Collapses entire multi-storey Split-Grammar & RCI `.glb` buildings (`buildingId`) whose
 * footprint, wall colliders, or modules intersect any Koota crater blast (`cr.r * 1.04`),
 * interval-clips continuous avenue ground-slab colliders so crater bowls stay physically open,
 * and emits deterministic dynamic rigid-body debris fragments (`collapsedFragments`).
 */
export function solveRciCraterDestruction(
  network: PlannedRciNetwork,
  craters: ReadonlyArray<{ x: number; z: number; r: number; depth?: number }>,
  maxFragments = 24,
): RciCraterDestructionResult {
  if (
    craters.length === 0 ||
    (network.instances.length === 0 &&
      network.colliders.length === 0 &&
      network.lotOverlays.length === 0)
  ) {
    return { surviving: network, collapsedFragments: [] };
  }

  const collapsedBuildingIds = new Set<string>();

  const hitsAnyCrater = (wx: number, wz: number, padM: number): { x: number; z: number; r: number } | null => {
    for (let i = 0; i < craters.length; i++) {
      const cr = craters[i]!;
      const reach = cr.r * 1.04 + padM;
      const dx = wx - cr.x;
      const dz = wz - cr.z;
      if (dx * dx + dz * dz <= reach * reach) return cr;
    }
    return null;
  };

  for (let i = 0; i < network.lotOverlays.length; i++) {
    const ov = network.lotOverlays[i]!;
    if (!ov.buildingId) continue;
    const padR = Math.min(ov.widthM, ov.depthM) * 0.42;
    if (hitsAnyCrater(ov.x, ov.z, padR)) {
      collapsedBuildingIds.add(ov.buildingId);
    }
  }

  for (let i = 0; i < network.colliders.length; i++) {
    const col = network.colliders[i]!;
    if (col.isGroundSlab || !col.buildingId || collapsedBuildingIds.has(col.buildingId)) continue;
    const padR = Math.min(4.5, Math.hypot(col.hx, col.hz) * 0.75);
    if (hitsAnyCrater(col.x, col.z, padR)) {
      collapsedBuildingIds.add(col.buildingId);
    }
  }

  for (let i = 0; i < network.instances.length; i++) {
    const inst = network.instances[i]!;
    if (!inst.buildingId || collapsedBuildingIds.has(inst.buildingId)) continue;
    if (hitsAnyCrater(inst.x, inst.z, 1.45)) {
      collapsedBuildingIds.add(inst.buildingId);
    }
  }

  const survivingInstances: RciGlbPlacement[] = [];
  const rawCollapsedInstances: Array<{
    inst: RciGlbPlacement;
    crater: { x: number; z: number; r: number };
    idx: number;
  }> = [];

  const nearestCraterFor = (wx: number, wz: number): { x: number; z: number; r: number } => {
    let best = craters[0]!;
    let bestD2 = Infinity;
    for (let i = 0; i < craters.length; i++) {
      const cr = craters[i]!;
      const d2 = (wx - cr.x) * (wx - cr.x) + (wz - cr.z) * (wz - cr.z);
      if (d2 < bestD2) {
        bestD2 = d2;
        best = cr;
      }
    }
    return best;
  };

  for (let i = 0; i < network.instances.length; i++) {
    const inst = network.instances[i]!;
    const isCollapsedBuilding = Boolean(inst.buildingId && collapsedBuildingIds.has(inst.buildingId));
    const directCrater = !isCollapsedBuilding ? hitsAnyCrater(inst.x, inst.z, -0.06 * (craters[0]?.r ?? 0)) : null;

    let hitStreetOrProp: { x: number; z: number; r: number } | null = directCrater;
    if (!isCollapsedBuilding && !hitStreetOrProp) {
      for (let c = 0; c < craters.length; c++) {
        const cr = craters[c]!;
        const rLim = cr.r * 0.94;
        const dx = inst.x - cr.x;
        const dz = inst.z - cr.z;
        if (dx * dx + dz * dz <= rLim * rLim) {
          hitStreetOrProp = cr;
          break;
        }
      }
    }

    if (isCollapsedBuilding || hitStreetOrProp) {
      rawCollapsedInstances.push({
        inst,
        crater: hitStreetOrProp ?? nearestCraterFor(inst.x, inst.z),
        idx: i,
      });
    } else {
      survivingInstances.push(inst);
    }
  }

  let survivingColliders: RciColliderBox[] = [];
  for (let i = 0; i < network.colliders.length; i++) {
    const col = network.colliders[i]!;
    if (col.isGroundSlab) {
      let pieces: RciColliderBox[] = [col];
      for (let c = 0; c < craters.length && pieces.length > 0; c++) {
        const cr = craters[c]!;
        const nextPieces: RciColliderBox[] = [];
        for (let p = 0; p < pieces.length; p++) {
          nextPieces.push(...clipGroundSlabColliderAgainstCrater(pieces[p]!, cr));
        }
        pieces = nextPieces;
      }
      survivingColliders.push(...pieces);
      continue;
    }

    if (col.buildingId && collapsedBuildingIds.has(col.buildingId)) {
      continue;
    }
    if (hitsAnyCrater(col.x, col.z, 0.5)) {
      continue;
    }
    survivingColliders.push(col);
  }

  const survivingOverlays: RciLotOverlayDecal[] = [];
  for (let i = 0; i < network.lotOverlays.length; i++) {
    const ov = network.lotOverlays[i]!;
    if (ov.buildingId && collapsedBuildingIds.has(ov.buildingId)) continue;
    if (hitsAnyCrater(ov.x, ov.z, 0)) continue;
    survivingOverlays.push(ov);
  }

  // Downsample structural collapsed instances deterministically so Koota spawns crisp, performant dynamic debris
  const structuralCandidates = rawCollapsedInstances.filter(
    ({ inst }) => !inst.asset.startsWith("S_") && !inst.asset.includes("column_3m"),
  );
  const pool = structuralCandidates.length > 0 ? structuralCandidates : rawCollapsedInstances;
  const stride = Math.max(1, Math.ceil(pool.length / Math.max(1, maxFragments)));
  const collapsedFragments: RciDebrisFragment[] = [];

  for (let p = 0; p < pool.length && collapsedFragments.length < maxFragments; p += stride) {
    const { inst, crater, idx } = pool[p]!;
    const dx = inst.x - crater.x;
    const dz = inst.z - crater.z;
    const dXZ = Math.hypot(dx, dz);
    const dirX = dXZ > 0.08 ? dx / dXZ : Math.cos(idx * 2.399);
    const dirZ = dXZ > 0.08 ? dz / dXZ : Math.sin(idx * 2.399);
    const proximity = Math.max(0.15, 1.0 - dXZ / Math.max(1, crater.r * 1.8));
    const speedOut = 3.6 + proximity * 11.5;
    const speedUp = 3.2 + proximity * 8.8 + Math.min(4.0, Math.max(0, inst.y - 3.0) * 0.18);
    const spin = 2.4 + proximity * 2.0;
    const [hx, hy, hz, color] = estimateFragmentHalfExtents(inst);

    collapsedFragments.push({
      id: `rci-debris-${idx}-${Math.round(inst.x * 10)}_${Math.round(inst.y * 10)}`,
      asset: inst.asset,
      position: [inst.x, inst.y + Math.max(0.45, hy), inst.z],
      rotY: inst.rotY,
      hx,
      hy,
      hz,
      color,
      linvel: [dirX * speedOut, speedUp, dirZ * speedOut],
      angvel: [
        -dirZ * spin + Math.sin(idx * 1.7) * 0.9,
        Math.cos(idx * 2.9) * 1.5,
        dirX * spin + Math.cos(idx * 2.1) * 0.9,
      ],
    });
  }

  return {
    surviving: {
      instances: survivingInstances,
      colliders: survivingColliders,
      lotOverlays: survivingOverlays,
    },
    collapsedFragments,
  };
}

