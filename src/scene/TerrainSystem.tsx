import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { type ThreeEvent, useFrame, useThree } from "@react-three/fiber";
import { CuboidCollider, RigidBody, useRapier, type RapierRigidBody } from "@react-three/rapier";
import { acceleratedRaycast, MeshBVH } from "three-mesh-bvh";
import { exportKhrGlb } from "@khr3/core";
import {
  canPlaceWithIndex,
  createPlacementIndex,
  floatToSteps,
  latticePose,
  localSockets,
  MODULE_STEPS,
  poseToFloat,
  poseToJSON,
  SIDE_METRES,
  snapPose,
  socketFor,
  STOREY_METRES,
  toFloat,
  worldSockets,
  type PieceKind,
  type PiecePose,
  type Yaw,
} from "@khr3/c12";
import { maxGrade, roadFromPoints, seedFrom, type V3 } from "@khr3/roads";
import {
  createHeightfieldGeometry,
  patchHeightfieldGeometryRegion,
} from "../core/heightfield";
import {
  applyValheimBrushToChunk,
  evaluateCraterProfile,
  solveC12StructuralCollapse,
} from "../core/destruction";
import {
  buildRiverRibbonGeometry,
  createFacetedCliffOutcropGeometry,
  type CliffOutcropInstance,
  type IslandRiverSpline,
} from "../core/geologySplines";
import {
  CITY_PRESET_LABELS,
  getCityPresetGridDimensions,
} from "../core/cityGenerator";
import {
  buildKolmogorovWorld,
  buildRoadRibbonGeometry,
  CHUNK_SIZE,
  evaluateInfiniteHighwayX,
  evaluateInfiniteHighwayY,
  evaluateWildLand,
  ingestWorkerStreamedChunk,
  sanitizeSeed,
  WATER_LEVEL,
  type InlandWaterBody,
  type TerrainChunkBuilt,
} from "../core/kolmogorov";
import {
  buildNetworkRibbonGeometry,
  buildSplitGoreGeometry,
  sampleRoadPoints,
} from "../core/roadNetwork";
import type {
  TerrainWorkerRequest,
  TerrainWorkerResponse,
} from "../core/terrain.worker";
import {
  applyWorldImpulse,
  DebrisFragmentTrait,
  ecsWorld,
  makeOpId,
  reticleReadoutSink,
  useEditorStore,
} from "../ecs/world";
import {
  createFlatTerrainMaterial,
  createGoreChevronTexture,
  createInlandWaterMaterial,
  createOceanWaterMaterial,
  createRacetrackTexture,
  createRiverWaterMaterial,
  createRoadTexture,
  createTerrainSplatTextures,
} from "../shaders/dcps2Terrain";
import { KhrHeightfield } from "./KhrHeightfield";
import { RciZoneDragPreview, RciZoneRenderer } from "./RciZoneRenderer";
import {
  getC12CyclotomicBasis,
  RCI_CELL_METRES,
  snapRciZoneBoxToC12,
  snapRoadTangentToC12Yaw,
  type SnappedRciZoneBox,
} from "../core/rciZoning";
import {
  C12BatchRenderer,
  C12_PIECE_STYLE,
  createC12PieceGeometry,
  HighwaySplitSigns,
  RacetrackStartGantry,
  ZoneStructure,
} from "./ZoneStructures";

const NOOP_RAYCAST = () => null;
const _centerNdc = new THREE.Vector2(0, 0);
const _raycaster = new THREE.Raycaster();
const _hitPtScratch = new THREE.Vector3();
const _dummyObj = new THREE.Object3D();
const _instColor = new THREE.Color();

interface ChunkRuntimeHandle {
  chunk: TerrainChunkBuilt;
  geometry: THREE.BufferGeometry;
  mesh: THREE.Mesh | null;
  deltaRowHeights: Float32Array;
  scorchWeights: Float32Array;
}

interface TerrainChunkMeshProps {
  chunk: TerrainChunkBuilt;
  material: THREE.ShaderMaterial;
  colliderVersion: number;
  raycastActive: boolean;
  onPointerDown: (e: ThreeEvent<PointerEvent>) => void;
  onPointerMove: (e: ThreeEvent<PointerEvent>) => void;
  registerChunkHandle: (key: string, handle: ChunkRuntimeHandle | null) => void;
}

function TerrainChunkMesh({
  chunk,
  material,
  colliderVersion,
  raycastActive,
  onPointerDown,
  onPointerMove,
  registerChunkHandle,
}: TerrainChunkMeshProps) {
  const meshRef = useRef<THREE.Mesh>(null);
  const deltaHeightsRef = useRef<Float32Array>(new Float32Array(chunk.heights.length));
  const scorchWeightsRef = useRef<Float32Array>(chunk.scorch.slice());

  const geometry = useMemo(() => {
    deltaHeightsRef.current = new Float32Array(chunk.heights.length);
    scorchWeightsRef.current = chunk.scorch.slice();
    const geo = createHeightfieldGeometry(
      chunk.heights,
      chunk.size,
      chunk.size,
      chunk.segments,
      chunk.segments,
      "row-major",
      true,
    );
    geo.setAttribute("normal", new THREE.BufferAttribute(chunk.normals.slice(), 3));
    geo.setAttribute("aRoad", new THREE.BufferAttribute(chunk.roadMask, 1));
    geo.setAttribute("aBiome", new THREE.BufferAttribute(chunk.biomeData, 4));
    geo.setAttribute("aScorch", new THREE.BufferAttribute(scorchWeightsRef.current, 1));
    geo.computeBoundingSphere();
    return geo;
  }, [
    chunk.heights,
    chunk.normals,
    chunk.roadMask,
    chunk.biomeData,
    chunk.scorch,
    chunk.size,
    chunk.segments,
  ]);

  useEffect(() => {
    registerChunkHandle(chunk.key, {
      chunk,
      geometry,
      mesh: meshRef.current,
      deltaRowHeights: deltaHeightsRef.current,
      scorchWeights: scorchWeightsRef.current,
    });
    return () => {
      registerChunkHandle(chunk.key, null);
    };
  }, [chunk, geometry, registerChunkHandle]);

  useEffect(() => {
    const bvhHolder = geometry as unknown as { boundsTree?: MeshBVH };
    if (raycastActive && !bvhHolder.boundsTree) {
      bvhHolder.boundsTree = new MeshBVH(geometry);
    }
  }, [raycastActive, geometry]);

  useEffect(() => {
    return () => {
      (geometry as unknown as { boundsTree?: MeshBVH }).boundsTree = undefined;
      geometry.dispose();
    };
  }, [geometry]);

  return (
    <group position={[chunk.centerX, 0, chunk.centerZ]}>
      <mesh
        ref={meshRef}
        geometry={geometry}
        material={material}
        raycast={raycastActive ? acceleratedRaycast : NOOP_RAYCAST}
        onPointerDown={raycastActive ? onPointerDown : undefined}
        onPointerMove={raycastActive ? onPointerMove : undefined}
        receiveShadow
        castShadow
      />
      <KhrHeightfield
        heights={chunk.rapierHeights}
        segments={chunk.segments}
        size={[chunk.size, chunk.size]}
        friction={0.85}
        version={colliderVersion}
      />
    </group>
  );
}

/**
 * Camera-Concentrated Grid-Snapped Concentric Radial Ocean Clipmap (`260 km` radius):
 * Places ~3 m inner wave facets right under the camera/shoreline and expands smoothly
 * out to a ±260,000 m NOFOG horizon, snapping XZ in quantized steps so wave facets never shimmer
 * and tracking orbital zoom/pan up to ±140 km so zero circular ocean disc border is ever visible.
 */
function CameraConcentratedOcean({
  seed,
  mode,
  material,
}: {
  seed: string;
  mode: "island" | "racetrack" | "c12";
  material: THREE.ShaderMaterial;
}) {
  const meshRef = useRef<THREE.Mesh>(null);
  const lastCellRef = useRef<{ ix: number; iz: number; key: string }>({
    ix: 999999,
    iz: 999999,
    key: "",
  });

  const seedInt = useMemo(() => seedFrom(sanitizeSeed(seed) || "K7M9P2QR"), [seed]);

  const { geometry, localXZ } = useMemo(() => {
    const rings = 128;
    const sectors = 120;
    const maxRadius = 420000;
    const vertCount = 1 + rings * sectors;
    const positions = new Float32Array(vertCount * 3);
    const seabed = new Float32Array(vertCount);
    const lxz = new Float32Array(vertCount * 2);

    // Center hub vertex
    positions[0] = 0;
    positions[1] = 0;
    positions[2] = 0;
    lxz[0] = 0;
    lxz[1] = 0;

    let ptr = 1;
    for (let r = 1; r <= rings; r++) {
      const u = r / rings;
      // ~3.2m inner ring spacing near camera, smoothly accelerating to 420km planetary horizon
      const rad = 3.2 * r + maxRadius * Math.pow(u, 3.85);
      for (let s = 0; s < sectors; s++) {
        const theta = (s / sectors) * Math.PI * 2;
        const lx = Math.cos(theta) * rad;
        const lz = Math.sin(theta) * rad;
        positions[ptr * 3] = lx;
        positions[ptr * 3 + 1] = 0;
        positions[ptr * 3 + 2] = lz;
        lxz[ptr * 2] = lx;
        lxz[ptr * 2 + 1] = lz;
        ptr++;
      }
    }

    const triCount = sectors + (rings - 1) * sectors * 2;
    const indices = new Uint32Array(triCount * 3);
    let iPtr = 0;

    // Inner fan
    for (let s = 0; s < sectors; s++) {
      const nextS = (s + 1) % sectors;
      indices[iPtr++] = 0;
      indices[iPtr++] = 1 + nextS;
      indices[iPtr++] = 1 + s;
    }

    // Concentric annuli
    for (let r = 0; r < rings - 1; r++) {
      const ring0 = 1 + r * sectors;
      const ring1 = 1 + (r + 1) * sectors;
      for (let s = 0; s < sectors; s++) {
        const nextS = (s + 1) % sectors;
        const a = ring0 + s;
        const b = ring0 + nextS;
        const c = ring1 + s;
        const d = ring1 + nextS;
        indices[iPtr++] = a;
        indices[iPtr++] = b;
        indices[iPtr++] = c;
        indices[iPtr++] = b;
        indices[iPtr++] = d;
        indices[iPtr++] = c;
      }
    }

    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    g.setAttribute("aSeabedY", new THREE.BufferAttribute(seabed, 1));
    g.setIndex(new THREE.BufferAttribute(indices, 1));
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), maxRadius * 1.25);
    return { geometry: g, localXZ: lxz };
  }, []);

  useEffect(() => {
    return () => geometry.dispose();
  }, [geometry]);

  const refreshSeabedAt = useCallback(
    (snapX: number, snapZ: number) => {
      const seabedAttr = geometry.getAttribute("aSeabedY") as THREE.BufferAttribute;
      const arr = seabedAttr.array as Float32Array;
      const count = arr.length;
      for (let i = 0; i < count; i++) {
        const wx = snapX + localXZ[i * 2]!;
        const wz = snapZ + localXZ[i * 2 + 1]!;
        arr[i] = evaluateWildLand(seedInt, mode, wx, wz);
      }
      seabedAttr.needsUpdate = true;
    },
    [geometry, localXZ, mode, seedInt],
  );

  // Populate initial seabed synchronously on mount / seed change so frame 0 has accurate surf bands
  useEffect(() => {
    const startX = mode === "c12" ? -144 : 0;
    const startZ = mode === "c12" ? -144 : 0;
    refreshSeabedAt(startX, startZ);
    lastCellRef.current = {
      ix: Math.round(startX / 24),
      iz: Math.round(startZ / 24),
      key: `${seedInt}:${mode}:24`,
    };
    if (meshRef.current) {
      meshRef.current.position.set(startX, WATER_LEVEL, startZ);
    }
  }, [mode, refreshSeabedAt, seedInt]);

  useFrame((state) => {
    material.uniforms.uTime.value = state.clock.elapsedTime;
    const cam = state.camera;
    const distOrigin = Math.hypot(cam.position.x, cam.position.z);
    const trackFactor = distOrigin < 12000 ? 0.38 : 0.75;
    const stepM = distOrigin < 12000 ? 24 : 48;
    const clampedX = Math.max(-140000, Math.min(140000, cam.position.x * trackFactor));
    const clampedZ = Math.max(-140000, Math.min(140000, cam.position.z * trackFactor));
    const ix = Math.round(clampedX / stepM);
    const iz = Math.round(clampedZ / stepM);
    const key = `${seedInt}:${mode}:${stepM}`;
    if (
      ix !== lastCellRef.current.ix ||
      iz !== lastCellRef.current.iz ||
      key !== lastCellRef.current.key
    ) {
      lastCellRef.current = { ix, iz, key };
      const snapX = ix * stepM;
      const snapZ = iz * stepM;
      if (meshRef.current) {
        meshRef.current.position.set(snapX, WATER_LEVEL, snapZ);
      }
      refreshSeabedAt(snapX, snapZ);
    }
  });

  return (
    <mesh
      ref={meshRef}
      position={[0, WATER_LEVEL, 0]}
      geometry={geometry}
      material={material}
      frustumCulled={false}
      raycast={NOOP_RAYCAST}
      renderOrder={2}
    />
  );
}

