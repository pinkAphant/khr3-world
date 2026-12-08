import * as THREE from "three";
import {
  ATTACHED_PANEL_INTERACTION_GROUPS,
  assertSceneIdentityWorldScale,
  cloneKhrBundle,
  exportKhrGlb,
  resolveBodyMassFromColliders,
  type EcctrlPropellerTag,
  type KhrAssetBundle,
  type KhrBodySpec,
  type KhrColliderSpec,
  type KhrDroneConfig,
  type KhrExportNodeSpec,
  type KhrJointDriveSpec,
  type KhrSocketPose,
} from "@khr3/core";
import { WATER_LEVEL } from "./kolmogorov";
import { buildParametricSpeedboatGroup, createMathCarTemplateBundle } from "./mathCar";
import type { MapTopology } from "../types/protocol";

/* ═══════════════════════════════════════════════════════════════════════════
 * Kolmo Universal Silo Runtime & Procedural SI Reference Archetypes
 * Bridges threejs-khr-{garage,marina,flight,armory,melee,c12} via KhrAssetBundle
 * Right-Handed SI Units: 1.0 = 1.0 m, +Y Up, +Z Forward, Scale = [1, 1, 1]
 * ═══════════════════════════════════════════════════════════════════════════ */

export type KolmoSiloKind = "garage" | "marina" | "hangar" | "armory" | "melee" | "c12";

export type KolmoMountRuntime =
  | "khr_vehicle_car"
  | "khr_vehicle_flight"
  | "watercraft_hull"
  | "handheld_ranged"
  | "handheld_melee"
  | "world_assembly";

export interface KolmoSiloMeta {
  readonly kind: KolmoSiloKind;
  readonly label: string;
  readonly repoSlug: string;
  readonly runtime: KolmoMountRuntime;
  readonly accentHex: string;
}

export const KOLMO_SILO_ORDER: readonly KolmoSiloKind[] = [
  "garage",
  "hangar",
  "marina",
  "armory",
  "melee",
  "c12",
];

export const KOLMO_SILO_META: Readonly<Record<KolmoSiloKind, KolmoSiloMeta>> = {
  garage: {
    kind: "garage",
    label: "Garage",
    repoSlug: "threejs-khr-garage",
    runtime: "khr_vehicle_car",
    accentHex: "#f59e0b",
  },
  hangar: {
    kind: "hangar",
    label: "Hangar",
    repoSlug: "threejs-khr-flight",
    runtime: "khr_vehicle_flight",
    accentHex: "#38bdf8",
  },
  marina: {
    kind: "marina",
    label: "Marina",
    repoSlug: "threejs-khr-marina",
    runtime: "watercraft_hull",
    accentHex: "#06b6d4",
  },
  armory: {
    kind: "armory",
    label: "Armory",
    repoSlug: "threejs-khr-armory",
    runtime: "handheld_ranged",
    accentHex: "#fb7185",
  },
  melee: {
    kind: "melee",
    label: "Melee",
    repoSlug: "threejs-khr-melee",
    runtime: "handheld_melee",
    accentHex: "#a78bfa",
  },
  c12: {
    kind: "c12",
    label: "C12 Lot",
    repoSlug: "threejs-khr-c12",
    runtime: "world_assembly",
    accentHex: "#34d399",
  },
};

export interface KolmoSiloClassification {
  readonly silo: KolmoSiloKind;
  readonly runtime: KolmoMountRuntime;
  readonly label: string;
  readonly boardable: boolean;
  readonly handheld: boolean;
  readonly confidence: "explicit" | "capability" | "heuristic";
}

function hasAnyKeyMatching(rec: Record<string, unknown>, pattern: RegExp): boolean {
  for (const key of Object.keys(rec)) {
    if (pattern.test(key)) return true;
  }
  return false;
}

/**
 * Classifies any `@khr3/core` `KhrAssetBundle` (loaded from `.glb` or built procedurally)
 * into its target Kolmo Silo (`garage`, `marina`, `hangar`, `armory`, `melee`, `c12`)
 * using authored glTF `extras`, OMI/Ecctrl capabilities, socket topology, and SI dimensions.
 */
export function classifyKhrSiloBundle(bundle: KhrAssetBundle): KolmoSiloClassification {
  const userData = (bundle.scene.userData ?? {}) as Record<string, unknown>;
  const explicitSilo = typeof userData.silo === "string" ? userData.silo.toLowerCase() : "";
  const rawLabel =
    (typeof userData.label === "string" && userData.label.trim()) ||
    bundle.scene.name ||
    "KHR Asset";

  const makeResult = (
    silo: KolmoSiloKind,
    confidence: "explicit" | "capability" | "heuristic",
  ): KolmoSiloClassification => {
    const meta = KOLMO_SILO_META[silo];
    return {
      silo,
      runtime: meta.runtime,
      label: rawLabel,
      boardable: silo === "garage" || silo === "hangar" || silo === "marina",
      handheld: silo === "armory" || silo === "melee",
      confidence,
    };
  };

  if (
    explicitSilo === "garage" ||
    explicitSilo === "marina" ||
    explicitSilo === "hangar" ||
    explicitSilo === "armory" ||
    explicitSilo === "melee" ||
    explicitSilo === "c12"
  ) {
    return makeResult(explicitSilo, "explicit");
  }
  if (explicitSilo === "flight" || explicitSilo === "aircraft") {
    return makeResult("hangar", "explicit");
  }
  if (explicitSilo === "boat" || explicitSilo === "shipyard" || explicitSilo === "watercraft") {
    return makeResult("marina", "explicit");
  }
  if (explicitSilo === "weapon" || explicitSilo === "firearm") {
    return makeResult("armory", "explicit");
  }

  // 1. Socket & body-role capability inspection
  const sockets = bundle.sockets ?? {};
  const hasMuzzle = hasAnyKeyMatching(sockets, /muzzle|barrel_tip|eject/i);
  const hasBlade = hasAnyKeyMatching(sockets, /blade_tip|blade_base|edge_tip|pommel|hilt/i);
  const hasGrip = hasAnyKeyMatching(sockets, /grip|hand_r|socket_hand/i);
  const hasMarineMeta =
    Boolean(userData.watercraft) ||
    Boolean(userData.buoyancyProxies) ||
    hasAnyKeyMatching(sockets, /helm|transom|outboard|keel|mooring/i) ||
    bundle.bodies.some((b) => /keel|rudder|pontoon|outboard|transom/i.test(b.role ?? b.nodeName));

  const hasWeaponRole = bundle.bodies.some((b) =>
    /slide|bolt| bolt_carrier|trigger|magazine|cylinder/i.test(b.role ?? b.nodeName),
  );
  const hasMeleeRole = bundle.bodies.some((b) =>
    /blade|guard|hilt|pommel|head_strike/i.test(b.role ?? b.nodeName),
  );

  if (hasBlade || (hasGrip && hasMeleeRole)) {
    return makeResult("melee", "capability");
  }
  if (hasMuzzle || (hasGrip && hasWeaponRole)) {
    return makeResult("armory", "capability");
  }
  if (hasMarineMeta && bundle.wheels.length === 0) {
    return makeResult("marina", "capability");
  }
  if (
    bundle.propellers.length > 0 ||
    bundle.droneTune !== undefined ||
    bundle.flightTune !== undefined
  ) {
    return makeResult("hangar", "capability");
  }
  if (bundle.wheels.length > 0 || bundle.tune !== undefined) {
    return makeResult("garage", "capability");
  }

  // 2. Dimensional / kinematic fallback heuristic
  const allFixed =
    bundle.bodies.length > 0 && bundle.bodies.every((b) => b.isKinematic || b.mass <= 0);
  if (allFixed) {
    return makeResult("c12", "heuristic");
  }

  bundle.scene.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(bundle.scene);
  const size = box.getSize(new THREE.Vector3());
  const maxSpan = Math.max(size.x, size.y, size.z);

  if (hasGrip || (maxSpan > 0.15 && maxSpan <= 1.65 && bundle.totalDynamicMass <= 18)) {
    return makeResult(size.y > size.z * 1.4 ? "melee" : "armory", "heuristic");
  }
  if (/boat|yacht|skiff|hull|marina/i.test(bundle.scene.name)) {
    return makeResult("marina", "heuristic");
  }
  return makeResult("c12", "heuristic");
}

/* ── Build-Time Naval Hydrostatics & Metacentric Stability Solver ─────────── */

export interface HydrostaticEquilibriumReport {
  /** Static waterline draft relative to hull local Y=0 (`waterLevelY - hullOriginY`, metres) */
  readonly staticWaterlineLocalY: number;
  /** Displaced fluid mass at equilibrium (kg) */
  readonly displacedMassKg: number;
  /** Vertical Center of Buoyancy `KB` in hull local Y (m) */
  readonly centerOfBuoyancyY: number;
  /** Transverse metacentric radius `BM_T = I_T / V` (m) */
  readonly metacentricRadiusBM: number;
  /** Transverse metacentric height `GM_T = (KB + BM_T) - KG` (m; `> 0.15 m` is self-righting) */
  readonly gmTransverseM: number;
  readonly stable: boolean;
}

