import React, { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { type ThreeEvent, useFrame, useThree } from "@react-three/fiber";
import { acceleratedRaycast, MeshBVH } from "three-mesh-bvh";
import { createHeightfieldGeometry, exportKhrGlb, KhrHeightfield } from "@khr3/core";
import { SIDE_METRES, STOREY_METRES } from "@khr3/c12";

const NOOP_RAYCAST = () => null;
import {
  buildKolmogorovWorld,
  buildRoadRibbonGeometry,
  WATER_LEVEL,
  type InlandWaterBody,
  type TerrainChunkBuilt,
} from "../core/kolmogorov";
import { makeOpId, useEditorStore } from "../ecs/world";
import {
  createFlatTerrainMaterial,
  createInlandWaterMaterial,
  createOceanWaterMaterial,
  createRacetrackTexture,
  createRoadTexture,
} from "../shaders/dcps2Terrain";
import {
  C12BatchRenderer,
  RacetrackStartGantry,
  ZoneStructure,
} from "./ZoneStructures";

interface TerrainChunkMeshProps {
  chunk: TerrainChunkBuilt;
  material: THREE.ShaderMaterial;
  colliderVersion: number;
  raycastActive: boolean;
  onPointerDown: (e: ThreeEvent<PointerEvent>) => void;
  onPointerMove: (e: ThreeEvent<PointerEvent>) => void;
}

function TerrainChunkMesh({
  chunk,
  material,
  colliderVersion,
  raycastActive,
  onPointerDown,
  onPointerMove,
}: TerrainChunkMeshProps) {
  const geometry = useMemo(() => {
    const geo = createHeightfieldGeometry(
      chunk.heights,
      chunk.size,
      chunk.size,
      chunk.segments,
      chunk.segments,
      "row-major",
    );
    geo.setAttribute("normal", new THREE.BufferAttribute(chunk.normals, 3));
    geo.setAttribute("aRoad", new THREE.BufferAttribute(chunk.roadMask, 1));
    geo.setAttribute("aBiome", new THREE.BufferAttribute(chunk.biomeData, 4));
    geo.computeBoundingSphere();
    return geo;
  }, [chunk.heights, chunk.normals, chunk.roadMask, chunk.biomeData, chunk.size, chunk.segments]);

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
    mat.uniforms.uTime.value = state.clock.elapsedTime;
  });

  return (
    <mesh
      position={[body.centerX, body.levelY, body.centerZ]}
      geometry={geo}
      material={mat}
      raycast={() => null}
      renderOrder={3}
    />
  );
}

interface TerrainSystemProps {
  onSpawnReady: (spawn: [number, number, number]) => void;
  onBoatSpawnReady: (pose: { pos: [number, number, number]; rotY: number } | null) => void;
  onPortalPose: (pose: { pos: [number, number, number]; rotY: number } | null) => void;
  setOrbitEnabled: (enabled: boolean) => void;
}