/** Flowing Flat-Lit RGB555 Alpine River Ribbon draining the +76m Cirque Lake to the sea */
function AlpineRiverMesh({ river }: { river: IslandRiverSpline }) {
  const mat = useMemo(() => createRiverWaterMaterial(), []);
  const geo = useMemo(() => buildRiverRibbonGeometry(river), [river]);

  useEffect(() => {
    return () => {
      geo.dispose();
      mat.dispose();
    };
  }, [geo, mat]);

  useFrame((state) => {
    mat.uniforms.uTime.value = state.clock.elapsedTime;
  });

  if (!geo.getAttribute("position")) return null;
  return (
    <mesh
      geometry={geo}
      material={mat}
      raycast={NOOP_RAYCAST}
      renderOrder={3}
    />
  );
}

/**
 * Procedural 5-Part Chiseled Faceted Cliff Outcrops (`InstancedMesh` + fixed Rapier colliders)
 * breaking up heightfield slope uniformity along alpine ridges, river gorges, sea cliffs, and Forever mesas.
 */
function CliffOutcropBatch({ cliffs }: { cliffs: readonly CliffOutcropInstance[] }) {
  const meshRef = useRef<THREE.InstancedMesh>(null);
  const geo = useMemo(() => createFacetedCliffOutcropGeometry(), []);

  useEffect(() => {
    return () => geo.dispose();
  }, [geo]);

  useEffect(() => {
    const mesh = meshRef.current;
    if (!mesh || cliffs.length === 0) return;
    mesh.count = cliffs.length;
    const colors = new Float32Array(cliffs.length * 3);

    for (let i = 0; i < cliffs.length; i++) {
      const c = cliffs[i]!;
      _dummyObj.position.set(c.x, c.y, c.z);
      _dummyObj.rotation.set(0, c.rotY, c.tiltZ);
      _dummyObj.scale.set(c.scaleX, c.scaleY, c.scaleZ);
      _dummyObj.updateMatrix();
      mesh.setMatrixAt(i, _dummyObj.matrix);

      const jitter = ((i * 37) % 11) * 0.012 - 0.06;
      if (c.biome === "sandstone") {
        _instColor.setRGB(0.74 + jitter, 0.51 + jitter * 0.8, 0.36 + jitter * 0.6);
      } else if (c.biome === "snow") {
        _instColor.setRGB(0.76 + jitter * 0.5, 0.80 + jitter * 0.5, 0.86 + jitter * 0.5);
      } else {
        _instColor.setRGB(0.45 + jitter, 0.46 + jitter, 0.49 + jitter);
      }
      colors[i * 3] = _instColor.r;
      colors[i * 3 + 1] = _instColor.g;
      colors[i * 3 + 2] = _instColor.b;
    }

    mesh.instanceMatrix.needsUpdate = true;
    mesh.instanceColor = new THREE.InstancedBufferAttribute(colors, 3);
    mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
  }, [cliffs]);

  if (cliffs.length === 0) return null;

  return (
    <group name="FacetedCliffOutcrops">
      <instancedMesh
        ref={meshRef}
        args={[geo, undefined, Math.max(1, cliffs.length)]}
        castShadow
        receiveShadow
        raycast={NOOP_RAYCAST}
      >
        <meshStandardMaterial
          color="#ffffff"
          roughness={0.88}
          metalness={0.06}
          flatShading
        />
      </instancedMesh>
      <RigidBody type="fixed" colliders={false} friction={0.9}>
        {cliffs.map((c, idx) => (
          <CuboidCollider
            key={idx}
            args={[c.scaleX * 0.78, c.scaleY * 0.72, c.scaleZ * 0.65]}
            position={[c.x, c.y + c.scaleY * 0.65, c.z]}
            rotation={[0, c.rotY, c.tiltZ]}
          />
        ))}
      </RigidBody>
    </group>
  );
}

/**
 * Forever Road ±240 km (`480 km × 480 km`) Camera-Tracking Continental Clipmap (`NOFOG`):
 * Concentrates inner vertices right around the active 4x5 `<KhrHeightfield>` corridor (~22 m spacing)
 * and stretches seamlessly to ±240,000 m Basin-and-Range mountain ranges in every direction so zooming
 * out to `maxDistance = 90,000 m` never reveals a rectangular "small play area" edge.
 */
function ForeverHorizonSkirt({
  seed,
  activeChunkZ,
  sampleCorridorGround,
  evaluateMacroHorizonHeight,
  material,
}: {
  seed: string;
  activeChunkZ: number;
  sampleCorridorGround: (x: number, z: number) => number;
  evaluateMacroHorizonHeight: (x: number, z: number) => number;
  material: THREE.ShaderMaterial;
}) {
  const [camSectorX, setCamSectorX] = useState(0);
  const camSectorXRef = useRef(0);

  useFrame((state) => {
    const sx = Math.round(state.camera.position.x / 4096);
    if (sx !== camSectorXRef.current) {
      camSectorXRef.current = sx;
      setCamSectorX(sx);
    }
  });

  const geo = useMemo(() => {
    const segs = 160;
    const halfSpan = 420000;
    const centerX = camSectorX * 4096;
    const centerZ = (activeChunkZ + 1.5) * CHUNK_SIZE;

    const minActX = -2 * CHUNK_SIZE;
    const maxActX = 2 * CHUNK_SIZE;
    const minActZ = (activeChunkZ - 1) * CHUNK_SIZE;
    const maxActZ = (activeChunkZ + 4) * CHUNK_SIZE;

    const stride = segs + 1;
    const count = stride * stride;
    const positions = new Float32Array(count * 3);
    const normals = new Float32Array(count * 3);
    const uvs = new Float32Array(count * 2);
    const roadMask = new Float32Array(count);
    const scorch = new Float32Array(count);
    const biome = new Float32Array(count * 4);
    const wxGrid = new Float32Array(count);
    const wzGrid = new Float32Array(count);

    const sampleSkirtY = (wx: number, wz: number): number => {
      const dxOut = Math.max(minActX - wx, 0, wx - maxActX);
      const dzOut = Math.max(minActZ - wz, 0, wz - maxActZ);
      const distOut = Math.hypot(dxOut, dzOut);
      if (distOut <= 0.001) {
        const inX = Math.min(wx - minActX, maxActX - wx);
        const inZ = Math.min(wz - minActZ, maxActZ - wz);
        const inDepth = Math.max(0, Math.min(inX, inZ));
        return sampleCorridorGround(wx, wz) - 0.45 - Math.min(18.0, inDepth * 0.28);
      }
      const macroH = evaluateMacroHorizonHeight(wx, wz);
      if (distOut < 440.0) {
        const nearH = sampleCorridorGround(wx, wz);
        const t = distOut / 440.0;
        const s = t * t * (3 - 2 * t);
        return (nearH - 0.45 * (1.0 - s)) * (1.0 - s) + macroH * s;
      }
      return macroH;
    };

    const warp = (u: number): number => u * (0.032 + 0.968 * u * u);

    for (let r = 0; r <= segs; r++) {
      const uz = (r / segs) * 2 - 1;
      const wz = centerZ + halfSpan * warp(uz);
      for (let c = 0; c <= segs; c++) {
        const ux = (c / segs) * 2 - 1;
        const wx = centerX + halfSpan * warp(ux);
        const idx = r * stride + c;
        const wy = sampleSkirtY(wx, wz);
        wxGrid[idx] = wx;
        wzGrid[idx] = wz;
        positions[idx * 3] = wx;
        positions[idx * 3 + 1] = wy;
        positions[idx * 3 + 2] = wz;
        uvs[idx * 2] = wx * 0.01;
        uvs[idx * 2 + 1] = wz * 0.01;
      }
    }

    for (let r = 0; r <= segs; r++) {
      const rD = Math.max(0, r - 1);
      const rU = Math.min(segs, r + 1);
      for (let c = 0; c <= segs; c++) {
        const cL = Math.max(0, c - 1);
        const cR = Math.min(segs, c + 1);
        const idx = r * stride + c;
        const iL = r * stride + cL;
        const iR = r * stride + cR;
        const iD = rD * stride + c;
        const iU = rU * stride + c;

        const spanX = Math.max(1, wxGrid[iR]! - wxGrid[iL]!);
        const spanZ = Math.max(1, wzGrid[iU]! - wzGrid[iD]!);
        const dhdx = (positions[iR * 3 + 1]! - positions[iL * 3 + 1]!) / spanX;
        const dhdz = (positions[iU * 3 + 1]! - positions[iD * 3 + 1]!) / spanZ;
        const invLen = 1 / Math.hypot(dhdx, 1, dhdz);

        normals[idx * 3] = -dhdx * invLen;
        normals[idx * 3 + 1] = invLen;
        normals[idx * 3 + 2] = -dhdz * invLen;

        const wy = positions[idx * 3 + 1]!;
        biome[idx * 4] = 0.96;
        biome[idx * 4 + 1] = 0.0;
        biome[idx * 4 + 2] = 0.0;
        biome[idx * 4 + 3] = Math.max(0, Math.min(1, (wy - 640) / 150));
      }
    }

    const triIndices = new Uint32Array(segs * segs * 6);
    let p = 0;
    for (let r = 0; r < segs; r++) {
      for (let c = 0; c < segs; c++) {
        const i00 = r * stride + c;
        const i10 = i00 + 1;
        const i01 = i00 + stride;
        const i11 = i01 + 1;
        const y00 = positions[i00 * 3 + 1]!;
        const y10 = positions[i10 * 3 + 1]!;
        const y01 = positions[i01 * 3 + 1]!;
        const y11 = positions[i11 * 3 + 1]!;
        if (Math.abs(y00 - y11) + 0.02 < Math.abs(y10 - y01)) {
          triIndices[p++] = i00;
          triIndices[p++] = i01;
          triIndices[p++] = i11;
          triIndices[p++] = i00;
          triIndices[p++] = i11;
          triIndices[p++] = i10;
        } else {
          triIndices[p++] = i00;
          triIndices[p++] = i01;
          triIndices[p++] = i10;
          triIndices[p++] = i10;
          triIndices[p++] = i01;
          triIndices[p++] = i11;
        }
      }
    }

    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    g.setAttribute("normal", new THREE.BufferAttribute(normals, 3));
    g.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
    g.setAttribute("aRoad", new THREE.BufferAttribute(roadMask, 1));
    g.setAttribute("aScorch", new THREE.BufferAttribute(scorch, 1));
    g.setAttribute("aBiome", new THREE.BufferAttribute(biome, 4));
    g.setIndex(new THREE.BufferAttribute(triIndices, 1));
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(centerX, 0, centerZ), halfSpan * 1.5);
    return g;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seed, activeChunkZ, camSectorX, sampleCorridorGround, evaluateMacroHorizonHeight]);

  useEffect(() => {
    return () => geo.dispose();
  }, [geo]);

  return (
    <mesh
      geometry={geo}
      material={material}
      frustumCulled={false}
      raycast={NOOP_RAYCAST}
      receiveShadow
    />
  );
}

