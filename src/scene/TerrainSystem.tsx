import React, { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { type ThreeEvent, useFrame, useThree } from "@react-three/fiber";
import { CuboidCollider, RigidBody, type RapierRigidBody } from "@react-three/rapier";
import { createHeightfieldGeometry, exportKhrGlb, KhrHeightfield } from "@khr3/core";
import { useCustomGravity } from "@pinkaphant/ecctrl/gravity";
import {
  buildKolmogorovTerrain,
  buildRoadRibbonGeometry,
  C12_ROAD_HALF_WIDTH,
  GRID_RES,
  MAP_SIZE,
  VERTS,
  WATER_LEVEL,
} from "../core/kolmogorov";
import { stepCustomGravityBuoyancy, type BuoyantProxy } from "../core/water";
import { makeOpId, useEditorStore } from "../ecs/world";
import {
  createDCPS2TerrainMaterial,
  createDCRoadTexture,
  createOceanWaterMaterial,
  createRacetrackTexture,
} from "../shaders/dcps2Terrain";
import {
  C12BatchRenderer,
  LongDrivePortalGate,
  RacetrackStartGantry,
  ZoneStructure,
} from "./ZoneStructures";
import { BiomeClutter } from "./BiomeClutter";

interface TerrainSystemProps {
  onSpawnReady: (spawn: [number, number, number]) => void;
  onPortalPose: (pose: { pos: [number, number, number]; rotY: number } | null) => void;
  setOrbitEnabled: (enabled: boolean) => void;
}

const HARBOR_BUOY_POSITIONS: Array<[number, number, number]> = [
  [-92, WATER_LEVEL + 0.8, -44],
  [-86, WATER_LEVEL + 0.8, -32],
  [94, WATER_LEVEL + 0.8, 38],
  [88, WATER_LEVEL + 0.8, 52],
];

export function TerrainSystem({
  onSpawnReady,
  onPortalPose,
  setOrbitEnabled,
}: TerrainSystemProps) {
  const seed = useEditorStore((s) => s.seed);
  const mode = useEditorStore((s) => s.mode);
  const ops = useEditorStore((s) => s.ops);
  const scrollZ = useEditorStore((s) => s.scrollZ);
  const tool = useEditorStore((s) => s.tool);
  const shaderStyle = useEditorStore((s) => s.shaderStyle);
  const brushRadius = useEditorStore((s) => s.brushRadius);
  const brushStrength = useEditorStore((s) => s.brushStrength);
  const zonePreset = useEditorStore((s) => s.zonePreset);
  const colliderVersion = useEditorStore((s) => s.colliderVersion);
  const exportGlbNonce = useEditorStore((s) => s.exportGlbNonce);
  const pushOp = useEditorStore((s) => s.pushOp);
  const bumpCollider = useEditorStore((s) => s.bumpCollider);

  const [dragNodeIdx, setDragNodeIdx] = useState<number | null>(null);
  const isSculptingRef = useRef(false);
  const lastSculptTimeRef = useRef(0);
  const handledExportRef = useRef(exportGlbNonce);
  const buoyRefs = useRef<Array<RapierRigidBody | null>>([null, null, null, null]);
  const { gl } = useThree();

  const built = useMemo(
    () => buildKolmogorovTerrain(seed, mode, ops, scrollZ),
    [seed, mode, ops, scrollZ],
  );

  useEffect(() => {
    onSpawnReady(built.spawnPoint);
  }, [built.spawnPoint, onSpawnReady]);

  useEffect(() => {
    onPortalPose(built.portalPose);
  }, [built.portalPose, onPortalPose]);

  const terrainGeo = useMemo(() => {
    const initialHeights = new Float32Array(VERTS * VERTS);
    const geo = createHeightfieldGeometry(
      initialHeights,
      MAP_SIZE,
      MAP_SIZE,
      GRID_RES,
      GRID_RES,
      "row-major",
    );
    geo.setAttribute("aRoad", new THREE.BufferAttribute(new Float32Array(VERTS * VERTS), 1));
    geo.setAttribute("aZone", new THREE.BufferAttribute(new Float32Array(VERTS * VERTS), 1));
    return geo;
  }, []);

  useEffect(() => {
    return () => terrainGeo.dispose();
  }, [terrainGeo]);

  useEffect(() => {
    const pos = terrainGeo.attributes.position as THREE.BufferAttribute;
    const norm = terrainGeo.attributes.normal as THREE.BufferAttribute;
    const roadAttr = terrainGeo.attributes.aRoad as THREE.BufferAttribute;
    const zoneAttr = terrainGeo.attributes.aZone as THREE.BufferAttribute;

    const cellStep = MAP_SIZE / GRID_RES;
    const heights = built.heights;

    for (let zRow = 0; zRow < VERTS; zRow++) {
      for (let xCol = 0; xCol < VERTS; xCol++) {
        const idx = zRow * VERTS + xCol;
        const h = heights[idx];
        pos.setY(idx, h);
        roadAttr.setX(idx, built.roadMask[idx]);
        zoneAttr.setX(idx, built.zoneMask[idx]);

        const xL = Math.max(0, xCol - 1);
        const xR = Math.min(GRID_RES, xCol + 1);
        const zD = Math.max(0, zRow - 1);
        const zU = Math.min(GRID_RES, zRow + 1);

        const dhdx = (heights[zRow * VERTS + xR] - heights[zRow * VERTS + xL]) / ((xR - xL) * cellStep);
        const dhdz = (heights[zU * VERTS + xCol] - heights[zD * VERTS + xCol]) / ((zU - zD) * cellStep);
        const invLen = 1 / Math.hypot(dhdx, 1, dhdz);
        norm.setXYZ(idx, -dhdx * invLen, invLen, -dhdz * invLen);
      }
    }

    pos.needsUpdate = true;
    norm.needsUpdate = true;
    roadAttr.needsUpdate = true;
    zoneAttr.needsUpdate = true;
    terrainGeo.computeBoundingSphere();
  }, [built, terrainGeo]);

  const terrainMat = useMemo(() => createDCPS2TerrainMaterial(), []);
  const oceanMat = useMemo(() => createOceanWaterMaterial(), []);
  const roadTex = useMemo(
    () => createDCRoadTexture(gl.capabilities.getMaxAnisotropy()),
    [gl],
  );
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

  const roadGeo = useMemo(
    () => buildRoadRibbonGeometry(built.roadSamples, built.roadHalfWidth, built.roadClosed),
    [built.roadSamples, built.roadHalfWidth, built.roadClosed],
  );

  useEffect(() => {
    return () => roadGeo.dispose();
  }, [roadGeo]);

  const causewayGeo = useMemo(() => {
    if (built.causewaySamples.length < 2) return null;
    return buildRoadRibbonGeometry(built.causewaySamples, C12_ROAD_HALF_WIDTH, false);
  }, [built.causewaySamples]);

  useEffect(() => {
    return () => causewayGeo?.dispose();
  }, [causewayGeo]);

  // Khronos SimReady `.glb` Export via `@khr3/core` `exportKhrGlb`
  useEffect(() => {
    if (exportGlbNonce === handledExportRef.current) return;
    handledExportRef.current = exportGlbNonce;

    const root = new THREE.Group();
    root.name = `khr3_${mode}_${seed}`;

    const tMesh = new THREE.Mesh(
      terrainGeo.clone(),
      new THREE.MeshStandardMaterial({ color: "#587246", roughness: 0.9, flatShading: true }),
    );
    tMesh.name = "TerrainHeightfield";
    root.add(tMesh);

    const rMesh = new THREE.Mesh(
      roadGeo.clone(),
      new THREE.MeshStandardMaterial({ color: "#2d3238", roughness: 0.85, flatShading: true }),
    );
    rMesh.name = "RoadSplineRibbon";
    root.add(rMesh);

    void exportKhrGlb(
      root,
      [
        {
          nodeName: "TerrainHeightfield",
          collider: { meshNodeName: "TerrainHeightfield", friction: 0.85 },
        },
        {
          nodeName: "RoadSplineRibbon",
          collider: { meshNodeName: "RoadSplineRibbon", friction: 0.95 },
        },
      ],
      { khr3Seed: seed, khr3Topology: mode },
    ).then((glbBuffer) => {
      tMesh.geometry.dispose();
      (tMesh.material as THREE.Material).dispose();
      rMesh.geometry.dispose();
      (rMesh.material as THREE.Material).dispose();

      const blob = new Blob([glbBuffer], { type: "model/gltf-binary" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `khr3-${mode}-${seed}.glb`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
    });
  }, [exportGlbNonce, mode, seed, terrainGeo, roadGeo]);

  useEffect(() => {
    const activeRadius =
      tool === "zone" ? (zonePreset === "KHR3-C12" ? 15 : 11) : brushRadius;
    terrainMat.uniforms.uBrushRadius.value = activeRadius;
    terrainMat.uniforms.uBrushActive.value =
      tool === "raise" || tool === "lower" || tool === "zone" ? 1.0 : 0.0;
    terrainMat.uniforms.uRetroMode.value = shaderStyle === "dcps2" ? 1.0 : 0.0;
    terrainMat.uniforms.uAridBlend.value = mode === "highway" ? 1.0 : 0.0;
    oceanMat.uniforms.uRetroMode.value = shaderStyle === "dcps2" ? 1.0 : 0.0;

    const fogHex = mode === "highway" ? "#c99a74" : "#88a8bd";
    terrainMat.uniforms.uFogColor.value.set(fogHex);
    oceanMat.uniforms.uFogColor.value.set(fogHex);
  }, [tool, brushRadius, zonePreset, shaderStyle, mode, terrainMat, oceanMat]);

  useFrame((state, dt) => {
    oceanMat.uniforms.uTime.value = state.clock.elapsedTime;

    if (mode === "island") {
      const { applyGravityField, gravityField } = useCustomGravity.getState();
      const clampedDt = Math.min(dt, 1 / 30);
      const proxies: BuoyantProxy[] = [];
      for (const rb of buoyRefs.current) {
        if (rb && rb.isValid()) {
          applyGravityField(rb, clampedDt);
          proxies.push({ body: rb, volumeM3: 3.4, halfHeightM: 0.45 });
        }
      }
      stepCustomGravityBuoyancy(
        proxies,
        gravityField,
        { kind: "planar", levelY: WATER_LEVEL, densityKgM3: 1025 },
        state.clock.elapsedTime,
        clampedDt,
      );
    }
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
    if (now - lastSculptTimeRef.current < 32) return;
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
      const rot = zonePreset === "C12" ? 0 : Math.atan2(-e.point.x, -e.point.z);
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
  };

  const handlePointerMove = (e: ThreeEvent<PointerEvent>) => {
    terrainMat.uniforms.uBrushPos.value.copy(e.point);
    if (isSculptingRef.current && (tool === "raise" || tool === "lower")) {
      e.stopPropagation();
      applySculpt(e.point);
    } else if (dragNodeIdx !== null && tool === "road") {
      e.stopPropagation();
      const clampedX = Math.max(-MAP_SIZE * 0.45, Math.min(MAP_SIZE * 0.45, e.point.x));
      const clampedZ = Math.max(-MAP_SIZE * 0.45, Math.min(MAP_SIZE * 0.45, e.point.z));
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

  // Racetrack start/finish gantry orientation on sample 0
  const startGantry = useMemo(() => {
    if (mode !== "racetrack" || built.roadSamples.length < 3) return null;
    const a = built.roadSamples[0];
    const b = built.roadSamples[1];
    const rotY = Math.atan2(b.x - a.x, b.z - a.z);
    return { pos: [a.x, a.y, a.z] as [number, number, number], rotY };
  }, [mode, built.roadSamples]);

  return (
    <group>
      {/* Flat-Shaded Terrain Mesh */}
      <mesh
        geometry={terrainGeo}
        material={terrainMat}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        receiveShadow
      />

      {/* @khr3/core Direct Rapier WASM Heightfield (FIX_INTERNAL_EDGES = 1) */}
      <KhrHeightfield
        heights={built.rapierHeights}
        segments={GRID_RES}
        size={[MAP_SIZE, MAP_SIZE]}
        friction={0.85}
        version={colliderVersion}
      />

      {/* Primary Road / Racetrack Spline Ribbon */}
      <mesh geometry={roadGeo} raycast={() => null} receiveShadow>
        <meshStandardMaterial
          map={mode === "racetrack" ? trackTex : roadTex}
          roughness={0.86}
          metalness={0.05}
          flatShading
          polygonOffset
          polygonOffsetFactor={-1}
          polygonOffsetUnits={-1}
        />
      </mesh>

      {/* Island North Causeway Bridge + Portal to Forever Highway */}
      {causewayGeo && (
        <mesh geometry={causewayGeo} raycast={() => null} receiveShadow>
          <meshStandardMaterial
            map={roadTex}
            roughness={0.85}
            metalness={0.08}
            flatShading
            polygonOffset
            polygonOffsetFactor={-1}
            polygonOffsetUnits={-1}
          />
        </mesh>
      )}
      {built.portalPose && <LongDrivePortalGate pose={built.portalPose} />}

      {/* Racetrack Start/Finish Gantry */}
      {startGantry && (
        <RacetrackStartGantry
          pos={startGantry.pos}
          rotY={startGantry.rotY}
          halfWidth={built.roadHalfWidth}
        />
      )}

      {/* Interactive Road / Racetrack Spline Control Handles (`4: SPLINE`) */}
      {tool === "road" &&
        built.roadNodes.map((node, idx) => {
          const sampleIdx = Math.min(
            built.roadSamples.length - 1,
            Math.floor((idx / built.roadNodes.length) * built.roadSamples.length),
          );
          const y = (built.roadSamples[sampleIdx]?.y ?? 4) + 2.4;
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
                <octahedronGeometry args={[2.0, 0]} />
                <meshStandardMaterial
                  color={isDragging ? "#ef4444" : "#f59e0b"}
                  emissive={isDragging ? "#dc2626" : "#b45309"}
                  emissiveIntensity={0.35}
                  roughness={0.35}
                  metalness={0.4}
                  flatShading
                />
              </mesh>
              <mesh position={[0, -1.2, 0]}>
                <cylinderGeometry args={[0.12, 0.12, 2.4, 6]} />
                <meshStandardMaterial color="#e2e8f0" roughness={0.5} flatShading />
              </mesh>
            </group>
          );
        })}

      {/* Real Animated Flat-Shaded Ocean + Buoyant Harbor Pontoons */}
      {mode === "island" && (
        <>
          <mesh
            position={[0, WATER_LEVEL, 0]}
            rotation={[-Math.PI / 2, 0, 0]}
            material={oceanMat}
            raycast={() => null}
            renderOrder={2}
          >
            <planeGeometry args={[MAP_SIZE * 2.6, MAP_SIZE * 2.6, 56, 56]} />
          </mesh>
          {HARBOR_BUOY_POSITIONS.map((pos, idx) => (
            <RigidBody
              key={`${seed}-buoy-${idx}`}
              ref={(rb) => {
                buoyRefs.current[idx] = rb;
              }}
              position={pos}
              colliders={false}
              canSleep={false}
            >
              <CuboidCollider args={[1.1, 0.42, 1.1]} density={0.48} friction={0.75} />
              <mesh castShadow receiveShadow>
                <boxGeometry args={[2.2, 0.84, 2.2]} />
                <meshStandardMaterial
                  color="#ea580c"
                  roughness={0.62}
                  metalness={0.22}
                  flatShading
                />
              </mesh>
              <mesh position={[0, 0.52, 0]} castShadow>
                <boxGeometry args={[1.6, 0.2, 1.6]} />
                <meshStandardMaterial
                  color="#cbd5e1"
                  roughness={0.75}
                  metalness={0.15}
                  flatShading
                />
              </mesh>
            </RigidBody>
          ))}
        </>
      )}

      {/* @khr3/c12 Cyclotomic Instanced Settlement + Stamped C12 Buildings */}
      <C12BatchRenderer batches={built.c12Batches} />

      {/* GPU-Instanced Flat-Shaded Biome Foliage & Boulders */}
      <BiomeClutter
        trees={built.trees}
        boulders={built.boulders}
        arid={mode === "highway"}
      />

      {/* Stamped Subterranean Portals, Shafts, & KHR Service Garages */}
      {built.zones.map((z) => (
        <ZoneStructure key={z.id} zone={z} />
      ))}
    </group>
  );
}
