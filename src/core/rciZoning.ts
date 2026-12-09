import {
  SIDE_METRES,
  toFloat,
  wrapYaw,
  yawCos,
  yawRadians,
  yawSin,
} from "@khr3/c12";
import { childSeed, mulberry32 } from "@khr3/roads";
import type { RciArchetype, RciStyleFilter } from "../types/protocol";
import { compileSplitGrammarBuilding } from "./cityGenerator";

export const RCI_CELL_METRES = SIDE_METRES; // 3.0 m exact @khr3/c12 module
export const RCI_STREET_METRES = SIDE_METRES * 2; // 6.0 m 2-lane C12 street tile
export const RCI_MIN_CELLS = 8; // 24 m minimum zoned lot span (6m street + 3m sidewalk + 15m parcels)
export const RCI_DEFAULT_TAP_CELLS = 12; // 36 m × 36 m single-click / reticle stamp block
export const RCI_MAX_CELLS = 32; // 96 m × 96 m single drag span

export interface C12CyclotomicBasis {
  readonly yawStep: number;
  readonly yawRad: number;
  /** Exact @khr3/c12 local +X (`yawLeft`) unit vector `(cos θ, -sin θ)` */
  readonly ux: number;
  readonly uz: number;
  /** Exact @khr3/c12 local +Z (`yawForward`) unit vector `(sin θ, cos θ)` */
  readonly vx: number;
  readonly vz: number;
}

export interface SnappedRciZoneBox {
  readonly cx: number;
  readonly cz: number;
  readonly yawStep: number;
  readonly yawRad: number;
  readonly widthCells: number;
  readonly depthCells: number;
  readonly widthM: number;
  readonly depthM: number;
  readonly ux: number;
  readonly uz: number;
  readonly vx: number;
  readonly vz: number;
  /** Minimum cell index in cyclotomic `(u, v)` lattice (3.0m units, always even for 6m street phase-lock) */
  readonly uCell0: number;
  readonly vCell0: number;
}

export interface RciZoneOpInput {
  readonly id: string;
  readonly archetype: RciArchetype;
  readonly style: RciStyleFilter;
  readonly cx: number;
  readonly cz: number;
  readonly yawStep: number;
  readonly widthCells: number;
  readonly depthCells: number;
  readonly groundY: number;
}

export interface RciGlbPlacement {
  readonly asset: string;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly rotY: number;
  readonly zoneId: string;
  readonly archetype: RciArchetype;
  readonly subStyle: string;
  readonly buildingId?: string;
}

export interface RciColliderBox {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly rotY: number;
  readonly hx: number;
  readonly hy: number;
  readonly hz: number;
  readonly zoneId: string;
  readonly buildingId?: string;
  readonly isGroundSlab?: boolean;
}

export interface RciLotOverlayDecal {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly rotY: number;
  readonly widthM: number;
  readonly depthM: number;
  readonly archetype: RciArchetype;
  readonly subStyle: string;
  readonly zoneId: string;
  readonly buildingId?: string;
}

export interface PlannedRciNetwork {
  readonly instances: RciGlbPlacement[];
  readonly colliders: RciColliderBox[];
  readonly lotOverlays: RciLotOverlayDecal[];
}

export interface RciPreviewCell {
  readonly x: number;
  readonly z: number;
  readonly rotY: number;
  readonly sizeU: number;
  readonly sizeV: number;
  readonly role: "street" | "sidewalk" | "lot";
}

/** Evaluates the exact `@khr3/c12` `SO(3)` 12-yaw cyclotomic 2D basis for `yawStep` (`0..11`). */
export function getC12CyclotomicBasis(rawYawStep: number): C12CyclotomicBasis {
  const yawStep = wrapYaw(Math.round(rawYawStep));
  const c = toFloat(yawCos(yawStep));
  const s = toFloat(yawSin(yawStep));
  return {
    yawStep,
    yawRad: yawRadians(yawStep),
    ux: c,
    uz: -s,
    vx: s,
    vz: c,
  };
}

/**
 * Finds the nearest `@khr3/c12` 30° cyclotomic `yawStep` (`0..11`) aligned with a nearby road tangent `(tx, tz)`.
 */
export function snapRoadTangentToC12Yaw(tx: number, tz: number): number {
  const len = Math.hypot(tx, tz);
  if (len < 1e-5) return 0;
  const rad = Math.atan2(tx / len, tz / len);
  return wrapYaw(Math.round(rad / (Math.PI / 6)));
}

/**
 * Snaps an arbitrary mouse drag rectangle `(startX, startZ) -> (endX, endZ)` onto the exact
 * `@khr3/c12` 3.0m (`SIDE_METRES`) cyclotomic lattice phase-locked to 2-cell (`6.0m`) C12 street lines.
 * Adjacent drags at the same `yawStep` share exact 6.0m street grid lines with zero seam drift.
 */
export function snapRciZoneBoxToC12(
  startX: number,
  startZ: number,
  endX: number,
  endZ: number,
  rawYawStep: number,
): SnappedRciZoneBox {
  const basis = getC12CyclotomicBasis(rawYawStep);
  const { ux, uz, vx, vz, yawStep, yawRad } = basis;

  const u0 = startX * ux + startZ * uz;
  const v0 = startX * vx + startZ * vz;
  const u1 = endX * ux + endZ * uz;
  const v1 = endX * vx + endZ * vz;

  const dragSpanU = Math.abs(u1 - u0);
  const dragSpanV = Math.abs(v1 - v0);

  let uCell0: number;
  let uCell1: number;
  let vCell0: number;
  let vCell1: number;

  if (dragSpanU < 4.5 && dragSpanV < 4.5) {
    const centerU2 = Math.round(u0 / RCI_STREET_METRES) * 2;
    const centerV2 = Math.round(v0 / RCI_STREET_METRES) * 2;
    const half = RCI_DEFAULT_TAP_CELLS >> 1;
    uCell0 = centerU2 - half;
    uCell1 = centerU2 + half;
    vCell0 = centerV2 - half;
    vCell1 = centerV2 + half;
  } else {
    const minU = Math.min(u0, u1);
    const maxU = Math.max(u0, u1);
    const minV = Math.min(v0, v1);
    const maxV = Math.max(v0, v1);

    uCell0 = Math.floor(minU / RCI_STREET_METRES) * 2;
    uCell1 = Math.ceil(maxU / RCI_STREET_METRES) * 2;
    vCell0 = Math.floor(minV / RCI_STREET_METRES) * 2;
    vCell1 = Math.ceil(maxV / RCI_STREET_METRES) * 2;

    if (uCell1 - uCell0 < RCI_MIN_CELLS) {
      if (u1 >= u0) uCell1 = uCell0 + RCI_MIN_CELLS;
      else uCell0 = uCell1 - RCI_MIN_CELLS;
    }
    if (vCell1 - vCell0 < RCI_MIN_CELLS) {
      if (v1 >= v0) vCell1 = vCell0 + RCI_MIN_CELLS;
      else vCell0 = vCell1 - RCI_MIN_CELLS;
    }

    if (uCell1 - uCell0 > RCI_MAX_CELLS) {
      if (u1 >= u0) uCell1 = uCell0 + RCI_MAX_CELLS;
      else uCell0 = uCell1 - RCI_MAX_CELLS;
    }
    if (vCell1 - vCell0 > RCI_MAX_CELLS) {
      if (v1 >= v0) vCell1 = vCell0 + RCI_MAX_CELLS;
      else vCell0 = vCell1 - RCI_MAX_CELLS;
    }
  }

  const widthCells = uCell1 - uCell0;
  const depthCells = vCell1 - vCell0;
  const widthM = widthCells * RCI_CELL_METRES;
  const depthM = depthCells * RCI_CELL_METRES;

  const midU = ((uCell0 + uCell1) * 0.5) * RCI_CELL_METRES;
  const midV = ((vCell0 + vCell1) * 0.5) * RCI_CELL_METRES;
  const cx = Number((midU * ux + midV * vx).toFixed(4)) || 0;
  const cz = Number((midU * uz + midV * vz).toFixed(4)) || 0;

  return {
    cx,
    cz,
    yawStep,
    yawRad,
    widthCells,
    depthCells,
    widthM,
    depthM,
    ux,
    uz,
    vx,
    vz,
    uCell0: uCell0 || 0,
    vCell0: vCell0 || 0,
  };
}

/** Converts local `(lu, lv)` metres relative to a zone center `(cx, cz)` into world `(x, z)`. */
function localToWorldXZ(
  cx: number,
  cz: number,
  basis: C12CyclotomicBasis,
  lu: number,
  lv: number,
): [number, number] {
  return [
    cx + lu * basis.ux + lv * basis.vx,
    cz + lu * basis.uz + lv * basis.vz,
  ];
}

type FacingDir = "+v" | "-v" | "+u" | "-u";

function facingToRotY(yawRad: number, dir: FacingDir): number {
  switch (dir) {
    case "+v":
      return yawRad;
    case "+u":
      return yawRad + Math.PI * 0.5;
    case "-v":
      return yawRad + Math.PI;
    case "-u":
      return yawRad - Math.PI * 0.5;
  }
}

