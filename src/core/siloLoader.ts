import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import {
  cloneKhrBundle,
  ensureHeadlessFileReader,
  loadKhrGlb,
  resolveBodyMassFromColliders,
  type KhrAssetBundle,
  type KhrBodySpec,
  type KhrColliderSpec,
} from "@khr3/core";
import {
  bakeExplicitSiTransform,
  inspectAndNormalizeSiAsset,
  validateSiScene,
  type SiGateResult,
  type SiSourceUnit,
} from "@khr3/core/gate";
import { classifyKhrSiloBundle, type KolmoSiloClassification } from "./kolmoSilos";

const KOLMO_TEX_SLOTS = [
  "map",
  "emissiveMap",
  "roughnessMap",
  "metalnessMap",
  "aoMap",
  "alphaMap",
] as const;

export interface CuratedPublicGlbEntry {
  readonly fileName: string;
  readonly label: string;
  readonly category: "vehicle" | "c12_street" | "flora" | "prop";
}

/**
 * Curated quick-pick entries from `/public/assets/glb/` (hosted locally at `/assets/glb/<fileName>`).
 */
export const CURATED_PUBLIC_GLB_CATALOG: readonly CuratedPublicGlbEntry[] = [
  { fileName: "veh_coupe_group_b.glb", label: "Group B Rally Coupe", category: "vehicle" },
  { fileName: "veh_crown_vic_98.glb", label: "98 Crown Interceptor", category: "vehicle" },
  { fileName: "veh_pickup_4x4.glb", label: "4x4 Utility Pickup", category: "vehicle" },
  { fileName: "veh_derby_firetruck_2p.glb", label: "Derby Firetruck 2P", category: "vehicle" },
  { fileName: "veh_derby_racer_1p.glb", label: "Derby Open-Wheel 1P", category: "vehicle" },
  { fileName: "L_LightPole_12gon.glb", label: "C12 12-gon Light Pole", category: "c12_street" },
  { fileName: "R_Intersection_6x6.glb", label: "C12 6x6 Intersection", category: "c12_street" },
  { fileName: "R_Crosswalk_6x6.glb", label: "C12 6x6 Crosswalk", category: "c12_street" },
  { fileName: "S_Corner_12gon_R3.glb", label: "C12 12-gon Sidewalk Corner", category: "c12_street" },
  { fileName: "tree_pine_umbrella_3x3.glb", label: "Umbrella Pine 3x3", category: "flora" },
  { fileName: "arcane_swirling_portal_arch.glb", label: "Portal Arch Monument", category: "prop" },
  { fileName: "airlock_exhaust_scrubber_stack.glb", label: "Industrial Scrubber Stack", category: "prop" },
];

export interface StagedWorldGlb {
  readonly fileName: string;
  readonly cleanStem: string;
  readonly rawBytes: ArrayBuffer;
  readonly bundle: KhrAssetBundle;
  readonly classification: KolmoSiloClassification;
  readonly gateReport: SiGateResult;
  readonly sizeM: [number, number, number];
  readonly minY: number;
  readonly hasNonUnitScale: boolean;
  readonly siRangeValid: boolean;
  readonly hasPhysicsCapabilities: boolean;
}

export interface WorldGlbMountOptions {
  /**
   * Explicit SI unit conversion (`"cm"`, `"mm"`, `"in"`, `"ft"`, `"m"`).
   * When `null` or `undefined`, preserves the asset's authored meter dimensions without silent rescaling.
   */
  readonly explicitUnit?: SiSourceUnit | null;
  /**
   * Opt-in aesthetic restyle to flat-shaded + `NearestFilter` textures.
   * Defaults to `false` so imported creator `.glb` materials remain untouched unless explicitly requested.
   */
  readonly applyFlatRgb555?: boolean;
}

/**
 * Opt-in helper enforcing Kolmo flat-lit + crisp `NearestFilter` styling across a `THREE.Object3D`.
 * Used for `@khr3/world`'s built-in procedural assets or when explicitly toggled on in the SI Gate Inspector.
 */
