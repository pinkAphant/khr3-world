import React, { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { useThree } from "@react-three/fiber";
import { CuboidCollider, RigidBody } from "@react-three/rapier";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import {
  buildRciZonePreviewLayout,
  type PlannedRciNetwork,
  type RciGlbPlacement,
  type SnappedRciZoneBox,
} from "../core/rciZoning";
import type { RciArchetype } from "../types/protocol";

const NOOP_RAYCAST = () => null;
const _dummy = new THREE.Object3D();
const _color = new THREE.Color();

export const RCI_ARCHETYPE_HEX: Record<RciArchetype, string> = {
  residential: "#22c55e",
  commercial: "#3b82f6",
  industrial: "#eab308",
};

export interface BakedRciGlbTemplate {
  readonly asset: string;
  readonly opaqueGeo: THREE.BufferGeometry | null;
  readonly opaqueMat: THREE.MeshStandardMaterial | null;
  readonly emissiveGeo: THREE.BufferGeometry | null;
  readonly emissiveMat: THREE.MeshStandardMaterial | null;
  readonly glassGeo: THREE.BufferGeometry | null;
  readonly glassMat: THREE.MeshStandardMaterial | null;
}

const _glbLoader = new GLTFLoader();
const _templateCache = new Map<string, BakedRciGlbTemplate>();
const _inflightPromises = new Map<string, Promise<BakedRciGlbTemplate | null>>();

export function getCachedRciGlbTemplate(asset: string): BakedRciGlbTemplate | undefined {
  return _templateCache.get(asset);
}

function sanitizeAndBakeChildGeometry(
  mesh: THREE.Mesh,
  r: number,
  g: number,
  b: number,
): THREE.BufferGeometry | null {
  const src = mesh.geometry;
  if (!src || !src.getAttribute("position")) return null;

  const baked = src.index ? src.toNonIndexed() : src.clone();
  baked.applyMatrix4(mesh.matrixWorld);
  if (!baked.getAttribute("normal")) {
    baked.computeVertexNormals();
  }

  // Strip optional UV/tangent attributes so all sub-meshes in the GLB merge cleanly
  for (const attrName of Object.keys(baked.attributes)) {
    if (attrName !== "position" && attrName !== "normal") {
      baked.deleteAttribute(attrName);
    }
  }
  baked.morphAttributes = {};

  const count = baked.getAttribute("position").count;
  const colors = new Float32Array(count * 3);
  const existingColor = src.getAttribute("color");
  for (let i = 0; i < count; i++) {
    const vr = existingColor ? existingColor.getX(i) * r : r;
    const vg = existingColor ? existingColor.getY(i) * g : g;
    const vb = existingColor ? existingColor.getZ(i) * b : b;
    colors[i * 3] = vr;
    colors[i * 3 + 1] = vg;
    colors[i * 3 + 2] = vb;
  }
  baked.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  return baked;
}

function loadBakedRciGlbTemplate(asset: string): Promise<BakedRciGlbTemplate | null> {
  const cached = _templateCache.get(asset);
  if (cached) return Promise.resolve(cached);

  const existing = _inflightPromises.get(asset);
  if (existing) return existing;

  const url = `/assets/glb/${asset}`;
  const promise = new Promise<BakedRciGlbTemplate | null>((resolve) => {
    _glbLoader.load(
      url,
      (gltf) => {
        gltf.scene.updateMatrixWorld(true);

        const opaqueParts: THREE.BufferGeometry[] = [];
        const emissiveParts: THREE.BufferGeometry[] = [];
        const glassParts: THREE.BufferGeometry[] = [];

        let roughSum = 0;
        let metalSum = 0;
        let opaqueCount = 0;

        gltf.scene.traverse((obj) => {
          const mesh = obj as THREE.Mesh;
          if (!mesh.isMesh || !mesh.geometry) return;
          const rawMat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
          const stdMat = rawMat as THREE.MeshStandardMaterial | undefined;

          const baseCol = stdMat?.color ?? _color.setRGB(0.75, 0.75, 0.75);
          const emCol = stdMat?.emissive;
          const emInt = stdMat?.emissiveIntensity ?? 1.0;
          const isTransparent = Boolean(stdMat?.transparent && (stdMat.opacity ?? 1) < 0.96);
          const hasEmissive = Boolean(
            emCol && (emCol.r * emInt + emCol.g * emInt + emCol.b * emInt > 0.03),
          );

          if (isTransparent) {
            const part = sanitizeAndBakeChildGeometry(mesh, baseCol.r, baseCol.g, baseCol.b);
            if (part) glassParts.push(part);
          } else if (hasEmissive && emCol) {
            const er = Math.min(1.5, baseCol.r * 0.35 + emCol.r * emInt);
            const eg = Math.min(1.5, baseCol.g * 0.35 + emCol.g * emInt);
            const eb = Math.min(1.5, baseCol.b * 0.35 + emCol.b * emInt);
            const part = sanitizeAndBakeChildGeometry(mesh, er, eg, eb);
            if (part) emissiveParts.push(part);
          } else {
            const part = sanitizeAndBakeChildGeometry(mesh, baseCol.r, baseCol.g, baseCol.b);
            if (part) {
              opaqueParts.push(part);
              roughSum += stdMat?.roughness ?? 0.78;
              metalSum += stdMat?.metalness ?? 0.12;
              opaqueCount++;
            }
          }
        });

        const mergeAndDispose = (parts: THREE.BufferGeometry[]): THREE.BufferGeometry | null => {
          if (parts.length === 0) return null;
          const merged = parts.length === 1 ? parts[0]!.clone() : mergeGeometries(parts, false);
          for (const p of parts) p.dispose();
          merged?.computeBoundingSphere();
          return merged ?? null;
        };

        const opaqueGeo = mergeAndDispose(opaqueParts);
        const emissiveGeo = mergeAndDispose(emissiveParts);
        const glassGeo = mergeAndDispose(glassParts);

        const avgRough = opaqueCount > 0 ? roughSum / opaqueCount : 0.78;
        const avgMetal = opaqueCount > 0 ? Math.min(0.65, metalSum / opaqueCount) : 0.12;

        const template: BakedRciGlbTemplate = {
          asset,
          opaqueGeo,
          opaqueMat: opaqueGeo
            ? new THREE.MeshStandardMaterial({
                vertexColors: true,
                roughness: avgRough,
                metalness: avgMetal,
              })
            : null,
          emissiveGeo,
          emissiveMat: emissiveGeo
            ? new THREE.MeshStandardMaterial({
                vertexColors: true,
                emissive: new THREE.Color("#ffffff"),
                emissiveIntensity: 0.45,
                roughness: 0.32,
                metalness: 0.1,
              })
            : null,
          glassGeo,
          glassMat: glassGeo
            ? new THREE.MeshStandardMaterial({
                vertexColors: true,
                transparent: true,
                opacity: 0.46,
                roughness: 0.14,
                metalness: 0.28,
                depthWrite: false,
              })
            : null,
        };

        _templateCache.set(asset, template);
        _inflightPromises.delete(asset);
        resolve(template);
      },
      undefined,
      () => {
        _inflightPromises.delete(asset);
        resolve(null);
      },
    );
  });

  _inflightPromises.set(asset, promise);
  return promise;
}

function InstancedAssetLayer({
  geometry,
  material,
  placements,
  castShadow,
  receiveShadow,
  renderOrder = 0,
}: {
  geometry: THREE.BufferGeometry;
  material: THREE.Material;
  placements: readonly RciGlbPlacement[];
  castShadow: boolean;
  receiveShadow: boolean;
  renderOrder?: number;
}) {
  const meshRef = useRef<THREE.InstancedMesh>(null);
  const { invalidate } = useThree();

  useEffect(() => {
    const mesh = meshRef.current;
    if (!mesh || placements.length === 0) return;
    mesh.count = placements.length;
    for (let i = 0; i < placements.length; i++) {
      const p = placements[i]!;
      _dummy.position.set(p.x, p.y, p.z);
      _dummy.rotation.set(0, p.rotY, 0);
      _dummy.scale.set(1, 1, 1);
      _dummy.updateMatrix();
      mesh.setMatrixAt(i, _dummy.matrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();
    invalidate();
  }, [placements, invalidate]);

  if (placements.length === 0) return null;

  return (
    <instancedMesh
      ref={meshRef}
      args={[geometry, material, Math.max(1, placements.length)]}
      castShadow={castShadow}
      receiveShadow={receiveShadow}
      raycast={NOOP_RAYCAST}
      renderOrder={renderOrder}
    />
  );
}

/** Subtle SimCity R/C/I color-coded lot pad markings on the graded ground */
function RciLotGroundPads({ network }: { network: PlannedRciNetwork }) {
  const meshRef = useRef<THREE.InstancedMesh>(null);
  const { invalidate } = useThree();
  const unitPlane = useMemo(() => {
    const g = new THREE.PlaneGeometry(1, 1);
    g.rotateX(-Math.PI * 0.5);
    return g;
  }, []);

  useEffect(() => {
    return () => unitPlane.dispose();
  }, [unitPlane]);

  useEffect(() => {
    const mesh = meshRef.current;
    const overlays = network.lotOverlays;
    if (!mesh || overlays.length === 0) return;
    mesh.count = overlays.length;
    const colors = new Float32Array(overlays.length * 3);

    for (let i = 0; i < overlays.length; i++) {
      const ov = overlays[i]!;
      _dummy.position.set(ov.x, ov.y - 0.014, ov.z);
      _dummy.rotation.set(0, ov.rotY, 0);
      _dummy.scale.set(ov.widthM, 1, ov.depthM);
      _dummy.updateMatrix();
      mesh.setMatrixAt(i, _dummy.matrix);

      _color.set(RCI_ARCHETYPE_HEX[ov.archetype]);
      colors[i * 3] = _color.r;
      colors[i * 3 + 1] = _color.g;
      colors[i * 3 + 2] = _color.b;
    }

    mesh.instanceMatrix.needsUpdate = true;
    mesh.instanceColor = new THREE.InstancedBufferAttribute(colors, 3);
    mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
    invalidate();
  }, [network.lotOverlays, invalidate]);

  if (network.lotOverlays.length === 0) return null;

  return (
    <instancedMesh
      ref={meshRef}
      args={[unitPlane, undefined, Math.max(1, network.lotOverlays.length)]}
      raycast={NOOP_RAYCAST}
      receiveShadow
    >
      <meshStandardMaterial
        color="#ffffff"
        roughness={0.92}
        metalness={0.02}
        transparent
        opacity={0.34}
        depthWrite={false}
        polygonOffset
        polygonOffsetFactor={-1}
        polygonOffsetUnits={-1}
      />
    </instancedMesh>
  );
}

/**
 * High-Performance Instanced SimCity RCI District Renderer + Fixed Rapier Physics Colliders.
 * Batches every unique `/assets/glb/*.glb` across all zoned Residential, Commercial, and Industrial
 * neighborhoods into 1-3 instanced draw calls regardless of district count.
 */
export function RciZoneRenderer({
  network,
  exportGroupRef,
}: {
  network: PlannedRciNetwork;
  exportGroupRef?: React.RefObject<THREE.Group | null>;
}) {
  const [loadRevision, setLoadRevision] = useState(0);
  const { invalidate } = useThree();

  const groupedByAsset = useMemo(() => {
    const groups = new Map<string, RciGlbPlacement[]>();
    for (let i = 0; i < network.instances.length; i++) {
      const inst = network.instances[i]!;
      let arr = groups.get(inst.asset);
      if (!arr) {
        arr = [];
        groups.set(inst.asset, arr);
      }
      arr.push(inst);
    }
    return groups;
  }, [network.instances]);

  useEffect(() => {
    let cancelled = false;
    const missingAssets: string[] = [];
    groupedByAsset.forEach((_list, asset) => {
      if (!_templateCache.has(asset)) {
        missingAssets.push(asset);
      }
    });
    if (missingAssets.length === 0) return;

    for (const asset of missingAssets) {
      void loadBakedRciGlbTemplate(asset).then((tpl) => {
        if (!cancelled && tpl) {
          setLoadRevision((v) => v + 1);
          invalidate();
        }
      });
    }

    return () => {
      cancelled = true;
    };
  }, [groupedByAsset, invalidate]);

  const activeBatches = useMemo(() => {
    const list: Array<{
      asset: string;
      template: BakedRciGlbTemplate;
      placements: RciGlbPlacement[];
      isGroundSlab: boolean;
    }> = [];
    groupedByAsset.forEach((placements, asset) => {
      const template = _templateCache.get(asset);
      if (template && placements.length > 0) {
        const isGroundSlab = asset.startsWith("R_") || asset.startsWith("S_");
        list.push({ asset, template, placements, isGroundSlab });
      }
    });
    return list;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groupedByAsset, loadRevision]);

  if (network.instances.length === 0 && network.colliders.length === 0) {
    return null;
  }

  return (
    <group ref={exportGroupRef} name="SimCityRciDistricts">
      <RciLotGroundPads network={network} />

      {activeBatches.map(({ asset, template, placements, isGroundSlab }) => (
        <React.Fragment key={`${asset}-${placements.length}`}>
          {template.opaqueGeo && template.opaqueMat && (
            <InstancedAssetLayer
              geometry={template.opaqueGeo}
              material={template.opaqueMat}
              placements={placements}
              castShadow={!isGroundSlab}
              receiveShadow
            />
          )}
          {template.emissiveGeo && template.emissiveMat && (
            <InstancedAssetLayer
              geometry={template.emissiveGeo}
              material={template.emissiveMat}
              placements={placements}
              castShadow={false}
              receiveShadow={false}
            />
          )}
          {template.glassGeo && template.glassMat && (
            <InstancedAssetLayer
              geometry={template.glassGeo}
              material={template.glassMat}
              placements={placements}
              castShadow={false}
              receiveShadow={false}
              renderOrder={4}
            />
          )}
        </React.Fragment>
      ))}

      {network.colliders.length > 0 && (
        <RigidBody type="fixed" colliders={false} friction={0.88}>
          {network.colliders.map((col, idx) => (
            <CuboidCollider
              key={`${col.zoneId}-${idx}`}
              args={[col.hx, col.hy, col.hz]}
              position={[col.x, col.y, col.z]}
              rotation={[0, col.rotY, 0]}
            />
          ))}
        </RigidBody>
      )}
    </group>
  );
}

/**
 * Live SimCity C12 Cyclotomic Snap Drag-Box Preview:
 * Visualizes the exact 6m C12 street lanes, 3m sidewalks, and color-coded R/C/I buildable lots
 * snapped to the active 30° `SO(3)` cyclotomic lattice while hovering or dragging the mouse.
 */
export function RciZoneDragPreview({
  box,
  archetype,
  groundY,
}: {
  box: SnappedRciZoneBox;
  archetype: RciArchetype;
  groundY: number;
}) {
  const meshRef = useRef<THREE.InstancedMesh>(null);
  const { invalidate } = useThree();

  const cells = useMemo(() => buildRciZonePreviewLayout(box), [box]);

  const tileGeo = useMemo(() => {
    const g = new THREE.PlaneGeometry(5.65, 5.65);
    g.rotateX(-Math.PI * 0.5);
    return g;
  }, []);

  const borderGeo = useMemo(() => {
    const hw = box.widthM * 0.5;
    const hd = box.depthM * 0.5;
    const pts = [
      new THREE.Vector3(-hw, 0, -hd),
      new THREE.Vector3(hw, 0, -hd),
      new THREE.Vector3(hw, 0, hd),
      new THREE.Vector3(-hw, 0, hd),
      new THREE.Vector3(-hw, 0, -hd),
    ];
    return new THREE.BufferGeometry().setFromPoints(pts);
  }, [box.widthM, box.depthM]);

  useEffect(() => {
    return () => {
      tileGeo.dispose();
    };
  }, [tileGeo]);

  useEffect(() => {
    return () => {
      borderGeo.dispose();
    };
  }, [borderGeo]);

  useEffect(() => {
    const mesh = meshRef.current;
    if (!mesh || cells.length === 0) return;
    mesh.count = cells.length;
    const colors = new Float32Array(cells.length * 3);
    const lotHex = RCI_ARCHETYPE_HEX[archetype];

    for (let i = 0; i < cells.length; i++) {
      const cell = cells[i]!;
      _dummy.position.set(cell.x, groundY + 0.24, cell.z);
      _dummy.rotation.set(0, cell.rotY, 0);
      _dummy.scale.set(1, 1, 1);
      _dummy.updateMatrix();
      mesh.setMatrixAt(i, _dummy.matrix);

      if (cell.role === "street") {
        _color.set("#38bdf8");
      } else if (cell.role === "sidewalk") {
        _color.set("#e2e8f0");
      } else {
        _color.set(lotHex);
      }
      colors[i * 3] = _color.r;
      colors[i * 3 + 1] = _color.g;
      colors[i * 3 + 2] = _color.b;
    }

    mesh.instanceMatrix.needsUpdate = true;
    mesh.instanceColor = new THREE.InstancedBufferAttribute(colors, 3);
    mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
    invalidate();
  }, [cells, archetype, groundY, invalidate]);

  const borderColor = RCI_ARCHETYPE_HEX[archetype];

  const borderMat = useMemo(
    () => new THREE.LineBasicMaterial({ color: borderColor }),
    [borderColor],
  );

  useEffect(() => {
    return () => {
      borderMat.dispose();
    };
  }, [borderMat]);

  const borderLine = useMemo(() => {
    const ln = new THREE.Line(borderGeo, borderMat);
    ln.raycast = NOOP_RAYCAST;
    return ln;
  }, [borderGeo, borderMat]);

  return (
    <group name="RciZoneDragPreview">
      <instancedMesh
        ref={meshRef}
        args={[tileGeo, undefined, Math.max(1, cells.length)]}
        raycast={NOOP_RAYCAST}
        renderOrder={6}
      >
        <meshBasicMaterial
          color="#ffffff"
          transparent
          opacity={0.48}
          depthWrite={false}
        />
      </instancedMesh>

      <primitive
        object={borderLine}
        position={[box.cx, groundY + 0.35, box.cz]}
        rotation={[0, box.yawRad, 0]}
      />
    </group>
  );
}
