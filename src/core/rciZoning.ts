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
    // Single click or mobile center-reticle stamp -> phase-locked 12x12 C12 block (36m x 36m)
    const centerU2 = Math.round(u0 / RCI_STREET_METRES) * 2;
    const centerV2 = Math.round(v0 / RCI_STREET_METRES) * 2;
    const half = RCI_DEFAULT_TAP_CELLS >> 1; // 6 cells (even)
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
 * become SimCity streets (`uStreetTiles`, `vStreetTiles` in 6m tile indices `0..(cells/2 - 1)`).
 */
export function computeZoneStreetTileLines(
  widthTiles6m: number,
  depthTiles6m: number,
): { uStreets: Set<number>; vStreets: Set<number> } {
  const uStreets = new Set<number>();
  const vStreets = new Set<number>();

  // Always form a primary frontage C12 street along the +v edge (`tj = depthTiles6m - 1`)
  vStreets.add(Math.max(0, depthTiles6m - 1));

  // Deep districts subdivide into SimCity blocks with interior parallel streets
  if (depthTiles6m >= 9) {
    vStreets.add(Math.floor((depthTiles6m - 1) * 0.5));
  }
  if (depthTiles6m >= 14) {
    vStreets.add(0);
  }

  // Wide districts form perpendicular cross-avenues every ~6-7 6m tiles (36-42m)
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
  c0: number; // inclusive 3m cell index [0..W-1]
  c1: number; // exclusive 3m cell index
  r0: number; // inclusive 3m cell index [0..D-1]
  r1: number; // exclusive 3m cell index
}

interface ParcelLot {
  c0: number;
  r0: number;
  wCells: number; // along local street-frontage axis
  dCells: number; // perpendicular lot depth axis
  spanU: number; // cells along zone u
  spanV: number; // cells along zone v
  facing: FacingDir;
}

