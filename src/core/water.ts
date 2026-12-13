import * as THREE from "three";

interface WaterVec3 { readonly x: number; readonly y: number; readonly z: number }
interface WaterQuat { readonly x: number; readonly y: number; readonly z: number; readonly w: number }

/** The slice of a Rapier `RigidBody` the hydrodynamics steps use; a Rapier body satisfies it as-is. */
export interface WaterRigidBody {
  isValid(): boolean;
  mass(): number;
  translation(): WaterVec3;
  rotation(): WaterQuat;
  linvel(): WaterVec3;
  angvel(): WaterVec3;
  setAngvel(v: WaterVec3, wakeUp: boolean): void;
  applyImpulse(impulse: WaterVec3, wakeUp: boolean): void;
  applyImpulseAtPoint(impulse: WaterVec3, point: WaterVec3, wakeUp: boolean): void;
  applyTorqueImpulse(torque: WaterVec3, wakeUp: boolean): void;
}

/**
 * 4-Cascade Analytical Trochoidal / Gerstner Wave Spectrum (SI Metres, Deep-Water Dispersion w = sqrt(g * k)).
 * Shared 1:1 between TypeScript 60Hz Rapier hydrostatics and GLSL Ocean Vertex Shaders (`docs/water.md`).
 */
export interface TrochoidalCascade {
  readonly dirX: number;
  readonly dirZ: number;
  readonly amplitudeM: number;
  readonly wavelengthM: number;
  readonly steepness: number; // Q_i in [0, 1], sum(Q_i) < 1 prevents loop self-intersection
}

export const OCEAN_CASCADES: readonly TrochoidalCascade[] = [
  { dirX: 0.881, dirZ: 0.473, amplitudeM: 0.62, wavelengthM: 44.0, steepness: 0.34 },
  { dirX: -0.412, dirZ: 0.911, amplitudeM: 0.38, wavelengthM: 25.0, steepness: 0.28 },
  { dirX: 0.615, dirZ: -0.788, amplitudeM: 0.21, wavelengthM: 13.5, steepness: 0.22 },
  { dirX: -0.936, dirZ: -0.352, amplitudeM: 0.11, wavelengthM: 6.8, steepness: 0.14 },
];

export type WaterSurfaceSpec =
  | { kind: "planar"; levelY: number; densityKgM3: number }
  | { kind: "spherical"; center: THREE.Vector3; radiusM: number; densityKgM3: number };

export interface WaveSample {
  dispX: number;
  dispY: number;
  dispZ: number;
  velX: number;
  velY: number;
  velZ: number;
  jacobian: number;
}

const G_STD = 9.81;

/**
 * Evaluates 3D Gerstner trochoidal displacement, orbital fluid velocity, and surface Jacobian J
 * at undisturbed horizontal coordinates `(x, z)` and simulation clock `timeSec`.
 */
export function evaluateTrochoidalWave(
  x: number,
  z: number,
  timeSec: number,
  out: WaveSample = { dispX: 0, dispY: 0, dispZ: 0, velX: 0, velY: 0, velZ: 0, jacobian: 1 },
): WaveSample {
  let dx = 0;
  let dy = 0;
  let dz = 0;
  let vx = 0;
  let vy = 0;
  let vz = 0;
  let jxx = 1;
  let jzz = 1;
  let jxz = 0;

  for (let i = 0; i < OCEAN_CASCADES.length; i++) {
    const c = OCEAN_CASCADES[i];
    const k = (Math.PI * 2) / c.wavelengthM;
    const omega = Math.sqrt(G_STD * k);
    const phase = k * (c.dirX * x + c.dirZ * z) - omega * timeSec;
    const s = Math.sin(phase);
    const cs = Math.cos(phase);
    const qa = c.steepness * c.amplitudeM;

    dx -= qa * c.dirX * s;
    dy += c.amplitudeM * cs;
    dz -= qa * c.dirZ * s;

    // Orbital particle velocity d(disp)/dt
    vx += qa * c.dirX * omega * cs;
    vy += c.amplitudeM * omega * s;
    vz += qa * c.dirZ * omega * cs;

    const qka = qa * k * cs;
    jxx -= qka * c.dirX * c.dirX;
    jzz -= qka * c.dirZ * c.dirZ;
    jxz -= qka * c.dirX * c.dirZ;
  }

  out.dispX = dx;
  out.dispY = dy;
  out.dispZ = dz;
  out.velX = vx;
  out.velY = vy;
  out.velZ = vz;
  out.jacobian = jxx * jzz - jxz * jxz;
  return out;
}

