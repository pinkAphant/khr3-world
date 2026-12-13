import * as THREE from "three";
import {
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
 * Enforces ground, water, and planetoid floor clearance on editor `OrbitControls`
 * WITHOUT caging horizontal `X/Z` panning or vertical zoom altitude (`maxTargetY` / `maxX` / `maxZSpan` removed).
 * Users can zoom out to orbital altitude (`90,000 m`) and pan freely along Forever Road indefinitely.
 */
export function clampOrbitCameraAndTarget(
  mode: MapTopology,
  _activeChunkZ: number,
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

  // 1. Never allow panning to push the orbit pivot underground or underwater
  const minTargetY = evaluateSafePlanarCameraFloor(mode, target.x, target.z, sampleGround, 0.55);
  if (target.y < minTargetY) {
    const lift = minTargetY - target.y;
    target.y = minTargetY;
    camPos.y += lift;
    changed = true;
  }

  // 2. Keep camera strictly above terrain & water at camera XY and along grazing low-angle sightlines
  const floorCam = evaluateSafePlanarCameraFloor(mode, camPos.x, camPos.z, sampleGround, 2.4);
  const midX = target.x + (camPos.x - target.x) * 0.72;
  const midZ = target.z + (camPos.z - target.z) * 0.72;
  const floorMid = evaluateSafePlanarCameraFloor(mode, midX, midZ, sampleGround, 1.8);
  const reqFromMid = target.y + (floorMid - target.y) / 0.72;
  const minCamY = Math.max(floorCam, reqFromMid);

  if (camPos.y < minCamY) {
    camPos.y = minCamY;
    changed = true;
  }

  return changed;
}