/**
 * Computes which 2-cell (`6m`) rows/columns of a `(widthCells × depthCells)` C12 district
 * become SimCity streets (`uStreets`, `vStreets` in 6m tile indices `0..(cells/2 - 1)`).
 */
export function computeZoneStreetTileLines(
  widthTiles6m: number,
  depthTiles6m: number,
): { uStreets: Set<number>; vStreets: Set<number> } {
  const uStreets = new Set<number>();
  const vStreets = new Set<number>();

  vStreets.add(Math.max(0, depthTiles6m - 1));

  if (depthTiles6m >= 9) {
    vStreets.add(Math.floor((depthTiles6m - 1) * 0.5));
  }
  if (depthTiles6m >= 14) {
    vStreets.add(0);
  }

  if (widthTiles6m >= 7 && widthTiles6m <= 11) {
    uStreets.add(Math.floor(widthTiles6m * 0.5));
  } else if (widthTiles6m >= 12) {
    const step = 6;
    for (let ti = 5; ti <= widthTiles6m - 4; ti += step) {
      uStreets.add(ti);
    }
  }

  return { uStreets, vStreets };
}

/**
 * Emits continuous C∞ planar street & curb corridor colliders (`top = groundY + 0.022 m`, `isGroundSlab: true`)
 * along an avenue run `[sStart, sEnd]`, automatically subtracting any crater openings so vehicles roll
 * smoothly at `80+ km/h` with zero per-tile seam edges while crater bowls remain 100% open.
 */
export function emitContinuousAvenueSlabColliders(params: {
  colliders: RciColliderBox[];
  cx: number;
  cz: number;
  groundY: number;
  basis: C12CyclotomicBasis;
  alongU: boolean;
  fixedCoordM: number;
  sStartM: number;
  sEndM: number;
  halfWidthM: number;
  zoneId: string;
  craters?: ReadonlyArray<{ x: number; z: number; r: number }>;
}): void {
  const {
    colliders,
    cx,
    cz,
    groundY,
    basis,
    alongU,
    fixedCoordM,
    sStartM,
    sEndM,
    halfWidthM,
    zoneId,
    craters = [],
  } = params;
  if (sEndM - sStartM < 1.0) return;

  let intervals: Array<[number, number]> = [[sStartM, sEndM]];

  for (let ci = 0; ci < craters.length; ci++) {
    const cr = craters[ci]!;
    const dx = cr.x - cx;
    const dz = cr.z - cz;
    const crU = dx * basis.ux + dz * basis.uz;
    const crV = dx * basis.vx + dz * basis.vz;
    const perpDist = Math.abs((alongU ? crV : crU) - fixedCoordM);
    const cutR = cr.r * 0.96;
    if (perpDist >= cutR + halfWidthM) continue;

    const sCenter = alongU ? crU : crV;
    const chord = Math.sqrt(Math.max(0.25, (cutR + halfWidthM) * (cutR + halfWidthM) - perpDist * perpDist));
    const cut0 = sCenter - chord;
    const cut1 = sCenter + chord;

    const next: Array<[number, number]> = [];
    for (let k = 0; k < intervals.length; k++) {
      const [a, b] = intervals[k]!;
      if (cut1 <= a || cut0 >= b) {
        next.push([a, b]);
      } else {
        if (cut0 - a >= 1.2) next.push([a, cut0]);
        if (b - cut1 >= 1.2) next.push([cut1, b]);
      }
    }
    intervals = next;
  }

  const slabHalfY = 0.12;
  const slabTopY = groundY + 0.022;
  const slabCenterY = slabTopY - slabHalfY;

  for (let k = 0; k < intervals.length; k++) {
    const [a, b] = intervals[k]!;
    const midS = (a + b) * 0.5;
    const halfLen = (b - a) * 0.5;
    const lu = alongU ? midS : fixedCoordM;
    const lv = alongU ? fixedCoordM : midS;
    const [wx, wz] = localToWorldXZ(cx, cz, basis, lu, lv);
    colliders.push({
      x: wx,
      y: slabCenterY,
      z: wz,
      rotY: basis.yawRad,
      hx: alongU ? halfLen : halfWidthM,
      hy: slabHalfY,
      hz: alongU ? halfWidthM : halfLen,
      zoneId,
      isGroundSlab: true,
    });
  }
}

/**
 * Builds lightweight preview cells (`street`, `sidewalk`, `lot`) for the live interactive C12 mouse drag box.
 */
export function buildRciZonePreviewLayout(box: SnappedRciZoneBox): RciPreviewCell[] {
  const basis = getC12CyclotomicBasis(box.yawStep);
  const w6 = Math.max(1, Math.floor(box.widthCells / 2));
  const d6 = Math.max(1, Math.floor(box.depthCells / 2));
  const { uStreets, vStreets } = computeZoneStreetTileLines(w6, d6);

  const cells: RciPreviewCell[] = [];
  const halfW = box.widthM * 0.5;
  const halfD = box.depthM * 0.5;

  for (let tj = 0; tj < d6; tj++) {
    for (let ti = 0; ti < w6; ti++) {
      const isStreet = uStreets.has(ti) || vStreets.has(tj);
      const nearStreet =
        !isStreet &&
        (uStreets.has(ti - 1) ||
          uStreets.has(ti + 1) ||
          vStreets.has(tj - 1) ||
          vStreets.has(tj + 1));

      const lu = -halfW + (ti + 0.5) * RCI_STREET_METRES;
      const lv = -halfD + (tj + 0.5) * RCI_STREET_METRES;
      const [wx, wz] = localToWorldXZ(box.cx, box.cz, basis, lu, lv);
      cells.push({
        x: wx,
        z: wz,
        rotY: basis.yawRad,
        sizeU: RCI_STREET_METRES,
        sizeV: RCI_STREET_METRES,
        role: isStreet ? "street" : nearStreet ? "sidewalk" : "lot",
      });
    }
  }
  return cells;
}

interface BuildableBlock {
  c0: number;
  c1: number;
  r0: number;
  r1: number;
}

interface ParcelLot {
  c0: number;
  r0: number;
  wCells: number;
  dCells: number;
  spanU: number;
  spanV: number;
  facing: FacingDir;
}

function placeInParcel(
  out: RciGlbPlacement[],
  parcelX: number,
  parcelY: number,
  parcelZ: number,
  parcelRotY: number,
  asset: string,
  lx: number,
  ly: number,
  lz: number,
  localYawOffset: number,
  zoneId: string,
  archetype: RciArchetype,
  subStyle: string,
  buildingId?: string,
) {
  const c = Math.cos(parcelRotY);
  const s = Math.sin(parcelRotY);
  const wx = parcelX + lx * c + lz * s;
  const wz = parcelZ - lx * s + lz * c;
  out.push({
    asset,
    x: wx,
    y: parcelY + ly,
    z: wz,
    rotY: parcelRotY + localYawOffset,
    zoneId,
    archetype,
    subStyle,
    buildingId,
  });
}

function pushParcelCollider(
  colliders: RciColliderBox[],
  parcelX: number,
  parcelY: number,
  parcelZ: number,
  parcelRotY: number,
  lx: number,
  lyCenter: number,
  lz: number,
  hx: number,
  hy: number,
  hz: number,
  zoneId: string,
  buildingId?: string,
) {
  const c = Math.cos(parcelRotY);
  const s = Math.sin(parcelRotY);
  colliders.push({
    x: parcelX + lx * c + lz * s,
    y: parcelY + lyCenter,
    z: parcelZ - lx * s + lz * c,
    rotY: parcelRotY,
    hx,
    hy,
    hz,
    zoneId,
    buildingId,
  });
}

/** Emits a crisp 3m/6m fence run from `(x0, z0)` to `(x1, z1)` in world space using 6m + 3m `.glb` panels. */
function emitFenceRunWorld(
  instances: RciGlbPlacement[],
  colliders: RciColliderBox[],
  x0: number,
  z0: number,
  x1: number,
  z1: number,
  groundY: number,
  fence6mAsset: string | null,
  fence3mAsset: string,
  gate6mAsset: string | null,
  withCenterGate: boolean,
  zoneId: string,
  archetype: RciArchetype,
  subStyle: string,
  heightM: number,
  buildingId?: string,
) {
  const dx = x1 - x0;
  const dz = z1 - z0;
  const totalLen = Math.hypot(dx, dz);
  const cells3m = Math.round(totalLen / RCI_CELL_METRES);
  if (cells3m <= 0) return;

  const ux = dx / totalLen;
  const uz = dz / totalLen;
  const rotY = Math.atan2(-uz, ux);

  const gateStartCell =
    withCenterGate && gate6mAsset && cells3m >= 2 ? Math.floor((cells3m - 2) * 0.5) : -999;

  let cur = 0;
  while (cur < cells3m) {
    if (cur === gateStartCell && gate6mAsset) {
      const midM = (cur + 1) * RCI_CELL_METRES;
      instances.push({
        asset: gate6mAsset,
        x: x0 + ux * midM,
        y: groundY,
        z: z0 + uz * midM,
        rotY,
        zoneId,
        archetype,
        subStyle,
        buildingId,
      });
      cur += 2;
      continue;
    }

    const canUse6m =
      fence6mAsset !== null &&
      cur + 2 <= cells3m &&
      !(gateStartCell >= 0 && cur < gateStartCell && cur + 2 > gateStartCell);

    if (canUse6m && fence6mAsset) {
      const midM = (cur + 1) * RCI_CELL_METRES;
      const fx = x0 + ux * midM;
      const fz = z0 + uz * midM;
      instances.push({
        asset: fence6mAsset,
        x: fx,
        y: groundY,
        z: fz,
        rotY,
        zoneId,
        archetype,
        subStyle,
        buildingId,
      });
      colliders.push({
        x: fx,
        y: groundY + heightM * 0.5,
        z: fz,
        rotY,
        hx: 2.95,
        hy: heightM * 0.5,
        hz: 0.14,
        zoneId,
        buildingId,
      });
      cur += 2;
    } else {
      const midM = (cur + 0.5) * RCI_CELL_METRES;
      const fx = x0 + ux * midM;
      const fz = z0 + uz * midM;
      instances.push({
        asset: fence3mAsset,
        x: fx,
        y: groundY,
        z: fz,
        rotY,
        zoneId,
        archetype,
        subStyle,
        buildingId,
      });
      colliders.push({
        x: fx,
        y: groundY + heightM * 0.5,
        z: fz,
        rotY,
        hx: 1.48,
        hy: heightM * 0.5,
        hz: 0.14,
        zoneId,
        buildingId,
      });
      cur += 1;
    }
  }
}

