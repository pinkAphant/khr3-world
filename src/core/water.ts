import * as THREE from "three";
import type { RapierRigidBody } from "@react-three/rapier";

export type WaterSurfaceSpec =
  | { kind: "planar"; levelY: number; densityKgM3?: number }
  | { kind: "spherical"; center: THREE.Vector3; radiusM: number; densityKgM3?: number };

const _pos = new THREE.Vector3();
const _grav = new THREE.Vector3();
const _up = new THREE.Vector3();
const _vel = new THREE.Vector3();
const _angVel = new THREE.Vector3();
const _imp = new THREE.Vector3();
const _relToCenter = new THREE.Vector3();

/**
 * Deterministic CPU/GPU-matched multi-wave elevation (SI metres).
 * Shared verbatim with the GLSL vertex displacement in dcps2Terrain.ts.
 */
export function evaluateWaveDisplacement(x: number, y: number, z: number, timeSec: number): number {
  return (
    Math.sin(x * 0.14 + timeSec * 1.4) * 0.11 +
    Math.cos(z * 0.11 - timeSec * 1.1) * 0.09 +
    Math.sin((x + y + z) * 0.23 + timeSec * 1.9) * 0.04
  );
}

/**
 * Computes signed submersion depth (m) for planar oceans or spherical planetoid water shells.
 * Positive = submerged below water surface.
 */
export function sampleSubmersionDepth(
  worldPos: THREE.Vector3,
  spec: WaterSurfaceSpec,
  timeSec: number,
): number {
  const wave = evaluateWaveDisplacement(worldPos.x, worldPos.y, worldPos.z, timeSec);
  if (spec.kind === "planar") {
    return spec.levelY + wave - worldPos.y;
  }
  const radialDist = _relToCenter.subVectors(worldPos, spec.center).length();
  return spec.radiusM + wave - radialDist;
}

export interface BuoyantProxy {
  body: RapierRigidBody | null;
  volumeM3: number;
  halfHeightM: number;
}

/**
 * Steps Archimedes submerged-volume buoyancy (`F_b = -rho * V_sub * g_local(pos)`),
 * added-mass clamping, and anisotropic linear/quadratic water drag orthogonal to
 * arbitrary `@pinkaphant/ecctrl/gravity` `gravityField(pos)` vectors.
 */
export function stepCustomGravityBuoyancy(
  proxies: readonly BuoyantProxy[],
  gravityField: (pos: THREE.Vector3) => THREE.Vector3,
  spec: WaterSurfaceSpec,
  timeSec: number,
  dt: number,
): void {
  if (dt <= 0) return;
  const clampedDt = Math.min(dt, 1 / 30);
  const rho = spec.densityKgM3 ?? 1025;

  for (const proxy of proxies) {
    const rb = proxy.body;
    if (!rb || !rb.isValid() || !rb.isDynamic()) continue;

    const t = rb.translation();
    _pos.set(t.x, t.y, t.z);

    // Apply custom gravity directly if PhysicsWorld global gravity is [0,0,0]
    const gVec = gravityField(_pos);
    _grav.copy(gVec);
    const gMag = _grav.length();
    if (gMag < 1e-4) continue;

    _up.copy(_grav).multiplyScalar(-1 / gMag);

    const depthAtCenter = sampleSubmersionDepth(_pos, spec, timeSec);
    const span = Math.max(0.15, proxy.halfHeightM * 2);
    const subFraction = Math.max(0, Math.min(1, (depthAtCenter + proxy.halfHeightM) / span));

    if (subFraction <= 0) continue;

    const mass = Math.max(1, rb.mass());
    const displacedMass = Math.min(mass * 3.2, rho * proxy.volumeM3 * subFraction);
    const buoyancyForce = displacedMass * gMag;

    const lv = rb.linvel();
    _vel.set(lv.x, lv.y, lv.z);
    const speed = _vel.length();

    // Buoyancy impulse along local -gravityDir + linear & quadratic hydrodynamic drag
    const linearDrag = 2.8 * subFraction * mass;
    const quadDrag = 0.65 * subFraction * mass * speed;
    const dragFactor = Math.min(0.85 / clampedDt, (linearDrag + quadDrag) / mass);

    _imp
      .copy(_up)
      .multiplyScalar(buoyancyForce * clampedDt)
      .addScaledVector(_vel, -dragFactor * mass * clampedDt);

    rb.applyImpulse(_imp, true);

    const av = rb.angvel();
    _angVel.set(av.x, av.y, av.z);
    const angDamp = Math.max(0, 1 - 3.2 * subFraction * clampedDt);
    rb.setAngvel(
      { x: _angVel.x * angDamp, y: _angVel.y * angDamp, z: _angVel.z * angDamp },
      true,
    );
  }
}