export interface HullBuoyancyStation {
  readonly localOffset: THREE.Vector3;
  readonly volumeM3: number;
  readonly radiusM: number;
}

export const MARINA_SPEEDBOAT_PROXIES: readonly HullBuoyancyStation[] = [
  { localOffset: new THREE.Vector3(-0.78, -0.18, 1.48), volumeM3: 0.42, radiusM: 0.34 },
  { localOffset: new THREE.Vector3(0.78, -0.18, 1.48), volumeM3: 0.42, radiusM: 0.34 },
  { localOffset: new THREE.Vector3(-0.88, -0.22, 0.0), volumeM3: 0.56, radiusM: 0.36 },
  { localOffset: new THREE.Vector3(0.88, -0.22, 0.0), volumeM3: 0.56, radiusM: 0.36 },
  { localOffset: new THREE.Vector3(-0.86, -0.24, -1.62), volumeM3: 0.58, radiusM: 0.36 },
  { localOffset: new THREE.Vector3(0.86, -0.24, -1.62), volumeM3: 0.58, radiusM: 0.36 },
];

/**
 * Solves 1D Archimedes vertical hydrostatic equilibrium (`sum(rho * V_i * f_i(wl)) = M`)
 * via 32-step bisection and computes transverse metacentric height `GM_T` (`docs/boats.md`).
 */
export function solveHydrostaticEquilibrium(
  massKg: number,
  centerOfMassY = -0.12,
  proxies: readonly HullBuoyancyStation[] = MARINA_SPEEDBOAT_PROXIES,
  fluidDensityKgM3 = 1025,
): HydrostaticEquilibriumReport {
  const evalDisplaced = (wlLocalY: number) => {
    let dispVol = 0;
    let cobWeightedY = 0;
    let secondMomentX = 0;
    for (const p of proxies) {
      const depth = wlLocalY - p.localOffset.y;
      const frac = THREE.MathUtils.clamp((depth + p.radiusM) / (2 * p.radiusM), 0, 1);
      if (frac <= 0) continue;
      const vSub = p.volumeM3 * frac;
      dispVol += vSub;
      cobWeightedY += vSub * (p.localOffset.y - p.radiusM * (1 - frac) * 0.5);
      // Waterplane area contribution when proxy straddles the surface (`0 < frac < 1`)
      const wpFactor = frac > 0.02 && frac < 0.98 ? 1.0 : 0.45;
      const areaApprox = (p.volumeM3 / (2 * p.radiusM)) * wpFactor;
      secondMomentX +=
        areaApprox * (p.localOffset.x * p.localOffset.x + 0.25 * p.radiusM * p.radiusM);
    }
    return { dispVol, cobWeightedY, secondMomentX };
  };

  let lo = -1.5;
  let hi = 1.5;
  for (let iter = 0; iter < 32; iter++) {
    const mid = 0.5 * (lo + hi);
    const { dispVol } = evalDisplaced(mid);
    if (dispVol * fluidDensityKgM3 < massKg) {
      lo = mid;
    } else {
      hi = mid;
    }
  }

  const wl = 0.5 * (lo + hi);
  const { dispVol, cobWeightedY, secondMomentX } = evalDisplaced(wl);
  const safeVol = Math.max(dispVol, 1e-4);
  const cobY = cobWeightedY / safeVol;
  const bm = secondMomentX / safeVol;
  const gm = cobY + bm - centerOfMassY;

  return {
    staticWaterlineLocalY: Number(wl.toFixed(4)),
    displacedMassKg: Number((dispVol * fluidDensityKgM3).toFixed(2)),
    centerOfBuoyancyY: Number(cobY.toFixed(4)),
    metacentricRadiusBM: Number(bm.toFixed(4)),
    gmTransverseM: Number(gm.toFixed(4)),
    stable: gm > 0.15,
  };
}

/* ── 1. Marina Silo Reference Bundle: KHR-V28 Offshore Runabout ───────────── */

let _cachedMarinaTemplate: KhrAssetBundle | null = null;

export function createMarinaSpeedboatBundle(): KhrAssetBundle {
  if (_cachedMarinaTemplate) return _cachedMarinaTemplate;

  const scene = new THREE.Group();
  scene.name = "khr_v28_offshore_speedboat";
  const speedboatVisual = buildParametricSpeedboatGroup();
  const hullNode = speedboatVisual.group;
  hullNode.name = "hull";
  scene.add(hullNode);

  const massKg = 1120;
  const com: [number, number, number] = [0, -0.12, -0.08];
  const hydro = solveHydrostaticEquilibrium(massKg, com[1], MARINA_SPEEDBOAT_PROXIES, 1025);

  scene.userData = {
    silo: "marina",
    label: "KHR-V28 Offshore Runabout",
    watercraft: true,
    hydrostatics: hydro,
  };

  scene.updateMatrixWorld(true);
  assertSceneIdentityWorldScale(scene);

  const colliders: KhrColliderSpec[] = [
    {
      shape: { type: "box", size: [1.96, 0.68, 4.5] },
      localPosition: [0, -0.08, 0.12],
      localQuaternion: [0, 0, 0, 1],
      friction: 0.22,
      restitution: 0.08,
    },
  ];
  const solved = resolveBodyMassFromColliders(colliders, massKg, com, null, "hull");

  const hullBody: KhrBodySpec = {
    nodeName: "hull",
    isKinematic: false,
    hasExplicitMotion: true,
    hasExplicitCom: true,
    mass: massKg,
    centerOfMass: solved.centerOfMass,
    inertiaDiagonal: solved.inertiaDiagonal,
    inertiaOrientation: solved.inertiaOrientation,
    localPosition: [0, 0, 0],
    localQuaternion: [0, 0, 0, 1],
    colliders,
    joint: null,
    object: hullNode,
    role: "hull",
  };

  const seatPos: [number, number, number] = [0.42, 0.54, -0.25];
  const exitPos: [number, number, number] = [1.55, 0.62, -0.15];
  const idQuat: [number, number, number, number] = [0, 0, 0, 1];

  const socketPoses: Record<string, KhrSocketPose> = {
    driverSeat: {
      name: "driverSeat",
      position: seatPos,
      quaternion: idQuat,
      parentPartName: "hull",
    },
    driverExit: {
      name: "driverExit",
      position: exitPos,
      quaternion: idQuat,
      parentPartName: "hull",
    },
  };

  _cachedMarinaTemplate = {
    scene,
    bodies: [hullBody],
    wheels: [],
    propellers: [],
    sockets: {
      driverSeat: seatPos,
      driverExit: exitPos,
    },
    socketPoses,
    totalDynamicMass: massKg,
    centerOfMass: solved.centerOfMass,
  };
  return _cachedMarinaTemplate;
}

/* ── 2. Hangar / Flight Silo Reference Bundle: KHR-VX4 Quad-VTOL Scout ────── */