/**
 * Forever Road ±45 km (`90 km` total span) Continuous Macro Highway Ribbon:
 * Extends the crowned highway spline seamlessly ahead of and behind the active 5-chunk high-res
 * corridor so zooming out to planetary altitude shows the road snaking endlessly to the horizon.
 */
function InfiniteForeverRoadMacroRibbon({
  seed,
  activeChunkZ,
  roadTex,
}: {
  seed: string;
  activeChunkZ: number;
  roadTex: THREE.Texture;
}) {
  const geo = useMemo(() => {
    const seedInt = seedFrom(sanitizeSeed(seed) || "K7M9P2QR");
    const minActZ = (activeChunkZ - 1) * CHUNK_SIZE;
    const maxActZ = (activeChunkZ + 4) * CHUNK_SIZE;
    const centerZ = (activeChunkZ + 1.5) * CHUNK_SIZE;
    const step = 48;
    const baseHalfW = 5.4;

    const segments: Array<{ z0: number; z1: number }> = [
      { z0: (activeChunkZ - 440) * CHUNK_SIZE, z1: minActZ + 8 },
      { z0: maxActZ - 8, z1: (activeChunkZ + 445) * CHUNK_SIZE },
    ];

    const posList: number[] = [];
    const normList: number[] = [];
    const uvList: number[] = [];
    const idxList: number[] = [];

    for (const seg of segments) {
      const stepsCount = Math.max(2, Math.ceil((seg.z1 - seg.z0) / step));
      const baseVert = posList.length / 3;
      let distAcc = 0;
      let prevX = 0;
      let prevZ = 0;

      for (let i = 0; i <= stepsCount; i++) {
        const t = i / stepsCount;
        const z = seg.z0 + (seg.z1 - seg.z0) * t;
        const cx = evaluateInfiniteHighwayX(seedInt, z);
        const cy = evaluateInfiniteHighwayY(seedInt, z) + 0.52;

        if (i > 0) {
          distAcc += Math.hypot(cx - prevX, z - prevZ);
        }
        prevX = cx;
        prevZ = z;

        const dx =
          evaluateInfiniteHighwayX(seedInt, z + 8) - evaluateInfiniteHighwayX(seedInt, z - 8);
        const dz = 16;
        const invLen = 1 / Math.hypot(dx, dz);
        const nx = dz * invLen;
        const nz = -dx * invLen;

        const absDz = Math.abs(z - centerZ);
        const taper =
          absDz <= 105000
            ? 1
            : absDz >= 140000
              ? 0.02
              : 1 - ((absDz - 105000) / 35000) * 0.98;
        const halfW = baseHalfW * taper;

        // Left shoulder, crowned center, right shoulder
        posList.push(cx - nx * halfW, cy - 0.08, z - nz * halfW);
        posList.push(cx, cy + 0.08, z);
        posList.push(cx + nx * halfW, cy - 0.08, z + nz * halfW);

        normList.push(0, 1, 0, 0, 1, 0, 0, 1, 0);
        const vCoord = distAcc / 16.0;
        uvList.push(0, vCoord, 0.5, vCoord, 1, vCoord);

        if (i < stepsCount) {
          const r0 = baseVert + i * 3;
          const r1 = r0 + 3;
          idxList.push(r0, r1, r0 + 1, r0 + 1, r1, r1 + 1);
          idxList.push(r0 + 1, r1 + 1, r0 + 2, r0 + 2, r1 + 1, r1 + 2);
        }
      }
    }

    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(posList), 3));
    g.setAttribute("normal", new THREE.BufferAttribute(new Float32Array(normList), 3));
    g.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(uvList), 2));
    g.setIndex(new THREE.BufferAttribute(new Uint32Array(idxList), 1));
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, centerZ), 155000);
    return g;
  }, [seed, activeChunkZ]);

  useEffect(() => {
    return () => geo.dispose();
  }, [geo]);

  return (
    <mesh geometry={geo} frustumCulled={false} raycast={NOOP_RAYCAST} receiveShadow>
      <meshStandardMaterial
        color="#ffffff"
        map={roadTex}
        roughness={0.84}
        metalness={0.05}
        flatShading
        polygonOffset
        polygonOffsetFactor={-1}
        polygonOffsetUnits={-1}
      />
    </mesh>
  );
}

function InlandWaterMesh({
  body,
  sampleGround,
  fogHex,
}: {
  body: InlandWaterBody;
  sampleGround: (x: number, z: number) => number;
  fogHex: string;
}) {
  const mat = useMemo(() => createInlandWaterMaterial(body.style), [body.style]);
  const matRef = useRef<THREE.ShaderMaterial>(mat);
  matRef.current = mat;

  useEffect(() => {
    mat.uniforms.uFogColor.value.set(fogHex);
  }, [mat, fogHex]);

  useEffect(() => {
    return () => mat.dispose();
  }, [mat]);

  const geo = useMemo(() => {
    const g = new THREE.PlaneGeometry(body.spanX, body.spanZ, body.segments, body.segments);
    g.rotateX(-Math.PI * 0.5);
    const pos = g.attributes.position as THREE.BufferAttribute;
    const seabed = new Float32Array(pos.count);
    const basinR = new Float32Array(pos.count);
    for (let i = 0; i < pos.count; i++) {
      const lx = pos.getX(i);
      const lz = pos.getZ(i);
      const wx = body.centerX + lx;
      const wz = body.centerZ + lz;
      seabed[i] = sampleGround(wx, wz);
      basinR[i] = Math.hypot(lx / body.rx, lz / body.rz);
    }
    g.setAttribute("aSeabedY", new THREE.BufferAttribute(seabed, 1));
    g.setAttribute("aBasinR", new THREE.BufferAttribute(basinR, 1));
    g.computeBoundingSphere();
    return g;
  }, [body, sampleGround]);

  useEffect(() => {
    return () => geo.dispose();
  }, [geo]);

  useFrame((state) => {
    matRef.current.uniforms.uTime.value = state.clock.elapsedTime;
  });

  return (
    <mesh
      position={[body.centerX, body.levelY, body.centerZ]}
      geometry={geo}
      material={mat}
      raycast={NOOP_RAYCAST}
      renderOrder={3}
    />
  );
}

interface DebrisSnapshot {
  id: string;
  kind: PieceKind;
  x: number;
  y: number;
  z: number;
  yawRad: number;
  vx: number;
  vy: number;
  vz: number;
  wx: number;
  wy: number;
  wz: number;
}

function DebrisRigidPiece({ frag }: { frag: DebrisSnapshot }) {
  const rbRef = useRef<RapierRigidBody>(null);
  const geo = useMemo(() => createC12PieceGeometry(frag.kind), [frag.kind]);
  const style = C12_PIECE_STYLE[frag.kind] ?? C12_PIECE_STYLE.Wall;

  useEffect(() => {
    return () => geo.dispose();
  }, [geo]);

  useEffect(() => {
    const rb = rbRef.current;
    if (!rb) return;
    rb.setLinvel({ x: frag.vx, y: frag.vy, z: frag.vz }, true);
    rb.setAngvel({ x: frag.wx, y: frag.wy, z: frag.wz }, true);
  }, [frag.vx, frag.vy, frag.vz, frag.wx, frag.wy, frag.wz]);

  const halfExtents: [number, number, number] =
    frag.kind === "Wall" || frag.kind === "Doorway"
      ? [SIDE_METRES * 0.48, STOREY_METRES * 0.48, 0.14]
      : frag.kind === "DoorLeaf"
        ? [0.44, 1.02, 0.06]
        : [SIDE_METRES * 0.46, 0.22, SIDE_METRES * 0.46];

  const colliderOffset: [number, number, number] =
    frag.kind === "Wall" || frag.kind === "Doorway"
      ? [0, STOREY_METRES * 0.5, 0]
      : frag.kind === "DoorLeaf"
        ? [0, 1.02, 0]
        : [0, 0.05, 0];

  return (
    <RigidBody
      ref={rbRef}
      type="dynamic"
      position={[frag.x, frag.y, frag.z]}
      rotation={[0, frag.yawRad, 0]}
      colliders={false}
      linearDamping={0.25}
      angularDamping={0.32}
      mass={140}
    >
      <CuboidCollider args={halfExtents} position={colliderOffset} friction={0.82} restitution={0.18} />
      <mesh geometry={geo} castShadow receiveShadow raycast={NOOP_RAYCAST}>
        <meshStandardMaterial
          color={style.color}
          roughness={style.roughness}
          metalness={style.metalness}
          flatShading
        />
      </mesh>
    </RigidBody>
  );
}

