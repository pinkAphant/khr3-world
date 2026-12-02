import * as THREE from "three";
import {
  CHUNK_SIZE,
  LAKE_WATER_LEVEL,
  OASIS_WATER_LEVEL,
  WATER_LEVEL,
} from "./kolmogorov";
import type { PlanetoidSpec } from "./planetoids";
import type { MapTopology } from "../types/protocol";

const _planetDir = new THREE.Vector3();

/**
 * Evaluates the minimum safe camera/pivot Y on planar topologies (`island`, `highway`, `racetrack`, `c12`),
 * accounting for sculpted terrain, carved roadbeds, ocean level, and perched island lakes/oasis.
 */
export function evaluateSafePlanarCameraFloor(
  mode: MapTopology,
  x: number,
  z: number,
  sampleGround: (x: number, z: number) => number,
  clearanceM: number,
): number {
  const groundY = sampleGround(x, z);
  if (mode === "highway") {
    return groundY + clearanceM;
  }

  let waterFloor = WATER_LEVEL;
  if (mode === "island") {
    const dxL = (x + 880) / 470;
    const dzL = (z - 360) / 390;
    if (dxL * dxL + dzL * dzL < 1.02) {
      waterFloor = Math.max(waterFloor, LAKE_WATER_LEVEL);
    }
    const dxO = (x - 920) / 170;
    const dzO = (z - 540) / 150;
    if (dxO * dxO + dzO * dzO < 1.02) {
      waterFloor = Math.max(waterFloor, OASIS_WATER_LEVEL);
    }
  }

  return Math.max(groundY, waterFloor) + clearanceM;
}

/**
 * Clamps a 3D camera position outside all planetoid terrain & ocean surfaces in `planet` mode.
 */
export function clampCameraOutsidePlanetoids(
  camPos: THREE.Vector3,
  specs: ReadonlyArray<PlanetoidSpec>,
  clearanceM: number,
): boolean {
  let clamped = false;
  for (let i = 0; i < specs.length; i++) {
    const p = specs[i];
    _planetDir.subVectors(camPos, p.center);
    const dist = _planetDir.length();
    const maxBound = p.radiusM + 14.0 + clearanceM;
    if (dist > maxBound) continue;

    if (dist < 1e-4) {
      _planetDir.set(0, 1, 0);
    } else {
      _planetDir.multiplyScalar(1 / dist);
    }
    const terrainR = p.sampleRadius(_planetDir.x, _planetDir.y, _planetDir.z);
    const surfR = Math.max(terrainR, p.hasOcean ? p.oceanRadiusM : 0) + clearanceM;
    if (dist < surfR) {
      camPos.copy(p.center).addScaledVector(_planetDir, surfR);
      clamped = true;
    }
  }
  return clamped;
}

/**
 * Enforces ground, water, and world-bounds invariants on editor `OrbitControls`
 * so right-click panning and low-angle orbiting can never push the camera or pivot underground.
 */
export function clampOrbitCameraAndTarget(
  mode: MapTopology,
  activeChunkZ: number,
  camPos: THREE.Vector3,
  target: THREE.Vector3,
  sampleGround: (x: number, z: number) => number,
  planetSpecs: ReadonlyArray<PlanetoidSpec>,
): boolean {
  if (mode === "planet") {
    let changed = clampCameraOutsidePlanetoids(target, planetSpecs, 0.4);
    if (clampCameraOutsidePlanetoids(camPos, planetSpecs, 2.2)) changed = true;
    return changed;
  }

  let changed = false;

  // 1. Keep orbit target within generous world bounds so panning never gets lost in void
  const maxX = mode === "island" ? 4200 : mode === "highway" ? 1600 : 1800;
  const centerZ = mode === "highway" ? activeChunkZ * CHUNK_SIZE + 160 : 0;
  const maxZSpan = mode === "island" ? 4200 : mode === "highway" ? 2200 : 1800;

  const clampedTX = Math.max(-maxX, Math.min(maxX, target.x));
  const clampedTZ = Math.max(centerZ - maxZSpan, Math.min(centerZ + maxZSpan, target.z));
  if (clampedTX !== target.x || clampedTZ !== target.z) {
    const dx = clampedTX - target.x;
    const dz = clampedTZ - target.z;
    target.x = clampedTX;
    target.z = clampedTZ;
    camPos.x += dx;
    camPos.z += dz;
    changed = true;
  }

  // 2. Never allow right-click pan to push orbit target underground or underwater
  const minTargetY = evaluateSafePlanarCameraFloor(mode, target.x, target.z, sampleGround, 0.55);
  const maxTargetY = mode === "island" ? 950 : 480;
  if (target.y < minTargetY) {
    const lift = minTargetY - target.y;
    target.y = minTargetY;
    camPos.y += lift;
    changed = true;
  } else if (target.y > maxTargetY) {
    const drop = target.y - maxTargetY;
    target.y = maxTargetY;
    camPos.y -= drop;
    changed = true;
  }

  // 3. Keep camera strictly above terrain & water at camera XY AND along grazing sightlines
  const floorCam = evaluateSafePlanarCameraFloor(mode, camPos.x, camPos.z, sampleGround, 2.4);
  const midX = target.x + (camPos.x - target.x) * 0.72;
  const midZ = target.z + (camPos.z - target.z) * 0.72;
  const floorMid = evaluateSafePlanarCameraFloor(mode, midX, midZ, sampleGround, 1.8);
  // Required Y at camPos so the ray at t=0.72 clears floorMid: target.y + 0.72*(camY - target.y) >= floorMid
  const reqFromMid = target.y + (floorMid - target.y) / 0.72;
  const minCamY = Math.max(floorCam, reqFromMid);

  if (camPos.y < minCamY) {
    camPos.y = minCamY;
    changed = true;
  }

  return changed;
}