function buildVtolFuselageGeometry(): THREE.BufferGeometry {
  const cols = 28;
  const rows = 30;
  const positions = new Float32Array((cols + 1) * (rows + 1) * 3);
  const uvs = new Float32Array((cols + 1) * (rows + 1) * 2);
  let p = 0;
  let t = 0;

  for (let j = 0; j <= rows; j++) {
    const v = j / rows; // 0 = tail (-2.05m), 1 = nose (+1.95m)
    const z = THREE.MathUtils.lerp(-2.05, 1.95, v);
    // Streamlined teardrop planform: crisp tail cone -> wide cabin -> shark nose
    const noseEnv = Math.pow(THREE.MathUtils.clamp((1.98 - z) / 1.55, 0, 1), 0.58);
    const tailEnv = Math.pow(THREE.MathUtils.clamp((z + 2.08) / 2.25, 0, 1), 0.72);
    const rx = Math.max(0.08, 0.78 * Math.min(1, noseEnv) * Math.min(1, tailEnv));
    const ry = Math.max(0.08, 0.54 * Math.min(1, noseEnv) * Math.min(1, tailEnv));
    const cy = 0.76 + (z < -0.5 ? (-0.5 - z) * 0.12 : 0) - (z > 0.9 ? (z - 0.9) * 0.11 : 0);

    for (let i = 0; i <= cols; i++) {
      const u = i / cols;
      const theta = u * Math.PI * 2;
      const sinT = Math.sin(theta);
      const cosT = Math.cos(theta);
      // Flattened chine belly + arched dorsal spine
      const bellyFlatten = cosT < 0 ? 0.76 : 1.0;
      positions[p++] = sinT * rx;
      positions[p++] = cy + cosT * ry * bellyFlatten;
      positions[p++] = z;
      uvs[t++] = u;
      uvs[t++] = v;
    }
  }

  const indices: number[] = [];
  const stride = cols + 1;
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const a = j * stride + i;
      const b = a + 1;
      const c = a + stride;
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geo.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

let _cachedHangarTemplate: KhrAssetBundle | null = null;

export function createHangarVtolBundle(): KhrAssetBundle {
  if (_cachedHangarTemplate) return _cachedHangarTemplate;

  const scene = new THREE.Group();
  scene.name = "khr_vx4_quad_vtol";

  const chassis = new THREE.Group();
  chassis.name = "chassis";
  scene.add(chassis);

  const fuselageMat = new THREE.MeshPhysicalMaterial({
    name: "vtol_airframe_slate",
    color: "#e2e8f0",
    metalness: 0.48,
    roughness: 0.26,
    clearcoat: 0.85,
    clearcoatRoughness: 0.1,
    flatShading: true,
  });
  const carbonStrutMat = new THREE.MeshStandardMaterial({
    name: "vtol_carbon_frame",
    color: "#1e293b",
    metalness: 0.55,
    roughness: 0.44,
    flatShading: true,
  });
  const accentMat = new THREE.MeshStandardMaterial({
    name: "vtol_rescue_amber",
    color: "#f59e0b",
    emissive: "#d97706",
    emissiveIntensity: 0.28,
    metalness: 0.4,
    roughness: 0.32,
    flatShading: true,
  });
  const canopyMat = new THREE.MeshPhysicalMaterial({
    name: "vtol_bubble_canopy",
    color: "#0b192c",
    metalness: 0.15,
    roughness: 0.06,
    clearcoat: 1.0,
    flatShading: true,
    transparent: true,
    opacity: 0.75,
    depthWrite: false,
  });
  const rotorBladeMat = new THREE.MeshStandardMaterial({
    name: "vtol_rotor_composite",
    color: "#0f172a",
    metalness: 0.62,
    roughness: 0.3,
    flatShading: true,
  });

  // 1. Primary lofted teardrop fuselage
  const fuselageMesh = new THREE.Mesh(buildVtolFuselageGeometry(), fuselageMat);
  fuselageMesh.name = "fuselage_shell";
  fuselageMesh.castShadow = true;
  fuselageMesh.receiveShadow = true;
  chassis.add(fuselageMesh);

  // 2. Optical bubble canopy over forward cockpit (+Z)
  const canopyGeo = new THREE.SphereGeometry(0.52, 24, 16);
  canopyGeo.scale(0.92, 0.72, 1.55);
  canopyGeo.computeVertexNormals();
  const canopyMesh = new THREE.Mesh(canopyGeo, canopyMat);
  canopyMesh.name = "canopy_glass";
  canopyMesh.position.set(0, 0.98, 0.46);
  canopyMesh.renderOrder = 2;
  chassis.add(canopyMesh);

  // 3. Twin tubular landing skids (grounded cleanly at y = 0.0m!)
  for (const sx of [-0.68, 0.68]) {
    const skidCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(sx, 0.14, 1.32),
      new THREE.Vector3(sx, 0.035, 1.02),
      new THREE.Vector3(sx, 0.035, -1.05),
      new THREE.Vector3(sx, 0.11, -1.26),
    ]);
    const skidTube = new THREE.Mesh(
      new THREE.TubeGeometry(skidCurve, 22, 0.035, 10, false),
      carbonStrutMat,
    );
    skidTube.castShadow = true;
    chassis.add(skidTube);

    for (const sz of [-0.66, 0.62]) {
      const legCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(sx * 0.58, 0.44, sz),
        new THREE.Vector3(sx * 0.88, 0.24, sz),
        new THREE.Vector3(sx, 0.04, sz),
      ]);
      chassis.add(
        new THREE.Mesh(new THREE.TubeGeometry(legCurve, 10, 0.026, 8, false), carbonStrutMat),
      );
    }
  }

  // 4. Swept vertical tail stabilizer + twin horizontal winglets
  const tailFinShape = new THREE.Shape();
  tailFinShape.moveTo(0, 0);
  tailFinShape.lineTo(0.68, 0);
  tailFinShape.lineTo(0.32, 0.68);
  tailFinShape.lineTo(0.04, 0.64);
  tailFinShape.closePath();
  const tailFinGeo = new THREE.ExtrudeGeometry(tailFinShape, {
    depth: 0.032,
    bevelEnabled: true,
    bevelSize: 0.008,
    bevelThickness: 0.008,
    bevelSegments: 2,
  });
  tailFinGeo.rotateY(Math.PI * 0.5);
  tailFinGeo.translate(-0.016, 0.86, -1.96);
  tailFinGeo.computeVertexNormals();
  const tailFinMesh = new THREE.Mesh(tailFinGeo, accentMat);
  tailFinMesh.castShadow = true;
  chassis.add(tailFinMesh);

  // 5. Four Outrigger Pylon Booms + Shrouded Ducted Lift-Fan Nacelles & 4-Blade Rotors
  const shroudPts = [
    new THREE.Vector2(0.52, -0.09),
    new THREE.Vector2(0.56, -0.03),
    new THREE.Vector2(0.56, 0.05),
    new THREE.Vector2(0.51, 0.09),
    new THREE.Vector2(0.48, 0.04),
    new THREE.Vector2(0.48, -0.05),
    new THREE.Vector2(0.52, -0.09),
  ];
  const shroudGeo = new THREE.LatheGeometry(shroudPts, 28);

  const bladeGeo = new THREE.BoxGeometry(0.92, 0.014, 0.085);
  const bladeCrossGeo = new THREE.BoxGeometry(0.085, 0.014, 0.92);
  const spinnerGeo = new THREE.ConeGeometry(0.075, 0.14, 16);
  spinnerGeo.translate(0, 0.05, 0);

  const rotorSpecs: Array<{
    name: string;
    pos: [number, number, number];
    invertTorque: boolean;
  }> = [
    { name: "rotor_fl", pos: [1.18, 0.96, 1.12], invertTorque: false },
    { name: "rotor_fr", pos: [-1.18, 0.96, 1.12], invertTorque: true },
    { name: "rotor_rl", pos: [1.18, 0.96, -1.12], invertTorque: true },
    { name: "rotor_rr", pos: [-1.18, 0.96, -1.12], invertTorque: false },
  ];

  const massKg = 480;
  // 4 * 2700 N = 10,800 N total lift vs 4,708 N weight -> ~2.29x thrust-to-weight ratio
  const perRotorMaxThrustN = 2700;
  const propellers: EcctrlPropellerTag[] = [];

  for (const rs of rotorSpecs) {
    // Structural carbon outrigger arm from fuselage shoulder to ducted fan shroud
    const armCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(Math.sign(rs.pos[0]) * 0.42, 0.78, rs.pos[2] * 0.62),
      new THREE.Vector3(rs.pos[0] * 0.72, 0.9, rs.pos[2] * 0.88),
      new THREE.Vector3(rs.pos[0], rs.pos[1], rs.pos[2]),
    ]);
    const armMesh = new THREE.Mesh(
      new THREE.TubeGeometry(armCurve, 12, 0.042, 8, false),
      carbonStrutMat,
    );
    armMesh.castShadow = true;
    chassis.add(armMesh);

    const shroudMesh = new THREE.Mesh(shroudGeo, fuselageMat);
    shroudMesh.position.set(rs.pos[0], rs.pos[1], rs.pos[2]);
    shroudMesh.castShadow = true;
    chassis.add(shroudMesh);

    // Nav strobe ring on outer shroud lip
    const navDot = new THREE.Mesh(new THREE.SphereGeometry(0.04, 10, 8), accentMat);
    navDot.position.set(rs.pos[0] * 1.44, rs.pos[1], rs.pos[2]);
    chassis.add(navDot);

    // Spinning rotor hub node mounted as EcctrlPropellerTag
    const rotorHub = new THREE.Group();
    rotorHub.name = rs.name;
    rotorHub.position.set(rs.pos[0], rs.pos[1], rs.pos[2]);
    rotorHub.add(new THREE.Mesh(bladeGeo, rotorBladeMat));
    rotorHub.add(new THREE.Mesh(bladeCrossGeo, rotorBladeMat));
    rotorHub.add(new THREE.Mesh(spinnerGeo, accentMat));
    scene.add(rotorHub);

    propellers.push({
      nodeName: rs.name,
      object: rotorHub,
      position: rs.pos,
      quaternion: [0, 0, 0, 1], // +Y vertical lift axis
      maxThrust: perRotorMaxThrustN,
      torqueRatio: 0.16,
      invertThrust: false,
      invertTorque: rs.invertTorque,
      spinVisual: true,
      boostMultiplier: 1.45,
      idleSpin: 10,
    });
  }

  scene.userData = {
    silo: "hangar",
    label: "KHR-VX4 Quad-VTOL Scout",
  };

  scene.updateMatrixWorld(true);
  assertSceneIdentityWorldScale(scene);

  const colliders: KhrColliderSpec[] = [
    {
      // Lower skid + fuselage belly collider sits flush at y = 0.0m
      shape: { type: "box", size: [1.46, 0.92, 3.45] },
      localPosition: [0, 0.46, -0.04],
      localQuaternion: [0, 0, 0, 1],
      friction: 0.55,
      restitution: 0.05,
    },
    {
      // Wide outrigger duct bumper guard
      shape: { type: "box", size: [2.95, 0.24, 2.95] },
      localPosition: [0, 0.96, 0],
      localQuaternion: [0, 0, 0, 1],
      friction: 0.3,
      restitution: 0.08,
    },
  ];
  const explicitCom: [number, number, number] = [0, 0.62, 0.0];
  const solved = resolveBodyMassFromColliders(colliders, massKg, explicitCom, null, "chassis");

  const chassisBody: KhrBodySpec = {
    nodeName: "chassis",
    isKinematic: false,
    hasExplicitMotion: true,
    hasExplicitCom: true,
    mass: massKg,
    centerOfMass: solved.centerOfMass,
    inertiaDiagonal: solved.inertiaDiagonal,
    inertiaOrientation: solved.inertiaOrientation,
    localPosition: [0, 0, 0],
    localQuaternion: [0, 0, 0, 1],
    colliders,
    joint: null,
    object: chassis,
    role: "chassis",
  };

  const seatPos: [number, number, number] = [0, 0.86, 0.38];
  const exitPos: [number, number, number] = [1.85, 0.45, 0.15];
  const idQuat: [number, number, number, number] = [0, 0, 0, 1];

  const droneTune: KhrDroneConfig = {
    controlMode: "VELOCITY",
    maxHorizSpeed: 46,
    maxVertSpeed: 18,
    maxYawRate: 2.1,
    maxTiltAngle: 0.46,
    airDragFactor: 18,
    HORIZ_VEL_P: 2.4,
    VERT_VEL_P: 4.8,
    TILT_P: 3400,
    TILT_D: 920,
    YAW_VEL_P: 1850,
  };

  _cachedHangarTemplate = {
    scene,
    bodies: [chassisBody],
    wheels: [],
    propellers,
    sockets: {
      driverSeat: seatPos,
      driverExit: exitPos,
    },
    socketPoses: {
      driverSeat: {
        name: "driverSeat",
        position: seatPos,
        quaternion: idQuat,
        parentPartName: "chassis",
      },
      driverExit: {
        name: "driverExit",
        position: exitPos,
        quaternion: idQuat,
        parentPartName: "chassis",
      },
    },
    totalDynamicMass: massKg,
    centerOfMass: solved.centerOfMass,
    droneTune,
  };
  return _cachedHangarTemplate;
}