interface TerrainSystemProps {
  onSpawnReady: (spawn: [number, number, number]) => void;
  onBoatSpawnReady: (pose: { pos: [number, number, number]; rotY: number } | null) => void;
  onPortalPose: (pose: { pos: [number, number, number]; rotY: number } | null) => void;
  onFloorSamplerReady: (fn: (x: number, z: number) => number) => void;
  setOrbitEnabled: (enabled: boolean) => void;
}

export function TerrainSystem({
  onSpawnReady,
  onBoatSpawnReady,
  onPortalPose,
  onFloorSamplerReady,
  setOrbitEnabled,
}: TerrainSystemProps) {
  const seed = useEditorStore((s) => s.seed);
  const mode = useEditorStore((s) => s.mode);
  const ops = useEditorStore((s) => s.ops);
  const activeChunkZ = useEditorStore((s) => s.activeChunkZ);
  const tool = useEditorStore((s) => s.tool);
  const sculptMode = useEditorStore((s) => s.sculptMode);
  const brushRadius = useEditorStore((s) => s.brushRadius);
  const brushStrength = useEditorStore((s) => s.brushStrength);
  const c12BuildMode = useEditorStore((s) => s.c12BuildMode);
  const cityPreset = useEditorStore((s) => s.cityPreset);
  const c12Tier = useEditorStore((s) => s.c12Tier);
  const c12PieceKind = useEditorStore((s) => s.c12PieceKind);
  const zonePreset = useEditorStore((s) => s.zonePreset);
  const rciArchetype = useEditorStore((s) => s.rciArchetype);
  const rciStyle = useEditorStore((s) => s.rciStyle);
  const rciSnapRoadYaw = useEditorStore((s) => s.rciSnapRoadYaw);
  const c12Yaw = useEditorStore((s) => s.c12Yaw);
  const reticleAimEnabled = useEditorStore((s) => s.reticleAimEnabled);
  const colliderVersion = useEditorStore((s) => s.colliderVersion);
  const exportGlbNonce = useEditorStore((s) => s.exportGlbNonce);
  const pushOp = useEditorStore((s) => s.pushOp);
  const bumpCollider = useEditorStore((s) => s.bumpCollider);
  const setSpurPointCount = useEditorStore((s) => s.setSpurPointCount);

  const [dragNodeIdx, setDragNodeIdx] = useState<number | null>(null);
  const [spurPoints, setSpurPoints] = useState<V3[]>([]);
  const [hoverRoadPt, setHoverRoadPt] = useState<V3 | null>(null);
  const [c12Candidate, setC12Candidate] = useState<{
    pose: PiecePose;
    pos: [number, number, number];
    yawRad: number;
    ok: boolean;
    reason: string;
    snappedSocket: boolean;
  } | null>(null);
  const [c12TierAnchor, setC12TierAnchor] = useState<[number, number, number] | null>(null);
  const [cityPreview, setCityPreview] = useState<{
    pos: [number, number, number];
    widthM: number;
    depthM: number;
    rotY: number;
  } | null>(null);
  const [rciPreviewBox, setRciPreviewBox] = useState<{
    box: SnappedRciZoneBox;
    groundY: number;
  } | null>(null);
  const rciDragStartRef = useRef<[number, number] | null>(null);
  const rciLatestBoxRef = useRef<SnappedRciZoneBox | null>(null);
  const [debrisList, setDebrisList] = useState<DebrisSnapshot[]>([]);

  const chunkHandlesRef = useRef<Map<string, ChunkRuntimeHandle>>(new Map());
  const chunkMeshesRef = useRef<THREE.Mesh[]>([]);
  const isSculptingRef = useRef(false);
  const flattenTargetYRef = useRef(0);
  const strokePointsRef = useRef<Array<[number, number]>>([]);
  const lastStrokeSampleRef = useRef<{ x: number; z: number; t: number }>({
    x: 1e9,
    z: 1e9,
    t: 0,
  });
  const lastReticleRayTimeRef = useRef(0);
  const latestAimHitRef = useRef<THREE.Vector3 | null>(null);
  const handledExportRef = useRef(exportGlbNonce);

  const { gl, invalidate } = useThree();
  const { world: rapierWorld } = useRapier();

  const registerChunkHandle = useCallback(
    (key: string, handle: ChunkRuntimeHandle | null) => {
      if (handle) {
        chunkHandlesRef.current.set(key, handle);
      } else {
        chunkHandlesRef.current.delete(key);
      }
      const meshes: THREE.Mesh[] = [];
      chunkHandlesRef.current.forEach((h) => {
        if (h.mesh) meshes.push(h.mesh);
      });
      chunkMeshesRef.current = meshes;
    },
    [],
  );

  // Sync Koota DebrisFragmentTrait entities when ops change (e.g., Crater blast, Undo, or Seed Reset)
  const syncDebrisFromKoota = useCallback(() => {
    const items: DebrisSnapshot[] = [];
    ecsWorld.query(DebrisFragmentTrait).forEach((ent) => {
      const d = ent.get(DebrisFragmentTrait);
      if (d) {
        items.push({
          id: d.id,
          kind: d.kind as PieceKind,
          x: d.x,
          y: d.y,
          z: d.z,
          yawRad: d.yawRad,
          vx: d.vx,
          vy: d.vy,
          vz: d.vz,
          wx: d.wx,
          wy: d.wy,
          wz: d.wz,
        });
      }
    });
    setDebrisList(items);
  }, []);

  useEffect(() => {
    syncDebrisFromKoota();
  }, [ops, seed, mode, syncDebrisFromKoota]);

  useEffect(() => {
    setSpurPoints([]);
    setSpurPointCount(0);
    setHoverRoadPt(null);
  }, [seed, mode, setSpurPointCount]);

  useEffect(() => {
    if (tool !== "zone") {
      rciDragStartRef.current = null;
      rciLatestBoxRef.current = null;
      setRciPreviewBox(null);
    }
    if (tool !== "c12" || c12BuildMode !== "city") {
      setCityPreview(null);
    }
  }, [tool, c12BuildMode]);

  const terrainWorkerRef = useRef<Worker | null>(null);
  const workerReqIdRef = useRef(0);

  // Zero-copy Web Worker background chunk generator for Forever Road streaming prefetch
  useEffect(() => {
    if (typeof Worker === "undefined") return;
    const worker = new Worker(new URL("../core/terrain.worker.ts", import.meta.url), {
      type: "module",
    });
    worker.onmessage = (ev: MessageEvent<TerrainWorkerResponse>) => {
      const { seed: wSeed, mode: wMode, ops: wOps, chunks } = ev.data;
      for (const chunk of chunks) {
        ingestWorkerStreamedChunk(wSeed, wMode, wOps, chunk);
      }
    };
    terrainWorkerRef.current = worker;
    return () => {
      worker.terminate();
      terrainWorkerRef.current = null;
    };
  }, []);

  const built = useMemo(
    () => buildKolmogorovWorld(seed, mode, ops, activeChunkZ),
    [seed, mode, ops, activeChunkZ],
  );

  const c12PlacementIndex = useMemo(
    () => createPlacementIndex(built.c12Pieces),
    [built.c12Pieces],
  );

  // Prefetch upcoming Forever Road horizon chunks off-thread so panning or driving hits warm LRU cache
  useEffect(() => {
    if (mode !== "highway" || !terrainWorkerRef.current) return;
    const nextCz = activeChunkZ + 4;
    const prevCz = activeChunkZ - 2;
    const req: TerrainWorkerRequest = {
      reqId: ++workerReqIdRef.current,
      seed,
      mode,
      ops,
      activeChunkZ: activeChunkZ + 1,
      chunkCoords: [
        [-2, nextCz],
        [-1, nextCz],
        [0, nextCz],
        [1, nextCz],
        [-2, prevCz],
        [-1, prevCz],
        [0, prevCz],
        [1, prevCz],
      ],
    };
    terrainWorkerRef.current.postMessage(req);
  }, [seed, mode, ops, activeChunkZ]);

  const initialSpawnKeyRef = useRef("");
  useEffect(() => {
    const key = `${seed}:${mode}`;
    if (initialSpawnKeyRef.current !== key) {
      initialSpawnKeyRef.current = key;
      onSpawnReady(built.spawnPoint);
    }
  }, [seed, mode, built.spawnPoint, onSpawnReady]);

  useEffect(() => {
    onPortalPose(built.portalPose);
    onBoatSpawnReady(built.boatSpawn);
    onFloorSamplerReady(built.sampleSeabedOrGround);
  }, [
    built.portalPose,
    built.boatSpawn,
    built.sampleSeabedOrGround,
    onPortalPose,
    onBoatSpawnReady,
    onFloorSamplerReady,
  ]);

  const maxAniso = gl.capabilities.getMaxAnisotropy();
  const splatTextures = useMemo(() => createTerrainSplatTextures(maxAniso), [maxAniso]);
  const terrainMat = useMemo(() => createFlatTerrainMaterial(splatTextures), [splatTextures]);
  const oceanMat = useMemo(() => createOceanWaterMaterial(), []);
  const roadTex = useMemo(() => createRoadTexture(maxAniso), [maxAniso]);
  const goreTex = useMemo(() => createGoreChevronTexture(maxAniso), [maxAniso]);
  const trackTex = useMemo(() => createRacetrackTexture(maxAniso), [maxAniso]);

  useEffect(() => {
    return () => {
      terrainMat.dispose();
      splatTextures.dispose();
      oceanMat.dispose();
      roadTex.dispose();
      goreTex.dispose();
      trackTex.dispose();
    };
  }, [terrainMat, splatTextures, oceanMat, roadTex, goreTex, trackTex]);

  const craterOps = useMemo(
    () => ops.filter((o): o is Extract<typeof o, { t: "crater" }> => o.t === "crater"),
    [ops],
  );

  const networkRoadGeo = useMemo(() => {
    const geo = buildNetworkRibbonGeometry(built.roadBranches);
    const pos = geo.getAttribute("position") as THREE.BufferAttribute | undefined;
    if (pos && craterOps.length > 0) {
      for (let i = 0; i < pos.count; i++) {
        const vx = pos.getX(i);
        const vz = pos.getZ(i);
        let dy = 0;
        for (let k = 0; k < craterOps.length; k++) {
          const cr = craterOps[k]!;
          const dist = Math.hypot(vx - cr.x, vz - cr.z);
          if (dist < cr.r * 1.25) {
            dy += evaluateCraterProfile(dist, cr.r, cr.depth).heightDelta;
          }
        }
        if (dy !== 0) {
          pos.setY(i, pos.getY(i) + dy);
        }
      }
      pos.needsUpdate = true;
      geo.computeVertexNormals();
    }
    return geo;
  }, [built.roadBranches, craterOps]);

  const splitGoreGeo = useMemo(() => {
    const geo = buildSplitGoreGeometry(built.roadGores);
    const pos = geo.getAttribute("position") as THREE.BufferAttribute | undefined;
    if (pos && craterOps.length > 0) {
      for (let i = 0; i < pos.count; i++) {
        const vx = pos.getX(i);
        const vz = pos.getZ(i);
        let dy = 0;
        for (let k = 0; k < craterOps.length; k++) {
          const cr = craterOps[k]!;
          const dist = Math.hypot(vx - cr.x, vz - cr.z);
          if (dist < cr.r * 1.25) {
            dy += evaluateCraterProfile(dist, cr.r, cr.depth).heightDelta;
          }
        }
        if (dy !== 0) {
          pos.setY(i, pos.getY(i) + dy);
        }
      }
      pos.needsUpdate = true;
      geo.computeVertexNormals();
    }
    return geo;
  }, [built.roadGores, craterOps]);

  useEffect(() => {
    return () => {
      networkRoadGeo.dispose();
      splitGoreGeo.dispose();
    };
  }, [networkRoadGeo, splitGoreGeo]);

  // Live @khr3/roads Spline Spur Preview Ribbon + maxGrade % telemetry
  const spurPreview = useMemo(() => {
    if (tool !== "road" || spurPoints.length === 0) return null;
    const pts: V3[] =
      hoverRoadPt &&
      Math.hypot(
        hoverRoadPt[0] - spurPoints[spurPoints.length - 1]![0],
        hoverRoadPt[2] - spurPoints[spurPoints.length - 1]![2],
      ) > 2.5
        ? [...spurPoints, hoverRoadPt]
        : spurPoints.slice();
    if (pts.length < 2) return null;
    const road = roadFromPoints(pts, built.roadHalfWidth, 3.0);
    const samples = sampleRoadPoints(road, 3.0, false);
    const geo = buildRoadRibbonGeometry(samples, built.roadHalfWidth, false);
    const gradePct = maxGrade(road) * 100;
    return { geo, gradePct, lengthM: road.length };
  }, [tool, spurPoints, hoverRoadPt, built.roadHalfWidth]);

  useEffect(() => {
    return () => {
      spurPreview?.geo.dispose();
    };
  }, [spurPreview]);

  const c12GhostGeo = useMemo(
    () => (tool === "c12" && c12BuildMode === "piece" ? createC12PieceGeometry(c12PieceKind) : null),
    [tool, c12BuildMode, c12PieceKind],
  );
  useEffect(() => {
    return () => c12GhostGeo?.dispose();
  }, [c12GhostGeo]);

  // SimReady Khronos `.glb` Export via `@khr3/core` `exportKhrGlb`
  useEffect(() => {
    if (exportGlbNonce === handledExportRef.current) return;
    handledExportRef.current = exportGlbNonce;

    const root = new THREE.Group();
    root.name = `khr3_${mode}_${seed}`;
    const exportSpecs: Array<{
      nodeName: string;
      collider: { meshNodeName: string; friction: number };
    }> = [];
    const disposables: Array<THREE.BufferGeometry | THREE.Material> = [];

    built.chunks.forEach((chunk) => {
      const cGeo = createHeightfieldGeometry(
        chunk.heights,
        chunk.size,
        chunk.size,
        chunk.segments,
        chunk.segments,
        "row-major",
      );
      cGeo.setAttribute("normal", new THREE.BufferAttribute(chunk.normals.slice(), 3));
      const cMat = new THREE.MeshStandardMaterial({
        color: "#4a6b3b",
        roughness: 0.88,
        flatShading: true,
      });
      const cMesh = new THREE.Mesh(cGeo, cMat);
      cMesh.name = `TerrainChunk_${chunk.key}`;
      cMesh.position.set(chunk.centerX, 0, chunk.centerZ);
      root.add(cMesh);
      exportSpecs.push({
        nodeName: cMesh.name,
        collider: { meshNodeName: cMesh.name, friction: 0.85 },
      });
      disposables.push(cGeo, cMat);
    });

    if (networkRoadGeo.getAttribute("position")) {
      const rGeo = networkRoadGeo.clone();
      const rMat = new THREE.MeshStandardMaterial({
        color: "#282c32",
        roughness: 0.85,
        flatShading: true,
      });
      const rMesh = new THREE.Mesh(rGeo, rMat);
      rMesh.name = "RoadSplineRibbon";
      root.add(rMesh);
      exportSpecs.push({
        nodeName: "RoadSplineRibbon",
        collider: { meshNodeName: "RoadSplineRibbon", friction: 0.95 },
      });
      disposables.push(rGeo, rMat);
    }

    void exportKhrGlb(root, exportSpecs, { khr3Seed: seed, khr3Topology: mode }).then(
      (glbBuffer) => {
        for (const d of disposables) d.dispose();
        const blob = new Blob([glbBuffer], { type: "model/gltf-binary" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `khr3-${mode}-${seed}.glb`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 2000);
      },
    );
  }, [exportGlbNonce, mode, seed, built.chunks, networkRoadGeo]);

  const fogHex = mode === "highway" ? "#d4e6f7" : "#c2def6";

  useEffect(() => {
    const activeRadius =
      tool === "c12" && c12BuildMode === "zone"
        ? zonePreset === "KHR3-C12"
          ? 15
          : 9
        : brushRadius;
    terrainMat.uniforms.uBrushRadius.value = activeRadius;
    terrainMat.uniforms.uBrushActive.value =
      tool === "sculpt" || tool === "crater" || (tool === "c12" && c12BuildMode === "zone")
        ? 1.0
        : 0.0;
    terrainMat.uniforms.uC12GridActive.value =
      tool === "zone" || (tool === "c12" && c12BuildMode !== "zone") ? 1.0 : 0.0;
    terrainMat.uniforms.uAridBlend.value = mode === "highway" ? 1.0 : 0.0;

    // NOFOG invariant: 0..115 km stays 100% pure haze-free RGB555; outer 115..340 km rim dissolves into exact sky horizon inside 420 km clipmaps
    terrainMat.uniforms.uFogNear.value = 115000.0;
    terrainMat.uniforms.uFogFar.value = 340000.0;
    oceanMat.uniforms.uFogNear.value = 115000.0;
    oceanMat.uniforms.uFogFar.value = 340000.0;

    terrainMat.uniforms.uFogColor.value.set(fogHex);
    oceanMat.uniforms.uFogColor.value.set(fogHex);
  }, [tool, c12BuildMode, brushRadius, zonePreset, mode, fogHex, terrainMat, oceanMat]);

  // Evaluate @khr3/c12 Socket Piece or Lattice Candidate Pose at world hit point
  const evaluateC12PieceCandidate = useCallback(
    (wx: number, wy: number, wz: number) => {
      const targetSocketKind = socketFor(c12PieceKind);
      const ownSockets = localSockets(c12PieceKind);
      const ownIdx = Math.max(
        0,
        ownSockets.findIndex((s) => s.kind === targetSocketKind),
      );
      const yawStep = (((c12Yaw % 12) + 12) % 12) as Yaw;

      let bestPose: PiecePose | null = null;
      let bestDist2 = 3.2 * 3.2;

      // Search nearby placed C12 pieces for matching open worldSockets
      for (let i = 0; i < built.c12Pieces.length; i++) {
        const existing = built.c12Pieces[i]!;
        const ef = poseToFloat(existing.pose);
        const cdx = ef.position[0] - wx;
        const cdz = ef.position[2] - wz;
        if (cdx * cdx + cdz * cdz > 9.5 * 9.5) continue;

        const socks = worldSockets(existing.kind, existing.pose);
        for (let s = 0; s < socks.length; s++) {
          const sock = socks[s]!;
          if (sock.kind !== targetSocketKind) continue;
          const sx = toFloat(sock.mid.x);
          const sy = toFloat(sock.mid.y);
          const sz = toFloat(sock.mid.z);
          const d2 = (sx - wx) * (sx - wx) + (sy - wy) * (sy - wy) * 0.65 + (sz - wz) * (sz - wz);
          if (d2 < bestDist2) {
            const snapped = snapPose(c12PieceKind, sock, ownIdx);
            const check = canPlaceWithIndex(c12PlacementIndex, c12PieceKind, snapped);
            if (check.ok) {
              bestDist2 = d2;
              bestPose = snapped;
            }
          }
        }
      }

      let snappedSocket = true;
      if (!bestPose) {
        snappedSocket = false;
        const xSteps = Math.round(wx / SIDE_METRES) * MODULE_STEPS;
        const zSteps = Math.round(wz / SIDE_METRES) * MODULE_STEPS;
        const groundY = built.sampleSeabedOrGround(
          (xSteps / MODULE_STEPS) * SIDE_METRES,
          (zSteps / MODULE_STEPS) * SIDE_METRES,
        );
        const ySteps = floatToSteps(Math.max(groundY, wy));
        bestPose = latticePose(xSteps, zSteps, yawStep, ySteps);
      }

      const verdict = canPlaceWithIndex(c12PlacementIndex, c12PieceKind, bestPose);
      const fl = poseToFloat(bestPose);
      return {
        pose: bestPose,
        pos: fl.position,
        yawRad: fl.yaw,
        ok: verdict.ok,
        reason: verdict.reason,
        snappedSocket,
      };
    },
    [c12PieceKind, c12Yaw, built, c12PlacementIndex],
  );

  // Commit active in-place Valheim brush stroke as a single deterministic `valheim_stroke` MapOp
  const finishValheimStroke = useCallback(() => {
    if (!isSculptingRef.current) return;
    isSculptingRef.current = false;
    setOrbitEnabled(true);
    const pts = strokePointsRef.current;
    strokePointsRef.current = [];
    if (pts.length > 0) {
      pushOp({
        id: makeOpId(),
        t: "valheim_stroke",
        mode: sculptMode,
        r: brushRadius,
        strength: Number(brushStrength.toFixed(2)),
        targetY: Number(flattenTargetYRef.current.toFixed(2)),
        points: pts,
      });
    } else {
      bumpCollider();
    }
  }, [brushRadius, brushStrength, bumpCollider, pushOp, sculptMode, setOrbitEnabled]);

  const resolveEffectiveZoneYaw = useCallback(
    (wx: number, wz: number): number => {
      if (!rciSnapRoadYaw) return c12Yaw;
      let bestDist2 = 44 * 44;
      let bestTx = 0;
      let bestTz = 0;
      let found = false;
      for (let b = 0; b < built.roadBranches.length; b++) {
        const samples = built.roadBranches[b]!.samples;
        for (let i = 0; i < samples.length; i++) {
          const sp = samples[i]!;
          const dx = sp.x - wx;
          const dz = sp.z - wz;
          const d2 = dx * dx + dz * dz;
          if (d2 < bestDist2) {
            bestDist2 = d2;
            bestTx = sp.tx;
            bestTz = sp.tz;
            found = true;
          }
        }
      }
      return found ? snapRoadTangentToC12Yaw(bestTx, bestTz) : c12Yaw;
    },
    [rciSnapRoadYaw, c12Yaw, built.roadBranches],
  );

  const snapCityAnchor = useCallback(
    (wx: number, wz: number) => {
      const yaw = resolveEffectiveZoneYaw(wx, wz);
      const basis = getC12CyclotomicBasis(yaw);
      const snapStep = RCI_CELL_METRES * 2;
      const u = Math.round((wx * basis.ux + wz * basis.uz) / snapStep) * snapStep;
      const v = Math.round((wx * basis.vx + wz * basis.vz) / snapStep) * snapStep;
      const cx = Number((u * basis.ux + v * basis.vx).toFixed(2));
      const cz = Number((u * basis.uz + v * basis.vz).toFixed(2));
      const dims = getCityPresetGridDimensions(cityPreset);
      const widthM = (dims.blocksU * (dims.blockInteriorCellsU + 4) + 2) * RCI_CELL_METRES;
      const depthM = (dims.blocksV * (dims.blockInteriorCellsV + 4) + 2) * RCI_CELL_METRES;
      return {
        cx,
        cz,
        yawStep: basis.yawStep,
        rotY: basis.yawRad,
        widthM,
        depthM,
      };
    },
    [cityPreset, resolveEffectiveZoneYaw],
  );

  useEffect(() => {
    const onUp = () => {
      if (isSculptingRef.current) {
        finishValheimStroke();
      }
      if (rciDragStartRef.current !== null) {
        rciDragStartRef.current = null;
        setOrbitEnabled(true);
        const box = rciLatestBoxRef.current;
        if (box) {
          pushOp({
            id: makeOpId(),
            t: "rci_zone",
            archetype: rciArchetype,
            style: rciStyle,
            cx: box.cx,
            cz: box.cz,
            yawStep: box.yawStep,
            widthCells: box.widthCells,
            depthCells: box.depthCells,
          });
        }
      }
      if (dragNodeIdx !== null) {
        setDragNodeIdx(null);
        setOrbitEnabled(true);
        bumpCollider();
      }
    };
    window.addEventListener("pointerup", onUp);
    return () => window.removeEventListener("pointerup", onUp);
  }, [
    dragNodeIdx,
    finishValheimStroke,
    setOrbitEnabled,
    bumpCollider,
    pushOp,
    rciArchetype,
    rciStyle,
  ]);

  // Fast (< 1 ms) localized per-chunk delta buffer mutation + partial geometry patch during live strokes
  const applyLiveValheimStamp = useCallback(
    (wx: number, wz: number) => {
      const now = performance.now();
      const prev = lastStrokeSampleRef.current;
      const moved = Math.hypot(wx - prev.x, wz - prev.z);
      if (now - prev.t < 24 && moved < Math.max(1.5, brushRadius * 0.14)) return;
      lastStrokeSampleRef.current = { x: wx, z: wz, t: now };

      strokePointsRef.current.push([Number(wx.toFixed(2)), Number(wz.toFixed(2))]);

      chunkHandlesRef.current.forEach((handle) => {
        const { chunk, geometry, deltaRowHeights, scorchWeights } = handle;
        const originX = chunk.cx * chunk.size;
        const originZ = chunk.cz * chunk.size;
        const dirty = applyValheimBrushToChunk({
          chunk: {
            originX,
            originZ,
            size: chunk.size,
            segments: chunk.segments,
          },
          baseRowHeights: chunk.heights,
          deltaRowHeights,
          mode: sculptMode,
          wx,
          wz,
          radiusM: brushRadius,
          strength: brushStrength * 0.45,
          targetY: flattenTargetYRef.current,
        });
        if (dirty) {
          patchHeightfieldGeometryRegion(
            geometry,
            chunk.heights,
            deltaRowHeights,
            scorchWeights,
            chunk.size,
            chunk.size,
            chunk.segments,
            dirty,
          );
          (geometry as unknown as { boundsTree?: MeshBVH }).boundsTree = undefined;
        }
      });
      invalidate();
    },
    [brushRadius, brushStrength, invalidate, sculptMode],
  );

  // Execute Koota ECS Destructive Crater + @khr3/c12 Foundation-Support BFS Collapse
  const triggerKootaCraterAt = useCallback(
    (pt: THREE.Vector3) => {
      const depth = Number(Math.max(2.0, brushRadius * 0.34).toFixed(2));
      const collapse = solveC12StructuralCollapse({
        pieces: built.c12Pieces,
        crater: {
          x: pt.x,
          y: pt.y,
          z: pt.z,
          radius: brushRadius,
          depth,
        },
        samplePostBlastGround: (gx, gz) => {
          const pre = built.sampleSeabedOrGround(gx, gz);
          const prof = evaluateCraterProfile(
            Math.hypot(gx - pt.x, gz - pt.z),
            brushRadius,
            depth,
          );
          return pre + prof.heightDelta;
        },
      });

      const maxFragments = Math.min(48, collapse.collapsed.length);
      for (let i = 0; i < maxFragments; i++) {
        const frag = collapse.collapsed[i]!;
        ecsWorld.spawn(
          DebrisFragmentTrait({
            id: `${frag.id}-${makeOpId()}`,
            kind: frag.kind,
            x: frag.position[0],
            y: frag.position[1],
            z: frag.position[2],
            yawRad: frag.yawRad,
            vx: frag.linvel[0],
            vy: frag.linvel[1],
            vz: frag.linvel[2],
            wx: frag.angvel[0],
            wy: frag.angvel[1],
            wz: frag.angvel[2],
            spawnedAt: Date.now(),
          }),
        );
      }

      applyWorldImpulse(
        {
          x: pt.x,
          y: pt.y,
          z: pt.z,
          radius: brushRadius,
          depth,
        },
        ecsWorld,
        true,
      );

      // Wake and radially impulse nearby dynamic Rapier bodies (parked vehicles, props, debris)
      const wakeR = brushRadius * 2.4;
      rapierWorld.bodies.forEach((body) => {
        if (!body.isDynamic()) return;
        const tr = body.translation();
        const dx = tr.x - pt.x;
        const dy = tr.y - pt.y;
        const dz = tr.z - pt.z;
        const dist = Math.hypot(dx, dz);
        if (dist <= wakeR && Math.abs(dy) <= wakeR) {
          body.wakeUp();
          const falloff = Math.max(0.15, 1 - dist / wakeR);
          const dirX = dist > 0.1 ? dx / dist : 0;
          const dirZ = dist > 0.1 ? dz / dist : 1;
          const mass = Math.max(1, body.mass());
          body.applyImpulse(
            {
              x: dirX * mass * 7.5 * falloff,
              y: mass * 6.2 * falloff,
              z: dirZ * mass * 7.5 * falloff,
            },
            true,
          );
        }
      });

      syncDebrisFromKoota();
      invalidate();
    },
    [brushRadius, built, invalidate, rapierWorld, syncDebrisFromKoota],
  );

  // Unified tool execution at any 3D hit point (used by both desktop pointer click and mobile center-reticle button)
  const executeToolAtPoint = useCallback(
    (pt: THREE.Vector3, startContinuousDrag: boolean) => {
      if (tool === "sculpt") {
        flattenTargetYRef.current = pt.y;
        strokePointsRef.current = [];
        lastStrokeSampleRef.current = { x: 1e9, z: 1e9, t: 0 };
        isSculptingRef.current = true;
        if (startContinuousDrag) {
          setOrbitEnabled(false);
          applyLiveValheimStamp(pt.x, pt.z);
        } else {
          applyLiveValheimStamp(pt.x, pt.z);
          finishValheimStroke();
        }
      } else if (tool === "crater") {
        triggerKootaCraterAt(pt);
      } else if (tool === "road") {
        const y = Math.max(1.6, Number(pt.y.toFixed(2)));
        const nextPt: V3 = [Number(pt.x.toFixed(2)), y, Number(pt.z.toFixed(2))];
        setSpurPoints((prev) => {
          const next = [...prev, nextPt];
          setSpurPointCount(next.length);
          return next;
        });
      } else if (tool === "c12") {
        if (c12BuildMode === "city") {
          const snapped = snapCityAnchor(pt.x, pt.z);
          pushOp({
            id: makeOpId(),
            t: "city_fn",
            preset: cityPreset,
            cx: snapped.cx,
            cz: snapped.cz,
            yawStep: snapped.yawStep,
          });
        } else if (c12BuildMode === "tier") {
          const snapX = Math.round(pt.x / SIDE_METRES) * SIDE_METRES;
          const snapZ = Math.round(pt.z / SIDE_METRES) * SIDE_METRES;
          pushOp({
            id: makeOpId(),
            t: "c12_tier",
            tier: c12Tier,
            x: snapX,
            z: snapZ,
            yawStep: c12Yaw,
          });
        } else if (c12BuildMode === "piece") {
          const cand = evaluateC12PieceCandidate(pt.x, pt.y, pt.z);
          setC12Candidate(cand);
          if (cand.ok) {
            const opId = makeOpId();
            pushOp({
              id: opId,
              t: "c12_piece",
              pieceId: `c12-user-${opId}`,
              kind: c12PieceKind,
              pose: poseToJSON(cand.pose),
            });
          }
        } else {
          const rot = Math.atan2(-pt.x, -pt.z);
          pushOp({
            id: makeOpId(),
            t: "zone",
            code: zonePreset,
            x: Number(pt.x.toFixed(2)),
            z: Number(pt.z.toFixed(2)),
            rot: Number(rot.toFixed(3)),
            r: zonePreset === "KHR3-C12" ? 15 : 12,
          });
        }
      } else if (tool === "zone") {
        const yaw = resolveEffectiveZoneYaw(pt.x, pt.z);
        const box = snapRciZoneBoxToC12(pt.x, pt.z, pt.x, pt.z, yaw);
        if (startContinuousDrag) {
          rciDragStartRef.current = [pt.x, pt.z];
          rciLatestBoxRef.current = box;
          setOrbitEnabled(false);
          setRciPreviewBox({ box, groundY: Math.max(2.0, pt.y) });
        } else {
          pushOp({
            id: makeOpId(),
            t: "rci_zone",
            archetype: rciArchetype,
            style: rciStyle,
            cx: box.cx,
            cz: box.cz,
            yawStep: box.yawStep,
            widthCells: box.widthCells,
            depthCells: box.depthCells,
          });
        }
      }
    },
    [
      applyLiveValheimStamp,
      c12BuildMode,
      c12PieceKind,
      c12Tier,
      c12Yaw,
      cityPreset,
      evaluateC12PieceCandidate,
      finishValheimStroke,
      pushOp,
      rciArchetype,
      rciStyle,
      resolveEffectiveZoneYaw,
      setOrbitEnabled,
      setSpurPointCount,
      snapCityAnchor,
      tool,
      triggerKootaCraterAt,
      zonePreset,
    ],
  );

  // Update hover ghosts + imperative reticle telemetry readout without 60Hz React state churn
  const updateHoverFeedback = useCallback(
    (pt: THREE.Vector3) => {
      latestAimHitRef.current = _hitPtScratch.copy(pt);
      terrainMat.uniforms.uBrushPos.value.copy(pt);

      // Compute local terrain grade % via central difference
      const eps = 2.5;
      const dhdx =
        (built.sampleSeabedOrGround(pt.x + eps, pt.z) -
          built.sampleSeabedOrGround(pt.x - eps, pt.z)) /
        (2 * eps);
      const dhdz =
        (built.sampleSeabedOrGround(pt.x, pt.z + eps) -
          built.sampleSeabedOrGround(pt.x, pt.z - eps)) /
        (2 * eps);
      const slopePct = Math.round(Math.hypot(dhdx, dhdz) * 100);

      if (reticleReadoutSink.coordsEl) {
        reticleReadoutSink.coordsEl.textContent = `${Math.round(pt.x)}, ${Math.round(pt.z)} · ${pt.y.toFixed(1)} m · ${slopePct}%`;
      }

      if (tool === "road") {
        const hPt: V3 = [
          Number(pt.x.toFixed(2)),
          Math.max(1.6, Number(pt.y.toFixed(2))),
          Number(pt.z.toFixed(2)),
        ];
        setHoverRoadPt(hPt);
        if (reticleReadoutSink.statusEl) {
          if (spurPreview) {
            reticleReadoutSink.statusEl.textContent = `Spur ${Math.round(spurPreview.lengthM)} m · Max Grade ${spurPreview.gradePct.toFixed(1)}%`;
          } else {
            reticleReadoutSink.statusEl.textContent =
              spurPoints.length === 0 ? "Tap start point" : "Tap next spline point";
          }
        }
      } else if (tool === "c12") {
        if (c12BuildMode === "city") {
          const snapped = snapCityAnchor(pt.x, pt.z);
          const sy = Math.max(2.0, built.sampleSeabedOrGround(snapped.cx, snapped.cz));
          setCityPreview((prev) => {
            if (
              prev &&
              prev.pos[0] === snapped.cx &&
              prev.pos[2] === snapped.cz &&
              prev.widthM === snapped.widthM &&
              prev.depthM === snapped.depthM &&
              Math.abs(prev.rotY - snapped.rotY) < 1e-4 &&
              Math.abs(prev.pos[1] - sy) < 0.15
            ) {
              return prev;
            }
            return {
              pos: [snapped.cx, sy, snapped.cz],
              widthM: snapped.widthM,
              depthM: snapped.depthM,
              rotY: snapped.rotY,
            };
          });
          setC12Candidate(null);
          setC12TierAnchor(null);
          if (reticleReadoutSink.statusEl) {
            reticleReadoutSink.statusEl.textContent = `City Gen ${CITY_PRESET_LABELS[cityPreset]} · ${snapped.widthM}×${snapped.depthM}m · Yaw ${snapped.yawStep * 30}°`;
          }
        } else if (c12BuildMode === "piece") {
          const cand = evaluateC12PieceCandidate(pt.x, pt.y, pt.z);
          setC12Candidate(cand);
          setC12TierAnchor(null);
          setCityPreview(null);
          if (reticleReadoutSink.statusEl) {
            reticleReadoutSink.statusEl.textContent = cand.ok
              ? `${c12PieceKind} · ${cand.snappedSocket ? "Socket Snap" : "3m Lattice"} OK`
              : `Blocked · ${cand.reason}`;
          }
        } else if (c12BuildMode === "tier") {
          const sx = Math.round(pt.x / SIDE_METRES) * SIDE_METRES;
          const sz = Math.round(pt.z / SIDE_METRES) * SIDE_METRES;
          const sy = built.sampleSeabedOrGround(sx, sz);
          setC12TierAnchor([sx, sy, sz]);
          setC12Candidate(null);
          setCityPreview(null);
          if (reticleReadoutSink.statusEl) {
            reticleReadoutSink.statusEl.textContent = `Plan ${c12Tier} · Yaw ${c12Yaw * 30}°`;
          }
        } else {
          setC12Candidate(null);
          setC12TierAnchor(null);
          setCityPreview(null);
          if (reticleReadoutSink.statusEl) {
            reticleReadoutSink.statusEl.textContent = `Facility ${zonePreset}`;
          }
        }
      } else if (tool === "sculpt") {
        if (reticleReadoutSink.statusEl) {
          reticleReadoutSink.statusEl.textContent =
            sculptMode === "flatten"
              ? `Flatten to ${pt.y.toFixed(1)} m · R${brushRadius}m`
              : `${sculptMode.toUpperCase()} · R${brushRadius}m`;
        }
      } else if (tool === "crater") {
        if (reticleReadoutSink.statusEl) {
          reticleReadoutSink.statusEl.textContent = `Koota Crater · R${brushRadius}m`;
        }
      } else if (tool === "zone") {
        const anchor = rciDragStartRef.current ?? [pt.x, pt.z];
        const yaw = resolveEffectiveZoneYaw(anchor[0], anchor[1]);
        const box = snapRciZoneBoxToC12(anchor[0], anchor[1], pt.x, pt.z, yaw);
        rciLatestBoxRef.current = box;
        const groundY = Math.max(2.0, built.sampleSeabedOrGround(box.cx, box.cz));
        setRciPreviewBox((prev) => {
          if (
            prev &&
            prev.box.cx === box.cx &&
            prev.box.cz === box.cz &&
            prev.box.widthCells === box.widthCells &&
            prev.box.depthCells === box.depthCells &&
            prev.box.yawStep === box.yawStep &&
            Math.abs(prev.groundY - groundY) < 0.15
          ) {
            return prev;
          }
          return { box, groundY };
        });
        if (reticleReadoutSink.statusEl) {
          reticleReadoutSink.statusEl.textContent = `${rciArchetype.toUpperCase()} · ${box.widthM}×${box.depthM}m (${box.widthCells}×${box.depthCells} C12) · Yaw ${box.yawStep * 30}°`;
        }
      } else if (reticleReadoutSink.statusEl) {
        reticleReadoutSink.statusEl.textContent = "Inspect";
      }
    },
    [
      brushRadius,
      built,
      c12BuildMode,
      c12PieceKind,
      c12Tier,
      c12Yaw,
      cityPreset,
      evaluateC12PieceCandidate,
      rciArchetype,
      resolveEffectiveZoneYaw,
      sculptMode,
      snapCityAnchor,
      spurPoints.length,
      spurPreview,
      terrainMat,
      tool,
      zonePreset,
    ],
  );

  // Register imperative center-reticle action + @khr3/roads spur commit/clear handlers
  useEffect(() => {
    reticleReadoutSink.triggerCenterAction = () => {
      if (latestAimHitRef.current) {
        executeToolAtPoint(latestAimHitRef.current, false);
      }
    };
    reticleReadoutSink.commitSplineSpur = () => {
      if (spurPoints.length >= 2) {
        pushOp({
          id: makeOpId(),
          t: "spline_spur",
          points: spurPoints,
          halfWidth: built.roadHalfWidth,
        });
        setSpurPoints([]);
        setSpurPointCount(0);
        setHoverRoadPt(null);
      }
    };
    reticleReadoutSink.clearSplineSpur = () => {
      setSpurPoints([]);
      setSpurPointCount(0);
      setHoverRoadPt(null);
    };
    return () => {
      reticleReadoutSink.triggerCenterAction = null;
      reticleReadoutSink.commitSplineSpur = null;
      reticleReadoutSink.clearSplineSpur = null;
    };
  }, [built.roadHalfWidth, executeToolAtPoint, pushOp, setSpurPointCount, spurPoints]);

  // Center-screen reticle raycast (~18 Hz) for conflict-free mobile touch aiming & optional desktop reticle
  useFrame((state) => {
    if (tool === "play" || !reticleAimEnabled) return;
    const now = state.clock.elapsedTime;
    if (now - lastReticleRayTimeRef.current < 0.055) return;
    lastReticleRayTimeRef.current = now;

    const meshes = chunkMeshesRef.current;
    if (meshes.length === 0) return;
    _raycaster.setFromCamera(_centerNdc, state.camera);
    const hits = _raycaster.intersectObjects(meshes, false);
    if (hits.length > 0) {
      updateHoverFeedback(hits[0]!.point);
    }
  });

  const handlePointerDown = (e: ThreeEvent<PointerEvent>) => {
    if (e.button !== 0) return;
    // On coarse-pointer touch screens with center reticle active, 1-finger drag orbits the camera cleanly!
    if (reticleAimEnabled && e.pointerType === "touch") return;

    if (
      tool === "sculpt" ||
      tool === "crater" ||
      tool === "c12" ||
      tool === "zone" ||
      tool === "road"
    ) {
      e.stopPropagation();
      executeToolAtPoint(e.point, tool === "sculpt" || tool === "zone");
    }
  };

  const handlePointerMove = (e: ThreeEvent<PointerEvent>) => {
    if (!reticleAimEnabled || e.pointerType !== "touch") {
      updateHoverFeedback(e.point);
    }

    if (rciDragStartRef.current !== null && tool === "zone") {
      e.stopPropagation();
    } else if (isSculptingRef.current && tool === "sculpt") {
      e.stopPropagation();
      applyLiveValheimStamp(e.point.x, e.point.z);
    } else if (dragNodeIdx !== null && tool === "road") {
      e.stopPropagation();
      const maxBound = mode === "highway" ? 580 : built.worldSpanX * 0.48;
      const clampedX = Math.max(-maxBound, Math.min(maxBound, e.point.x));
      const clampedZ =
        mode === "highway"
          ? e.point.z
          : Math.max(-built.worldSpanZ * 0.48, Math.min(built.worldSpanZ * 0.48, e.point.z));
      pushOp({
        id: makeOpId(),
        t: "road",
        i: dragNodeIdx,
        x: Number(clampedX.toFixed(2)),
        z: Number(clampedZ.toFixed(2)),
      });
    }
  };

  useEffect(() => {
    gl.domElement.style.cursor =
      tool === "sculpt" ||
      tool === "crater" ||
      tool === "c12" ||
      tool === "zone" ||
      tool === "road"
        ? "crosshair"
        : dragNodeIdx !== null
          ? "grabbing"
          : "default";
  }, [tool, dragNodeIdx, gl]);

  const startGantry = useMemo(() => {
    if (mode !== "racetrack" || built.roadSamples.length < 3) return null;
    const a = built.roadSamples[0]!;
    const b = built.roadSamples[1]!;
    const rotY = Math.atan2(b.x - a.x, b.z - a.z);
    return { pos: [a.x, a.y, a.z] as [number, number, number], rotY };
  }, [mode, built.roadSamples]);

  const chunkRaycastActive =
    tool !== "play" &&
    (reticleAimEnabled ||
      tool === "sculpt" ||
      tool === "crater" ||
      tool === "c12" ||
      tool === "zone" ||
      tool === "road" ||
      dragNodeIdx !== null);

  const tierPreviewSpan =
    c12Tier === "village" ? 36 : c12Tier === "town" ? 54 : 72;

  return (
    <group>
      {/* Multi-Chunk Curvature-Aligned Analytical Terrain + BVH + Rapier WASM Heightfields */}
      {built.chunks.map((chunk) => (
        <TerrainChunkMesh
          key={`${seed}-${mode}-${chunk.key}`}
          chunk={chunk}
          material={terrainMat}
          colliderVersion={colliderVersion}
          raycastActive={chunkRaycastActive}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          registerChunkHandle={registerChunkHandle}
        />
      ))}

      {/* Forever Road ±240 km Continental Horizon Clipmap + ±45 km Macro Highway Ribbon (NOFOG) */}
      {mode === "highway" && (
        <>
          <ForeverHorizonSkirt
            seed={seed}
            activeChunkZ={activeChunkZ}
            sampleCorridorGround={built.sampleSeabedOrGround}
            evaluateMacroHorizonHeight={built.evaluateMacroHorizonHeight}
            material={terrainMat}
          />
          <InfiniteForeverRoadMacroRibbon
            seed={seed}
            activeChunkZ={activeChunkZ}
            roadTex={roadTex}
          />
        </>
      )}

      {/* Procedural 5-Part Faceted Cliff Outcrops (InstancedMesh + Fixed Rapier Colliders) */}
      <CliffOutcropBatch cliffs={built.cliffs} />

      {/* Unified Single-Draw-Call Road Network Ribbon */}
      {Boolean(networkRoadGeo.getAttribute("position")) && (
        <mesh geometry={networkRoadGeo} raycast={NOOP_RAYCAST} receiveShadow>
          <meshStandardMaterial
            color="#ffffff"
            map={mode === "racetrack" ? trackTex : roadTex}
            roughness={0.84}
            metalness={0.05}
            flatShading
            polygonOffset
            polygonOffsetFactor={-1}
            polygonOffsetUnits={-1}
          />
        </mesh>
      )}

      {/* Live @khr3/roads `roadFromPoints` Spline Spur Preview Ribbon + Waypoint Pylons */}
      {tool === "road" && spurPreview && Boolean(spurPreview.geo.getAttribute("position")) && (
        <mesh geometry={spurPreview.geo} raycast={NOOP_RAYCAST}>
          <meshBasicMaterial
            color={spurPreview.gradePct > 14 ? "#f97316" : "#38bdf8"}
            transparent
            opacity={0.62}
            depthWrite={false}
          />
        </mesh>
      )}
      {tool === "road" &&
        spurPoints.map((pt, idx) => (
          <mesh key={`spur-pt-${idx}`} position={[pt[0], pt[1] + 1.8, pt[2]]} raycast={NOOP_RAYCAST}>
            <octahedronGeometry args={[2.2, 0]} />
            <meshStandardMaterial color="#38bdf8" emissive="#0284c7" emissiveIntensity={0.45} flatShading />
          </mesh>
        ))}

      {/* Painted MUTCD Highway Y-Split Gore Chevron Wedges */}
      {Boolean(splitGoreGeo.getAttribute("position")) && (
        <mesh geometry={splitGoreGeo} raycast={NOOP_RAYCAST} receiveShadow>
          <meshStandardMaterial
            color="#ffffff"
            map={goreTex}
            roughness={0.78}
            metalness={0.06}
            flatShading
            polygonOffset
            polygonOffsetFactor={-2}
            polygonOffsetUnits={-2}
          />
        </mesh>
      )}

      {/* Composite 6-Part Highway Bifurcation / Split Guide Signs */}
      <HighwaySplitSigns signs={built.roadSigns} />

      {/* Racetrack Start/Finish Gantry */}
      {startGantry && (
        <RacetrackStartGantry
          pos={startGantry.pos}
          rotY={startGantry.rotY}
          halfWidth={built.roadHalfWidth}
        />
      )}

      {/* Split-Grammar Procedural City Generator Footprint Preview */}
      {tool === "c12" && c12BuildMode === "city" && cityPreview && (
        <group position={cityPreview.pos} rotation={[0, cityPreview.rotY, 0]}>
          <mesh position={[0, STOREY_METRES * 1.5, 0]} raycast={NOOP_RAYCAST}>
            <boxGeometry args={[cityPreview.widthM, STOREY_METRES * 3, cityPreview.depthM]} />
            <meshBasicMaterial
              color="#f59e0b"
              transparent
              opacity={0.22}
              depthWrite={false}
            />
          </mesh>
          <mesh position={[0, 0.2, 0]} raycast={NOOP_RAYCAST}>
            <boxGeometry args={[cityPreview.widthM + 0.6, 0.35, cityPreview.depthM + 0.6]} />
            <meshBasicMaterial
              color="#38bdf8"
              wireframe
              transparent
              opacity={0.85}
            />
          </mesh>
        </group>
      )}

      {/* @khr3/c12 Settlement Tier Footprint Preview */}
      {tool === "c12" && c12BuildMode === "tier" && c12TierAnchor && (
        <group
          position={c12TierAnchor}
          rotation={[0, (c12Yaw * Math.PI) / 6, 0]}
        >
          <mesh position={[0, STOREY_METRES, 0]} raycast={NOOP_RAYCAST}>
            <boxGeometry args={[SIDE_METRES * 8, STOREY_METRES * 2, tierPreviewSpan]} />
            <meshBasicMaterial
              color="#38bdf8"
              transparent
              opacity={0.28}
              depthWrite={false}
            />
          </mesh>
        </group>
      )}

      {/* @khr3/c12 Modular Socket Piece Snap Preview validated live by `canPlaceWithIndex` */}
      {tool === "c12" && c12BuildMode === "piece" && c12Candidate && c12GhostGeo && (
        <mesh
          geometry={c12GhostGeo}
          position={c12Candidate.pos}
          rotation={[0, c12Candidate.yawRad, 0]}
          raycast={NOOP_RAYCAST}
        >
          <meshBasicMaterial
            color={c12Candidate.ok ? "#10b981" : "#ef4444"}
            transparent
            opacity={0.56}
            depthWrite={false}
          />
        </mesh>
      )}

      {/* Interactive Road Spline Control Handles */}
      {tool === "road" &&
        built.roadNodes.map((node, idx) => {
          const y = built.sampleSeabedOrGround(node.x, node.z) + 4.5;
          const isDragging = dragNodeIdx === idx;
          return (
            <group
              key={idx}
              position={[node.x, y, node.z]}
              onPointerDown={(e) => {
                e.stopPropagation();
                setDragNodeIdx(idx);
                setOrbitEnabled(false);
              }}
            >
              <mesh>
                <octahedronGeometry args={[mode === "island" ? 9.5 : 4.2, 0]} />
                <meshStandardMaterial
                  color={isDragging ? "#ef4444" : "#f59e0b"}
                  emissive={isDragging ? "#dc2626" : "#b45309"}
                  emissiveIntensity={0.35}
                  roughness={0.35}
                  metalness={0.4}
                  flatShading
                />
              </mesh>
              <mesh position={[0, -2.4, 0]}>
                <cylinderGeometry args={[0.28, 0.28, 4.8, 10]} />
                <meshStandardMaterial color="#e2e8f0" roughness={0.5} flatShading />
              </mesh>
            </group>
          );
        })}

      {/* Camera-Concentrated Grid-Snapped Radial Trochoidal Ocean + Shore-Parallel Surf */}
      {mode !== "highway" && (
        <CameraConcentratedOcean
          seed={seed}
          mode={mode === "island" || mode === "c12" || mode === "racetrack" ? mode : "island"}
          material={oceanMat}
        />
      )}

      {/* Flowing Monotonic Lake-to-Sea Alpine River Ribbon */}
      {built.river && <AlpineRiverMesh river={built.river} />}

      {/* Perched Highland Glacial Lake (+76.0m) & Recessed Artesian Desert Oasis Lagoon (+16.5m) */}
      {built.inlandWaters.map((body) => (
        <InlandWaterMesh
          key={`${seed}-${body.id}`}
          body={body}
          sampleGround={built.sampleSeabedOrGround}
          fogHex={fogHex}
        />
      ))}

      {/* `@khr3/c12` Settlements & Socket-Authored Pieces */}
      <C12BatchRenderer batches={built.c12Batches} />

      {/* SimCity-Style C12 Cyclotomic RCI Zoned Districts (Streets, Sidewalks, Residential, Commercial, Industrial GLBs) */}
      <RciZoneRenderer network={built.rciNetwork} />

      {/* Live SimCity C12 Cyclotomic Drag-Box Street & Lot Preview */}
      {tool === "zone" && rciPreviewBox && (
        <RciZoneDragPreview
          box={rciPreviewBox.box}
          archetype={rciArchetype}
          groundY={rciPreviewBox.groundY}
        />
      )}

      {/* Koota-Tracked Dynamic Rapier Structural Debris Fragments from Destructive Craters */}
      {debrisList.map((frag) => (
        <DebrisRigidPiece key={frag.id} frag={frag} />
      ))}

      {/* Explicit User-Stamped Industrial Facilities */}
      {built.zones.map((z) => (
        <ZoneStructure key={z.id} zone={z} />
      ))}
    </group>
  );
}
