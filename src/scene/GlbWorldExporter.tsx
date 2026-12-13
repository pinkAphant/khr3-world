import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import {
  ensureHeadlessFileReader,
  exportKhrGlb,
  type KhrExportNodeSpec,
} from "@khr3/core";
import { createHeightfieldGeometry } from "../core/heightfield";
import type { BuiltWorld, TerrainChunkBuilt } from "../core/kolmogorov";
import {
  buildNetworkRibbonGeometry,
  buildSplitGoreGeometry,
} from "../core/roadNetwork";
import type { RciGlbPlacement } from "../core/rciZoning";
import type { MapTopology } from "../types/protocol";
import { getCachedRciGlbTemplate } from "./RciZoneRenderer";
import { C12_PIECE_STYLE, createC12PieceGeometry } from "./ZoneStructures";

const _mat4 = new THREE.Matrix4();
const _pos = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _scaleOne = new THREE.Vector3(1, 1, 1);
const _upAxis = new THREE.Vector3(0, 1, 0);
const _tmpCol = new THREE.Color();

function computeChunkBiomeVertexColors(chunk: TerrainChunkBuilt): Float32Array {
  const count = chunk.heights.length;
  const colors = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const h = chunk.heights[i]!;
    const ny = chunk.normals[i * 3 + 1] ?? 1;
    const slope = 1 - Math.max(0, Math.min(1, ny));
    const desert = chunk.biomeData[i * 4] ?? 0;
    const oasis = chunk.biomeData[i * 4 + 1] ?? 0;
    const lake = chunk.biomeData[i * 4 + 2] ?? 0;
    const snow = chunk.biomeData[i * 4 + 3] ?? 0;
    const road = chunk.roadMask[i] ?? 0;
    const scorch = chunk.scorch[i] ?? 0;

    // Base turf / beach
    let r = 0.29;
    let g = 0.44;
    let b = 0.23;

    if (h < 2.2) {
      r = 0.78;
      g = 0.71;
      b = 0.54;
    }

    if (desert > 0.02) {
      r += (0.76 - r) * desert;
      g += (0.61 - g) * desert;
      b += (0.43 - b) * desert;
    }
    if (oasis > 0.02) {
      r += (0.24 - r) * oasis;
      g += (0.49 - g) * oasis;
      b += (0.27 - b) * oasis;
    }
    if (lake > 0.02) {
      r += (0.33 - r) * lake * 0.6;
      g += (0.39 - g) * lake * 0.6;
      b += (0.38 - b) * lake * 0.6;
    }
    if (slope > 0.22) {
      const rockT = Math.min(1, (slope - 0.22) / 0.18);
      const rockR = 0.43 + desert * 0.16;
      const rockG = 0.41 + desert * 0.06;
      const rockB = 0.39;
      r += (rockR - r) * rockT;
      g += (rockG - g) * rockT;
      b += (rockB - b) * rockT;
    }
    if (snow > 0.05 && slope < 0.42) {
      const st = Math.min(1, snow);
      r += (0.91 - r) * st;
      g += (0.94 - g) * st;
      b += (0.98 - b) * st;
    }
    if (road > 0.45) {
      const rt = Math.min(0.75, (road - 0.45) * 1.4);
      r += (0.44 - r) * rt;
      g += (0.42 - g) * rt;
      b += (0.39 - b) * rt;
    }
    if (scorch > 0.1) {
      const ct = Math.min(0.9, scorch);
      r += (0.14 - r) * ct;
      g += (0.13 - g) * ct;
      b += (0.13 - b) * ct;
    }

    colors[i * 3] = r;
    colors[i * 3 + 1] = g;
    colors[i * 3 + 2] = b;
  }
  return colors;
}