/* ── 3. Armory Silo Reference Bundle: KHR-K9 Kinetic Impulse Carbine ──────── */

let _cachedArmoryTemplate: KhrAssetBundle | null = null;

export function createArmoryCarbineBundle(): KhrAssetBundle {
  if (_cachedArmoryTemplate) return _cachedArmoryTemplate;

  const scene = new THREE.Group();
  scene.name = "khr_k9_kinetic_carbine";

  const receiver = new THREE.Group();
  receiver.name = "receiver";
  scene.add(receiver);

  const alloyMat = new THREE.MeshStandardMaterial({
    name: "carbine_cnc_receiver",
    color: "#334155",
    metalness: 0.78,
    roughness: 0.28,
    flatShading: true,
  });
  const polymerMat = new THREE.MeshStandardMaterial({
    name: "carbine_grip_polymer",
    color: "#111827",
    metalness: 0.14,
    roughness: 0.76,
    flatShading: true,
  });
  const barrelSteelMat = new THREE.MeshStandardMaterial({
    name: "carbine_fluted_barrel",
    color: "#94a3b8",
    metalness: 0.92,
    roughness: 0.18,
    flatShading: true,
  });
  const holoLensMat = new THREE.MeshStandardMaterial({
    name: "carbine_holo_optic",
    color: "#38bdf8",
    emissive: "#0284c7",
    emissiveIntensity: 1.4,
    roughness: 0.1,
    metalness: 0.2,
    flatShading: true,
  });

  // 1. Beveled extruded CNC upper receiver + shroud (+Z forward, grip at origin)
  const recShape = new THREE.Shape();
  recShape.moveTo(-0.18, 0.01);
  recShape.lineTo(0.28, 0.01);
  recShape.lineTo(0.31, 0.055);
  recShape.lineTo(0.26, 0.088);
  recShape.lineTo(-0.16, 0.088);
  recShape.lineTo(-0.2, 0.048);
  recShape.closePath();
  const recGeo = new THREE.ExtrudeGeometry(recShape, {
    depth: 0.052,
    bevelEnabled: true,
    bevelSize: 0.005,
    bevelThickness: 0.005,
    bevelSegments: 2,
  });
  recGeo.rotateY(-Math.PI * 0.5);
  recGeo.translate(0.026, 0.02, 0);
  recGeo.computeVertexNormals();
  const recMesh = new THREE.Mesh(recGeo, alloyMat);
  recMesh.castShadow = true;
  receiver.add(recMesh);

  // 2. Lathe fluted kinetic accelerator barrel + ported muzzle brake
  const barrelPts = [
    new THREE.Vector2(0.018, 0.0),
    new THREE.Vector2(0.018, 0.18),
    new THREE.Vector2(0.014, 0.2),
    new THREE.Vector2(0.014, 0.31),
    new THREE.Vector2(0.023, 0.32),
    new THREE.Vector2(0.023, 0.37),
    new THREE.Vector2(0.011, 0.375),
  ];
  const barrelGeo = new THREE.LatheGeometry(barrelPts, 20);
  barrelGeo.rotateX(Math.PI * 0.5);
  barrelGeo.translate(0, 0.068, 0.24);
  barrelGeo.computeVertexNormals();
  const barrelMesh = new THREE.Mesh(barrelGeo, barrelSteelMat);
  barrelMesh.castShadow = true;
  receiver.add(barrelMesh);

  // 3. Ergonomic raked pistol grip + buttstock + angled magazine
  const gripGeo = new THREE.CapsuleGeometry(0.019, 0.095, 6, 12);
  gripGeo.rotateX(-0.26);
  gripGeo.translate(0, -0.032, -0.015);
  receiver.add(new THREE.Mesh(gripGeo, polymerMat));

  const magGeo = new THREE.BoxGeometry(0.028, 0.135, 0.052);
  magGeo.rotateX(0.18);
  magGeo.translate(0, -0.035, 0.145);
  receiver.add(new THREE.Mesh(magGeo, polymerMat));

  const stockCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0.068, -0.17),
    new THREE.Vector3(0, 0.056, -0.32),
    new THREE.Vector3(0, 0.012, -0.34),
  ]);
  receiver.add(
    new THREE.Mesh(new THREE.TubeGeometry(stockCurve, 12, 0.018, 8, false), polymerMat),
  );

  // 4. Reflex holo optic hood + illuminated reticle lens
  const opticHood = new THREE.Mesh(new THREE.BoxGeometry(0.042, 0.038, 0.072), alloyMat);
  opticHood.position.set(0, 0.125, 0.06);
  receiver.add(opticHood);

  const opticLens = new THREE.Mesh(new THREE.PlaneGeometry(0.03, 0.024), holoLensMat);
  opticLens.position.set(0, 0.125, 0.022);
  receiver.add(opticLens);

  // 5. Articulated Prismatic Bolt Carrier ("bolt_carrier", weaponRole: "slide")
  const boltGroup = new THREE.Group();
  boltGroup.name = "bolt_carrier";
  boltGroup.position.set(0, 0.074, 0.09);
  const boltMesh = new THREE.Mesh(new THREE.BoxGeometry(0.058, 0.026, 0.12), barrelSteelMat);
  boltGroup.add(boltMesh);
  receiver.add(boltGroup);

  scene.userData = {
    silo: "armory",
    label: "KHR-K9 Kinetic Carbine",
    muzzleImpulseNs: 340,
    cooldownS: 0.16,
    rangeM: 180,
  };

  scene.updateMatrixWorld(true);
  assertSceneIdentityWorldScale(scene);

  const recColliders: KhrColliderSpec[] = [
    {
      shape: { type: "box", size: [0.065, 0.18, 0.72] },
      localPosition: [0, 0.04, 0.12],
      localQuaternion: [0, 0, 0, 1],
      friction: 0.5,
    },
  ];
  const recMass = 3.4;
  const recSolved = resolveBodyMassFromColliders(recColliders, recMass, null, null, "receiver");

  const boltColliders: KhrColliderSpec[] = [
    {
      shape: { type: "box", size: [0.058, 0.026, 0.12] },
      localPosition: [0, 0, 0],
      localQuaternion: [0, 0, 0, 1],
      collisionGroups: ATTACHED_PANEL_INTERACTION_GROUPS,
    },
  ];
  const boltMass = 0.35;
  const boltSolved = resolveBodyMassFromColliders(
    boltColliders,
    boltMass,
    null,
    null,
    "bolt_carrier",
  );
  const boltDrive: KhrJointDriveSpec = {
    type: "linear",
    mode: "acceleration",
    positionTarget: 0,
    stiffness: 950,
    damping: 42,
  };

  const receiverBody: KhrBodySpec = {
    nodeName: "receiver",
    isKinematic: false,
    hasExplicitMotion: true,
    mass: recMass,
    centerOfMass: recSolved.centerOfMass,
    inertiaDiagonal: recSolved.inertiaDiagonal,
    inertiaOrientation: recSolved.inertiaOrientation,
    localPosition: [0, 0, 0],
    localQuaternion: [0, 0, 0, 1],
    colliders: recColliders,
    joint: null,
    object: receiver,
    role: "receiver",
  };

  const boltBody: KhrBodySpec = {
    nodeName: "bolt_carrier",
    isKinematic: false,
    hasExplicitMotion: true,
    mass: boltMass,
    centerOfMass: boltSolved.centerOfMass,
    inertiaDiagonal: boltSolved.inertiaDiagonal,
    inertiaOrientation: boltSolved.inertiaOrientation,
    localPosition: [0, 0.074, 0.09],
    localQuaternion: [0, 0, 0, 1],
    colliders: boltColliders,
    joint: {
      index: 0,
      nodeName: "bolt_carrier",
      connectedNodeName: "receiver",
      kind: "prismatic",
      axis: [0, 0, 1],
      limits: [-0.06, 0],
      enableCollision: false,
      drive: boltDrive,
      drives: [boltDrive],
      anchor1: [0, 0.074, 0.09],
      anchor2: [0, 0, 0],
      role: "slide",
    },
    object: boltGroup,
    role: "slide",
  };

  const gripR: [number, number, number] = [0, 0, 0];
  const gripL: [number, number, number] = [0, 0.035, 0.24];
  const muzzle: [number, number, number] = [0, 0.068, 0.62];
  const idQuat: [number, number, number, number] = [0, 0, 0, 1];

  _cachedArmoryTemplate = {
    scene,
    bodies: [receiverBody, boltBody],
    wheels: [],
    propellers: [],
    sockets: {
      grip_r: gripR,
      grip_l: gripL,
      muzzle,
    },
    socketPoses: {
      grip_r: { name: "grip_r", position: gripR, quaternion: idQuat, parentPartName: "receiver" },
      grip_l: { name: "grip_l", position: gripL, quaternion: idQuat, parentPartName: "receiver" },
      muzzle: { name: "muzzle", position: muzzle, quaternion: idQuat, parentPartName: "receiver" },
    },
    totalDynamicMass: recMass + boltMass,
    centerOfMass: recSolved.centerOfMass,
  };
  return _cachedArmoryTemplate;
}

