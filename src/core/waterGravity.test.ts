import assert from "node:assert/strict";
import test from "node:test";
import * as THREE from "three";
import { evaluateTrochoidalWave, sampleSubmersionDepth, type WaterSurfaceSpec } from "./water";

test("planar submersion follows the supplied gravity-up axis", () => {
  const point = new THREE.Vector3(1, 0, 0);
  const up = new THREE.Vector3(-1, 0, 0);
  const surface: WaterSurfaceSpec = { kind: "planar", levelY: 0, densityKgM3: 1025 };
  const sample = sampleSubmersionDepth as unknown as (
    p: THREE.Vector3,
    s: WaterSurfaceSpec,
    t: number,
    fluidVelOut?: THREE.Vector3,
    gravityUp?: THREE.Vector3,
  ) => number;
  const actual = sample(point, surface, 0, undefined, up);
  const waveY = evaluateTrochoidalWave(point.x, point.z, 0).dispY;
  assert.ok(Math.abs(actual - (waveY + 1)) < 1e-9, `expected ${waveY + 1}, got ${actual}`);
});