export function evaluateWaveDisplacement(x: number, z: number, timeSec: number): number {
  return evaluateTrochoidalWave(x, z, timeSec, _waveScratch).dispY;
}

const _waveScratch: WaveSample = {
  dispX: 0,
  dispY: 0,
  dispZ: 0,
  velX: 0,
  velY: 0,
  velZ: 0,
  jacobian: 1,
};
const _pos = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _up = new THREE.Vector3();
const _fwd = new THREE.Vector3();
const _right = new THREE.Vector3();
const _stationWorld = new THREE.Vector3();
const _relVel = new THREE.Vector3();
const _force = new THREE.Vector3();
const _torqueArm = new THREE.Vector3();
const _gravTmp = new THREE.Vector3();

/** Evaluates signed submersion depth (m) along local `-gravityDir` at world `point`. */
export function sampleSubmersionDepth(
  point: THREE.Vector3,
  surface: WaterSurfaceSpec,
  timeSec: number,
  fluidVelOut?: THREE.Vector3,
  gravityUp?: THREE.Vector3,
): number {
  const w = evaluateTrochoidalWave(point.x, point.z, timeSec, _waveScratch);
  if (fluidVelOut) fluidVelOut.set(w.velX, w.velY, w.velZ);
  if (surface.kind === "planar") {
    const signedPointHeight = gravityUp ? point.dot(gravityUp) : point.y;
    return surface.levelY + w.dispY - signedPointHeight;
  }
  const radialDist = point.distanceTo(surface.center);
  return surface.radiusM + w.dispY * 0.45 - radialDist;
}

export interface BuoyantProxy {
  body: WaterRigidBody;
  volumeM3: number;
  halfHeightM: number;
}

/**
 * Multi-body Archimedes hydrostatics orthogonal to arbitrary `useCustomGravity` vector fields.
 */
export function stepCustomGravityBuoyancy(
  proxies: readonly BuoyantProxy[],
  gravityField: (pos: THREE.Vector3) => THREE.Vector3,
  surface: WaterSurfaceSpec,
  timeSec: number,
  dt: number,
): void {
  if (dt <= 0) return;
  const clampedDt = Math.min(dt, 1 / 30);

  for (let i = 0; i < proxies.length; i++) {
    const { body, volumeM3, halfHeightM } = proxies[i];
    if (!body.isValid()) continue;

    const t = body.translation();
    _pos.set(t.x, t.y, t.z);
    const gVec = _gravTmp.copy(gravityField(_pos));
    const gMag = gVec.length();
    if (gMag < 1e-4) continue;
    _up.copy(gVec).multiplyScalar(-1 / gMag);

    const depth = sampleSubmersionDepth(_pos, surface, timeSec, _relVel, _up);
    const subFrac = THREE.MathUtils.clamp((depth + halfHeightM) / (2 * halfHeightM), 0, 1);
    if (subFrac <= 0) continue;

    const mass = Math.max(body.mass(), 1);
    const maxAccel = gMag * 3.0; // Added-mass clamping prevents solver bounce
    const rawBuoyForce = surface.densityKgM3 * (volumeM3 * subFrac) * gMag;
    const clampedBuoy = Math.min(rawBuoyForce, mass * maxAccel);

    const lv = body.linvel();
    const relVx = lv.x - _relVel.x;
    const relVy = lv.y - _relVel.y;
    const relVz = lv.z - _relVel.z;
    const dragK = surface.densityKgM3 * 0.42 * subFrac;

    const fx = _up.x * clampedBuoy - relVx * dragK;
    const fy = _up.y * clampedBuoy - relVy * dragK;
    const fz = _up.z * clampedBuoy - relVz * dragK;
    body.applyImpulse({ x: fx * clampedDt, y: fy * clampedDt, z: fz * clampedDt }, true);

    const av = body.angvel();
    const angDamp = Math.exp(-3.6 * subFrac * clampedDt);
    body.setAngvel({ x: av.x * angDamp, y: av.y * angDamp, z: av.z * angDamp }, true);
  }
}