export function TerrainSystem({
  onSpawnReady,
  onBoatSpawnReady,
  onPortalPose,
  setOrbitEnabled,
}: TerrainSystemProps) {
  const seed = useEditorStore((s) => s.seed);
  const mode = useEditorStore((s) => s.mode);
  const ops = useEditorStore((s) => s.ops);
  const activeChunkZ = useEditorStore((s) => s.activeChunkZ);
  const tool = useEditorStore((s) => s.tool);
  const brushRadius = useEditorStore((s) => s.brushRadius);
  const brushStrength = useEditorStore((s) => s.brushStrength);
  const zonePreset = useEditorStore((s) => s.zonePreset);
  const c12Yaw = useEditorStore((s) => s.c12Yaw);
  const colliderVersion = useEditorStore((s) => s.colliderVersion);
  const exportGlbNonce = useEditorStore((s) => s.exportGlbNonce);
  const pushOp = useEditorStore((s) => s.pushOp);
  const bumpCollider = useEditorStore((s) => s.bumpCollider);

  const [dragNodeIdx, setDragNodeIdx] = useState<number | null>(null);
  const [c12GhostPose, setC12GhostPose] = useState<[number, number, number] | null>(null);
  const isSculptingRef = useRef(false);
  const lastSculptTimeRef = useRef(0);
  const handledExportRef = useRef(exportGlbNonce);
  const { gl } = useThree();

  const built = useMemo(
    () => buildKolmogorovWorld(seed, mode, ops, activeChunkZ),
    [seed, mode, ops, activeChunkZ],
  );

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
  }, [built.portalPose, built.boatSpawn, onPortalPose, onBoatSpawnReady]);

  const terrainMat = useMemo(() => createFlatTerrainMaterial(), []);
  const oceanMat = useMemo(() => createOceanWaterMaterial(), []);
  const roadTex = useMemo(() => createRoadTexture(gl.capabilities.getMaxAnisotropy()), [gl]);
  const trackTex = useMemo(
    () => createRacetrackTexture(gl.capabilities.getMaxAnisotropy()),
    [gl],
  );

  useEffect(() => {
    return () => {
      terrainMat.dispose();
      oceanMat.dispose();
      roadTex.dispose();
      trackTex.dispose();
    };
  }, [terrainMat, oceanMat, roadTex, trackTex]);

  // High-resolution Coast-Concentrated Ocean Geometry with Exact Seabed Bathymetry (`aSeabedY`)
  const hasOcean = mode !== "highway";
  const oceanGeo = useMemo(() => {
    if (!hasOcean) return null;
    const isIsland = mode === "island";
    const halfSpan = isIsland ? 14500 : 3200;
    const segs = isIsland ? 256 : 220;
    const focusX = mode === "c12" ? -160 : 0;
    const focusZ = mode === "c12" ? -160 : 0;
    const g = new THREE.PlaneGeometry(halfSpan * 2, halfSpan * 2, segs, segs);
    g.rotateX(-Math.PI * 0.5);
    const pos = g.attributes.position as THREE.BufferAttribute;
    const seabed = new Float32Array(pos.count);

    for (let i = 0; i < pos.count; i++) {
      const ux = pos.getX(i) / halfSpan;
      const uz = pos.getZ(i) / halfSpan;
      // Concentrate ocean vertices tightly around the shoreline (~3-6m spacing) while spanning to the horizon
      const warpLinear = isIsland ? 0.21 : 0.19;
      const wx = focusX + halfSpan * ux * (warpLinear + (1 - warpLinear) * ux * ux);
      const wz = focusZ + halfSpan * uz * (warpLinear + (1 - warpLinear) * uz * uz);
      pos.setXYZ(i, wx, 0, wz);
      seabed[i] = built.sampleSeabedOrGround(wx, wz);
    }
    pos.needsUpdate = true;
    g.setAttribute("aSeabedY", new THREE.BufferAttribute(seabed, 1));
    g.computeBoundingSphere();
    return g;
  }, [hasOcean, mode, built]);

  useEffect(() => {
    return () => oceanGeo?.dispose();
  }, [oceanGeo]);

  const roadGeo = useMemo(
    () => buildRoadRibbonGeometry(built.roadSamples, built.roadHalfWidth, built.roadClosed),
    [built.roadSamples, built.roadHalfWidth, built.roadClosed],
  );

  const secondaryRoadGeo = useMemo(
    () =>
      built.secondaryRoadSamples.length >= 2
        ? buildRoadRibbonGeometry(built.secondaryRoadSamples, SIDE_METRES, false)
        : null,
    [built.secondaryRoadSamples],
  );

  useEffect(() => {
    return () => {
      roadGeo.dispose();
      secondaryRoadGeo?.dispose();
    };
  }, [roadGeo, secondaryRoadGeo]);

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

    if (built.roadSamples.length >= 2) {
      const rGeo = roadGeo.clone();
      const rMat = new THREE.MeshStandardMaterial({
        color: "#282c32",
        roughness: 0.85,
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
  }, [exportGlbNonce, mode, seed, built.chunks, built.roadSamples.length, roadGeo]);

  const fogHex = mode === "highway" ? "#cfe2f5" : "#bdd6ec";

  useEffect(() => {
    const activeRadius =
      tool === "zone" ? (zonePreset === "KHR3-C12" ? 15 : 9) : brushRadius;
    terrainMat.uniforms.uBrushRadius.value = activeRadius;
    terrainMat.uniforms.uBrushActive.value =
      tool === "raise" || tool === "lower" || (tool === "zone" && zonePreset !== "C12")
        ? 1.0
        : 0.0;
    terrainMat.uniforms.uC12GridActive.value =
      tool === "zone" && zonePreset === "C12" ? 1.0 : 0.0;
    terrainMat.uniforms.uAridBlend.value = mode === "highway" ? 1.0 : 0.0;

    const fogNear = mode === "island" ? 3200.0 : 1150.0;
    const fogFar = mode === "island" ? 11800.0 : 3600.0;
    terrainMat.uniforms.uFogNear.value = fogNear;
    terrainMat.uniforms.uFogFar.value = fogFar;
    oceanMat.uniforms.uFogNear.value = fogNear;
    oceanMat.uniforms.uFogFar.value = fogFar;

    terrainMat.uniforms.uFogColor.value.set(fogHex);
    oceanMat.uniforms.uFogColor.value.set(fogHex);
  }, [tool, brushRadius, zonePreset, mode, fogHex, terrainMat, oceanMat]);

  useFrame((state) => {
    oceanMat.uniforms.uTime.value = state.clock.elapsedTime;
  });

  useEffect(() => {
    const onUp = () => {
      if (isSculptingRef.current || dragNodeIdx !== null) {
        isSculptingRef.current = false;
        setDragNodeIdx(null);
        setOrbitEnabled(true);
        bumpCollider();
      }
    };
    window.addEventListener("pointerup", onUp);
    return () => window.removeEventListener("pointerup", onUp);
  }, [dragNodeIdx, setOrbitEnabled, bumpCollider]);

  const applySculpt = (pt: THREE.Vector3) => {
    const now = performance.now();
    if (now - lastSculptTimeRef.current < 36) return;
    lastSculptTimeRef.current = now;
    const sign = tool === "raise" ? 1 : -1;
    pushOp({
      id: makeOpId(),
      t: "sculpt",
      x: Number(pt.x.toFixed(2)),
      z: Number(pt.z.toFixed(2)),
      r: brushRadius,
      d: Number((sign * brushStrength).toFixed(2)),
    });
  };

  const handlePointerDown = (e: ThreeEvent<PointerEvent>) => {
    if (e.button !== 0) return;
    if (tool === "raise" || tool === "lower") {
      e.stopPropagation();
      isSculptingRef.current = true;
      setOrbitEnabled(false);
      applySculpt(e.point);
    } else if (tool === "zone") {
      e.stopPropagation();
      if (zonePreset === "C12") {
        const snapX = Math.round(e.point.x / SIDE_METRES) * SIDE_METRES;
        const snapZ = Math.round(e.point.z / SIDE_METRES) * SIDE_METRES;
        pushOp({
          id: makeOpId(),
          t: "zone",
          code: "C12",
          x: snapX,
          z: snapZ,
          rot: (c12Yaw * Math.PI) / 6,
          r: 9,
          yawStep: c12Yaw,
          w: 3,
          dCells: 3,
          storeys: 3,
        });
      } else {
        const rot = Math.atan2(-e.point.x, -e.point.z);
        pushOp({
          id: makeOpId(),
          t: "zone",
          code: zonePreset,
          x: Number(e.point.x.toFixed(2)),
          z: Number(e.point.z.toFixed(2)),
          rot: Number(rot.toFixed(3)),
          r: zonePreset === "KHR3-C12" ? 15 : 12,
        });
      }
    }
  };

  const handlePointerMove = (e: ThreeEvent<PointerEvent>) => {
    terrainMat.uniforms.uBrushPos.value.copy(e.point);
    if (tool === "zone" && zonePreset === "C12") {
      const sx = Math.round(e.point.x / SIDE_METRES) * SIDE_METRES;
      const sz = Math.round(e.point.z / SIDE_METRES) * SIDE_METRES;
      const sy = built.sampleSeabedOrGround(sx, sz);
      setC12GhostPose([sx, sy, sz]);
    } else if (c12GhostPose !== null) {
      setC12GhostPose(null);
    }

    if (isSculptingRef.current && (tool === "raise" || tool === "lower")) {
      e.stopPropagation();
      applySculpt(e.point);
    } else if (dragNodeIdx !== null && tool === "road") {
      e.stopPropagation();
      const maxBound = built.worldSpanX * 0.46;
      const clampedX = Math.max(-maxBound, Math.min(maxBound, e.point.x));
      const clampedZ = Math.max(-maxBound, Math.min(maxBound, e.point.z));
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
      tool === "raise" || tool === "lower" || tool === "zone"
        ? "crosshair"
        : dragNodeIdx !== null
          ? "grabbing"
          : "default";
  }, [tool, dragNodeIdx, gl]);

  const startGantry = useMemo(() => {
    if (mode !== "racetrack" || built.roadSamples.length < 3) return null;
    const a = built.roadSamples[0];
    const b = built.roadSamples[1];
    const rotY = Math.atan2(b.x - a.x, b.z - a.z);
    return { pos: [a.x, a.y, a.z] as [number, number, number], rotY };
  }, [mode, built.roadSamples]);

  return (
    <group>
      {/* High-Resolution Multi-Chunk Smooth Analytical Terrain + BVH + Rapier WASM Heightfields */}
      {built.chunks.map((chunk) => (
        <TerrainChunkMesh
          key={`${seed}-${mode}-${chunk.key}`}
          chunk={chunk}
          material={terrainMat}
          colliderVersion={colliderVersion}
          raycastActive={tool === "raise" || tool === "lower" || tool === "zone" || dragNodeIdx !== null}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
        />
      ))}

      {/* Road / Racetrack / Infinite Highway Spline Ribbon (when present) */}
      {built.roadSamples.length >= 2 && (
        <mesh geometry={roadGeo} raycast={NOOP_RAYCAST} receiveShadow>
          <meshStandardMaterial
            map={mode === "racetrack" ? trackTex : roadTex}
            roughness={0.84}
            metalness={0.05}
            polygonOffset
            polygonOffsetFactor={-1}
            polygonOffsetUnits={-1}
          />
        </mesh>
      )}

      {/* Secondary Cross-Avenue Spline Ribbon in C12 Settlement Mode */}
      {secondaryRoadGeo && (
        <mesh geometry={secondaryRoadGeo} raycast={NOOP_RAYCAST} receiveShadow>
          <meshStandardMaterial
            map={roadTex}
            roughness={0.84}
            metalness={0.05}
            polygonOffset
            polygonOffsetFactor={-1}
            polygonOffsetUnits={-1}
          />
        </mesh>
      )}

      {/* Racetrack Start/Finish Gantry */}
      {startGantry && (
        <RacetrackStartGantry
          pos={startGantry.pos}
          rotY={startGantry.rotY}
          halfWidth={built.roadHalfWidth}
        />
      )}

      {/* Live SimCity C12 3.0m Lattice / SO(3) 30-deg Snapped Ghost Building Preview */}
      {tool === "zone" && zonePreset === "C12" && c12GhostPose && (
        <group
          position={c12GhostPose}
          rotation={[0, (c12Yaw * Math.PI) / 6, 0]}
        >
          <mesh
            position={[0, STOREY_METRES * 1.5, 0]}
            raycast={() => null}
          >
            <boxGeometry args={[SIDE_METRES * 3, STOREY_METRES * 3, SIDE_METRES * 3]} />
            <meshBasicMaterial
              color="#38bdf8"
              transparent
              opacity={0.32}
              depthWrite={false}
            />
          </mesh>
        </group>
      )}

      {/* Interactive Road / Racetrack Spline Control Handles */}
      {tool === "road" &&
        built.roadNodes.map((node, idx) => {
          const sampleIdx = Math.min(
            built.roadSamples.length - 1,
            Math.floor((idx / Math.max(1, built.roadNodes.length)) * built.roadSamples.length),
          );
          const y = (built.roadSamples[sampleIdx]?.y ?? 6) + 4.5;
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
                <octahedronGeometry args={[4.2, 0]} />
                <meshStandardMaterial
                  color={isDragging ? "#ef4444" : "#f59e0b"}
                  emissive={isDragging ? "#dc2626" : "#b45309"}
                  emissiveIntensity={0.35}
                  roughness={0.35}
                  metalness={0.4}
                />
              </mesh>
              <mesh position={[0, -2.4, 0]}>
                <cylinderGeometry args={[0.22, 0.22, 4.8, 12]} />
                <meshStandardMaterial color="#e2e8f0" roughness={0.5} />
              </mesh>
            </group>
          );
        })}

      {/* Smooth Analytical Trochoidal + Beer-Lambert Bathymetry Ocean */}
      {oceanGeo && (
        <mesh
          position={[0, WATER_LEVEL, 0]}
          geometry={oceanGeo}
          material={oceanMat}
          raycast={() => null}
          renderOrder={2}
        />
      )}

      {/* Perched Highland Glacial Lake (+76.0m) & Recessed Artesian Desert Oasis Lagoon (+16.5m) */}
      {built.inlandWaters.map((body) => (
        <InlandWaterMesh
          key={`${seed}-${body.id}`}
          body={body}
          sampleGround={built.sampleSeabedOrGround}
          fogHex={fogHex}
        />
      ))}

      {/* `@khr3/c12` Settlements (C12 / Highway modes or explicit user stamps) */}
      <C12BatchRenderer batches={built.c12Batches} />

      {/* Explicit User-Stamped Structures */}
      {built.zones.map((z) => (
        <ZoneStructure key={z.id} zone={z} />
      ))}
    </group>
  );
}