function createFallbackAssetGeometry(asset: string): THREE.BufferGeometry {
  let w = 2.6;
  let h = 2.6;
  let d = 2.6;
  let yOff = 1.3;
  let hex = "#94a3b8";

  if (asset.startsWith("R_")) {
    w = 6.0;
    h = 0.12;
    d = 6.0;
    yOff = 0.0;
    hex = "#2d3239";
  } else if (asset.startsWith("S_")) {
    w = 3.0;
    h = 0.16;
    d = 3.0;
    yOff = 0.04;
    hex = "#9ca3af";
  } else if (asset.includes("9x9")) {
    w = 9.0;
    h = 0.28;
    d = 9.0;
    yOff = 0.14;
    hex = "#8e969f";
  } else if (asset.includes("6x6")) {
    w = 6.0;
    h = asset.includes("floor") || asset.includes("roof") ? 0.28 : 2.8;
    d = 6.0;
    yOff = h * 0.5;
    hex = "#8a99a8";
  } else if (asset.includes("6x3")) {
    w = 6.0;
    h = 3.0;
    d = 3.0;
    yOff = 1.5;
    hex = "#b89f84";
  } else if (asset.includes("wall") || asset.includes("curtain") || asset.includes("door")) {
    w = 3.0;
    h = 3.0;
    d = 0.26;
    yOff = 1.5;
    hex = asset.includes("curtain") ? "#6488a4" : "#bfa88e";
  } else if (asset.includes("roof")) {
    w = 3.0;
    h = 0.45;
    d = 3.0;
    yOff = 0.22;
    hex = "#57606a";
  } else if (asset.startsWith("veh_") || asset.startsWith("roadtrip_")) {
    w = 1.9;
    h = 1.45;
    d = 4.4;
    yOff = 0.72;
    hex = "#cbd5e1";
  }

  const box = new THREE.BoxGeometry(w, h, d);
  box.translate(0, yOff, 0);
  const nonIdx = box.toNonIndexed();
  box.dispose();
  for (const attr of Object.keys(nonIdx.attributes)) {
    if (attr !== "position" && attr !== "normal") {
      nonIdx.deleteAttribute(attr);
    }
  }
  _tmpCol.set(hex);
  const count = nonIdx.getAttribute("position").count;
  const cols = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    cols[i * 3] = _tmpCol.r;
    cols[i * 3 + 1] = _tmpCol.g;
    cols[i * 3 + 2] = _tmpCol.b;
  }
  nonIdx.setAttribute("color", new THREE.BufferAttribute(cols, 3));
  return nonIdx;
}

function sanitizeExportNodeStem(raw: string): string {
  return raw.replace(/\.glb$/i, "").replace(/[^A-Za-z0-9_]/g, "_");
}

export interface WorldExportSceneBuilt {
  root: THREE.Group;
  specs: KhrExportNodeSpec[];
  dispose: () => void;
}

/**
 * Packages the complete active `@khr3/world` scene — biome-colored terrain chunks, spline road & gore
 * ribbons, `@khr3/c12` socket piece batches, and Split-Grammar / SimCity RCI `.glb` city buildings,
 * street tiles, and `KHR_implicit_shapes` box colliders — into a Khronos glTF 2.0 / SimReady scene graph.
 */