/** 8-station hull quadrature offsets `[localX, localY, localZ]` centered on [-0.44, +0.28] Deep-V bilge */
const HULL_STATIONS: ReadonlyArray<readonly [number, number, number]> = [
  [-0.78, -0.05, 1.85],
  [0.78, -0.05, 1.85],
  [-0.92, -0.09, 0.45],
  [0.92, -0.09, 0.45],
  [-0.92, -0.09, -0.95],
  [0.92, -0.09, -0.95],
  [-0.80, -0.10, -2.05],
  [0.80, -0.10, -2.05],
];

export interface WatercraftControlInput {
  throttle: number; // [-1, 1]
  steer: number; // [-1, 1] (+1 turns left, -1 turns right)
  boost: boolean;
}

/**
 * 60Hz Naval Hydrodynamics for drivable V-hull Watercraft (`docs/boats.md`):
 * - 8-station sub-volume Archimedes buoyancy + hydrostatic pitch/roll righting moments
 * - Wave-slamming vertical damping
 * - Anisotropic keel & chine lateral resistance (carves turns cleanly without sideways drift)
 * - Submersion-gated stern outboard propeller thrust & rudder yaw vectoring (`[0, 1]` prop disk submersion)
 */
export function stepWatercraftHydrodynamics(
  body: WaterRigidBody,
  input: WatercraftControlInput,
  gravityField: (pos: THREE.Vector3) => THREE.Vector3,
  surface: WaterSurfaceSpec,
  timeSec: number,
  dt: number,
): void {
  if (!body.isValid() || dt <= 0) return;
  const bodyMass = body.mass();
  // Wait until Rapier has stepped initial collider mass dirty-flags (prevents Frame-0 6kg impulse launch)
  if (!(bodyMass > 25)) return;
  const clampedDt = Math.min(dt, 1 / 30);

  const tr = body.translation();
  const rot = body.rotation();
  _pos.set(tr.x, tr.y, tr.z);
  _quat.set(rot.x, rot.y, rot.z, rot.w);

  const gVec = _gravTmp.copy(gravityField(_pos));
  const gMag = gVec.length();
  if (gMag < 1e-4) return;
  _up.copy(gVec).multiplyScalar(-1 / gMag);

  _fwd.set(0, 0, 1).applyQuaternion(_quat);
  _right.set(1, 0, 0).applyQuaternion(_quat);

  // Displace ~3.3x hull weight at full deck submersion -> ~30% static draft equilibrium
  const totalHullVolume = (bodyMass * 3.3) / Math.max(500, surface.densityKgM3);
  const stationVol = totalHullVolume / HULL_STATIONS.length;
  const stationMass = bodyMass / HULL_STATIONS.length;
  const stationHalfH = 0.36;
  const lv = body.linvel();
  const av = body.angvel();

  let submergedSum = 0;

  for (let i = 0; i < HULL_STATIONS.length; i++) {
    const [sx, sy, sz] = HULL_STATIONS[i];
    _stationWorld.set(sx, sy, sz).applyQuaternion(_quat).add(_pos);
    const depth = sampleSubmersionDepth(_stationWorld, surface, timeSec, _relVel, _up);
    const frac = THREE.MathUtils.clamp((depth + stationHalfH) / (2 * stationHalfH), 0, 1);
    if (frac <= 0) continue;

    submergedSum += frac;
    const buoyImpulse = surface.densityKgM3 * stationVol * frac * gMag * clampedDt;

    // Point velocity v + w x r relative to orbital wave velocity
    _torqueArm.subVectors(_stationWorld, _pos);
    const vx = lv.x + (av.y * _torqueArm.z - av.z * _torqueArm.y) - _relVel.x;
    const vy = lv.y + (av.z * _torqueArm.x - av.x * _torqueArm.z) - _relVel.y;
    const vz = lv.z + (av.x * _torqueArm.y - av.y * _torqueArm.x) - _relVel.z;

    const vertSpeed = vx * _up.x + vy * _up.y + vz * _up.z;
    const rawDampImpulse = (vertSpeed < 0 ? -vertSpeed * 340 : -vertSpeed * 180) * frac * clampedDt;
    const maxDampImpulse = stationMass * Math.abs(vertSpeed) * 0.55;
    const dampImpulse = THREE.MathUtils.clamp(rawDampImpulse, -maxDampImpulse, maxDampImpulse);

    _force.copy(_up).multiplyScalar(buoyImpulse + dampImpulse);
    body.applyImpulseAtPoint(
      { x: _force.x, y: _force.y, z: _force.z },
      { x: _stationWorld.x, y: _stationWorld.y, z: _stationWorld.z },
      true,
    );
  }

  const avgSub = submergedSum / HULL_STATIONS.length;
  if (avgSub > 0.01) {
    // Anisotropic hull keel lateral drag vs low longitudinal skin drag (clamped to passive bounds)
    const fwdSpeed = lv.x * _fwd.x + lv.y * _fwd.y + lv.z * _fwd.z;
    const latSpeed = lv.x * _right.x + lv.y * _right.y + lv.z * _right.z;

    const maxLatImp = bodyMass * Math.abs(latSpeed) * 0.78;
    const rawKeelImp = -latSpeed * (1850 + Math.abs(latSpeed) * 320) * avgSub * clampedDt;
    const keelImpulse = THREE.MathUtils.clamp(rawKeelImp, -maxLatImp, maxLatImp);

    const maxFwdImp = bodyMass * Math.abs(fwdSpeed) * 0.45;
    const rawSkinImp = -fwdSpeed * (68 + Math.abs(fwdSpeed) * 14.5) * avgSub * clampedDt;
    const skinImpulse = THREE.MathUtils.clamp(rawSkinImp, -maxFwdImp, maxFwdImp);

    _force
      .copy(_right)
      .multiplyScalar(keelImpulse)
      .addScaledVector(_fwd, skinImpulse);
    body.applyImpulse({ x: _force.x, y: _force.y, z: _force.z }, true);

    // Hydrodynamic planing bow-lift at speed
    if (fwdSpeed > 4.0) {
      const planingLift = Math.min(fwdSpeed * 95, 2200) * avgSub * clampedDt;
      body.applyImpulse(
        { x: _up.x * planingLift, y: _up.y * planingLift, z: _up.z * planingLift },
        true,
      );
    }
  }

  // Submersion-gated stern outboard propeller & vectored rudder at [0, -0.34, -2.25]
  _stationWorld.set(0, -0.34, -2.25).applyQuaternion(_quat).add(_pos);
  const propDepth = sampleSubmersionDepth(_stationWorld, surface, timeSec, undefined, _up);
  const propSubmersion = THREE.MathUtils.clamp((propDepth + 0.22) / 0.44, 0, 1);

  if (propSubmersion > 0.02) {
    const thrustForce =
      input.throttle * (input.boost ? 14800 : 9800) * propSubmersion * clampedDt;
    const steerAngle = input.steer * 0.42; // Outboard gimbal vectoring angle
    const cosS = Math.cos(steerAngle);
    const sinS = Math.sin(steerAngle);

    // Thrust vector rotated in hull horizontal plane -> drives boat forward AND yaws stern
    _force
      .copy(_fwd)
      .multiplyScalar(thrustForce * cosS)
      .addScaledVector(_right, -thrustForce * sinS);

    body.applyImpulseAtPoint(
      { x: _force.x, y: _force.y, z: _force.z },
      { x: _stationWorld.x, y: _stationWorld.y, z: _stationWorld.z },
      true,
    );

    // Flow-driven rudder torque even while coasting off-throttle
    const fwdSpeed = lv.x * _fwd.x + lv.y * _fwd.y + lv.z * _fwd.z;
    if (Math.abs(input.steer) > 0.01 && Math.abs(fwdSpeed) > 0.8) {
      const rudderTorque =
        input.steer * Math.sign(fwdSpeed) * Math.min(Math.abs(fwdSpeed) * 420, 4800) * propSubmersion * clampedDt;
      body.applyTorqueImpulse(
        { x: _up.x * rudderTorque, y: _up.y * rudderTorque, z: _up.z * rudderTorque },
        true,
      );
    }
  }

  // Roll/yaw water damping
  const damp = Math.exp(-(0.8 + avgSub * 3.4) * clampedDt);
  body.setAngvel({ x: av.x * damp, y: av.y * damp, z: av.z * damp }, true);
}