function populateResidentialLot(
  lot: ParcelLot,
  lotX: number,
  lotY: number,
  lotZ: number,
  lotRotY: number,
  styleFilter: RciStyleFilter,
  lotOrdinal: number,
  rng: () => number,
  zoneId: string,
  instances: RciGlbPlacement[],
  colliders: RciColliderBox[],
  overlays: RciLotOverlayDecal[],
) {
  const wM = lot.wCells * RCI_CELL_METRES;
  const dM = lot.dCells * RCI_CELL_METRES;
  const buildingId = `${zoneId}_res_${lotOrdinal}`;

  const wantApartment =
    styleFilter === "apartment" ||
    (styleFilter === "auto" && lot.wCells >= 4 && lot.dCells >= 4 && rng() < 0.36);

  if (wantApartment && lot.wCells >= 4 && lot.dCells >= 4) {
    const built = compileSplitGrammarBuilding({
      kind: "apartment_midrise",
      seedInt: Math.floor(rng() * 0x7fffffff),
      x: lotX,
      y: lotY,
      z: lotZ,
      rotY: lotRotY,
      widthCells: lot.wCells,
      depthCells: lot.dCells,
      storeys: rng() < 0.55 ? 6 : 4,
      zoneId,
      buildingId,
    });
    instances.push(...built.instances);
    colliders.push(...built.colliders);
    overlays.push(built.lotOverlay);
    return;
  }

  if (lot.wCells >= 2 && lot.dCells >= 3 && rng() < 0.78) {
    const built = compileSplitGrammarBuilding({
      kind: "modular_rambler",
      seedInt: Math.floor(rng() * 0x7fffffff),
      x: lotX,
      y: lotY,
      z: lotZ,
      rotY: lotRotY,
      widthCells: lot.wCells,
      depthCells: lot.dCells,
      storeys: rng() < 0.45 ? 2 : 1,
      zoneId,
      buildingId,
    });
    instances.push(...built.instances);
    colliders.push(...built.colliders);
    overlays.push(built.lotOverlay);
    return;
  }

  let subStyle = "house";
  if (lot.wCells >= 2 && lot.dCells >= 3) {
    const useLootHouse = rng() < 0.58;
    if (useLootHouse) {
      placeInParcel(
        instances,
        lotX,
        lotY,
        lotZ,
        lotRotY,
        "c12_rci_loot_house_6x9.glb",
        0,
        0,
        0,
        0,
        zoneId,
        "residential",
        "house",
        buildingId,
      );
      pushParcelCollider(colliders, lotX, lotY, lotZ, lotRotY, 0, 2.15, 0, 2.9, 2.15, 4.35, zoneId, buildingId);
    } else {
      placeInParcel(
        instances,
        lotX,
        lotY,
        lotZ,
        lotRotY,
        "c12_rci_cottage_6x6.glb",
        0,
        0,
        1.1,
        0,
        zoneId,
        "residential",
        "cottage",
        buildingId,
      );
      pushParcelCollider(colliders, lotX, lotY, lotZ, lotRotY, 0, 2.1, 1.1, 2.9, 2.1, 3.0, zoneId, buildingId);
      subStyle = "cottage";
    }
  } else if (lot.wCells >= 2 && lot.dCells >= 2) {
    if (styleFilter === "auto" && rng() < 0.34) {
      subStyle = "row_house";
      placeInParcel(instances, lotX, lotY, lotZ, lotRotY, "c12_rci_row_house_3x6.glb", -1.5, 0, 0, 0, zoneId, "residential", subStyle, buildingId);
      placeInParcel(instances, lotX, lotY, lotZ, lotRotY, "c12_rci_row_house_3x6.glb", 1.5, 0, 0, 0, zoneId, "residential", subStyle, buildingId);
      pushParcelCollider(colliders, lotX, lotY, lotZ, lotRotY, 0, 3.3, 0, 2.9, 3.3, 2.9, zoneId, buildingId);
    } else {
      subStyle = "cottage";
      placeInParcel(instances, lotX, lotY, lotZ, lotRotY, "c12_rci_cottage_6x6.glb", 0, 0, -0.2, 0, zoneId, "residential", subStyle, buildingId);
      pushParcelCollider(colliders, lotX, lotY, lotZ, lotRotY, 0, 2.1, -0.2, 2.9, 2.1, 2.9, zoneId, buildingId);
    }
  } else if (lot.wCells >= 1 && lot.dCells >= 2) {
    const useRowHouse = rng() < 0.65;
    subStyle = useRowHouse ? "row_house" : "shack";
    placeInParcel(
      instances,
      lotX,
      lotY,
      lotZ,
      lotRotY,
      useRowHouse ? "c12_rci_row_house_3x6.glb" : "c12_rci_shack_3x6.glb",
      0,
      0,
      0,
      0,
      zoneId,
      "residential",
      subStyle,
      buildingId,
    );
    const h = useRowHouse ? 3.3 : 1.95;
    pushParcelCollider(colliders, lotX, lotY, lotZ, lotRotY, 0, h, 0, 1.42, h, 2.85, zoneId, buildingId);
  } else {
    const aFrame = rng() < 0.5;
    subStyle = "cabin";
    placeInParcel(
      instances,
      lotX,
      lotY,
      lotZ,
      lotRotY,
      aFrame ? "c12_a_frame_cabin_3x3.glb" : "c12_log_cabin_3x3.glb",
      0,
      0,
      0,
      0,
      zoneId,
      "residential",
      subStyle,
      buildingId,
    );
    pushParcelCollider(colliders, lotX, lotY, lotZ, lotRotY, 0, 1.75, 0, 1.4, 1.75, 1.4, zoneId, buildingId);
  }

  // Yard props + fencing
  const halfW = wM * 0.5;
  const halfD = dM * 0.5;
  if (lot.wCells >= 2) {
    const mailbox =
      rng() < 0.5 ? "mailbox_rural_timber_post.glb" : "mailbox_rural_masonry_pillar.glb";
    placeInParcel(instances, lotX, lotY, lotZ, lotRotY, mailbox, -halfW + 0.65, 0, halfD - 0.35, 0, zoneId, "residential", subStyle, buildingId);
    if (rng() < 0.55) {
      placeInParcel(instances, lotX, lotY, lotZ, lotRotY, "trash_bin_wheelie_curbside.glb", halfW - 0.55, 0, halfD - 0.45, 0, zoneId, "residential", subStyle, buildingId);
    }
  }

  if (lot.wCells >= 2 && subStyle !== "row_house") {
    const fenceAsset = rng() < 0.68 ? "fence_picket_white_3m.glb" : "fence_timber_privacy_3m.glb";
    for (let i = 0; i < lot.wCells; i++) {
      const fx = -halfW + (i + 0.5) * RCI_CELL_METRES;
      placeInParcel(instances, lotX, lotY, lotZ, lotRotY, fenceAsset, fx, 0, -halfD + 0.08, 0, zoneId, "residential", subStyle, buildingId);
    }
    for (let j = 0; j < Math.max(1, lot.dCells - 1); j++) {
      const fz = -halfD + (j + 0.5) * RCI_CELL_METRES;
      placeInParcel(instances, lotX, lotY, lotZ, lotRotY, fenceAsset, -halfW + 0.08, 0, fz, Math.PI * 0.5, zoneId, "residential", subStyle, buildingId);
      placeInParcel(instances, lotX, lotY, lotZ, lotRotY, fenceAsset, halfW - 0.08, 0, fz, Math.PI * 0.5, zoneId, "residential", subStyle, buildingId);
    }
  }

  overlays.push({
    x: lotX,
    y: lotY,
    z: lotZ,
    rotY: lotRotY,
    widthM: wM - 0.3,
    depthM: dM - 0.3,
    archetype: "residential",
    subStyle,
    zoneId,
    buildingId,
  });
}