/* ── 4. Melee Silo Reference Bundle: KHR-B4 Kinetic Shock-Blade ───────────── */

let _cachedMeleeTemplate: KhrAssetBundle | null = null;

export function createMeleeShockBladeBundle(): KhrAssetBundle {
  if (_cachedMeleeTemplate) return _cachedMeleeTemplate;

  const scene = new THREE.Group();
  scene.name = "khr_b4_shock_blade";

  const hilt = new THREE.Group();
  hilt.name = "hilt";
  scene.add(hilt);

  const gripMat = new THREE.MeshStandardMaterial({
    name: "melee_wrapped_grip",
    color: "#1e293b",
    metalness: 0.22,
    roughness: 0.74,
    flatShading: true,
  });
  const guardMat = new THREE.MeshStandardMaterial({
    name: "melee_titanium_guard",
    color: "#94a3b8",
    metalness: 0.88,
    roughness: 0.24,
    flatShading: true,
  });
  const bladeSteelMat = new THREE.MeshPhysicalMaterial({
    name: "melee_honed_carbide",
    color: "#e2e8f0",
    metalness: 0.94,
    roughness: 0.14,
    clearcoat: 0.7,
    flatShading: true,
  });
  const shockEdgeMat = new THREE.MeshStandardMaterial({
    name: "melee_kinetic_arc_edge",
    color: "#f59e0b",
    emissive: "#ea580c",
    emissiveIntensity: 1.35,
    roughness: 0.16,
    metalness: 0.3,
    flatShading: true,
  });

  // 1. Ribbed Lathe Grip + Weighted Pommel (extending along +Y from hand grip origin)
  const gripPts = [
    new THREE.Vector2(0.024, -0.14),
    new THREE.Vector2(0.017, -0.11),
    new THREE.Vector2(0.019, -0.02),
    new THREE.Vector2(0.018, 0.07),
    new THREE.Vector2(0.025, 0.1),
  ];
  const gripMesh = new THREE.Mesh(new THREE.LatheGeometry(gripPts, 18), gripMat);
  gripMesh.castShadow = true;
  hilt.add(gripMesh);

  // 2. Sculpted Cross-Guard + Knuckle D-Bow
  const guardGeo = new THREE.BoxGeometry(0.044, 0.028, 0.16);
  guardGeo.translate(0, 0.11, 0.01);
  hilt.add(new THREE.Mesh(guardGeo, guardMat));

  const bowCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0.105, 0.068),
    new THREE.Vector3(0, 0.04, 0.082),
    new THREE.Vector3(0, -0.09, 0.056),
    new THREE.Vector3(0, -0.12, 0.01),
  ]);
  hilt.add(new THREE.Mesh(new THREE.TubeGeometry(bowCurve, 14, 0.008, 8, false), guardMat));

  // 3. Tapered Beveled Carbide Sabre Blade (+Y up to +0.86m, cutting edge facing +Z)
  const bladeShape = new THREE.Shape();
  bladeShape.moveTo(-0.024, 0.12);
  bladeShape.lineTo(0.026, 0.12);
  bladeShape.quadraticCurveTo(0.034, 0.56, 0.006, 0.86);
  bladeShape.lineTo(-0.018, 0.78);
  bladeShape.lineTo(-0.024, 0.12);
  bladeShape.closePath();
  const bladeGeo = new THREE.ExtrudeGeometry(bladeShape, {
    depth: 0.008,
    bevelEnabled: true,
    bevelSize: 0.004,
    bevelThickness: 0.004,
    bevelSegments: 1,
  });
  bladeGeo.rotateY(Math.PI * 0.5);
  bladeGeo.translate(-0.004, 0, 0);
  bladeGeo.computeVertexNormals();
  const bladeMesh = new THREE.Mesh(bladeGeo, bladeSteelMat);
  bladeMesh.castShadow = true;
  hilt.add(bladeMesh);

  // 4. High-voltage amber kinetic edge filament along cutting bevel
  const edgeCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0.14, 0.028),
    new THREE.Vector3(0, 0.52, 0.031),
    new THREE.Vector3(0, 0.85, 0.008),
  ]);
  hilt.add(new THREE.Mesh(new THREE.TubeGeometry(edgeCurve, 16, 0.0045, 6, false), shockEdgeMat));

  scene.userData = {
    silo: "melee",
    label: "KHR-B4 Kinetic Shock-Blade",
    reachM: 2.35,
    strikeImpulseNs: 460,
  };

  scene.updateMatrixWorld(true);
  assertSceneIdentityWorldScale(scene);

  const colliders: KhrColliderSpec[] = [
    {
      shape: { type: "box", size: [0.045, 0.98, 0.09] },
      localPosition: [0, 0.36, 0.01],
      localQuaternion: [0, 0, 0, 1],
      friction: 0.4,
    },
  ];
  const massKg = 1.85;
  const solved = resolveBodyMassFromColliders(colliders, massKg, null, null, "hilt");

  const hiltBody: KhrBodySpec = {
    nodeName: "hilt",
    isKinematic: false,
    hasExplicitMotion: true,
    mass: massKg,
    centerOfMass: solved.centerOfMass,
    inertiaDiagonal: solved.inertiaDiagonal,
    inertiaOrientation: solved.inertiaOrientation,
    localPosition: [0, 0, 0],
    localQuaternion: [0, 0, 0, 1],
    colliders,
    joint: null,
    object: hilt,
    role: "hilt",
  };

  const gripR: [number, number, number] = [0, 0, 0];
  const bladeBase: [number, number, number] = [0, 0.13, 0.01];
  const bladeTip: [number, number, number] = [0, 0.86, 0.01];
  const idQuat: [number, number, number, number] = [0, 0, 0, 1];

  _cachedMeleeTemplate = {
    scene,
    bodies: [hiltBody],
    wheels: [],
    propellers: [],
    sockets: {
      grip_r: gripR,
      blade_base: bladeBase,
      blade_tip: bladeTip,
    },
    socketPoses: {
      grip_r: { name: "grip_r", position: gripR, quaternion: idQuat, parentPartName: "hilt" },
      blade_base: {
        name: "blade_base",
        position: bladeBase,
        quaternion: idQuat,
        parentPartName: "hilt",
      },
      blade_tip: {
        name: "blade_tip",
        position: bladeTip,
        quaternion: idQuat,
        parentPartName: "hilt",
      },
    },
    totalDynamicMass: massKg,
    centerOfMass: solved.centerOfMass,
  };
  return _cachedMeleeTemplate;
}

/* ── 5. Proving-Ground Reactive Sparring & Ballistic Breakaway Rig ────────── */

let _cachedTargetTemplate: KhrAssetBundle | null = null;