export function applyKolmoFlatStyle<T extends THREE.Object3D>(root: T): T {
  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const mat of mats) {
      if (!mat) continue;
      if ("flatShading" in mat && !(mat as { flatShading: boolean }).flatShading) {
        (mat as THREE.MeshStandardMaterial).flatShading = true;
        mat.needsUpdate = true;
      }
      const matRec = mat as unknown as Record<string, unknown>;
      for (const slot of KOLMO_TEX_SLOTS) {
        const tex = matRec[slot];
        if (tex instanceof THREE.Texture) {
          tex.magFilter = THREE.NearestFilter;
          tex.minFilter = THREE.NearestMipmapLinearFilter;
          tex.anisotropy = 1;
          tex.needsUpdate = true;
        }
      }
    }
  });
  return root;
}

function toArrayBuffer(bytes: ArrayBuffer | Uint8Array): ArrayBuffer {
  if (bytes instanceof Uint8Array) {
    return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  }
  return bytes;
}

function detectNonUnitScale(root: THREE.Object3D): boolean {
  root.updateMatrixWorld(true);
  let nonUnit = false;
  const s = new THREE.Vector3();
  root.traverse((obj) => {
    if (nonUnit) return;
    obj.matrixWorld.decompose(new THREE.Vector3(), new THREE.Quaternion(), s);
    if (
      Math.abs(s.x - 1) > 1e-4 ||
      Math.abs(s.y - 1) > 1e-4 ||
      Math.abs(s.z - 1) > 1e-4
    ) {
      nonUnit = true;
    }
  });
  return nonUnit;
}

function measureWorldBounds(root: THREE.Object3D): {
  sizeM: [number, number, number];
  center: [number, number, number];
  minY: number;
} {
  root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(root);
  if (box.isEmpty()) {
    return { sizeM: [1, 1, 1], center: [0, 0.5, 0], minY: 0 };
  }
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  return {
    sizeM: [
      Number(Math.max(0.02, size.x).toFixed(4)),
      Number(Math.max(0.02, size.y).toFixed(4)),
      Number(Math.max(0.02, size.z).toFixed(4)),
    ],
    center: [center.x, center.y, center.z],
    minY: Number(box.min.y.toFixed(4)),
  };
}

function decorateBundleMetadata(bundle: KhrAssetBundle, cleanStem: string): void {
  const ud = { ...((bundle.scene.userData ?? {}) as Record<string, unknown>) };
  if (!ud.label) {
    ud.label = cleanStem;
  }
  if (!ud.silo) {
    if (/boat|yacht|skiff|ship|hull|marina|nautical|jet\s*ski/i.test(cleanStem)) {
      ud.silo = "marina";
    }
  }
  bundle.scene.userData = ud;
  if (!bundle.scene.name) {
    bundle.scene.name = cleanStem.toLowerCase().replace(/\s+/g, "_");
  }

  for (const [k, pose] of Object.entries(bundle.socketPoses)) {
    const m = /^(?:socket|ik)_(.+)$/i.exec(k);
    if (m && m[1]) {
      const shortKey = m[1];
      bundle.socketPoses[shortKey] ??= { ...pose, name: shortKey };
      const lowerKey = shortKey.toLowerCase();
      bundle.socketPoses[lowerKey] ??= { ...pose, name: lowerKey };
    }
  }
}