const COMMERCIAL_STYLES = ["bodega", "deli", "hotel", "jewelry", "computer"] as const;
type CommercialSubStyle = (typeof COMMERCIAL_STYLES)[number];

function pickCommercialStyle(
  filter: RciStyleFilter,
  lot: ParcelLot,
  lotOrdinal: number,
  rng: () => number,
): CommercialSubStyle {
  if (
    filter === "bodega" ||
    filter === "deli" ||
    filter === "hotel" ||
    filter === "jewelry" ||
    filter === "computer"
  ) {
    return filter;
  }
  if (lot.wCells >= 4 && lot.dCells >= 4 && rng() < 0.45) return "computer";
  if (lot.wCells >= 3 && lot.dCells >= 4 && rng() < 0.55) return "deli";
  const idx = (lotOrdinal + Math.floor(rng() * 2)) % COMMERCIAL_STYLES.length;
  return COMMERCIAL_STYLES[idx]!;
}

function populateCommercialLot(
  lot: ParcelLot,
  lotX: number,
  lotY: number,
  lotZ: number,
  lotRotY: number,
  styleFilter: RciStyleFilter,
  lotOrdinal: number,
  rng: () => number,
  zoneId: string,
  instances: RciGlbPlacement[],
  colliders: RciColliderBox[],
  overlays: RciLotOverlayDecal[],
) {
  const wM = lot.wCells * RCI_CELL_METRES;
  const dM = lot.dCells * RCI_CELL_METRES;
  const chosen = pickCommercialStyle(styleFilter, lot, lotOrdinal, rng);
  const buildingId = `${zoneId}_com_${lotOrdinal}`;

  if (styleFilter === "auto" && lot.wCells >= 3 && lot.dCells >= 3 && rng() < 0.48) {
    const built = compileSplitGrammarBuilding({
      kind: "curtain_tower",
      seedInt: Math.floor(rng() * 0x7fffffff),
      x: lotX,
      y: lotY,
      z: lotZ,
      rotY: lotRotY,
      widthCells: lot.wCells,
      depthCells: lot.dCells,
      storeys: 3 + Math.floor(rng() * 4),
      zoneId,
      buildingId,
    });
    instances.push(...built.instances);
    colliders.push(...built.colliders);
    overlays.push(built.lotOverlay);
    return;
  }

  if (chosen === "hotel" && lot.wCells >= 2 && lot.dCells >= 3) {
    const built = compileSplitGrammarBuilding({
      kind: "grand_hotel",
      seedInt: Math.floor(rng() * 0x7fffffff),
      x: lotX,
      y: lotY,
      z: lotZ,
      rotY: lotRotY,
      widthCells: lot.wCells,
      depthCells: lot.dCells,
      storeys: rng() < 0.5 ? 4 : 3,
      zoneId,
      buildingId,
    });
    instances.push(...built.instances);
    colliders.push(...built.colliders);
    overlays.push(built.lotOverlay);
    return;
  } else if (lot.wCells >= 2 && lot.dCells >= 3 && rng() < 0.6) {
    const built = compileSplitGrammarBuilding({
      kind: "retail_row",
      seedInt: Math.floor(rng() * 0x7fffffff),
      x: lotX,
      y: lotY,
      z: lotZ,
      rotY: lotRotY,
      widthCells: lot.wCells,
      depthCells: lot.dCells,
      storeys: rng() < 0.65 ? 2 : 1,
      zoneId,
      buildingId,
    });
    instances.push(...built.instances);
    colliders.push(...built.colliders);
    overlays.push(built.lotOverlay);
    return;
  } else if (chosen === "deli" && lot.wCells >= 3 && lot.dCells >= 4) {
    placeInParcel(instances, lotX, lotY, lotZ, lotRotY, "c12_rci_diner_9x12.glb", 0, 0, -0.35, 0, zoneId, "commercial", "deli", buildingId);
    placeInParcel(instances, lotX, lotY, lotZ, lotRotY, "facade_bodega_3x3.glb", -1.5, 0, 5.7, 0, zoneId, "commercial", "deli", buildingId);
    placeInParcel(instances, lotX, lotY, lotZ, lotRotY, "bodega_deli_counter.glb", 1.6, 0, 5.95, 0, zoneId, "commercial", "deli", buildingId);
    placeInParcel(instances, lotX, lotY, lotZ, lotRotY, "diner_espresso_machine_2group.glb", 1.6, 1.05, 5.95, 0, zoneId, "commercial", "deli", buildingId);
    placeInParcel(instances, lotX, lotY, lotZ, lotRotY, "bodega_neon_open_sign.glb", -1.5, 1.95, 5.92, 0, zoneId, "commercial", "deli", buildingId);
    pushParcelCollider(colliders, lotX, lotY, lotZ, lotRotY, 0, 2.15, -0.2, 4.4, 2.15, 5.85, zoneId, buildingId);
  } else if (chosen === "computer" && lot.wCells >= 4 && lot.dCells >= 4) {
    const built = compileSplitGrammarBuilding({
      kind: "office_highrise",
      seedInt: Math.floor(rng() * 0x7fffffff),
      x: lotX,
      y: lotY,
      z: lotZ,
      rotY: lotRotY,
      widthCells: lot.wCells,
      depthCells: lot.dCells,
      storeys: 4,
      zoneId,
      buildingId,
    });
    instances.push(...built.instances);
    colliders.push(...built.colliders);
    overlays.push(built.lotOverlay);
    return;
  } else if (lot.wCells >= 2 && lot.dCells >= 3) {
    placeInParcel(instances, lotX, lotY, lotZ, lotRotY, "c12_rci_shop_6x9.glb", 0, 0, -0.35, 0, zoneId, "commercial", chosen, buildingId);
    if (chosen === "bodega" || chosen === "deli") {
      placeInParcel(instances, lotX, lotY, lotZ, lotRotY, "facade_bodega_3x3.glb", 0, 0, 4.2, 0, zoneId, "commercial", chosen, buildingId);
      placeInParcel(instances, lotX, lotY, lotZ, lotRotY, "bodega_neon_open_sign.glb", -0.8, 1.9, 4.44, 0, zoneId, "commercial", chosen, buildingId);
      if (chosen === "deli") {
        placeInParcel(instances, lotX, lotY, lotZ, lotRotY, "bodega_deli_counter.glb", 0, 0, 4.65, 0, zoneId, "commercial", chosen, buildingId);
      } else {
        placeInParcel(instances, lotX, lotY, lotZ, lotRotY, "bodega_ice_chest_merchandiser.glb", -1.75, 0, 4.55, 0, zoneId, "commercial", chosen, buildingId);
        placeInParcel(instances, lotX, lotY, lotZ, lotRotY, "bodega_atm_machine.glb", 2.1, 0, 4.52, 0, zoneId, "commercial", chosen, buildingId);
        placeInParcel(instances, lotX, lotY, lotZ, lotRotY, "vending_water_gallon_kiosk.glb", 2.2, 0, 3.6, 0, zoneId, "commercial", chosen, buildingId);
      }
    } else if (chosen === "jewelry") {
      placeInParcel(instances, lotX, lotY, lotZ, lotRotY, "facade_deco_3x3.glb", 0, 0, 4.22, 0, zoneId, "commercial", "jewelry", buildingId);
      placeInParcel(instances, lotX, lotY, lotZ, lotRotY, "diner_bakery_floor_showcase.glb", -1.45, 0, 4.62, 0, zoneId, "commercial", "jewelry", buildingId);
      placeInParcel(instances, lotX, lotY, lotZ, lotRotY, "bank_stanchion_rope_pair.glb", 0, 0, 4.82, 0, zoneId, "commercial", "jewelry", buildingId);
      placeInParcel(instances, lotX, lotY, lotZ, lotRotY, "key_jewelry_pegboard.glb", 1.35, 1.45, 4.38, 0, zoneId, "commercial", "jewelry", buildingId);
    } else if (chosen === "computer") {
      placeInParcel(instances, lotX, lotY, lotZ, lotRotY, "facade_shopfront_3x3.glb", 0, 0, 4.22, 0, zoneId, "commercial", "computer", buildingId);
      placeInParcel(instances, lotX, lotY, lotZ, lotRotY, "tech_pc_tower_glass.glb", -0.85, 0.92, 4.48, 0, zoneId, "commercial", "computer", buildingId);
      placeInParcel(instances, lotX, lotY, lotZ, lotRotY, "tech_monitor_ultrawide.glb", 0.55, 0.92, 4.48, 0, zoneId, "commercial", "computer", buildingId);
      placeInParcel(instances, lotX, lotY, lotZ, lotRotY, "arcade_pinball_cabinet.glb", 2.05, 0, 4.55, 0, zoneId, "commercial", "computer", buildingId);
    } else {
      placeInParcel(instances, lotX, lotY, lotZ, lotRotY, "facade_deco_3x3.glb", 0, 0, 4.22, 0, zoneId, "commercial", "hotel", buildingId);
      placeInParcel(instances, lotX, lotY, lotZ, lotRotY, "roadside_motel_vacancy_pylon.glb", 2.25, 0, 4.62, 0, zoneId, "commercial", "hotel", buildingId);
    }
    pushParcelCollider(colliders, lotX, lotY, lotZ, lotRotY, 0, 1.85, -0.25, 2.9, 1.85, 4.35, zoneId, buildingId);
  } else {
    placeInParcel(instances, lotX, lotY, lotZ, lotRotY, "c12_rci_service_frontage_6x3.glb", 0, 0, 0, 0, zoneId, "commercial", chosen, buildingId);
    const facade =
      chosen === "jewelry" || chosen === "hotel"
        ? "facade_deco_3x3.glb"
        : chosen === "computer"
          ? "facade_shopfront_3x3.glb"
          : "facade_bodega_3x3.glb";
    placeInParcel(instances, lotX, lotY, lotZ, lotRotY, facade, 0, 0, 1.56, 0, zoneId, "commercial", chosen, buildingId);
    if (chosen === "bodega" || chosen === "deli") {
      placeInParcel(instances, lotX, lotY, lotZ, lotRotY, "bodega_neon_open_sign.glb", 0, 1.85, 1.75, 0, zoneId, "commercial", chosen, buildingId);
      placeInParcel(instances, lotX, lotY, lotZ, lotRotY, "vending_gumball_rack.glb", 1.8, 0, 1.78, 0, zoneId, "commercial", chosen, buildingId);
    } else if (chosen === "computer") {
      placeInParcel(instances, lotX, lotY, lotZ, lotRotY, "tech_pc_tower_glass.glb", -0.65, 0.9, 1.76, 0, zoneId, "commercial", chosen, buildingId);
      placeInParcel(instances, lotX, lotY, lotZ, lotRotY, "tech_monitor_ultrawide.glb", 0.55, 0.9, 1.76, 0, zoneId, "commercial", chosen, buildingId);
    } else if (chosen === "jewelry") {
      placeInParcel(instances, lotX, lotY, lotZ, lotRotY, "bank_stanchion_rope_pair.glb", 0, 0, 1.95, 0, zoneId, "commercial", chosen, buildingId);
    }
    pushParcelCollider(colliders, lotX, lotY, lotZ, lotRotY, 0, 1.8, 0, 2.9, 1.8, 1.55, zoneId, buildingId);
  }

  overlays.push({
    x: lotX,
    y: lotY,
    z: lotZ,
    rotY: lotRotY,
    widthM: wM - 0.3,
    depthM: dM - 0.3,
    archetype: "commercial",
    subStyle: chosen,
    zoneId,
    buildingId,
  });
}