export function createProvingRangeTargetBundle(): KhrAssetBundle {
  if (_cachedTargetTemplate) return _cachedTargetTemplate;

  const scene = new THREE.Group();
  scene.name = "khr_tgt1_sparring_dummy";

  const baseMat = new THREE.MeshStandardMaterial({
    color: "#334155",
    metalness: 0.62,
    roughness: 0.48,
    flatShading: true,
  });
  const torsoMat = new THREE.MeshStandardMaterial({
    color: "#e2e8f0",
    metalness: 0.25,
    roughness: 0.55,
    flatShading: true,
  });
  const plateMat = new THREE.MeshStandardMaterial({
    color: "#f59e0b",
    metalness: 0.45,
    roughness: 0.32,
    flatShading: true,
  });
  const bullseyeMat = new THREE.MeshStandardMaterial({
    color: "#ef4444",
    emissive: "#b91c1c",
    emissiveIntensity: 0.45,
    roughness: 0.3,
    flatShading: true,
  });

  // 1. Anchored steel pedestal base (y = 0..0.24m)
  const baseObj = new THREE.Group();
  baseObj.name = "pedestal_base";
  const plinth = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.56, 0.22, 20), baseMat);
  plinth.position.set(0, 0.11, 0);
  plinth.castShadow = true;
  plinth.receiveShadow = true;
  baseObj.add(plinth);
  scene.add(baseObj);

  // 2. Spring-loaded revolute sparring torso post (hinged at [0, 0.24, 0])
  const torsoObj = new THREE.Group();
  torsoObj.name = "torso_post";
  torsoObj.position.set(0, 0.24, 0);

  const spine = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.075, 0.95, 14), baseMat);
  spine.position.set(0, 0.48, 0);
  torsoObj.add(spine);

  const chest = new THREE.Mesh(new THREE.CapsuleGeometry(0.22, 0.44, 8, 16), torsoMat);
  chest.position.set(0, 0.96, 0);
  chest.castShadow = true;
  torsoObj.add(chest);

  const head = new THREE.Mesh(new THREE.SphereGeometry(0.16, 18, 14), torsoMat);
  head.position.set(0, 1.48, 0);
  head.castShadow = true;
  torsoObj.add(head);

  const bullseye = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 0.03, 18), bullseyeMat);
  bullseye.rotation.x = Math.PI * 0.5;
  bullseye.position.set(0, 1.0, 0.215);
  torsoObj.add(bullseye);
  scene.add(torsoObj);

  // 3. Breakaway reactive armor shoulder plates ("armor_plate_l", "armor_plate_r") parented under torso_post
  const buildArmorPlate = (isLeft: boolean): THREE.Group => {
    const sign = isLeft ? 1 : -1;
    const g = new THREE.Group();
    g.name = isLeft ? "armor_plate_l" : "armor_plate_r";
    g.position.set(sign * 0.28, 1.0, 0);
    const shield = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.42, 0.34), plateMat);
    shield.castShadow = true;
    g.add(shield);
    torsoObj.add(g);
    return g;
  };
  const plateL = buildArmorPlate(true);
  const plateR = buildArmorPlate(false);

  scene.userData = {
    silo: "c12",
    label: "KHR-TGT1 Reactive Sparring Rig",
  };

  scene.updateMatrixWorld(true);
  assertSceneIdentityWorldScale(scene);

  const baseColliders: KhrColliderSpec[] = [
    {
      shape: { type: "cylinder", height: 0.22, radiusTop: 0.54, radiusBottom: 0.54 },
      localPosition: [0, 0.11, 0],
      localQuaternion: [0, 0, 0, 1],
      friction: 0.9,
    },
  ];
  const baseSolved = resolveBodyMassFromColliders(baseColliders, 240, null, null, "pedestal_base");
  const baseBody: KhrBodySpec = {
    nodeName: "pedestal_base",
    isKinematic: true, // Fixed to range floor so hits rock the spring torso cleanly!
    hasExplicitMotion: true,
    mass: 0,
    centerOfMass: baseSolved.centerOfMass,
    inertiaDiagonal: baseSolved.inertiaDiagonal,
    inertiaOrientation: baseSolved.inertiaOrientation,
    localPosition: [0, 0, 0],
    localQuaternion: [0, 0, 0, 1],
    colliders: baseColliders,
    joint: null,
    object: baseObj,
    role: "pedestal",
  };

  const torsoColliders: KhrColliderSpec[] = [
    {
      shape: { type: "capsule", height: 0.85, radiusTop: 0.23, radiusBottom: 0.23 },
      localPosition: [0, 1.02, 0],
      localQuaternion: [0, 0, 0, 1],
      friction: 0.5,
      restitution: 0.25,
    },
  ];
  const torsoMass = 26;
  const torsoSolved = resolveBodyMassFromColliders(
    torsoColliders,
    torsoMass,
    null,
    null,
    "torso_post",
  );
  const springDrive: KhrJointDriveSpec = {
    type: "angular",
    mode: "acceleration",
    positionTarget: 0,
    stiffness: 360,
    damping: 22,
  };
  const torsoBody: KhrBodySpec = {
    nodeName: "torso_post",
    isKinematic: false,
    hasExplicitMotion: true,
    mass: torsoMass,
    centerOfMass: torsoSolved.centerOfMass,
    inertiaDiagonal: torsoSolved.inertiaDiagonal,
    inertiaOrientation: torsoSolved.inertiaOrientation,
    localPosition: [0, 0.24, 0],
    localQuaternion: [0, 0, 0, 1],
    colliders: torsoColliders,
    joint: {
      index: 0,
      nodeName: "torso_post",
      connectedNodeName: "pedestal_base",
      kind: "revolute",
      axis: [1, 0, 0],
      limits: [-0.95, 0.95],
      enableCollision: false,
      drive: springDrive,
      drives: [springDrive],
      anchor1: [0, 0.24, 0],
      anchor2: [0, 0, 0],
      role: "sparring_hinge",
    },
    object: torsoObj,
    role: "sparring_hinge",
  };

  const makeBreakawayPlateBody = (idx: number, isLeft: boolean, obj: THREE.Object3D): KhrBodySpec => {
    const sign = isLeft ? 1 : -1;
    const nodeName = isLeft ? "armor_plate_l" : "armor_plate_r";
    const worldPos: [number, number, number] = [sign * 0.28, 1.24, 0];
    const relAnchorOnTorso: [number, number, number] = [sign * 0.28, 1.0, 0];
    const cols: KhrColliderSpec[] = [
      {
        shape: { type: "box", size: [0.12, 0.42, 0.34] },
        localPosition: [0, 0, 0],
        localQuaternion: [0, 0, 0, 1],
        friction: 0.45,
        collisionGroups: ATTACHED_PANEL_INTERACTION_GROUPS,
      },
    ];
    const pMass = 4.5;
    const pSolved = resolveBodyMassFromColliders(cols, pMass, null, null, nodeName);
    const pDrive: KhrJointDriveSpec = {
      type: "angular",
      mode: "acceleration",
      positionTarget: 0,
      stiffness: 520,
      damping: 32,
    };
    return {
      nodeName,
      isKinematic: false,
      hasExplicitMotion: true,
      mass: pMass,
      centerOfMass: pSolved.centerOfMass,
      inertiaDiagonal: pSolved.inertiaDiagonal,
      inertiaOrientation: pSolved.inertiaOrientation,
      localPosition: worldPos,
      localQuaternion: [0, 0, 0, 1],
      colliders: cols,
      joint: {
        index: idx,
        nodeName,
        connectedNodeName: "torso_post",
        kind: "revolute",
        axis: [0, 0, 1],
        limits: isLeft ? [-0.9, 0] : [0, 0.9],
        enableCollision: false,
        drive: pDrive,
        drives: [pDrive],
        anchor1: relAnchorOnTorso,
        anchor2: [0, 0, 0],
        role: nodeName,
      },
      breakaway: {
        latchImpulseNs: 85,
        breakImpulseNs: 220,
      },
      object: obj,
      role: nodeName,
    };
  };

  const plateBodyL = makeBreakawayPlateBody(1, true, plateL);
  const plateBodyR = makeBreakawayPlateBody(2, false, plateR);

  _cachedTargetTemplate = {
    scene,
    bodies: [baseBody, torsoBody, plateBodyL, plateBodyR],
    wheels: [],
    propellers: [],
    sockets: {},
    socketPoses: {},
    totalDynamicMass: torsoMass + 9.0,
    centerOfMass: [0, 1.05, 0],
  };
  return _cachedTargetTemplate;
}

/**
 * Builds a dynamic `[1, 1, 1]` SI destructible salvage crate (`KHR-CRT2`) with
 * `KhrBreakawaySpec` top lid and front blast panel that shear off under Armory slugs,
 * Melee Shock-Blade strikes, or vehicle impacts without requiring `<Game>` context.
 */
