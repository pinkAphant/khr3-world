import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { type ThreeEvent, useFrame, useThree } from "@react-three/fiber";
import { CuboidCollider, RigidBody, useRapier, type RapierRigidBody } from "@react-three/rapier";
import { acceleratedRaycast, computeBoundsTree, disposeBoundsTree } from "three-mesh-bvh";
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
import { maxGrade, roadFromPoints, type V3 } from "@khr3/roads";
import {
  createHeightfieldGeometry,
  patchHeightfieldGeometryRegion,
} from "../core/heightfield";
import {
  applyValheimBrushToChunk,
  evaluateCraterProfile,
  solveC12StructuralCollapse,
  solveRciCraterDestruction,
} from "../core/destruction";
import {
  createFacetedCliffOutcropGeometry,
  type CliffOutcropInstance,
} from "../core/geologySplines";
import {
  CITY_PRESET_LABELS,
  getCityPresetGridDimensions,
} from "../core/cityGenerator";
import {
  buildKolmogorovWorld,
  buildRoadRibbonGeometry,
  ingestWorkerStreamedChunk,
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
  createOceanWaterMaterial,
  createRacetrackTexture,
  createRoadTexture,
  createTerrainSplatTextures,
} from "../shaders/dcps2Terrain";
import { ForeverHorizonSkirt, InfiniteForeverRoadMacroRibbon } from "./ForeverHorizon";
import { exportWorldToKhrGlb } from "./GlbWorldExporter";
import { KhrHeightfield } from "./KhrHeightfield";
import { AlpineRiverMesh, CameraConcentratedOcean, InlandWaterMesh } from "./OceanClipmap";
import {
  getCachedRciGlbTemplate,
  RciZoneDragPreview,
  RciZoneRenderer,
} from "./RciZoneRenderer";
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
    if (raycastActive && !geometry.boundsTree) {
      computeBoundsTree.call(geometry);
    }
  }, [raycastActive, geometry]);

  useEffect(() => {
    return () => {
      disposeBoundsTree.call(geometry);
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
 * Procedural 5-Part Chiseled Faceted Cliff Outcrops (`InstancedMesh` + fixed Rapier colliders)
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

interface DebrisSnapshot {
  id: string;
  kind: PieceKind;
  glbFile: string;
  hx: number;
  hy: number;
  hz: number;
  color: string;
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
  const cachedTpl = frag.glbFile ? getCachedRciGlbTemplate(frag.glbFile) : undefined;
  const usesCachedGlb = Boolean(cachedTpl?.opaqueGeo);

  const fallbackGeo = useMemo(() => {
    if (usesCachedGlb) return null;
    if (frag.glbFile && frag.hx > 0 && frag.hy > 0 && frag.hz > 0) {
      return new THREE.BoxGeometry(frag.hx * 2, frag.hy * 2, frag.hz * 2);
    }
    return createC12PieceGeometry(frag.kind);
  }, [usesCachedGlb, frag.glbFile, frag.hx, frag.hy, frag.hz, frag.kind]);

  const style = C12_PIECE_STYLE[frag.kind] ?? C12_PIECE_STYLE.Wall;

  useEffect(() => {
    return () => fallbackGeo?.dispose();
  }, [fallbackGeo]);

  useEffect(() => {
    const rb = rbRef.current;
    if (!rb) return;
    rb.setLinvel({ x: frag.vx, y: frag.vy, z: frag.vz }, true);
    rb.setAngvel({ x: frag.wx, y: frag.wy, z: frag.wz }, true);
  }, [frag.vx, frag.vy, frag.vz, frag.wx, frag.wy, frag.wz]);

  const isGlbFrag = Boolean(frag.glbFile && frag.hx > 0);

  const halfExtents: [number, number, number] = isGlbFrag
    ? [frag.hx, frag.hy, frag.hz]
    : frag.kind === "Wall" || frag.kind === "Doorway"
      ? [SIDE_METRES * 0.48, STOREY_METRES * 0.48, 0.14]
      : frag.kind === "DoorLeaf"
        ? [0.44, 1.02, 0.06]
        : [SIDE_METRES * 0.46, 0.22, SIDE_METRES * 0.46];

  const colliderOffset: [number, number, number] = isGlbFrag
    ? usesCachedGlb
      ? [0, frag.hy, 0]
      : [0, 0, 0]
    : frag.kind === "Wall" || frag.kind === "Doorway"
      ? [0, STOREY_METRES * 0.5, 0]
      : frag.kind === "DoorLeaf"
        ? [0, 1.02, 0]
        : [0, 0.05, 0];

  const activeGeo = cachedTpl?.opaqueGeo ?? fallbackGeo;
  if (!activeGeo) return null;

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
      <CuboidCollider
        args={halfExtents}
        position={colliderOffset}
        friction={0.82}
        restitution={0.18}
      />
      {usesCachedGlb && cachedTpl?.opaqueMat ? (
        <mesh
          geometry={activeGeo}
          material={cachedTpl.opaqueMat}
          castShadow
          receiveShadow
          raycast={NOOP_RAYCAST}
        />
      ) : (
        <mesh geometry={activeGeo} castShadow receiveShadow raycast={NOOP_RAYCAST}>
          <meshStandardMaterial
            color={frag.color || style.color}
            roughness={style.roughness}
            metalness={style.metalness}
            flatShading
          />
        </mesh>
      )}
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
  const activeChunkX = useEditorStore((s) => s.activeChunkX);
  const activeChunkZ = useEditorStore((s) => s.activeChunkZ);
  const strictNoFog = useEditorStore((s) => s.strictNoFog);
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
  const liveDebrisActive = useEditorStore((s) => s.liveDebrisActive);
  const setLiveDebrisActive = useEditorStore((s) => s.setLiveDebrisActive);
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
  const rciExportGroupRef = useRef<THREE.Group | null>(null);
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
  const lastDebrisSleepCheckRef = useRef(0);
  const debrisWakeTimestampRef = useRef(0);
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

  const syncDebrisFromKoota = useCallback(() => {
    const items: DebrisSnapshot[] = [];
    ecsWorld.query(DebrisFragmentTrait).forEach((ent) => {
      const d = ent.get(DebrisFragmentTrait);
      if (d) {
        items.push({
          id: d.id,
          kind: (d.kind || "Wall") as PieceKind,
          glbFile: d.glbFile || "",
          hx: d.hx || 0,
          hy: d.hy || 0,
          hz: d.hz || 0,
          color: d.color || "",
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
    if (items.length > 0) {
      debrisWakeTimestampRef.current = performance.now();
      setLiveDebrisActive(true);
    } else {
      setLiveDebrisActive(false);
    }
  }, [setLiveDebrisActive]);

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
    () => buildKolmogorovWorld(seed, mode, ops, activeChunkZ, undefined, { activeChunkX }),
    [seed, mode, ops, activeChunkX, activeChunkZ],
  );

  const c12PlacementIndex = useMemo(
    () => createPlacementIndex(built.c12Pieces),
    [built.c12Pieces],
  );

  // Prefetch 2D perimeter ring around `[activeChunkX - 2 .. activeChunkX + 1] × [activeChunkZ - 1 .. activeChunkZ + 3]`
  useEffect(() => {
    if (mode !== "highway" || !terrainWorkerRef.current) return;
    const nextCz = activeChunkZ + 4;
    const prevCz = activeChunkZ - 2;
    const leftCx = activeChunkX - 3;
    const rightCx = activeChunkX + 2;
    const prefetchCoords: Array<[number, number]> = [];
    for (let cx = activeChunkX - 2; cx <= activeChunkX + 1; cx++) {
      prefetchCoords.push([cx, nextCz], [cx, prevCz]);
    }
    for (let cz = activeChunkZ - 1; cz <= activeChunkZ + 3; cz++) {
      prefetchCoords.push([leftCx, cz], [rightCx, cz]);
    }

    const req: TerrainWorkerRequest = {
      reqId: ++workerReqIdRef.current,
      seed,
      mode,
      ops,
      activeChunkX,
      activeChunkZ: activeChunkZ + 1,
      chunkCoords: prefetchCoords,
    };
    terrainWorkerRef.current.postMessage(req);
  }, [seed, mode, ops, activeChunkX, activeChunkZ]);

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

  // Complete Khronos `.glb` World Export (terrain + roads + @khr3/c12 + split-grammar/RCI .glb cities & colliders)
  useEffect(() => {
    if (exportGlbNonce === handledExportRef.current) return;
    handledExportRef.current = exportGlbNonce;

    void exportWorldToKhrGlb({
      seed,
      mode,
      built,
      networkRoadGeo,
      splitGoreGeo,
    }).then((glbBuffer) => {
      const blob = new Blob([glbBuffer], { type: "model/gltf-binary" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `khr3-${mode}-${seed}.glb`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
    });
  }, [exportGlbNonce, mode, seed, built, networkRoadGeo, splitGoreGeo]);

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

    // Honest NOFOG default (`uStrictNoFog = 1.0` -> zero distance fog across all 420 km; `0.0` -> optional rim blend)
    terrainMat.uniforms.uStrictNoFog.value = strictNoFog ? 1.0 : 0.0;
    oceanMat.uniforms.uStrictNoFog.value = strictNoFog ? 1.0 : 0.0;
    terrainMat.uniforms.uFogNear.value = 115000.0;
    terrainMat.uniforms.uFogFar.value = 340000.0;
    oceanMat.uniforms.uFogNear.value = 115000.0;
    oceanMat.uniforms.uFogFar.value = 340000.0;

    terrainMat.uniforms.uFogColor.value.set(fogHex);
    oceanMat.uniforms.uFogColor.value.set(fogHex);
  }, [
    tool,
    c12BuildMode,
    brushRadius,
    zonePreset,
    mode,
    fogHex,
    strictNoFog,
    terrainMat,
    oceanMat,
  ]);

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
          disposeBoundsTree.call(geometry);
        }
      });
      invalidate();
    },
    [brushRadius, brushStrength, invalidate, sculptMode],
  );

  // Execute Koota ECS Destructive Crater across BOTH `@khr3/c12` BFS lattices AND Split-Grammar / RCI `.glb` buildings!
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

      const rciCollapse = solveRciCraterDestruction(
        built.rciNetwork,
        [{ x: pt.x, z: pt.z, r: brushRadius, depth }],
        22,
      );

      const maxC12Fragments = Math.min(36, collapse.collapsed.length);
      for (let i = 0; i < maxC12Fragments; i++) {
        const frag = collapse.collapsed[i]!;
        ecsWorld.spawn(
          DebrisFragmentTrait({
            id: `${frag.id}-${makeOpId()}`,
            kind: frag.kind,
            glbFile: "",
            hx: 0,
            hy: 0,
            hz: 0,
            color: "",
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

      for (let i = 0; i < rciCollapse.collapsedFragments.length; i++) {
        const rf = rciCollapse.collapsedFragments[i]!;
        ecsWorld.spawn(
          DebrisFragmentTrait({
            id: `${rf.id}-${makeOpId()}`,
            kind: "Wall",
            glbFile: rf.asset,
            hx: rf.hx,
            hy: rf.hy,
            hz: rf.hz,
            color: rf.color,
            x: rf.position[0],
            y: rf.position[1],
            z: rf.position[2],
            yawRad: rf.rotY,
            vx: rf.linvel[0],
            vy: rf.linvel[1],
            vz: rf.linvel[2],
            wx: rf.angvel[0],
            wy: rf.angvel[1],
            wz: rf.angvel[2],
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

  const updateHoverFeedback = useCallback(
    (pt: THREE.Vector3) => {
      latestAimHitRef.current = _hitPtScratch.copy(pt);
      terrainMat.uniforms.uBrushPos.value.copy(pt);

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

  useFrame((state) => {
    const now = state.clock.elapsedTime;
    if (liveDebrisActive && tool !== "play" && now - lastDebrisSleepCheckRef.current >= 0.45) {
      lastDebrisSleepCheckRef.current = now;
      if (performance.now() - debrisWakeTimestampRef.current > 650) {
        let anyAwake = false;
        rapierWorld.bodies.forEach((body) => {
          if (body.isDynamic() && !body.isSleeping()) {
            anyAwake = true;
          }
        });
        if (!anyAwake) {
          setLiveDebrisActive(false);
        }
      }
    }

    if (tool === "play" || !reticleAimEnabled) return;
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
      const clampedX =
        mode === "highway"
          ? e.point.x
          : Math.max(-built.worldSpanX * 0.48, Math.min(built.worldSpanX * 0.48, e.point.x));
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

      {/* Forever Road 2D (activeChunkX, activeChunkZ) Continental Horizon Clipmap + Multi-Branch Split Network */}
      {mode === "highway" && (
        <>
          <ForeverHorizonSkirt
            seed={seed}
            activeChunkX={activeChunkX}
            activeChunkZ={activeChunkZ}
            sampleCorridorGround={built.sampleSeabedOrGround}
            evaluateMacroHorizonHeight={built.evaluateMacroHorizonHeight}
            material={terrainMat}
          />
          <InfiniteForeverRoadMacroRibbon
            seed={seed}
            activeChunkX={activeChunkX}
            activeChunkZ={activeChunkZ}
            roadTex={roadTex}
            strictNoFog={strictNoFog}
          />
        </>
      )}

      <CliffOutcropBatch cliffs={built.cliffs} />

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

      <HighwaySplitSigns signs={built.roadSigns} />

      {startGantry && (
        <RacetrackStartGantry
          pos={startGantry.pos}
          rotY={startGantry.rotY}
          halfWidth={built.roadHalfWidth}
        />
      )}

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

      {mode !== "highway" && (
        <CameraConcentratedOcean
          seed={seed}
          mode={mode === "island" || mode === "c12" || mode === "racetrack" ? mode : "island"}
          material={oceanMat}
        />
      )}

      {built.river && <AlpineRiverMesh river={built.river} />}

      {built.inlandWaters.map((body) => (
        <InlandWaterMesh
          key={`${seed}-${body.id}`}
          body={body}
          sampleGround={built.sampleSeabedOrGround}
          fogHex={fogHex}
        />
      ))}

      <C12BatchRenderer batches={built.c12Batches} />

      <RciZoneRenderer network={built.rciNetwork} exportGroupRef={rciExportGroupRef} />

      {tool === "zone" && rciPreviewBox && (
        <RciZoneDragPreview
          box={rciPreviewBox.box}
          archetype={rciArchetype}
          groundY={rciPreviewBox.groundY}
        />
      )}

      {debrisList.map((frag) => (
        <DebrisRigidPiece key={frag.id} frag={frag} />
      ))}
    </group>
  );
}