/**
 * Places a prop at local `(px, py, pz)` inside a parcel whose local `+Z` faces `facing` (`rotY`),
 * where `(parcelX, parcelY, parcelZ)` is the world center of the parcel at ground level.
 */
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
) {
  const c = Math.cos(parcelRotY);
  const s = Math.sin(parcelRotY);
  // Three.js rotation around +Y: wx = lx*cos + lz*sin, wz = -lx*sin + lz*cos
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
) {
  const dx = x1 - x0;
  const dz = z1 - z0;
  const totalLen = Math.hypot(dx, dz);
  const cells3m = Math.round(totalLen / RCI_CELL_METRES);
  if (cells3m <= 0) return;

  const ux = dx / totalLen;
  const uz = dz / totalLen;
  // Local +X of fence `.glb` maps to `(cos(rotY), 0, -sin(rotY))` -> `cos(rotY) = ux`, `-sin(rotY) = uz` -> `rotY = atan2(-uz, ux)`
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
  rng: () => number,
  zoneId: string,
  instances: RciGlbPlacement[],
  colliders: RciColliderBox[],
  overlays: RciLotOverlayDecal[],
) {
  const wM = lot.wCells * RCI_CELL_METRES;
  const dM = lot.dCells * RCI_CELL_METRES;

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
    });
    instances.push(...built.instances);
    colliders.push(...built.colliders);
    overlays.push(built.lotOverlay);
    return;
  }

  // Spawn CGA Split-Grammar Modular Custom Houses (`Floor -> Middle -> Roof` + Porch + Garage + Starter Rooms!) on 2x3+ residential parcels
  if (lot.wCells >= 2 && lot.dCells >= 3 && rng() < 0.65) {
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
      );
      pushParcelCollider(colliders, lotX, lotY, lotZ, lotRotY, 0, 2.15, 0, 2.9, 2.15, 4.35, zoneId);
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
      );
      pushParcelCollider(colliders, lotX, lotY, lotZ, lotRotY, 0, 2.1, 1.1, 2.9, 2.1, 3.0, zoneId);
      subStyle = "cottage";
    }
  } else if (lot.wCells >= 2 && lot.dCells >= 2) {
    if (styleFilter === "auto" && rng() < 0.34) {
      // Twin urban brownstone row houses side-by-side (`2 x 3m = 6m`)
      subStyle = "row_house";
      placeInParcel(instances, lotX, lotY, lotZ, lotRotY, "c12_rci_row_house_3x6.glb", -1.5, 0, 0, 0, zoneId, "residential", subStyle);
      placeInParcel(instances, lotX, lotY, lotZ, lotRotY, "c12_rci_row_house_3x6.glb", 1.5, 0, 0, 0, zoneId, "residential", subStyle);
      pushParcelCollider(colliders, lotX, lotY, lotZ, lotRotY, 0, 3.3, 0, 2.9, 3.3, 2.9, zoneId);
    } else {
      subStyle = "cottage";
      placeInParcel(instances, lotX, lotY, lotZ, lotRotY, "c12_rci_cottage_6x6.glb", 0, 0, -0.2, 0, zoneId, "residential", subStyle);
      pushParcelCollider(colliders, lotX, lotY, lotZ, lotRotY, 0, 2.1, -0.2, 2.9, 2.1, 2.9, zoneId);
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
    );
    const h = useRowHouse ? 3.3 : 1.95;
    pushParcelCollider(colliders, lotX, lotY, lotZ, lotRotY, 0, h, 0, 1.42, h, 2.85, zoneId);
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
    );
    pushParcelCollider(colliders, lotX, lotY, lotZ, lotRotY, 0, 1.75, 0, 1.4, 1.75, 1.4, zoneId);
  }

  // Add crisp residential white-picket or timber back/side yard fencing on 6m+ wide house lots
  if (lot.wCells >= 2 && subStyle !== "row_house") {
    const fenceAsset = rng() < 0.68 ? "fence_picket_white_3m.glb" : "fence_timber_privacy_3m.glb";
    const halfW = wM * 0.5;
    const halfD = dM * 0.5;
    // Back fence along -Z edge of lot
    for (let i = 0; i < lot.wCells; i++) {
      const fx = -halfW + (i + 0.5) * RCI_CELL_METRES;
      placeInParcel(instances, lotX, lotY, lotZ, lotRotY, fenceAsset, fx, 0, -halfD + 0.08, 0, zoneId, "residential", subStyle);
    }
    // Left & right side yard fences on rear segments
    for (let j = 0; j < Math.max(1, lot.dCells - 1); j++) {
      const fz = -halfD + (j + 0.5) * RCI_CELL_METRES;
      placeInParcel(instances, lotX, lotY, lotZ, lotRotY, fenceAsset, -halfW + 0.08, 0, fz, Math.PI * 0.5, zoneId, "residential", subStyle);
      placeInParcel(instances, lotX, lotY, lotZ, lotRotY, fenceAsset, halfW - 0.08, 0, fz, Math.PI * 0.5, zoneId, "residential", subStyle);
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
  // Auto SimCity commercial streetfront variety: cycle + seed-jitter across Bodega, Deli, Hotel, Jewelry, Computer Store!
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

  // Auto commercial zones on 3x3+ / 4x4+ parcels can spawn multi-storey glass Curtain-Wall Skyscrapers!
  if (styleFilter === "auto" && lot.wCells >= 3 && lot.dCells >= 3 && rng() < 0.42) {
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
    });
    instances.push(...built.instances);
    colliders.push(...built.colliders);
    overlays.push(built.lotOverlay);
    return;
  } else if (chosen === "deli" && lot.wCells >= 3 && lot.dCells >= 4) {
    placeInParcel(instances, lotX, lotY, lotZ, lotRotY, "c12_rci_diner_9x12.glb", 0, 0, -0.35, 0, zoneId, "commercial", "deli");
    placeInParcel(instances, lotX, lotY, lotZ, lotRotY, "facade_bodega_3x3.glb", -1.5, 0, 5.7, 0, zoneId, "commercial", "deli");
    placeInParcel(instances, lotX, lotY, lotZ, lotRotY, "bodega_deli_counter.glb", 1.6, 0, 5.95, 0, zoneId, "commercial", "deli");
    placeInParcel(instances, lotX, lotY, lotZ, lotRotY, "bodega_neon_open_sign.glb", -1.5, 1.95, 5.92, 0, zoneId, "commercial", "deli");
    pushParcelCollider(colliders, lotX, lotY, lotZ, lotRotY, 0, 2.15, -0.2, 4.4, 2.15, 5.85, zoneId);
  } else if (chosen === "computer" && lot.wCells >= 4 && lot.dCells >= 4) {
    placeInParcel(instances, lotX, lotY, lotZ, lotRotY, "c12_rci_office_floor_12x12.glb", 0, 0, -0.1, 0, zoneId, "commercial", "computer");
    placeInParcel(instances, lotX, lotY, lotZ, lotRotY, "facade_shopfront_3x3.glb", -2.2, 0, 5.92, 0, zoneId, "commercial", "computer");
    placeInParcel(instances, lotX, lotY, lotZ, lotRotY, "facade_shopfront_3x3.glb", 2.2, 0, 5.92, 0, zoneId, "commercial", "computer");
    placeInParcel(instances, lotX, lotY, lotZ, lotRotY, "tech_pc_tower_glass.glb", -2.5, 0.95, 6.1, 0, zoneId, "commercial", "computer");
    placeInParcel(instances, lotX, lotY, lotZ, lotRotY, "tech_monitor_ultrawide.glb", -1.85, 0.95, 6.1, 0, zoneId, "commercial", "computer");
    placeInParcel(instances, lotX, lotY, lotZ, lotRotY, "arcade_pinball_cabinet.glb", 4.1, 0, 6.15, 0, zoneId, "commercial", "computer");
    pushParcelCollider(colliders, lotX, lotY, lotZ, lotRotY, 0, 3.7, -0.1, 5.85, 3.7, 5.85, zoneId);
  } else if (lot.wCells >= 2 && lot.dCells >= 3) {
    // 6x9m streetfront shop dressed specifically as Bodega, Deli, Jewelry Shop, Computer Store, or Boutique Inn!
    placeInParcel(instances, lotX, lotY, lotZ, lotRotY, "c12_rci_shop_6x9.glb", 0, 0, -0.35, 0, zoneId, "commercial", chosen);
    if (chosen === "bodega" || chosen === "deli") {
      placeInParcel(instances, lotX, lotY, lotZ, lotRotY, "facade_bodega_3x3.glb", 0, 0, 4.2, 0, zoneId, "commercial", chosen);
      placeInParcel(instances, lotX, lotY, lotZ, lotRotY, "bodega_neon_open_sign.glb", -0.8, 1.9, 4.44, 0, zoneId, "commercial", chosen);
      if (chosen === "deli") {
        placeInParcel(instances, lotX, lotY, lotZ, lotRotY, "bodega_deli_counter.glb", 0, 0, 4.65, 0, zoneId, "commercial", chosen);
      } else {
        placeInParcel(instances, lotX, lotY, lotZ, lotRotY, "bodega_ice_chest_merchandiser.glb", -1.75, 0, 4.55, 0, zoneId, "commercial", chosen);
        placeInParcel(instances, lotX, lotY, lotZ, lotRotY, "bodega_atm_machine.glb", 2.1, 0, 4.52, 0, zoneId, "commercial", chosen);
      }
    } else if (chosen === "jewelry") {
      placeInParcel(instances, lotX, lotY, lotZ, lotRotY, "facade_deco_3x3.glb", 0, 0, 4.22, 0, zoneId, "commercial", "jewelry");
      placeInParcel(instances, lotX, lotY, lotZ, lotRotY, "diner_bakery_floor_showcase.glb", -1.45, 0, 4.62, 0, zoneId, "commercial", "jewelry");
      placeInParcel(instances, lotX, lotY, lotZ, lotRotY, "bank_stanchion_rope_pair.glb", 0, 0, 4.82, 0, zoneId, "commercial", "jewelry");
      placeInParcel(instances, lotX, lotY, lotZ, lotRotY, "key_jewelry_pegboard.glb", 1.35, 1.45, 4.38, 0, zoneId, "commercial", "jewelry");
    } else if (chosen === "computer") {
      placeInParcel(instances, lotX, lotY, lotZ, lotRotY, "facade_shopfront_3x3.glb", 0, 0, 4.22, 0, zoneId, "commercial", "computer");
      placeInParcel(instances, lotX, lotY, lotZ, lotRotY, "tech_pc_tower_glass.glb", -0.85, 0.92, 4.48, 0, zoneId, "commercial", "computer");
      placeInParcel(instances, lotX, lotY, lotZ, lotRotY, "tech_monitor_ultrawide.glb", 0.55, 0.92, 4.48, 0, zoneId, "commercial", "computer");
      placeInParcel(instances, lotX, lotY, lotZ, lotRotY, "arcade_pinball_cabinet.glb", 2.05, 0, 4.55, 0, zoneId, "commercial", "computer");
    } else {
      // Compact boutique hotel
      placeInParcel(instances, lotX, lotY, lotZ, lotRotY, "facade_deco_3x3.glb", 0, 0, 4.22, 0, zoneId, "commercial", "hotel");
      placeInParcel(instances, lotX, lotY, lotZ, lotRotY, "roadside_motel_vacancy_pylon.glb", 2.25, 0, 4.62, 0, zoneId, "commercial", "hotel");
    }
    pushParcelCollider(colliders, lotX, lotY, lotZ, lotRotY, 0, 1.85, -0.25, 2.9, 1.85, 4.35, zoneId);
  } else {
    // Compact 6x3m / 6x6m street kiosk frontage
    placeInParcel(instances, lotX, lotY, lotZ, lotRotY, "c12_rci_service_frontage_6x3.glb", 0, 0, 0, 0, zoneId, "commercial", chosen);
    const facade =
      chosen === "jewelry" || chosen === "hotel"
        ? "facade_deco_3x3.glb"
        : chosen === "computer"
          ? "facade_shopfront_3x3.glb"
          : "facade_bodega_3x3.glb";
    placeInParcel(instances, lotX, lotY, lotZ, lotRotY, facade, 0, 0, 1.56, 0, zoneId, "commercial", chosen);
    if (chosen === "bodega" || chosen === "deli") {
      placeInParcel(instances, lotX, lotY, lotZ, lotRotY, "bodega_neon_open_sign.glb", 0, 1.85, 1.75, 0, zoneId, "commercial", chosen);
    } else if (chosen === "computer") {
      placeInParcel(instances, lotX, lotY, lotZ, lotRotY, "tech_pc_tower_glass.glb", -0.65, 0.9, 1.76, 0, zoneId, "commercial", chosen);
      placeInParcel(instances, lotX, lotY, lotZ, lotRotY, "tech_monitor_ultrawide.glb", 0.55, 0.9, 1.76, 0, zoneId, "commercial", chosen);
    } else if (chosen === "jewelry") {
      placeInParcel(instances, lotX, lotY, lotZ, lotRotY, "bank_stanchion_rope_pair.glb", 0, 0, 1.95, 0, zoneId, "commercial", chosen);
    }
    pushParcelCollider(colliders, lotX, lotY, lotZ, lotRotY, 0, 1.8, 0, 2.9, 1.8, 1.55, zoneId);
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

  // 1. Exact C12 Chain-Link Security Fence Perimeter + Street-Facing 6m Double Gate!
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
  );

  // 2. Populate Interior Industrial Complex (Power Plant vs. Heavy Factory & Silo Compound)
  if (isPowerPlant) {
    // Central Transformer Utility Substation Pad (`6x6m`)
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
    );

    if (wM >= 15) {
      // Twin Diesel Turbine Generators + Switchgear + Boiler + Exhaust Scrubber Stacks
      placeInParcel(instances, blockX, groundY, blockZ, rotY, "ind_diesel_generator.glb", 3.2, 0, -2.0, 0, zone.id, "industrial", "power_plant");
      placeInParcel(instances, blockX, groundY, blockZ, rotY, "ind_diesel_generator.glb", 5.4, 0, -2.0, 0, zone.id, "industrial", "power_plant");
      placeInParcel(instances, blockX, groundY, blockZ, rotY, "ind_industrial_boiler.glb", 3.6, 0, 1.8, 0, zone.id, "industrial", "power_plant");
      placeInParcel(instances, blockX, groundY, blockZ, rotY, "ind_electrical_switchgear.glb", 0.6, 0, 2.6, 0, zone.id, "industrial", "power_plant");
      placeInParcel(instances, blockX, groundY, blockZ, rotY, "airlock_exhaust_scrubber_stack.glb", 5.6, 0, 1.8, 0, zone.id, "industrial", "power_plant");
      placeInParcel(instances, blockX, groundY, blockZ, rotY, "airlock_exhaust_scrubber_stack.glb", 5.6, 2.2, 1.8, 0, zone.id, "industrial", "power_plant");
      pushParcelCollider(colliders, blockX, groundY, blockZ, rotY, 4.2, 1.6, -0.2, 2.4, 1.6, 3.2, zone.id);
    } else if (wM >= 9) {
      placeInParcel(instances, blockX, groundY, blockZ, rotY, "ind_diesel_generator.glb", 3.2, 0, -0.8, 0, zone.id, "industrial", "power_plant");
      placeInParcel(instances, blockX, groundY, blockZ, rotY, "airlock_exhaust_scrubber_stack.glb", -3.2, 0, 1.2, 0, zone.id, "industrial", "power_plant");
      placeInParcel(instances, blockX, groundY, blockZ, rotY, "ind_electrical_switchgear.glb", 3.2, 0, 1.8, 0, zone.id, "industrial", "power_plant");
    }

    // Renewable Grid Tie-in (Darrieus Vertical Wind Turbine + Solar Array) on wide yards
    if (wM >= 18 && dM >= 12) {
      placeInParcel(instances, blockX, groundY, blockZ, rotY, "wind_solar_darrieus_eggbeater.glb", -7.0, 0, 2.8, 0, zone.id, "industrial", "power_plant");
      placeInParcel(instances, blockX, groundY, blockZ, rotY, "ss_solar_panel_3m.glb", -6.8, 0, -3.2, 0, zone.id, "industrial", "power_plant");
    }
  } else {
    // Heavy Factory, Warehouse, Silo Tower & Water Tower Compound
    if (wM >= 15 && dM >= 18) {
      const shiftX = wM >= 21 ? -3.0 : 0;
      placeInParcel(instances, blockX, groundY, blockZ, rotY, "c12_rci_warehouse_12x18.glb", shiftX, 0, -0.2, 0, zone.id, "industrial", "factory");
      pushParcelCollider(colliders, blockX, groundY, blockZ, rotY, shiftX, 2.85, -0.2, 5.9, 2.85, 8.9, zone.id);
      if (wM >= 21) {
        placeInParcel(instances, blockX, groundY, blockZ, rotY, "c12_rci_silo_service_corner_6x6.glb", 6.2, 0, -4.2, 0, zone.id, "industrial", "factory");
        placeInParcel(instances, blockX, groundY, blockZ, rotY, "prop_water_tower_3x3.glb", 6.5, 0, 3.8, 0, zone.id, "industrial", "factory");
        placeInParcel(instances, blockX, groundY, blockZ, rotY, "ind_forklift_electric.glb", 3.8, 0, 5.5, 0.35, zone.id, "industrial", "factory");
        pushParcelCollider(colliders, blockX, groundY, blockZ, rotY, 6.2, 3.6, -4.2, 2.9, 3.6, 2.9, zone.id);
      }
    } else if (wM >= 12 && dM >= 12) {
      const shiftX = wM >= 18 ? -3.0 : 0;
      placeInParcel(instances, blockX, groundY, blockZ, rotY, "c12_rci_workshop_9x12.glb", shiftX, 0, -0.3, 0, zone.id, "industrial", "factory");
      pushParcelCollider(colliders, blockX, groundY, blockZ, rotY, shiftX, 2.8, -0.3, 4.4, 2.8, 5.9, zone.id);
      if (wM >= 18) {
        placeInParcel(instances, blockX, groundY, blockZ, rotY, "c12_rci_silo_service_corner_6x6.glb", 5.2, 0, -2.0, 0, zone.id, "industrial", "factory");
        placeInParcel(instances, blockX, groundY, blockZ, rotY, "prop_water_tower_3x3.glb", 5.4, 0, 3.4, 0, zone.id, "industrial", "factory");
        pushParcelCollider(colliders, blockX, groundY, blockZ, rotY, 5.2, 3.6, -2.0, 2.9, 3.6, 2.9, zone.id);
      } else {
        placeInParcel(instances, blockX, groundY, blockZ, rotY, "ind_dust_collector_cyclone.glb", 4.9, 0, -2.5, 0, zone.id, "industrial", "factory");
        placeInParcel(instances, blockX, groundY, blockZ, rotY, "ind_forklift_electric.glb", 3.2, 0, 3.8, -0.4, zone.id, "industrial", "factory");
      }
    } else {
      // Compact industrial yard (6x6m..9x9m)
      placeInParcel(instances, blockX, groundY, blockZ, rotY, "c12_rci_silo_service_corner_6x6.glb", wM >= 12 ? -2.2 : 0, 0, 0, 0, zone.id, "industrial", "factory");
      pushParcelCollider(colliders, blockX, groundY, blockZ, rotY, wM >= 12 ? -2.2 : 0, 3.6, 0, 2.9, 3.6, 2.9, zone.id);
      if (wM >= 12) {
        placeInParcel(instances, blockX, groundY, blockZ, rotY, "prop_water_tower_3x3.glb", 3.2, 0, 0, 0, zone.id, "industrial", "factory");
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
  });
}