function ensurePhysicalBodyOnUnriggedBundle(bundle: KhrAssetBundle, cleanStem: string): void {
  if (bundle.bodies.length > 0 || bundle.wheels.length > 0 || bundle.propellers.length > 0) {
    return;
  }
  const bounds = measureWorldBounds(bundle.scene);
  const isStaticStructure =
    /^(R_|S_|L_|tree_|bunker|hangar|garage|building|tower|house|arch|stack|wall|pillar)/i.test(
      bundle.scene.name,
    ) ||
    /road|street|intersection|crosswalk|pole|tree|portal|arch|stack|tower|building/i.test(
      cleanStem,
    );

  const colliders: KhrColliderSpec[] = [
    {
      shape: {
        type: "box",
        size: [
          Math.max(0.08, bounds.sizeM[0]),
          Math.max(0.08, bounds.sizeM[1]),
          Math.max(0.08, bounds.sizeM[2]),
        ],
      },
      localPosition: bounds.center,
      localQuaternion: [0, 0, 0, 1],
      friction: 0.75,
      restitution: 0.08,
    },
  ];

  const vol = bounds.sizeM[0] * bounds.sizeM[1] * bounds.sizeM[2];
  const dynamicMass = isStaticStructure ? 0 : Number(Math.max(4, Math.min(1800, vol * 160)).toFixed(2));
  const rootName = bundle.scene.name || "root_prop";
  const solved = resolveBodyMassFromColliders(
    colliders,
    Math.max(1, dynamicMass),
    bounds.center,
    null,
    rootName,
  );

  const body: KhrBodySpec = {
    nodeName: rootName,
    isKinematic: isStaticStructure,
    hasExplicitMotion: true,
    mass: dynamicMass,
    centerOfMass: solved.centerOfMass,
    inertiaDiagonal: solved.inertiaDiagonal,
    inertiaOrientation: solved.inertiaOrientation,
    localPosition: [0, 0, 0],
    localQuaternion: [0, 0, 0, 1],
    colliders,
    joint: null,
    object: bundle.scene,
    role: isStaticStructure ? "prop_fixed" : "prop_dynamic",
  };

  bundle.bodies.push(body);
  (bundle as { totalDynamicMass: number }).totalDynamicMass = dynamicMass;
  (bundle as { centerOfMass: [number, number, number] }).centerOfMass = solved.centerOfMass;
}

/**
 * Non-destructively loads and inspects any Khronos `.glb` via `@khr3/core` + `@khr3/core/gate`
 * WITHOUT silently rescaling dimensions or rewriting materials.
 */