function populateIndustrialBlock(
  block: BuildableBlock,
  facing: FacingDir,
  zone: RciZoneOpInput,
  basis: C12CyclotomicBasis,
  halfZoneW: number,
  halfZoneD: number,
  blockIdx: number,
  rng: () => number,
  instances: RciGlbPlacement[],
  colliders: RciColliderBox[],
  overlays: RciLotOverlayDecal[],
) {
  const spanUCells = block.c1 - block.c0;
  const spanVCells = block.r1 - block.r0;
  if (spanUCells < 2 || spanVCells < 2) return;

  const buildingId = `${zone.id}_ind_${blockIdx}`;
  const lu0 = -halfZoneW + block.c0 * RCI_CELL_METRES;
  const lu1 = -halfZoneW + block.c1 * RCI_CELL_METRES;
  const lv0 = -halfZoneD + block.r0 * RCI_CELL_METRES;
  const lv1 = -halfZoneD + block.r1 * RCI_CELL_METRES;
  const midU = (lu0 + lu1) * 0.5;
  const midV = (lv0 + lv1) * 0.5;
  const [blockX, blockZ] = localToWorldXZ(zone.cx, zone.cz, basis, midU, midV);
  const rotY = facingToRotY(basis.yawRad, facing);
  const groundY = zone.groundY + 0.03;

  const alongStreetFront = facing === "+v" || facing === "-v";
  const wCells = alongStreetFront ? spanUCells : spanVCells;
  const dCells = alongStreetFront ? spanVCells : spanUCells;
  const wM = wCells * RCI_CELL_METRES;
  const dM = dCells * RCI_CELL_METRES;

  const isPowerPlant =
    zone.style === "power_plant" ||
    (zone.style === "auto" && (blockIdx % 2 === 1 || (wCells < 4 && dCells < 4) || rng() < 0.44));
  const subStyle = isPowerPlant ? "power_plant" : "factory";

  const [p00x, p00z] = localToWorldXZ(zone.cx, zone.cz, basis, lu0, lv0);
  const [p10x, p10z] = localToWorldXZ(zone.cx, zone.cz, basis, lu1, lv0);
  const [p11x, p11z] = localToWorldXZ(zone.cx, zone.cz, basis, lu1, lv1);
  const [p01x, p01z] = localToWorldXZ(zone.cx, zone.cz, basis, lu0, lv1);

  emitFenceRunWorld(
    instances,
    colliders,
    p00x,
    p00z,
    p10x,
    p10z,
    groundY,
    "fence_chainlink_straight_6m.glb",
    "fence_chainlink_straight_3m.glb",
    "fence_chainlink_double_gate_6m.glb",
    facing === "-v",
    zone.id,
    "industrial",
    subStyle,
    2.2,
    buildingId,
  );
  emitFenceRunWorld(
    instances,
    colliders,
    p01x,
    p01z,
    p11x,
    p11z,
    groundY,
    "fence_chainlink_straight_6m.glb",
    "fence_chainlink_straight_3m.glb",
    "fence_chainlink_double_gate_6m.glb",
    facing === "+v",
    zone.id,
    "industrial",
    subStyle,
    2.2,
    buildingId,
  );
  emitFenceRunWorld(
    instances,
    colliders,
    p00x,
    p00z,
    p01x,
    p01z,
    groundY,
    "fence_chainlink_straight_6m.glb",
    "fence_chainlink_straight_3m.glb",
    "fence_chainlink_double_gate_6m.glb",
    facing === "-u",
    zone.id,
    "industrial",
    subStyle,
    2.2,
    buildingId,
  );
  emitFenceRunWorld(
    instances,
    colliders,
    p10x,
    p10z,
    p11x,
    p11z,
    groundY,
    "fence_chainlink_straight_6m.glb",
    "fence_chainlink_straight_3m.glb",
    "fence_chainlink_double_gate_6m.glb",
    facing === "+u",
    zone.id,
    "industrial",
    subStyle,
    2.2,
    buildingId,
  );

  if (isPowerPlant) {
    placeInParcel(
      instances,
      blockX,
      groundY,
      blockZ,
      rotY,
      "c12_rci_utility_pad_6x6.glb",
      wM >= 15 ? -3.0 : 0,
      0,
      dM >= 12 ? -1.2 : 0,
      0,
      zone.id,
      "industrial",
      "power_plant",
      buildingId,
    );
    pushParcelCollider(
      colliders,
      blockX,
      groundY,
      blockZ,
      rotY,
      wM >= 15 ? -3.0 : 0,
      1.75,
      dM >= 12 ? -1.2 : 0,
      2.9,
      1.75,
      3.1,
      zone.id,
      buildingId,
    );

    if (wM >= 15) {
      placeInParcel(instances, blockX, groundY, blockZ, rotY, "ind_diesel_generator.glb", 3.2, 0, -2.0, 0, zone.id, "industrial", "power_plant", buildingId);
      placeInParcel(instances, blockX, groundY, blockZ, rotY, "ind_diesel_generator.glb", 5.4, 0, -2.0, 0, zone.id, "industrial", "power_plant", buildingId);
      placeInParcel(instances, blockX, groundY, blockZ, rotY, "ind_industrial_boiler.glb", 3.6, 0, 1.8, 0, zone.id, "industrial", "power_plant", buildingId);
      placeInParcel(instances, blockX, groundY, blockZ, rotY, "ind_electrical_switchgear.glb", 0.6, 0, 2.6, 0, zone.id, "industrial", "power_plant", buildingId);
      placeInParcel(instances, blockX, groundY, blockZ, rotY, "ind_control_console_desk.glb", -0.8, 0, 2.6, 0, zone.id, "industrial", "power_plant", buildingId);
      placeInParcel(instances, blockX, groundY, blockZ, rotY, "airlock_exhaust_scrubber_stack.glb", 5.6, 0, 1.8, 0, zone.id, "industrial", "power_plant", buildingId);
      placeInParcel(instances, blockX, groundY, blockZ, rotY, "airlock_exhaust_scrubber_stack.glb", 5.6, 2.2, 1.8, 0, zone.id, "industrial", "power_plant", buildingId);
      pushParcelCollider(colliders, blockX, groundY, blockZ, rotY, 4.2, 1.6, -0.2, 2.4, 1.6, 3.2, zone.id, buildingId);
    } else if (wM >= 9) {
      placeInParcel(instances, blockX, groundY, blockZ, rotY, "ind_diesel_generator.glb", 3.2, 0, -0.8, 0, zone.id, "industrial", "power_plant", buildingId);
      placeInParcel(instances, blockX, groundY, blockZ, rotY, "airlock_exhaust_scrubber_stack.glb", -3.2, 0, 1.2, 0, zone.id, "industrial", "power_plant", buildingId);
      placeInParcel(instances, blockX, groundY, blockZ, rotY, "ind_electrical_switchgear.glb", 3.2, 0, 1.8, 0, zone.id, "industrial", "power_plant", buildingId);
    }

    if (wM >= 18 && dM >= 12) {
      placeInParcel(instances, blockX, groundY, blockZ, rotY, "wind_solar_darrieus_eggbeater.glb", -7.0, 0, 2.8, 0, zone.id, "industrial", "power_plant", buildingId);
      placeInParcel(instances, blockX, groundY, blockZ, rotY, "ss_solar_panel_3m.glb", -6.8, 0, -3.2, 0, zone.id, "industrial", "power_plant", buildingId);
    }
  } else {
    if (wM >= 15 && dM >= 18) {
      const shiftX = wM >= 21 ? -3.0 : 0;
      placeInParcel(instances, blockX, groundY, blockZ, rotY, "c12_rci_warehouse_12x18.glb", shiftX, 0, -0.2, 0, zone.id, "industrial", "factory", buildingId);
      pushParcelCollider(colliders, blockX, groundY, blockZ, rotY, shiftX, 2.85, -0.2, 5.9, 2.85, 8.9, zone.id, buildingId);
      if (wM >= 21) {
        placeInParcel(instances, blockX, groundY, blockZ, rotY, "c12_rci_silo_service_corner_6x6.glb", 6.2, 0, -4.2, 0, zone.id, "industrial", "factory", buildingId);
        placeInParcel(instances, blockX, groundY, blockZ, rotY, "prop_water_tower_3x3.glb", 6.5, 0, 3.8, 0, zone.id, "industrial", "factory", buildingId);
        placeInParcel(instances, blockX, groundY, blockZ, rotY, "ind_forklift_electric.glb", 3.8, 0, 5.5, 0.35, zone.id, "industrial", "factory", buildingId);
        placeInParcel(instances, blockX, groundY, blockZ, rotY, "ind_pallet_loaded_boxes.glb", 5.8, 0, 0.5, 0, zone.id, "industrial", "factory", buildingId);
        placeInParcel(instances, blockX, groundY, blockZ, rotY, "ind_pallet_loaded_drums.glb", 7.5, 0, 0.5, 0, zone.id, "industrial", "factory", buildingId);
        pushParcelCollider(colliders, blockX, groundY, blockZ, rotY, 6.2, 3.6, -4.2, 2.9, 3.6, 2.9, zone.id, buildingId);
      }
    } else if (wM >= 12 && dM >= 12) {
      const shiftX = wM >= 18 ? -3.0 : 0;
      placeInParcel(instances, blockX, groundY, blockZ, rotY, "c12_rci_workshop_9x12.glb", shiftX, 0, -0.3, 0, zone.id, "industrial", "factory", buildingId);
      pushParcelCollider(colliders, blockX, groundY, blockZ, rotY, shiftX, 2.8, -0.3, 4.4, 2.8, 5.9, zone.id, buildingId);
      if (wM >= 18) {
        placeInParcel(instances, blockX, groundY, blockZ, rotY, "c12_rci_silo_service_corner_6x6.glb", 5.2, 0, -2.0, 0, zone.id, "industrial", "factory", buildingId);
        placeInParcel(instances, blockX, groundY, blockZ, rotY, "prop_water_tower_3x3.glb", 5.4, 0, 3.4, 0, zone.id, "industrial", "factory", buildingId);
        pushParcelCollider(colliders, blockX, groundY, blockZ, rotY, 5.2, 3.6, -2.0, 2.9, 3.6, 2.9, zone.id, buildingId);
      } else {
        placeInParcel(instances, blockX, groundY, blockZ, rotY, "ind_dust_collector_cyclone.glb", 4.9, 0, -2.5, 0, zone.id, "industrial", "factory", buildingId);
        placeInParcel(instances, blockX, groundY, blockZ, rotY, "ind_forklift_electric.glb", 3.2, 0, 3.8, -0.4, zone.id, "industrial", "factory", buildingId);
      }
    } else {
      placeInParcel(instances, blockX, groundY, blockZ, rotY, "c12_rci_silo_service_corner_6x6.glb", wM >= 12 ? -2.2 : 0, 0, 0, 0, zone.id, "industrial", "factory", buildingId);
      pushParcelCollider(colliders, blockX, groundY, blockZ, rotY, wM >= 12 ? -2.2 : 0, 3.6, 0, 2.9, 3.6, 2.9, zone.id, buildingId);
      if (wM >= 12) {
        placeInParcel(instances, blockX, groundY, blockZ, rotY, "prop_water_tower_3x3.glb", 3.2, 0, 0, 0, zone.id, "industrial", "factory", buildingId);
      }
    }
  }

  overlays.push({
    x: blockX,
    y: groundY - 0.01,
    z: blockZ,
    rotY,
    widthM: wM - 0.35,
    depthM: dM - 0.35,
    archetype: "industrial",
    subStyle,
    zoneId: zone.id,
    buildingId,
  });
}

