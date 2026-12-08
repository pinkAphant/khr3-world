import * as THREE from "three";
import { loadKhrGlb, type KhrAssetBundle } from "@khr3/core";
import { bakeGateAssetGlb, type GateAssetKind } from "@pinkaphant/kolmo/gate";
import { classifyKhrSiloBundle, type KolmoSiloClassification } from "./kolmoSilos";

const KOLMO_TEX_SLOTS = [
  "map",
  "emissiveMap",
  "roughnessMap",
  "metalnessMap",
  "aoMap",
  "alphaMap",
] as const;

/**
 * Enforces the canonical Kolmo flat-lit + crisp `NearestFilter` visual contract across any
 * `THREE.Object3D` hierarchy (procedurally compiled recipes or imported Khronos `.glb`s).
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

function inferGateKindFromFilename(stem: string): GateAssetKind {
  if (/car|coupe|sedan|truck|buggy|van|rover|kart|rally|gt/i.test(stem)) {
    return "vehicle";
  }
  if (/gun|rifle|carbine|pistol|smg|shotgun|blaster|sword|blade|sabre|axe|knife|hammer|baton/i.test(stem)) {
    return "handheld";
  }
  if (/bunker|hangar|garage|building|tower|house|shed|ramp|bridge/i.test(stem)) {
    return "building";
  }
  if (/crate|barrel|junk|scrap|rock|asteroid/i.test(stem)) {
    return "junk";
  }
  return "prop";
}

/**
 * Loads any Khronos `.glb` binary into a `[1, 1, 1]` SI `KhrAssetBundle` and classifies
 * its target Kolmo Silo (`garage`, `hangar`, `marina`, `armory`, `melee`, `c12`).
 *
 * - Rigged `@khr3/core` `.glb` assets (`KHR_physics_rigid_bodies`, `OMI_vehicle_wheel`,
 *   `OMI_vehicle_thruster`, sockets) mount directly with full joints, wheels, and thrusters.
 * - Unrigged or non-`[1, 1, 1]` raw `.glb` assets automatically pass through
 *   `@pinkaphant/kolmo/gate`'s `bakeGateAssetGlb` to normalize world scale to `[1, 1, 1]` SI
 *   with `minY = 0` and generate physical colliders/sockets.
 */
export async function ingestSiloGlbBytes(
  bytes: ArrayBuffer | Uint8Array,
  fileName = "custom_asset.glb",
): Promise<{
  readonly bundle: KhrAssetBundle;
  readonly classification: KolmoSiloClassification;
  readonly gateNormalized: boolean;
}> {
  const cleanStem =
    fileName
      .replace(/\.(glb|gltf)$/i, "")
      .replace(/[_-]+/g, " ")
      .trim() || "Custom Asset";

  let bundle: KhrAssetBundle | null = null;
  let gateNormalized = false;

  try {
    const loaded = await loadKhrGlb(bytes, { dracoDecoderPath: false });
    const hasCapabilities =
      loaded.bodies.length > 0 || loaded.wheels.length > 0 || loaded.propellers.length > 0;
    if (hasCapabilities) {
      bundle = loaded;
    }
  } catch {
    // Non-[1,1,1] scale or unnormalized raw DCC export -> fall through to Kolmo SI Asset Gate
    bundle = null;
  }

  if (!bundle) {
    const gateKind = inferGateKindFromFilename(cleanStem);
    const ab =
      bytes instanceof Uint8Array
        ? (bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer)
        : bytes;
    const baked = await bakeGateAssetGlb(ab, { kind: gateKind });
    bundle = baked.bundle;
    gateNormalized = true;
  }

  applyKolmoFlatStyle(bundle.scene);

  const ud = (bundle.scene.userData ?? {}) as Record<string, unknown>;
  if (!ud.label) {
    ud.label = cleanStem;
  }
  if (!ud.silo) {
    if (/sword|blade|sabre|axe|knife|hammer|melee|katana/i.test(cleanStem)) {
      ud.silo = "melee";
    } else if (/gun|rifle|carbine|pistol|smg|shotgun|blaster|armory/i.test(cleanStem)) {
      ud.silo = "armory";
    } else if (/boat|yacht|skiff|ship|hull|marina|jet\s*ski/i.test(cleanStem)) {
      ud.silo = "marina";
    } else if (/vtol|drone|heli|copter|plane|jet|fighter|aircraft|hangar/i.test(cleanStem)) {
      ud.silo = "hangar";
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

  const classification = classifyKhrSiloBundle(bundle);
  return { bundle, classification, gateNormalized };
}