export function createBreakableSupplyCrateBundle(accentHex = "#d97706"): KhrAssetBundle {
  const scene = new THREE.Group();
  scene.name = "khr_crt2_salvage_crate";

  const frameMat = new THREE.MeshStandardMaterial({
    color: "#1e293b",
    metalness: 0.62,
    roughness: 0.48,
    flatShading: true,
  });
  const panelMat = new THREE.MeshStandardMaterial({
    color: accentHex,
    metalness: 0.32,
    roughness: 0.44,
    flatShading: true,
  });

  const coreObj = new THREE.Group();
  coreObj.name = "crate_core";
  const tub = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.62, 0.72), frameMat);
  tub.castShadow = true;
  tub.receiveShadow = true;
  coreObj.add(tub);

  for (const sx of [-0.39, 0.39]) {
    for (const sz of [-0.37, 0.37]) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.68, 0.06), panelMat);
      post.position.set(sx, 0, sz);
      post.castShadow = true;
      coreObj.add(post);
    }
  }
  scene.add(coreObj);

  const lidObj = new THREE.Group();
  lidObj.name = "crate_lid";
  lidObj.position.set(0, 0.34, 0);
  const lidMesh = new THREE.Mesh(new THREE.BoxGeometry(0.82, 0.07, 0.8), panelMat);
  lidMesh.castShadow = true;
  lidObj.add(lidMesh);
  coreObj.add(lidObj);

  const doorObj = new THREE.Group();
  doorObj.name = "crate_door";
  doorObj.position.set(0, 0, 0.39);
  const doorMesh = new THREE.Mesh(new THREE.BoxGeometry(0.66, 0.52, 0.06), panelMat);
  doorMesh.castShadow = true;
  doorObj.add(doorMesh);
  coreObj.add(doorObj);

  scene.userData = {
    silo: "c12",
    label: "KHR-CRT2 Breakaway Salvage Crate",
  };
  scene.updateMatrixWorld(true);
  assertSceneIdentityWorldScale(scene);

  const coreCols: KhrColliderSpec[] = [
    {
      shape: { type: "box", size: [0.76, 0.62, 0.72] },
      localPosition: [0, 0, 0],
      localQuaternion: [0, 0, 0, 1],
      friction: 0.75,
    },
  ];
  const coreMass = 14;
  const coreSolved = resolveBodyMassFromColliders(coreCols, coreMass, null, null, "crate_core");
  const coreBody: KhrBodySpec = {
    nodeName: "crate_core",
    isKinematic: false,
    hasExplicitMotion: true,
    mass: coreMass,
    centerOfMass: coreSolved.centerOfMass,
    inertiaDiagonal: coreSolved.inertiaDiagonal,
    inertiaOrientation: coreSolved.inertiaOrientation,
    localPosition: [0, 0, 0],
    localQuaternion: [0, 0, 0, 1],
    colliders: coreCols,
    joint: null,
    object: coreObj,
    role: "crate_core",
  };

  const latchDrive: KhrJointDriveSpec = {
    type: "angular",
    mode: "acceleration",
    positionTarget: 0,
    stiffness: 420,
    damping: 26,
  };

  const lidCols: KhrColliderSpec[] = [
    {
      shape: { type: "box", size: [0.82, 0.07, 0.8] },
      localPosition: [0, 0, 0],
      localQuaternion: [0, 0, 0, 1],
      friction: 0.55,
      collisionGroups: ATTACHED_PANEL_INTERACTION_GROUPS,
    },
  ];
  const lidMass = 3.2;
  const lidSolved = resolveBodyMassFromColliders(lidCols, lidMass, null, null, "crate_lid");
  const lidBody: KhrBodySpec = {
    nodeName: "crate_lid",
    isKinematic: false,
    hasExplicitMotion: true,
    mass: lidMass,
    centerOfMass: lidSolved.centerOfMass,
    inertiaDiagonal: lidSolved.inertiaDiagonal,
    inertiaOrientation: lidSolved.inertiaOrientation,
    localPosition: [0, 0.34, 0],
    localQuaternion: [0, 0, 0, 1],
    colliders: lidCols,
    joint: {
      index: 0,
      nodeName: "crate_lid",
      connectedNodeName: "crate_core",
      kind: "revolute",
      axis: [1, 0, 0],
      limits: [-1.4, 0],
      enableCollision: false,
      drive: latchDrive,
      drives: [latchDrive],
      anchor1: [0, 0.34, 0],
      anchor2: [0, 0, 0],
      role: "crate_lid",
    },
    breakaway: { latchImpulseNs: 55, breakImpulseNs: 145 },
    object: lidObj,
    role: "crate_lid",
  };

  const doorCols: KhrColliderSpec[] = [
    {
      shape: { type: "box", size: [0.66, 0.52, 0.06] },
      localPosition: [0, 0, 0],
      localQuaternion: [0, 0, 0, 1],
      friction: 0.55,
      collisionGroups: ATTACHED_PANEL_INTERACTION_GROUPS,
    },
  ];
  const doorMass = 2.8;
  const doorSolved = resolveBodyMassFromColliders(doorCols, doorMass, null, null, "crate_door");
  const doorBody: KhrBodySpec = {
    nodeName: "crate_door",
    isKinematic: false,
    hasExplicitMotion: true,
    mass: doorMass,
    centerOfMass: doorSolved.centerOfMass,
    inertiaDiagonal: doorSolved.inertiaDiagonal,
    inertiaOrientation: doorSolved.inertiaOrientation,
    localPosition: [0, 0, 0.39],
    localQuaternion: [0, 0, 0, 1],
    colliders: doorCols,
    joint: {
      index: 1,
      nodeName: "crate_door",
      connectedNodeName: "crate_core",
      kind: "revolute",
      axis: [0, 1, 0],
      limits: [0, 1.4],
      enableCollision: false,
      drive: latchDrive,
      drives: [latchDrive],
      anchor1: [0, 0, 0.39],
      anchor2: [0, 0, 0],
      role: "crate_door",
    },
    breakaway: { latchImpulseNs: 55, breakImpulseNs: 145 },
    object: doorObj,
    role: "crate_door",
  };

  return {
    scene,
    bodies: [coreBody, lidBody, doorBody],
    wheels: [],
    propellers: [],
    sockets: {},
    socketPoses: {},
    totalDynamicMass: coreMass + lidMass + doorMass,
    centerOfMass: [0, 0.04, 0.02],
  };
}

/** Acquires a fresh mountable clone of any built-in Kolmo Silo reference bundle */
export function acquireBuiltInSiloBundle(silo: KolmoSiloKind): KhrAssetBundle {
  switch (silo) {
    case "garage": {
      const car = cloneKhrBundle(createMathCarTemplateBundle());
      car.scene.userData = { ...(car.scene.userData ?? {}), silo: "garage", label: "KHR-GT380" };
      return car;
    }
    case "hangar":
      return cloneKhrBundle(createHangarVtolBundle());
    case "marina":
      return cloneKhrBundle(createMarinaSpeedboatBundle());
    case "armory":
      return cloneKhrBundle(createArmoryCarbineBundle());
    case "melee":
      return cloneKhrBundle(createMeleeShockBladeBundle());
    case "c12":
      return cloneKhrBundle(createProvingRangeTargetBundle());
  }
}

/* ── 6. Deterministic Combat Kinematics & Spatial Silo Hub Layout ─────────── */

export interface MeleeSwingPose {
  readonly phase: "idle" | "windup" | "active" | "recovery";
  /** Normalized `[0..1]` progress across the total `0.38s` strike cycle */
  readonly progress: number;
  /** True strictly during the `0.09s..0.22s` active cutting window */
  readonly activeHitWindow: boolean;
  /** Right-hand local Euler angles `[rx, ry, rz]` in radians */
  readonly handRotation: [number, number, number];
  /** Right-hand local offset `[x, y, z]` in metres relative to actor hip/shoulder */
  readonly handOffset: [number, number, number];
}

export const MELEE_CYCLE_DURATION_S = 0.38;

/**
 * Evaluates readable 3-phase melee attack kinematics (`windup -> active -> recovery`)
 * for handheld `Melee` Silo weapons.
 */
export function evaluateMeleeSwingKinematics(elapsedSinceTriggerS: number): MeleeSwingPose {
  if (elapsedSinceTriggerS < 0 || elapsedSinceTriggerS >= MELEE_CYCLE_DURATION_S) {
    return {
      phase: "idle",
      progress: 0,
      activeHitWindow: false,
      handRotation: [0.42, -0.18, -0.22],
      handOffset: [-0.36, 0.26, 0.36],
    };
  }

  const p = elapsedSinceTriggerS / MELEE_CYCLE_DURATION_S;

  if (elapsedSinceTriggerS < 0.09) {
    // Phase 1: Windup (draw blade high & wide to right shoulder)
    const t = elapsedSinceTriggerS / 0.09;
    const ease = t * t * (3 - 2 * t);
    return {
      phase: "windup",
      progress: p,
      activeHitWindow: false,
      handRotation: [
        THREE.MathUtils.lerp(0.42, -0.55, ease),
        THREE.MathUtils.lerp(-0.18, -0.95, ease),
        THREE.MathUtils.lerp(-0.22, -0.78, ease),
      ],
      handOffset: [
        THREE.MathUtils.lerp(-0.28, -0.44, ease),
        THREE.MathUtils.lerp(0.22, 0.54, ease),
        THREE.MathUtils.lerp(0.34, 0.16, ease),
      ],
    };
  }

  if (elapsedSinceTriggerS < 0.22) {
    // Phase 2: Active diagonal cleave across +Z front arc (`-X` right -> `+X` left)
    const t = (elapsedSinceTriggerS - 0.09) / 0.13;
    const snap = 1 - Math.pow(1 - t, 2.4);
    return {
      phase: "active",
      progress: p,
      activeHitWindow: true,
      handRotation: [
        THREE.MathUtils.lerp(-0.55, 1.28, snap),
        THREE.MathUtils.lerp(-0.95, 1.05, snap),
        THREE.MathUtils.lerp(-0.78, 0.85, snap),
      ],
      handOffset: [
        THREE.MathUtils.lerp(-0.44, 0.36, snap),
        THREE.MathUtils.lerp(0.54, 0.08, snap),
        THREE.MathUtils.lerp(0.16, 0.58, snap),
      ],
    };
  }

  // Phase 3: Recovery settle back to guard stance
  const t = (elapsedSinceTriggerS - 0.22) / 0.16;
  const ease = t * t * (3 - 2 * t);
  return {
    phase: "recovery",
    progress: p,
    activeHitWindow: false,
    handRotation: [
      THREE.MathUtils.lerp(1.28, 0.42, ease),
      THREE.MathUtils.lerp(1.05, -0.18, ease),
      THREE.MathUtils.lerp(0.85, -0.22, ease),
    ],
    handOffset: [
      THREE.MathUtils.lerp(0.36, -0.28, ease),
      THREE.MathUtils.lerp(0.08, 0.22, ease),
      THREE.MathUtils.lerp(0.58, 0.34, ease),
    ],
  };
}