/**
 * Deterministic SimCity RCI District & C12 Cyclotomic Street Network Planner.
 */
export function planRciZoneNetwork(
  seedInt: number,
  zones: readonly RciZoneOpInput[],
  craters: ReadonlyArray<{ x: number; z: number; r: number }> = [],
): PlannedRciNetwork {
  if (zones.length === 0) {
    return { instances: [], colliders: [], lotOverlays: [] };
  }

  const instances: RciGlbPlacement[] = [];
  const colliders: RciColliderBox[] = [];
  const lotOverlays: RciLotOverlayDecal[] = [];

  interface StreetTileRecord {
    yawStep: number;
    ti6: number;
    tj6: number;
    wx: number;
    wz: number;
    groundY: number;
    yawRad: number;
    zoneId: string;
    archetype: RciArchetype;
  }
  const streetTileMap = new Map<string, StreetTileRecord>();

  for (let zIdx = 0; zIdx < zones.length; zIdx++) {
    const zone = zones[zIdx]!;
    const basis = getC12CyclotomicBasis(zone.yawStep);
    const W = Math.max(6, Math.round(zone.widthCells / 2) * 2);
    const D = Math.max(6, Math.round(zone.depthCells / 2) * 2);
    const w6 = W >> 1;
    const d6 = D >> 1;
    const halfZoneW = (W * RCI_CELL_METRES) * 0.5;
    const halfZoneD = (D * RCI_CELL_METRES) * 0.5;

    const centerU = zone.cx * basis.ux + zone.cz * basis.uz;
    const centerV = zone.cx * basis.vx + zone.cz * basis.vz;
    const originTi6 = Math.round((centerU - halfZoneW) / RCI_STREET_METRES);
    const originTj6 = Math.round((centerV - halfZoneD) / RCI_STREET_METRES);

    const { uStreets, vStreets } = computeZoneStreetTileLines(w6, d6);

    // Emit unified C∞ continuous planar avenue colliders along every street line (subtracting craters!)
    uStreets.forEach((ti) => {
      const lu = -halfZoneW + (ti + 0.5) * RCI_STREET_METRES;
      emitContinuousAvenueSlabColliders({
        colliders,
        cx: zone.cx,
        cz: zone.cz,
        groundY: zone.groundY,
        basis,
        alongU: false,
        fixedCoordM: lu,
        sStartM: -halfZoneD,
        sEndM: halfZoneD,
        halfWidthM: 4.5,
        zoneId: zone.id,
        craters,
      });
    });
    vStreets.forEach((tj) => {
      const lv = -halfZoneD + (tj + 0.5) * RCI_STREET_METRES;
      emitContinuousAvenueSlabColliders({
        colliders,
        cx: zone.cx,
        cz: zone.cz,
        groundY: zone.groundY,
        basis,
        alongU: true,
        fixedCoordM: lv,
        sStartM: -halfZoneW,
        sEndM: halfZoneW,
        halfWidthM: 4.5,
        zoneId: zone.id,
        craters,
      });
    });

    const grid = new Uint8Array(W * D);

    for (let tj = 0; tj < d6; tj++) {
      for (let ti = 0; ti < w6; ti++) {
        if (uStreets.has(ti) || vStreets.has(tj)) {
          const c0 = ti * 2;
          const r0 = tj * 2;
          grid[r0 * W + c0] = 1;
          grid[r0 * W + c0 + 1] = 1;
          grid[(r0 + 1) * W + c0] = 1;
          grid[(r0 + 1) * W + c0 + 1] = 1;

          const lu = -halfZoneW + (ti + 0.5) * RCI_STREET_METRES;
          const lv = -halfZoneD + (tj + 0.5) * RCI_STREET_METRES;
          const [wx, wz] = localToWorldXZ(zone.cx, zone.cz, basis, lu, lv);
          const gKey = `${basis.yawStep}:${originTi6 + ti},${originTj6 + tj}`;
          streetTileMap.set(gKey, {
            yawStep: basis.yawStep,
            ti6: originTi6 + ti,
            tj6: originTj6 + tj,
            wx,
            wz,
            groundY: zone.groundY,
            yawRad: basis.yawRad,
            zoneId: zone.id,
            archetype: zone.archetype,
          });
        }
      }
    }

    const isStreetCell = (c: number, r: number): boolean =>
      c >= 0 && c < W && r >= 0 && r < D && grid[r * W + c] === 1;

    for (let r = 0; r < D; r++) {
      for (let c = 0; c < W; c++) {
        if (grid[r * W + c] !== 0) continue;
        if (
          isStreetCell(c - 1, r) ||
          isStreetCell(c + 1, r) ||
          isStreetCell(c, r - 1) ||
          isStreetCell(c, r + 1) ||
          isStreetCell(c - 1, r - 1) ||
          isStreetCell(c + 1, r - 1) ||
          isStreetCell(c - 1, r + 1) ||
          isStreetCell(c + 1, r + 1)
        ) {
          grid[r * W + c] = 2;
        }
      }
    }

    const swConsumed = new Uint8Array(W * D);
    const swY = zone.groundY + 0.02;

    for (let r = 0; r < D; r++) {
      for (let c = 0; c < W; c++) {
        if (grid[r * W + c] !== 2 || swConsumed[r * W + c]) continue;
        const adjU = isStreetCell(c - 1, r) || isStreetCell(c + 1, r);
        const adjV = isStreetCell(c, r - 1) || isStreetCell(c, r + 1);

        if (
          adjV &&
          !adjU &&
          c + 1 < W &&
          grid[r * W + (c + 1)] === 2 &&
          !swConsumed[r * W + (c + 1)] &&
          (isStreetCell(c + 1, r - 1) || isStreetCell(c + 1, r + 1)) &&
          !(isStreetCell(c, r - 1) ? isStreetCell(c + 2, r) : false)
        ) {
          swConsumed[r * W + c] = 1;
          swConsumed[r * W + c + 1] = 1;
          const lu = -halfZoneW + (c + 1.0) * RCI_CELL_METRES;
          const lv = -halfZoneD + (r + 0.5) * RCI_CELL_METRES;
          const [wx, wz] = localToWorldXZ(zone.cx, zone.cz, basis, lu, lv);
          const useDriveway =
            zone.archetype === "industrial"
              ? Math.abs(c + 1 - W * 0.5) <= 2
              : ((c >> 1) % 3) === 1;
          instances.push({
            asset: useDriveway ? "S_Driveway_3x6.glb" : "S_Straight_3x6.glb",
            x: wx,
            y: swY,
            z: wz,
            rotY: basis.yawRad + Math.PI * 0.5,
            zoneId: zone.id,
            archetype: zone.archetype,
            subStyle: "sidewalk",
          });
          if (((c >> 1) % 2) === 0) {
            const streetSign = isStreetCell(c, r + 1) ? 1 : -1;
            const [lx, lz] = localToWorldXZ(
              zone.cx,
              zone.cz,
              basis,
              lu,
              lv + streetSign * 1.05,
            );
            instances.push({
              asset: "L_LightPole_12gon.glb",
              x: lx,
              y: swY + 0.12,
              z: lz,
              rotY: streetSign > 0 ? basis.yawRad : basis.yawRad + Math.PI,
              zoneId: zone.id,
              archetype: zone.archetype,
              subStyle: "streetlamp",
            });
          } else if (((c >> 1) % 5) === 1) {
            const streetSign = isStreetCell(c, r + 1) ? 1 : -1;
            const [bxW, bzW] = localToWorldXZ(
              zone.cx,
              zone.cz,
              basis,
              lu,
              lv - streetSign * 0.55,
            );
            instances.push({
              asset: zone.archetype === "commercial" ? "mailbox_usps_blue_collection.glb" : "prop_park_bench_wood.glb",
              x: bxW,
              y: swY + 0.08,
              z: bzW,
              rotY: streetSign > 0 ? basis.yawRad : basis.yawRad + Math.PI,
              zoneId: zone.id,
              archetype: zone.archetype,
              subStyle: "street_furniture",
            });
          }
          continue;
        }

        if (
          adjU &&
          !adjV &&
          r + 1 < D &&
          grid[(r + 1) * W + c] === 2 &&
          !swConsumed[(r + 1) * W + c] &&
          (isStreetCell(c - 1, r + 1) || isStreetCell(c + 1, r + 1))
        ) {
          swConsumed[r * W + c] = 1;
          swConsumed[(r + 1) * W + c] = 1;
          const lu = -halfZoneW + (c + 0.5) * RCI_CELL_METRES;
          const lv = -halfZoneD + (r + 1.0) * RCI_CELL_METRES;
          const [wx, wz] = localToWorldXZ(zone.cx, zone.cz, basis, lu, lv);
          instances.push({
            asset: ((r >> 1) % 3) === 1 ? "S_Driveway_3x6.glb" : "S_Straight_3x6.glb",
            x: wx,
            y: swY,
            z: wz,
            rotY: basis.yawRad,
            zoneId: zone.id,
            archetype: zone.archetype,
            subStyle: "sidewalk",
          });
          if (((r >> 1) % 2) === 0) {
            const streetSign = isStreetCell(c + 1, r) ? 1 : -1;
            const [lx, lz] = localToWorldXZ(
              zone.cx,
              zone.cz,
              basis,
              lu + streetSign * 1.05,
              lv,
            );
            instances.push({
              asset: "L_LightPole_12gon.glb",
              x: lx,
              y: swY + 0.12,
              z: lz,
              rotY: streetSign > 0 ? basis.yawRad + Math.PI * 0.5 : basis.yawRad - Math.PI * 0.5,
              zoneId: zone.id,
              archetype: zone.archetype,
              subStyle: "streetlamp",
            });
          }
          continue;
        }

        swConsumed[r * W + c] = 1;
        const lu = -halfZoneW + (c + 0.5) * RCI_CELL_METRES;
        const lv = -halfZoneD + (r + 0.5) * RCI_CELL_METRES;
        const [wx, wz] = localToWorldXZ(zone.cx, zone.cz, basis, lu, lv);
        instances.push({
          asset: "S_Corner_3x3.glb",
          x: wx,
          y: swY,
          z: wz,
          rotY: basis.yawRad,
          zoneId: zone.id,
          archetype: zone.archetype,
          subStyle: "sidewalk",
        });
      }
    }

    const visited = new Uint8Array(W * D);
    const blocks: BuildableBlock[] = [];
    for (let r = 0; r < D; r++) {
      for (let c = 0; c < W; c++) {
        if (grid[r * W + c] !== 0 || visited[r * W + c]) continue;
        let cEnd = c + 1;
        while (cEnd < W && grid[r * W + cEnd] === 0 && !visited[r * W + cEnd]) {
          cEnd++;
        }
        let rEnd = r + 1;
        outer: while (rEnd < D) {
          for (let cc = c; cc < cEnd; cc++) {
            if (grid[rEnd * W + cc] !== 0 || visited[rEnd * W + cc]) break outer;
          }
          rEnd++;
        }
        for (let rr = r; rr < rEnd; rr++) {
          for (let cc = c; cc < cEnd; cc++) {
            visited[rr * W + cc] = 1;
          }
        }
        blocks.push({ c0: c, c1: cEnd, r0: r, r1: rEnd });
      }
    }

    const rng = mulberry32(childSeed(seedInt, `rci-${zone.id}-${zone.archetype}-${zone.style}`));

    const hasSidewalkOrStreetOnEdge = (b: BuildableBlock, dir: FacingDir): boolean => {
      if (dir === "+v") return b.r1 < D && grid[b.r1 * W + b.c0] >= 1;
      if (dir === "-v") return b.r0 > 0 && grid[(b.r0 - 1) * W + b.c0] >= 1;
      if (dir === "+u") return b.c1 < W && grid[b.r0 * W + b.c1] >= 1;
      return b.c0 > 0 && grid[b.r0 * W + (b.c0 - 1)] >= 1;
    };

    let lotOrdinal = 0;
    for (let bIdx = 0; bIdx < blocks.length; bIdx++) {
      const b = blocks[bIdx]!;
      const bSpanU = b.c1 - b.c0;
      const bSpanV = b.r1 - b.r0;
      if (bSpanU < 1 || bSpanV < 1) continue;

      const frontPlusV = hasSidewalkOrStreetOnEdge(b, "+v");
      const frontMinusV = hasSidewalkOrStreetOnEdge(b, "-v");
      const frontPlusU = hasSidewalkOrStreetOnEdge(b, "+u");
      const frontMinusU = hasSidewalkOrStreetOnEdge(b, "-u");

      const primaryFacing: FacingDir = frontPlusV
        ? "+v"
        : frontMinusV
          ? "-v"
          : frontPlusU
            ? "+u"
            : frontMinusU
              ? "-u"
              : "+v";

      if (zone.archetype === "industrial") {
        populateIndustrialBlock(
          b,
          primaryFacing,
          zone,
          basis,
          halfZoneW,
          halfZoneD,
          bIdx,
          rng,
          instances,
          colliders,
          lotOverlays,
        );
        continue;
      }

      const rowBands: Array<{ r0: number; r1: number; facing: FacingDir }> = [];
      if (frontPlusV && frontMinusV && bSpanV >= 6) {
        const splitR = b.r0 + Math.floor(bSpanV * 0.5);
        rowBands.push({ r0: b.r0, r1: splitR, facing: "-v" });
        rowBands.push({ r0: splitR, r1: b.r1, facing: "+v" });
      } else {
        rowBands.push({ r0: b.r0, r1: b.r1, facing: primaryFacing });
      }

      for (const band of rowBands) {
        const bandV = band.r1 - band.r0;
        const alongVFront = band.facing === "+v" || band.facing === "-v";

        if (alongVFront) {
          let cursorC = b.c0;
          while (cursorC < b.c1) {
            const remU = b.c1 - cursorC;
            const dCells = Math.min(4, bandV);
            let wCells = 2;

            if (
              (zone.style === "apartment" ||
                zone.style === "computer" ||
                (zone.style === "auto" && rng() < 0.25)) &&
              remU >= 4 &&
              dCells >= 4
            ) {
              wCells = 4;
            } else if (
              zone.archetype === "commercial" &&
              (zone.style === "deli" || (zone.style === "auto" && rng() < 0.3)) &&
              remU >= 3 &&
              dCells >= 4
            ) {
              wCells = 3;
            } else if (remU >= 2) {
              wCells = 2;
            } else {
              wCells = 1;
            }

            const lotR0 = band.facing === "+v" ? band.r1 - dCells : band.r0;
            const lot: ParcelLot = {
              c0: cursorC,
              r0: lotR0,
              wCells,
              dCells,
              spanU: wCells,
              spanV: dCells,
              facing: band.facing,
            };

            const lu = -halfZoneW + (lot.c0 + lot.spanU * 0.5) * RCI_CELL_METRES;
            const lv = -halfZoneD + (lot.r0 + lot.spanV * 0.5) * RCI_CELL_METRES;
            const [lotX, lotZ] = localToWorldXZ(zone.cx, zone.cz, basis, lu, lv);
            const lotRotY = facingToRotY(basis.yawRad, lot.facing);
            const lotY = zone.groundY + 0.03;

            if (zone.archetype === "residential") {
              populateResidentialLot(
                lot,
                lotX,
                lotY,
                lotZ,
                lotRotY,
                zone.style,
                lotOrdinal++,
                rng,
                zone.id,
                instances,
                colliders,
                lotOverlays,
              );
            } else {
              populateCommercialLot(
                lot,
                lotX,
                lotY,
                lotZ,
                lotRotY,
                zone.style,
                lotOrdinal++,
                rng,
                zone.id,
                instances,
                colliders,
                lotOverlays,
              );
            }

            cursorC += wCells;
          }
        } else {
          let cursorR = band.r0;
          while (cursorR < band.r1) {
            const remV = band.r1 - cursorR;
            const dCells = Math.min(4, bSpanU);
            const wCells = remV >= 4 && dCells >= 4 && rng() < 0.25 ? 4 : remV >= 2 ? 2 : 1;
            const lotC0 = band.facing === "+u" ? b.c1 - dCells : b.c0;
            const lot: ParcelLot = {
              c0: lotC0,
              r0: cursorR,
              wCells,
              dCells,
              spanU: dCells,
              spanV: wCells,
              facing: band.facing,
            };
            const lu = -halfZoneW + (lot.c0 + lot.spanU * 0.5) * RCI_CELL_METRES;
            const lv = -halfZoneD + (lot.r0 + lot.spanV * 0.5) * RCI_CELL_METRES;
            const [lotX, lotZ] = localToWorldXZ(zone.cx, zone.cz, basis, lu, lv);
            const lotRotY = facingToRotY(basis.yawRad, lot.facing);
            const lotY = zone.groundY + 0.03;

            if (zone.archetype === "residential") {
              populateResidentialLot(
                lot,
                lotX,
                lotY,
                lotZ,
                lotRotY,
                zone.style,
                lotOrdinal++,
                rng,
                zone.id,
                instances,
                colliders,
                lotOverlays,
              );
            } else {
              populateCommercialLot(
                lot,
                lotX,
                lotY,
                lotZ,
                lotRotY,
                zone.style,
                lotOrdinal++,
                rng,
                zone.id,
                instances,
                colliders,
                lotOverlays,
              );
            }
            cursorR += wCells;
          }
        }
      }
    }
  }

  streetTileMap.forEach((tile) => {
    const hasLeft = streetTileMap.has(`${tile.yawStep}:${tile.ti6 - 1},${tile.tj6}`);
    const hasRight = streetTileMap.has(`${tile.yawStep}:${tile.ti6 + 1},${tile.tj6}`);
    const hasDown = streetTileMap.has(`${tile.yawStep}:${tile.ti6},${tile.tj6 - 1}`);
    const hasUp = streetTileMap.has(`${tile.yawStep}:${tile.ti6},${tile.tj6 + 1}`);

    const uConn = hasLeft || hasRight;
    const vConn = hasDown || hasUp;

    let asset = "R_Straight_6x6.glb";
    let rotY = tile.yawRad;

    if (uConn && vConn) {
      asset = "R_Intersection_6x6.glb";
      rotY = tile.yawRad;
    } else if (uConn) {
      rotY = tile.yawRad + Math.PI * 0.5;
      const leftIsJunction =
        hasLeft &&
        (streetTileMap.has(`${tile.yawStep}:${tile.ti6 - 1},${tile.tj6 - 1}`) ||
          streetTileMap.has(`${tile.yawStep}:${tile.ti6 - 1},${tile.tj6 + 1}`));
      const rightIsJunction =
        hasRight &&
        (streetTileMap.has(`${tile.yawStep}:${tile.ti6 + 1},${tile.tj6 - 1}`) ||
          streetTileMap.has(`${tile.yawStep}:${tile.ti6 + 1},${tile.tj6 + 1}`));
      if (leftIsJunction || rightIsJunction) {
        asset = "R_Crosswalk_6x6.glb";
      } else if (((tile.ti6 & 3) + 4) % 4 === 2) {
        asset = "R_Manhole_6x6.glb";
      }
    } else {
      rotY = tile.yawRad;
      const downIsJunction =
        hasDown &&
        (streetTileMap.has(`${tile.yawStep}:${tile.ti6 - 1},${tile.tj6 - 1}`) ||
          streetTileMap.has(`${tile.yawStep}:${tile.ti6 + 1},${tile.tj6 - 1}`));
      const upIsJunction =
        hasUp &&
        (streetTileMap.has(`${tile.yawStep}:${tile.ti6 - 1},${tile.tj6 + 1}`) ||
          streetTileMap.has(`${tile.yawStep}:${tile.ti6 + 1},${tile.tj6 + 1}`));
      if (downIsJunction || upIsJunction) {
        asset = "R_Crosswalk_6x6.glb";
      } else if (((tile.tj6 & 3) + 4) % 4 === 2) {
        asset = "R_Manhole_6x6.glb";
      }
    }

    instances.push({
      asset,
      x: tile.wx,
      y: tile.groundY + 0.02,
      z: tile.wz,
      rotY,
      zoneId: tile.zoneId,
      archetype: tile.archetype,
      subStyle: "street",
    });
  });

  if (craters.length === 0) {
    return { instances, colliders, lotOverlays };
  }

  // Whole-building collapse for any buildingId intersecting a Koota crater!
  const collapsedBuildingIds = new Set<string>();
  const hitsCrater = (wx: number, wz: number, pad = 0): boolean => {
    for (let i = 0; i < craters.length; i++) {
      const cr = craters[i]!;
      const dx = wx - cr.x;
      const dz = wz - cr.z;
      const killR = cr.r * 1.02 + pad;
      if (dx * dx + dz * dz <= killR * killR) return true;
    }
    return false;
  };

  for (let i = 0; i < lotOverlays.length; i++) {
    const ov = lotOverlays[i]!;
    if (ov.buildingId && hitsCrater(ov.x, ov.z, Math.min(ov.widthM, ov.depthM) * 0.42)) {
      collapsedBuildingIds.add(ov.buildingId);
    }
  }
  for (let i = 0; i < colliders.length; i++) {
    const col = colliders[i]!;
    if (col.buildingId && hitsCrater(col.x, col.z, Math.max(col.hx, col.hz) * 0.55)) {
      collapsedBuildingIds.add(col.buildingId);
    }
  }
  for (let i = 0; i < instances.length; i++) {
    const inst = instances[i]!;
    if (inst.buildingId && hitsCrater(inst.x, inst.z, 1.0)) {
      collapsedBuildingIds.add(inst.buildingId);
    }
  }

  return {
    instances: instances.filter((inst) =>
      inst.buildingId ? !collapsedBuildingIds.has(inst.buildingId) : !hitsCrater(inst.x, inst.z, 0.8),
    ),
    colliders: colliders.filter((col) => {
      if (col.isGroundSlab) return true; // already interval-clipped around craters
      if (col.buildingId) return !collapsedBuildingIds.has(col.buildingId);
      return !hitsCrater(col.x, col.z, Math.max(col.hx, col.hz) * 0.45);
    }),
    lotOverlays: lotOverlays.filter((ov) =>
      ov.buildingId ? !collapsedBuildingIds.has(ov.buildingId) : !hitsCrater(ov.x, ov.z, 1.0),
    ),
  };
}