export async function inspectWorldGlbBytes(
  bytes: ArrayBuffer | Uint8Array,
  fileName = "custom_asset.glb",
): Promise<StagedWorldGlb> {
  ensureHeadlessFileReader();
  const rawBytes = toArrayBuffer(bytes);
  const cleanStem =
    fileName
      .replace(/^.*\//, "")
      .replace(/\.(glb|gltf)$/i, "")
      .replace(/[_-]+/g, " ")
      .trim() || "Custom Asset";

  let bundle: KhrAssetBundle | null = null;
  try {
    bundle = await loadKhrGlb(rawBytes, { dracoDecoderPath: false });
  } catch {
    const loader = new GLTFLoader();
    const gltf = await loader.parseAsync(rawBytes.slice(0), "");
    const root = new THREE.Group();
    root.name = cleanStem.toLowerCase().replace(/\s+/g, "_");
    while (gltf.scene.children.length > 0) {
      root.add(gltf.scene.children[0]!);
    }
    root.userData = { ...(gltf.scene.userData ?? {}) };
    bundle = {
      scene: root,
      bodies: [],
      wheels: [],
      propellers: [],
      sockets: {},
      socketPoses: {},
      totalDynamicMass: 0,
      centerOfMass: [0, 0, 0],
    };
  }

  decorateBundleMetadata(bundle, cleanStem);
  const hasNonUnitScale = detectNonUnitScale(bundle.scene);
  const gateReport = validateSiScene(bundle.scene, { min: 0.02, max: 500 });
  const bounds = measureWorldBounds(bundle.scene);
  const maxExtent = Math.max(bounds.sizeM[0], bounds.sizeM[1], bounds.sizeM[2]);
  const siRangeValid = !hasNonUnitScale && maxExtent >= 0.02 && maxExtent <= 500;
  const hasPhysicsCapabilities =
    bundle.bodies.length > 0 || bundle.wheels.length > 0 || bundle.propellers.length > 0;
  const classification = classifyKhrSiloBundle(bundle);

  return {
    fileName,
    cleanStem,
    rawBytes,
    bundle,
    classification,
    gateReport,
    sizeM: bounds.sizeM,
    minY: bounds.minY,
    hasNonUnitScale,
    siRangeValid,
    hasPhysicsCapabilities,
  };
}

/**
 * Finalizes a staged `.glb` according to explicit creator choices from the SI Gate Inspector:
 * - Applies `bakeExplicitSiTransform` ONLY when `options.explicitUnit` is explicitly requested.
 * - Bakes non-`[1, 1, 1]` node transforms 1:1 into vertex coordinates (zero world-size change)
 *   only when required to satisfy Rapier's identity-scale collider invariant.
 * - Applies `applyKolmoFlatStyle` ONLY when `options.applyFlatRgb555 === true` (default `false`).
 */
export function finalizeWorldGlbMount(
  staged: StagedWorldGlb,
  options: WorldGlbMountOptions = {},
): {
  readonly bundle: KhrAssetBundle;
  readonly classification: KolmoSiloClassification;
  readonly gateNormalized: boolean;
  readonly gateReport: SiGateResult;
} {
  const bundle =
    staged.hasPhysicsCapabilities && !staged.hasNonUnitScale
      ? cloneKhrBundle(staged.bundle)
      : {
          ...staged.bundle,
          scene: staged.bundle.scene.clone(true),
          bodies: staged.bundle.bodies.slice(),
          wheels: staged.bundle.wheels.slice(),
          propellers: staged.bundle.propellers.slice(),
          sockets: { ...staged.bundle.sockets },
          socketPoses: { ...staged.bundle.socketPoses },
        };

  let gateNormalized = false;
  let gateReport = staged.gateReport;

  if (options.explicitUnit) {
    gateReport = bakeExplicitSiTransform(bundle.scene, options.explicitUnit, {
      groundAndCenter: true,
    });
    gateNormalized = true;
    // Clear pre-bake bodies if an explicit unit rescale was requested on an unrigged/raw scene
    if (!staged.hasPhysicsCapabilities) {
      bundle.bodies.length = 0;
    }
  } else if (detectNonUnitScale(bundle.scene)) {
    // 1:1 identity bake: folds node scale into vertices without changing world dimensions (`scaleApplied === 1`)
    gateReport = inspectAndNormalizeSiAsset(
      bundle.scene,
      { min: 0.001, max: 100000 },
      { bake: true, groundAndCenter: false },
    );
    gateNormalized = true;
  }

  decorateBundleMetadata(bundle, staged.cleanStem);
  ensurePhysicalBodyOnUnriggedBundle(bundle, staged.cleanStem);

  if (options.applyFlatRgb555 === true) {
    applyKolmoFlatStyle(bundle.scene);
  }

  const classification = classifyKhrSiloBundle(bundle);
  return {
    bundle,
    classification,
    gateNormalized,
    gateReport,
  };
}

/**
 * Fetches a hosted `.glb` from `/assets/glb/<fileName>` and stages it for the SI Gate Inspector.
 */
export async function fetchPublicWorldGlb(fileName: string): Promise<StagedWorldGlb> {
  const cleanName = fileName.replace(/^\/+/, "").replace(/^assets\/glb\//, "");
  const res = await fetch(`/assets/glb/${encodeURIComponent(cleanName)}`);
  if (!res.ok) {
    throw new Error(`Failed to fetch /assets/glb/${cleanName} (${res.status})`);
  }
  const buf = await res.arrayBuffer();
  return inspectWorldGlbBytes(buf, cleanName);
}

/**
 * Programmatic `.glb` loader backed strictly by `@khr3/core` + `@khr3/core/gate`.
 * Preserves authored materials and meter scale by default unless `options` explicitly requests unit baking or flat RGB555 styling.
 */
export async function ingestSiloGlbBytes(
  bytes: ArrayBuffer | Uint8Array,
  fileName = "custom_asset.glb",
  options: WorldGlbMountOptions = {},
): Promise<{
  readonly bundle: KhrAssetBundle;
  readonly classification: KolmoSiloClassification;
  readonly gateNormalized: boolean;
  readonly gateReport: SiGateResult;
}> {
  const staged = await inspectWorldGlbBytes(bytes, fileName);
  return finalizeWorldGlbMount(staged, options);
}