/** Computes linear momentum impulse `[ix, iy, iz]` (`N·s`) delivered by an Armory kinetic slug */
export function computeKineticSlugImpulse(
  dir: readonly [number, number, number],
  impulseMagnitudeNs = 340,
): [number, number, number] {
  const len = Math.hypot(dir[0], dir[1], dir[2]) || 1;
  const s = impulseMagnitudeNs / len;
  return [dir[0] * s, dir[1] * s, dir[2] * s];
}

export interface SiloStationPose {
  readonly pos: [number, number, number];
  readonly rotY: number;
}

export interface SiloHubLayout {
  readonly actorSpawn: [number, number, number];
  readonly garageCar: SiloStationPose;
  readonly hangarVtol: SiloStationPose;
  readonly marinaBoat: SiloStationPose | null;
  readonly rangeTargets: readonly SiloStationPose[];
}

/**
 * Computes grounded, non-overlapping world poses around the active topology's spawn point
 * for the persistent Garage Car, Hangar VTOL, Marina Speedboat, and Armory/Melee Range Targets.
 */
export function computeSiloHubLayout(
  spawnPoint: readonly [number, number, number],
  boatSpawn: { readonly pos: readonly [number, number, number]; readonly rotY: number } | null,
  sampleGround: (x: number, z: number) => number,
  mode: MapTopology,
): SiloHubLayout {
  const [sx, sy, sz] = spawnPoint;

  if (mode === "planet") {
    return {
      actorSpawn: [sx + 3.4, sy + 1.5, sz + 1.2],
      garageCar: { pos: [sx, sy, sz], rotY: 0 },
      hangarVtol: { pos: [sx - 7.5, sy + 0.6, sz + 3.5], rotY: 0.35 },
      marinaBoat: boatSpawn
        ? { pos: [boatSpawn.pos[0], boatSpawn.pos[1], boatSpawn.pos[2]], rotY: boatSpawn.rotY }
        : null,
      rangeTargets: [],
    };
  }

  const groundAt = (x: number, z: number) => Math.max(WATER_LEVEL + 0.45, sampleGround(x, z));

  const carY = groundAt(sx, sz) + 0.14;
  const vtolX = sx + 10.5;
  const vtolZ = sz + 4.0;
  const vtolY = groundAt(vtolX, vtolZ) + 0.18;

  const actorX = sx + 4.2;
  const actorZ = sz - 1.8;
  const actorY = groundAt(actorX, actorZ) + 1.35;

  const rangeBaseX = sx - 9.0;
  const rangeBaseZ = sz + 9.5;
  const rangeTargets: SiloStationPose[] = [-2.6, 0, 2.6].map((dx) => {
    const tx = rangeBaseX + dx;
    const tz = rangeBaseZ;
    return {
      pos: [tx, groundAt(tx, tz), tz] as [number, number, number],
      rotY: Math.atan2(actorX - tx, actorZ - tz),
    };
  });

  const fallbackBoat =
    mode === "island"
      ? { pos: [320, WATER_LEVEL + 0.24, 2240] as const, rotY: 0.25 }
      : mode === "c12"
        ? { pos: [-160, WATER_LEVEL + 0.24, 138] as const, rotY: 0 }
        : mode === "racetrack"
          ? { pos: [0, WATER_LEVEL + 0.24, 445] as const, rotY: 0 }
          : null;
  const activeBoat = boatSpawn ?? fallbackBoat;

  let marinaBoat: SiloStationPose | null = null;
  if ((mode === "island" || mode === "c12" || mode === "racetrack") && activeBoat) {
    marinaBoat = {
      pos: [activeBoat.pos[0], WATER_LEVEL + 0.24, activeBoat.pos[2]],
      rotY: activeBoat.rotY,
    };
  }

  return {
    actorSpawn: [actorX, actorY, actorZ],
    garageCar: { pos: [sx, carY, sz], rotY: 0 },
    hangarVtol: { pos: [vtolX, vtolY, vtolZ], rotY: -0.35 },
    marinaBoat,
    rangeTargets,
  };
}

/**
 * Serializes any built-in or modified Silo `KhrAssetBundle` into a spec-valid Khronos `.glb`
 * (`KHR_physics_rigid_bodies`, `OMI_vehicle_wheel`, `OMI_vehicle_thruster`, and `extras.silo`)
 * so round-trip `loadKhrGlb(await exportSiloBundleToGlb(bundle))` preserves every silo capability.
 */
export async function exportSiloBundleToGlb(bundle: KhrAssetBundle): Promise<Uint8Array> {
  const classification = classifyKhrSiloBundle(bundle);
  const specs: KhrExportNodeSpec[] = [];

  for (const b of bundle.bodies) {
    const firstCol = b.colliders[0];
    const spec: KhrExportNodeSpec = {
      nodeName: b.nodeName,
      motion: {
        isKinematic: b.isKinematic,
        ...(b.isKinematic ? {} : { mass: b.mass, centerOfMass: b.centerOfMass }),
      },
      extras: {
        ...(b.role ? { role: b.role } : {}),
        ...(b.breakaway ? { khrBreakaway: b.breakaway } : {}),
      },
    };
    if (firstCol && firstCol.shape.type !== "convexHull" && firstCol.shape.type !== "trimesh") {
      spec.collider = {
        shape: firstCol.shape,
        friction: firstCol.friction,
        restitution: firstCol.restitution,
      };
    } else if (firstCol && firstCol.shape.type === "convexHull") {
      spec.collider = {
        meshNodeName: firstCol.shape.meshNodeName,
        convexHull: true,
        friction: firstCol.friction,
      };
    }
    if (b.joint) {
      spec.joint = {
        connectedNodeName: b.joint.connectedNodeName,
        kind: b.joint.kind,
        axis: b.joint.axis,
        limits: b.joint.limits,
        enableCollision: b.joint.enableCollision,
        drive: b.joint.drive,
      };
    }
    specs.push(spec);
  }

  for (const w of bundle.wheels) {
    specs.push({
      nodeName: w.nodeName,
      wheel: {
        radius: w.radius,
        width: w.width,
        steering: w.steer,
        propulsion: w.drive,
        maxSteeringAngle: w.maxSteeringAngle,
        suspensionTravel: w.travel,
      },
      extras: {
        ecctrlWheel: {
          steer: w.steer,
          drive: w.drive,
          brake: w.brake,
          travel: w.travel,
          sag: w.sag,
          tireGripFactor: w.tireGripFactor,
        },
      },
    });
  }

  for (const p of bundle.propellers) {
    specs.push({
      nodeName: p.nodeName,
      thruster: {
        maxForce: p.maxThrust,
      },
      extras: {
        ecctrlPropeller: {
          maxThrust: p.maxThrust,
          torqueRatio: p.torqueRatio,
          invertThrust: p.invertThrust,
          invertTorque: p.invertTorque,
          spinVisual: p.spinVisual,
          boostMultiplier: p.boostMultiplier,
        },
      },
    });
  }

  // Ensure authored sockets exist as child nodes if not already present in scene
  const tempSocketNodes: THREE.Object3D[] = [];
  for (const [sockName, sockPose] of Object.entries(bundle.socketPoses)) {
    const nodeName = `Socket_${sockName}`;
    if (!bundle.scene.getObjectByName(nodeName)) {
      const parent =
        (sockPose.parentPartName && bundle.scene.getObjectByName(sockPose.parentPartName)) ||
        bundle.scene;
      const obj = new THREE.Object3D();
      obj.name = nodeName;
      obj.position.set(...sockPose.position);
      obj.quaternion.set(...sockPose.quaternion);
      obj.userData = { socketName: sockName };
      parent.add(obj);
      tempSocketNodes.push(obj);
    }
  }

  try {
    const ab = await exportKhrGlb(bundle.scene, specs, {
      silo: classification.silo,
      label: classification.label,
      ...(bundle.scene.userData?.watercraft ? { watercraft: true } : {}),
      ...(bundle.tune ? { khrCarTune: bundle.tune } : {}),
      ...(bundle.droneTune ? { khrDroneTune: bundle.droneTune } : {}),
      ...(bundle.flightTune ? { khrFlightTune: bundle.flightTune } : {}),
    });
    return new Uint8Array(ab);
  } finally {
    for (const n of tempSocketNodes) {
      n.parent?.remove(n);
    }
  }
}