/**
 * Deterministic SimCity RCI District & C12 Cyclotomic Street Network Planner.
 * Converts all active `rci_zone` operations into:
 * 1. Connected 6.0m (`R_*_6x6.glb`) C12 streets, intersections, crosswalks, 3.0m (`S_*`) sidewalks & 12-gon streetlamps
 *    (automatically welding shared boundary streets between adjacent same-yaw RCI districts!)
 * 2. Street-oriented Residential, Commercial (bodega, deli, hotel, jewelry, computer store), and Industrial
 *    (factory, warehouse, power plant + chain-link security fences & gates) `.glb` placements
 * 3. Simplified fixed Rapier `CuboidCollider` boxes & crater blast filtering.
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

  // Track global 6m street tiles per `yawStep` (`yawStep:ti6,tj6`) so adjacent dragged zones weld streets cleanly!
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

    // Global 6m cyclotomic lattice anchor for cross-zone street deduplication & intersection welding
    const centerU = zone.cx * basis.ux + zone.cz * basis.uz;
    const centerV = zone.cx * basis.vx + zone.cz * basis.vz;
    const originTi6 = Math.round((centerU - halfZoneW) / RCI_STREET_METRES);
    const originTj6 = Math.round((centerV - halfZoneD) / RCI_STREET_METRES);

    const { uStreets, vStreets } = computeZoneStreetTileLines(w6, d6);

    // 3m cell grid roles: 0 = buildable lot, 1 = street, 2 = sidewalk apron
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

    // Carve 1-cell (3.0m) C12 sidewalk buffer bordering every street so curbs, driveways & streetlamps snap cleanly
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

    // Emit 3.0m C12 Sidewalks (`S_Straight_3x6.glb`, `S_Driveway_3x6.glb`, `S_Corner_3x3.glb`) + `L_LightPole_12gon.glb`
    const swConsumed = new Uint8Array(W * D);
    const swY = zone.groundY + 0.02;

    for (let r = 0; r < D; r++) {
      for (let c = 0; c < W; c++) {
        if (grid[r * W + c] !== 2 || swConsumed[r * W + c]) continue;
        const adjU = isStreetCell(c - 1, r) || isStreetCell(c + 1, r);
        const adjV = isStreetCell(c, r - 1) || isStreetCell(c, r + 1);

        // Pair 2 adjacent sidewalk cells along a V-street into a 3x6m sidewalk slab (local Z along +u)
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
          }
          continue;
        }

        // Pair 2 adjacent sidewalk cells along a U-street into a 3x6m sidewalk slab (local Z along +v)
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

        // Corner or single 3x3m sidewalk square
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

    // Extract maximal rectangular Buildable Blocks (`grid === 0`)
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

      // Residential & Commercial: subdivide block into street-facing SimCity lots (1 row or back-to-back 2 rows if bordered on both +v and -v!)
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

            // Hug the street-facing edge (`+v` -> `r1 - dCells .. r1`, `-v` -> `r0 .. r0 + dCells`)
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
          // Facing `+u` or `-u` cross-street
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

  // Emit deduplicated, cross-zone welded 6x6m C12 Street Tiles (`R_Intersection_6x6`, `R_Crosswalk_6x6`, `R_Manhole_6x6`, `R_Straight_6x6`)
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
      // Runs along local +u -> rotate 90° so R_Straight local Z aligns with +u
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
      // Runs along local +v -> R_Straight local Z aligns with +v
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

  // Filter out buildings/props/colliders destroyed by Koota destructive craters!
  if (craters.length === 0) {
    return { instances, colliders, lotOverlays };
  }

  const survivesCraters = (wx: number, wz: number, pad = 0): boolean => {
    for (let i = 0; i < craters.length; i++) {
      const cr = craters[i]!;
      const dx = wx - cr.x;
      const dz = wz - cr.z;
      const killR = cr.r * 0.92 + pad;
      if (dx * dx + dz * dz <= killR * killR) return false;
    }
    return true;
  };

  return {
    instances: instances.filter((inst) => survivesCraters(inst.x, inst.z, 0.8)),
    colliders: colliders.filter((col) => survivesCraters(col.x, col.z, Math.max(col.hx, col.hz) * 0.45)),
    lotOverlays: lotOverlays.filter((ov) => survivesCraters(ov.x, ov.z, 1.0)),
  };
}