export function buildWorldExportScene(params: {
  seed: string;
  mode: MapTopology;
  built: BuiltWorld;
  networkRoadGeo?: THREE.BufferGeometry | null;
  splitGoreGeo?: THREE.BufferGeometry | null;
}): WorldExportSceneBuilt {
  const { seed, mode, built } = params;
  const root = new THREE.Group();
  root.name = `khr3_${mode}_${seed}`;

  const specs: KhrExportNodeSpec[] = [];
  const disposables: Array<THREE.BufferGeometry | THREE.Material> = [];

  // 1. Biome-Colored Terrain Heightfield Chunks
  for (const chunk of built.chunks) {
    const cGeo = createHeightfieldGeometry(
      chunk.heights,
      chunk.size,
      chunk.size,
      chunk.segments,
      chunk.segments,
      "row-major",
    );
    cGeo.setAttribute("normal", new THREE.BufferAttribute(chunk.normals.slice(), 3));
    cGeo.setAttribute(
      "color",
      new THREE.BufferAttribute(computeChunkBiomeVertexColors(chunk), 3),
    );
    const cMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.88,
      metalness: 0.04,
      flatShading: true,
    });
    const cMesh = new THREE.Mesh(cGeo, cMat);
    cMesh.name = `TerrainChunk_${sanitizeExportNodeStem(chunk.key)}`;
    cMesh.position.set(chunk.centerX, 0, chunk.centerZ);
    root.add(cMesh);
    specs.push({
      nodeName: cMesh.name,
      collider: { meshNodeName: cMesh.name, convexHull: false, friction: 0.85 },
    });
    disposables.push(cGeo, cMat);
  }

  // 2. Unified Spline Road Network Ribbon & MUTCD Split Gore Wedges
  const roadSource =
    params.networkRoadGeo ?? buildNetworkRibbonGeometry(built.roadBranches);
  const ownsRoadSource = !params.networkRoadGeo;
  if (roadSource.getAttribute("position") && roadSource.getAttribute("position").count > 0) {
    const rGeo = ownsRoadSource ? roadSource : roadSource.clone();
    const rMat = new THREE.MeshStandardMaterial({
      color: "#282c32",
      roughness: 0.84,
      metalness: 0.05,
      flatShading: true,
    });
    const rMesh = new THREE.Mesh(rGeo, rMat);
    rMesh.name = "RoadSplineRibbon";
    root.add(rMesh);
    specs.push({
      nodeName: "RoadSplineRibbon",
      collider: { meshNodeName: "RoadSplineRibbon", convexHull: false, friction: 0.95 },
    });
    disposables.push(rGeo, rMat);
  } else if (ownsRoadSource) {
    roadSource.dispose();
  }

  const goreSource = params.splitGoreGeo ?? buildSplitGoreGeometry(built.roadGores);
  const ownsGoreSource = !params.splitGoreGeo;
  if (goreSource.getAttribute("position") && goreSource.getAttribute("position").count > 0) {
    const gGeo = ownsGoreSource ? goreSource : goreSource.clone();
    const gMat = new THREE.MeshStandardMaterial({
      color: "#eab308",
      roughness: 0.8,
      flatShading: true,
    });
    const gMesh = new THREE.Mesh(gGeo, gMat);
    gMesh.name = "SplitGoreChevrons";
    root.add(gMesh);
    disposables.push(gGeo, gMat);
  } else if (ownsGoreSource) {
    goreSource.dispose();
  }

  // 3. `@khr3/c12` Socket-Lattice Settlement Batches (`C12Batch_<Kind>`)
  if (built.c12Batches.length > 0) {
    const c12Group = new THREE.Group();
    c12Group.name = "C12SettlementLattice";
    root.add(c12Group);

    for (const batch of built.c12Batches) {
      if (batch.count === 0) continue;
      const baseGeo = createC12PieceGeometry(batch.kind);
      const parts: THREE.BufferGeometry[] = [];
      for (let i = 0; i < batch.count; i++) {
        _mat4.fromArray(batch.matrices, i * 16);
        const instGeo = baseGeo.clone();
        instGeo.applyMatrix4(_mat4);
        parts.push(instGeo);
      }
      baseGeo.dispose();

      const merged = parts.length === 1 ? parts[0]! : mergeGeometries(parts, false);
      if (parts.length > 1) {
        for (const p of parts) p.dispose();
      }
      if (!merged) continue;

      const style = C12_PIECE_STYLE[batch.kind] ?? C12_PIECE_STYLE.Wall;
      const mat = new THREE.MeshStandardMaterial({
        color: style.color,
        roughness: style.roughness,
        metalness: style.metalness,
        flatShading: true,
      });
      const nodeName = `C12Batch_${batch.kind}`;
      const mesh = new THREE.Mesh(merged, mat);
      mesh.name = nodeName;
      c12Group.add(mesh);
      specs.push({
        nodeName,
        collider: { meshNodeName: nodeName, convexHull: false, friction: 0.86 },
      });
      disposables.push(merged, mat);
    }
  }

  // 4. Split-Grammar & SimCity RCI `.glb` Buildings, Streets, Props & Implicit Box Colliders
  if (built.rciNetwork.instances.length > 0 || built.rciNetwork.colliders.length > 0) {
    const cityGroup = new THREE.Group();
    cityGroup.name = "SplitGrammarCities";
    root.add(cityGroup);

    const byAsset = new Map<string, RciGlbPlacement[]>();
    for (let i = 0; i < built.rciNetwork.instances.length; i++) {
      const inst = built.rciNetwork.instances[i]!;
      let list = byAsset.get(inst.asset);
      if (!list) {
        list = [];
        byAsset.set(inst.asset, list);
      }
      list.push(inst);
    }

    const sharedCityMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.78,
      metalness: 0.12,
    });
    disposables.push(sharedCityMat);

    byAsset.forEach((placements, asset) => {
      if (placements.length === 0) return;
      const cachedTpl = getCachedRciGlbTemplate(asset);
      const srcGeo = cachedTpl?.opaqueGeo
        ? cachedTpl.opaqueGeo
        : createFallbackAssetGeometry(asset);
      const ownsSrc = !cachedTpl?.opaqueGeo;

      const bakedParts: THREE.BufferGeometry[] = [];
      for (let i = 0; i < placements.length; i++) {
        const p = placements[i]!;
        _pos.set(p.x, p.y, p.z);
        _quat.setFromAxisAngle(_upAxis, p.rotY);
        _mat4.compose(_pos, _quat, _scaleOne);
        const clone = srcGeo.clone();
        clone.applyMatrix4(_mat4);
        bakedParts.push(clone);
      }
      if (ownsSrc) srcGeo.dispose();

      const merged =
        bakedParts.length === 1 ? bakedParts[0]! : mergeGeometries(bakedParts, false);
      if (bakedParts.length > 1) {
        for (const bp of bakedParts) bp.dispose();
      }
      if (!merged) return;

      const nodeName = `CityAsset_${sanitizeExportNodeStem(asset)}`;
      const mesh = new THREE.Mesh(merged, sharedCityMat);
      mesh.name = nodeName;
      cityGroup.add(mesh);
      disposables.push(merged);
    });

    // Attach KHR_implicit_shapes box collider nodes for building walls & continuous street slabs
    const maxColliderNodes = Math.min(512, built.rciNetwork.colliders.length);
    for (let i = 0; i < maxColliderNodes; i++) {
      const col = built.rciNetwork.colliders[i]!;
      const colNode = new THREE.Object3D();
      const nodeName = `CityCollider_${i}`;
      colNode.name = nodeName;
      colNode.position.set(col.x, col.y, col.z);
      colNode.rotation.set(0, col.rotY, 0);
      cityGroup.add(colNode);
      specs.push({
        nodeName,
        collider: {
          shape: {
            type: "box",
            size: [
              Math.max(0.04, col.hx * 2),
              Math.max(0.04, col.hy * 2),
              Math.max(0.04, col.hz * 2),
            ],
          },
          friction: 0.88,
        },
      });
    }
  }

  root.updateMatrixWorld(true);

  return {
    root,
    specs,
    dispose: () => {
      for (const d of disposables) d.dispose();
    },
  };
}

/**
 * Exports the complete active `@khr3/world` scene (terrain, roads, `@khr3/c12` pieces, and
 * Split-Grammar / RCI `.glb` cities + colliders) to a binary `.glb` `ArrayBuffer`.
 */
export async function exportWorldToKhrGlb(params: {
  seed: string;
  mode: MapTopology;
  built: BuiltWorld;
  networkRoadGeo?: THREE.BufferGeometry | null;
  splitGoreGeo?: THREE.BufferGeometry | null;
}): Promise<ArrayBuffer> {
  ensureHeadlessFileReader();
  const pack = buildWorldExportScene(params);
  try {
    return await exportKhrGlb(pack.root, pack.specs, {
      khr3Seed: params.seed,
      khr3Topology: params.mode,
      c12PieceCount: params.built.c12Pieces.length,
      cityInstanceCount: params.built.rciNetwork.instances.length,
      cityColliderCount: params.built.rciNetwork.colliders.length,
    });
  } finally {
    pack.dispose();
  }
}
