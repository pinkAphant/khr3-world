import React, { useCallback, useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { useFrame, useThree } from "@react-three/fiber";
import {
  CuboidCollider,
  RigidBody,
  useAfterPhysicsStep,
  useBeforePhysicsStep,
  useRapier,
  type RapierRigidBody,
} from "@react-three/rapier";
import { cloneKhrBundle, type KhrAssetBundle } from "@khr3/core";
import type { KhrAssemblyHandle } from "@khr3/core/react";
import { KhrVehicle, type KhrVehicleJointsHandle } from "@khr3/core/vehicle";
import { Ecctrl, type EcctrlHandle } from "@pinkaphant/ecctrl";
import type { EcctrlVehicleHandle } from "@pinkaphant/ecctrl/vehicle";
import {
  EcctrlCameraControls,
  type EcctrlCameraControlsHandle,
} from "@pinkaphant/ecctrl/camera";
import { useCustomGravity } from "@pinkaphant/ecctrl/gravity";
import { strikeBreakableJunk } from "@pinkaphant/kolmo";
import { CAR_RECIPE_PRESETS, compileKolmogorovRecipeBundle } from "@pinkaphant/kolmo/cars";
import {
  TransformTrait,
  VehicleTelemetryTrait,
  VehicleTrait,
  VelocityTrait,
  createEmptyVehicleCmd,
  useActorEntity,
  useVehicleEntity,
} from "@pinkaphant/kolmo/ecs";
import { KolmoSceneReplay } from "@pinkaphant/kolmo/replay";
import { getStore, unpackEntity, type Entity } from "koota";
import { useQuery } from "koota/react";
import {
  clampCameraOutsidePlanetoids,
  evaluateSafePlanarCameraFloor,
} from "../core/cameraGuard";
import {
  ECCTRL_SURFACE_PRESETS,
  applyGarageSetupToBundle,
  resolveWorldSurfacePreset,
  type GarageSetupPresetId,
} from "../core/ecctrlPresets";
import { CHUNK_SIZE, LAKE_WATER_LEVEL, OASIS_WATER_LEVEL, WATER_LEVEL } from "../core/kolmogorov";
import {
  MELEE_CYCLE_DURATION_S,
  computeKineticSlugImpulse,
  computeSiloHubLayout,
  createArmoryCarbineBundle,
  createHangarVtolBundle,
  createMarinaSpeedboatBundle,
  createMeleeShockBladeBundle,
  evaluateMeleeSwingKinematics,
} from "../core/kolmoSilos";
import {
  buildExplorerSuitGroup,
  createMathCarTemplateBundle,
} from "../core/mathCar";
import { getPlanetoidSpecs } from "../core/planetoids";
import { applyKolmoFlatStyle } from "../core/siloLoader";
import { evaluateWaveDisplacement, stepWatercraftHydrodynamics } from "../core/water";
import {
  PeerMeta,
  PeerPose,
  PeerTag,
  ecsWorld,
  useEditorStore,
  vehicleTelemetrySink,
  type CustomSiloEntry,
  type DriveMode,
} from "../ecs/world";
import type { PartySyncHandle } from "../net/usePartySync";
import { KolmoSiloStations } from "./KolmoSiloStations";

/* ── Zero-GC Pooled Combat Spark Ring Buffer & Kinetic Tracer ─────────────── */
const SPARK_POOL_SIZE = 24;

interface SparkSlot {
  active: boolean;
  age: number;
  maxAge: number;
  px: number;
  py: number;
  pz: number;
  vx: number;
  vy: number;
  vz: number;
}

const _sparkDummy = new THREE.Object3D();
const _tracerMid = new THREE.Vector3();
const _tracerDir = new THREE.Vector3();
const _tracerUp = new THREE.Vector3(0, 1, 0);
const _tracerQuat = new THREE.Quaternion();

interface CombatFxHandle {
  spawnTracer: (from: THREE.Vector3, to: THREE.Vector3, colorHex: string) => void;
  spawnSparks: (at: THREE.Vector3, normal: THREE.Vector3, count: number, colorHex: string) => void;
}

function CombatFxLayer({ fxRef }: { fxRef: React.MutableRefObject<CombatFxHandle | null> }) {
  const instRef = useRef<THREE.InstancedMesh>(null);
  const tracerRef = useRef<THREE.Mesh>(null);
  const tracerAgeRef = useRef(99);
  const cursorRef = useRef(0);

  const slots = useMemo<SparkSlot[]>(
    () =>
      Array.from({ length: SPARK_POOL_SIZE }, () => ({
        active: false,
        age: 0,
        maxAge: 0.28,
        px: 0,
        py: -999,
        pz: 0,
        vx: 0,
        vy: 0,
        vz: 0,
      })),
    [],
  );

  const sparkGeo = useMemo(() => new THREE.OctahedronGeometry(0.055, 0), []);
  const sparkMat = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        color: "#fbbf24",
      }),
    [],
  );
  const tracerGeo = useMemo(() => {
    const g = new THREE.CylinderGeometry(0.016, 0.016, 1.0, 6);
    return g;
  }, []);
  const tracerMat = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        color: "#38bdf8",
        transparent: true,
        opacity: 0.88,
        depthWrite: false,
      }),
    [],
  );

  useEffect(() => {
    return () => {
      sparkGeo.dispose();
      sparkMat.dispose();
      tracerGeo.dispose();
      tracerMat.dispose();
    };
  }, [sparkGeo, sparkMat, tracerGeo, tracerMat]);

  useEffect(() => {
    const mesh = instRef.current;
    if (mesh) {
      _sparkDummy.position.set(0, -999, 0);
      _sparkDummy.scale.setScalar(0.001);
      _sparkDummy.updateMatrix();
      for (let i = 0; i < SPARK_POOL_SIZE; i++) {
        mesh.setMatrixAt(i, _sparkDummy.matrix);
      }
      mesh.instanceMatrix.needsUpdate = true;
    }

    fxRef.current = {
      spawnTracer: (from, to, colorHex) => {
        const tm = tracerRef.current;
        if (!tm) return;
        _tracerDir.subVectors(to, from);
        const len = _tracerDir.length();
        if (len < 0.08) return;
        _tracerMid.addVectors(from, to).multiplyScalar(0.5);
        _tracerDir.multiplyScalar(1 / len);
        _tracerQuat.setFromUnitVectors(_tracerUp, _tracerDir);
        tm.position.copy(_tracerMid);
        tm.quaternion.copy(_tracerQuat);
        tm.scale.set(1, len, 1);
        tracerMat.color.set(colorHex);
        tracerMat.opacity = 0.92;
        tm.visible = true;
        tracerAgeRef.current = 0;
      },
      spawnSparks: (at, normal, count, colorHex) => {
        sparkMat.color.set(colorHex);
        const n = Math.min(SPARK_POOL_SIZE, count);
        for (let i = 0; i < n; i++) {
          const idx = cursorRef.current % SPARK_POOL_SIZE;
          cursorRef.current++;
          const s = slots[idx];
          s.active = true;
          s.age = 0;
          s.maxAge = 0.22 + (i % 4) * 0.045;
          s.px = at.x + normal.x * 0.05;
          s.py = at.y + normal.y * 0.05;
          s.pz = at.z + normal.z * 0.05;
          const az = (i / n) * Math.PI * 2 + cursorRef.current * 0.37;
          const spread = 2.4 + (i % 3) * 1.35;
          s.vx = normal.x * 4.2 + Math.cos(az) * spread;
          s.vy = Math.abs(normal.y) * 3.2 + 2.1 + (i % 3) * 0.9;
          s.vz = normal.z * 4.2 + Math.sin(az) * spread;
        }
      },
    };
    return () => {
      fxRef.current = null;
    };
  }, [fxRef, slots, sparkMat, tracerMat]);

  const slotsRef = useRef<SparkSlot[]>(slots);
  slotsRef.current = slots;
  const tracerMatRef = useRef<THREE.MeshBasicMaterial>(tracerMat);
  tracerMatRef.current = tracerMat;

  useFrame((_, rawDt) => {
    const dt = Math.min(rawDt, 0.05);
    if (tracerRef.current && tracerRef.current.visible) {
      tracerAgeRef.current += dt;
      if (tracerAgeRef.current >= 0.085) {
        tracerRef.current.visible = false;
      } else {
        tracerMatRef.current.opacity = Math.max(0, 0.92 * (1 - tracerAgeRef.current / 0.085));
      }
    }

    const mesh = instRef.current;
    if (!mesh) return;
    const pool = slotsRef.current;
    let dirty = false;
    for (let i = 0; i < SPARK_POOL_SIZE; i++) {
      const s = pool[i];
      if (!s.active) continue;
      dirty = true;
      s.age += dt;
      if (s.age >= s.maxAge) {
        s.active = false;
        _sparkDummy.position.set(0, -999, 0);
        _sparkDummy.scale.setScalar(0.001);
        _sparkDummy.updateMatrix();
        mesh.setMatrixAt(i, _sparkDummy.matrix);
        continue;
      }
      s.vy -= 14.5 * dt;
      s.px += s.vx * dt;
      s.py += s.vy * dt;
      s.pz += s.vz * dt;
      const scale = Math.max(0.1, 1 - s.age / s.maxAge);
      _sparkDummy.position.set(s.px, s.py, s.pz);
      _sparkDummy.scale.setScalar(scale);
      _sparkDummy.updateMatrix();
      mesh.setMatrixAt(i, _sparkDummy.matrix);
    }
    if (dirty) {
      mesh.instanceMatrix.needsUpdate = true;
    }
  });

  return (
    <group name="kolmo_combat_fx">
      <mesh
        ref={tracerRef}
        geometry={tracerGeo}
        material={tracerMat}
        visible={false}
        frustumCulled={false}
        raycast={() => null}
      />
      <instancedMesh
        ref={instRef}
        args={[sparkGeo, sparkMat, SPARK_POOL_SIZE]}
        frustumCulled={false}
        raycast={() => null}
      />
    </group>
  );
}

/* ── Smooth Parametric Explorer + Socket-Mounted Handheld Armory / Melee ──── */
function ExplorerAvatarWithSocket({
  suitColor,
  handheldBundle,
  handSocketRef,
  visible = true,
}: {
  suitColor: string;
  handheldBundle?: KhrAssetBundle | null;
  handSocketRef?: React.RefObject<THREE.Group | null>;
  visible?: boolean;
}) {
  const asset = useMemo(() => buildExplorerSuitGroup(suitColor), [suitColor]);
  useEffect(() => () => asset.dispose(), [asset]);

  const weaponClone = useMemo(() => {
    if (!handheldBundle) return null;
    return cloneKhrBundle(handheldBundle);
  }, [handheldBundle]);

  return (
    <group visible={visible}>
      <primitive object={asset.group} />
      {handSocketRef && (
        <group ref={handSocketRef} position={[-0.28, 0.22, 0.34]} rotation={[0.12, 0, 0]}>
          {weaponClone && <primitive object={weaponClone.scene} />}
        </group>
      )}
    </group>
  );
}

/* ── Persistent Garage Car Mount (GT-380 or Kolmo Recipe + Ecctrl Presets) ── */
export interface CraftRegistryEntry {
  readonly id: string;
  readonly label: string;
  readonly driveMode: DriveMode;
  readonly silo: "garage" | "hangar" | "marina";
  getBody: () => RapierRigidBody | null;
  getVehicleHandle: () => EcctrlVehicleHandle | null;
  getJointsHandle: () => KhrVehicleJointsHandle | null;
  getVisualTemplate: () => THREE.Object3D | null;
}

function resolveGarageBaseBundle(chassisId: string): KhrAssetBundle {
  if (chassisId !== "gt380" && chassisId in CAR_RECIPE_PRESETS) {
    const recipeBundle = compileKolmogorovRecipeBundle(chassisId);
    applyKolmoFlatStyle(recipeBundle.scene);
    return recipeBundle;
  }
  return createMathCarTemplateBundle();
}

function PersistentGarageCar({
  position,
  rotY,
  setupId,
  chassisId,
  enableCustomGravity,
  craftRegistry,
  brakeMatRef,
  reverseMatRef,
}: {
  position: [number, number, number];
  rotY: number;
  setupId: GarageSetupPresetId;
  chassisId: string;
  enableCustomGravity: boolean;
  craftRegistry: Map<string, CraftRegistryEntry>;
  brakeMatRef: React.MutableRefObject<THREE.MeshStandardMaterial | null>;
  reverseMatRef: React.MutableRefObject<THREE.MeshStandardMaterial | null>;
}) {
  const vehicleRef = useRef<EcctrlVehicleHandle | null>(null);
  const jointsRef = useRef<KhrVehicleJointsHandle | null>(null);

  const tuned = useMemo(() => {
    const base = resolveGarageBaseBundle(chassisId);
    const applied = applyGarageSetupToBundle(base, setupId);
    const mats: {
      brakeMat: THREE.MeshStandardMaterial | null;
      reverseMat: THREE.MeshStandardMaterial | null;
    } = {
      brakeMat: null,
      reverseMat: null,
    };
    applied.scene.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      if (obj.material instanceof THREE.MeshStandardMaterial) {
        if (obj.material.name === "gt_led_taillight") {
          mats.brakeMat = obj.material.clone();
          obj.material = mats.brakeMat;
        } else if (obj.material.name === "gt_reverse_lamp") {
          mats.reverseMat = obj.material.clone();
          obj.material = mats.reverseMat;
        }
      }
    });
    const label =
      chassisId !== "gt380" && chassisId in CAR_RECIPE_PRESETS
        ? CAR_RECIPE_PRESETS[chassisId].label
        : "KHR-GT380";
    return { bundle: applied, brakeMat: mats.brakeMat, reverseMat: mats.reverseMat, label };
  }, [chassisId, setupId]);

  const vehEntity = useVehicleEntity({
    id: "garage_car",
    label: tuned.label,
    bundle: tuned.bundle,
    vehicleRef,
    jointsRef,
    enterRadius: 5.5,
  });

  const handleVehRef = useCallback(
    (inst: EcctrlVehicleHandle | null) => {
      vehicleRef.current = inst;
      return vehEntity.attachRef(inst);
    },
    [vehEntity],
  );

  const handleJointsRef = useCallback(
    (inst: KhrVehicleJointsHandle | null) => {
      jointsRef.current = inst;
      return vehEntity.attachJointsRef(inst);
    },
    [vehEntity],
  );

  useEffect(() => {
    brakeMatRef.current = tuned.brakeMat;
    reverseMatRef.current = tuned.reverseMat;
    craftRegistry.set("garage_car", {
      id: "garage_car",
      label: tuned.label,
      driveMode: "car",
      silo: "garage",
      getBody: () => vehicleRef.current?.body ?? null,
      getVehicleHandle: () => vehicleRef.current,
      getJointsHandle: () => jointsRef.current,
      getVisualTemplate: () => tuned.bundle.scene,
    });
    return () => {
      craftRegistry.delete("garage_car");
      brakeMatRef.current = null;
      reverseMatRef.current = null;
      tuned.brakeMat?.dispose();
      tuned.reverseMat?.dispose();
    };
  }, [tuned, craftRegistry, brakeMatRef, reverseMatRef]);

  return (
    <KhrVehicle
      ref={handleVehRef}
      jointsRef={handleJointsRef}
      bundle={tuned.bundle}
      position={position}
      rotation={[0, rotY, 0]}
      enableCustomGravity={enableCustomGravity}
      gravityDirLerpSpeed={8}
      canSleep={false}
    />
  );
}

/* ── Persistent Hangar Quad-VTOL Mount (<KhrVehicle> + 4 Lift Propellers) ── */
function PersistentHangarVtol({
  position,
  rotY,
  enableCustomGravity,
  craftRegistry,
}: {
  position: [number, number, number];
  rotY: number;
  enableCustomGravity: boolean;
  craftRegistry: Map<string, CraftRegistryEntry>;
}) {
  const vehicleRef = useRef<EcctrlVehicleHandle | null>(null);
  const jointsRef = useRef<KhrVehicleJointsHandle | null>(null);
  const bundle = useMemo(() => cloneKhrBundle(createHangarVtolBundle()), []);

  const vehEntity = useVehicleEntity({
    id: "hangar_vtol",
    label: "KHR-VX4 VTOL",
    bundle,
    vehicleRef,
    jointsRef,
    enterRadius: 6.2,
  });

  const handleVehRef = useCallback(
    (inst: EcctrlVehicleHandle | null) => {
      vehicleRef.current = inst;
      return vehEntity.attachRef(inst);
    },
    [vehEntity],
  );

  const handleJointsRef = useCallback(
    (inst: KhrVehicleJointsHandle | null) => {
      jointsRef.current = inst;
      return vehEntity.attachJointsRef(inst);
    },
    [vehEntity],
  );

  useEffect(() => {
    craftRegistry.set("hangar_vtol", {
      id: "hangar_vtol",
      label: "KHR-VX4 VTOL",
      driveMode: "flight",
      silo: "hangar",
      getBody: () => vehicleRef.current?.body ?? null,
      getVehicleHandle: () => vehicleRef.current,
      getJointsHandle: () => jointsRef.current,
      getVisualTemplate: () => bundle.scene,
    });
    return () => {
      craftRegistry.delete("hangar_vtol");
    };
  }, [bundle, craftRegistry]);

  return (
    <KhrVehicle
      ref={handleVehRef}
      jointsRef={handleJointsRef}
      bundle={bundle}
      position={position}
      rotation={[0, rotY, 0]}
      enableCustomGravity={enableCustomGravity}
      gravityDirLerpSpeed={8}
      canSleep={false}
    />
  );
}

/* ── Persistent Marina Offshore Speedboat Mount (6DOF Wave Hydrodynamics) ── */
function PersistentMarinaBoat({
  id,
  label,
  sourceBundle,
  position,
  rotY,
  craftRegistry,
  boatEntitiesRef,
}: {
  id: string;
  label: string;
  sourceBundle?: KhrAssetBundle;
  position: [number, number, number];
  rotY: number;
  craftRegistry: Map<string, CraftRegistryEntry>;
  boatEntitiesRef: React.MutableRefObject<Map<string, Entity>>;
}) {
  const rbRef = useRef<RapierRigidBody | null>(null);
  const initPoseRef = useRef({ position, rotY });
  initPoseRef.current = { position, rotY };
  const bundle = useMemo(
    () => cloneKhrBundle(sourceBundle ?? createMarinaSpeedboatBundle()),
    [sourceBundle],
  );

  const attachBoatBodyRef = useCallback((inst: RapierRigidBody | null) => {
    rbRef.current = inst;
  }, []);

  useEffect(() => {
    const { position: initPos, rotY: initYaw } = initPoseRef.current;
    const ent = ecsWorld.spawn(
      VehicleTrait({
        id,
        label,
        handle: null,
        jointsHandle: null,
        seatOffset: [0.42, 0.54, -0.25],
        exitOffset: [2.2, 0.75, 0],
        isFlight: false,
        enterRadius: 6.5,
        lights: [],
        headlightsOn: true,
        defaultPiloted: false,
        autoBoarded: false,
      }),
      TransformTrait({
        x: initPos[0],
        y: initPos[1],
        z: initPos[2],
        qx: 0,
        qy: Math.sin(initYaw * 0.5),
        qz: 0,
        qw: Math.cos(initYaw * 0.5),
      }),
      VelocityTrait,
      VehicleTelemetryTrait,
    );
    boatEntitiesRef.current.set(id, ent);

    craftRegistry.set(id, {
      id,
      label,
      driveMode: "boat",
      silo: "marina",
      getBody: () => rbRef.current,
      getVehicleHandle: () => null,
      getJointsHandle: () => null,
      getVisualTemplate: () => bundle.scene,
    });

    return () => {
      craftRegistry.delete(id);
      boatEntitiesRef.current.delete(id);
      if (ent.isAlive()) ent.destroy();
    };
  }, [id, label, bundle, craftRegistry, boatEntitiesRef]);

  return (
    <RigidBody
      ref={attachBoatBodyRef}
      position={position}
      rotation={[0, rotY, 0]}
      colliders={false}
      canSleep={false}
    >
      <CuboidCollider
        args={[0.98, 0.34, 2.25]}
        position={[0, -0.08, 0]}
        mass={Math.max(180, bundle.totalDynamicMass || 1120)}
        friction={0.22}
      />
      <primitive object={bundle.scene} />
    </RigidBody>
  );
}

/* ── User-Dropped Custom Garage / Hangar <KhrVehicle> Craft ──────────────── */
function PersistentCustomKhrVehicle({
  entry,
  origin,
  enableCustomGravity,
  craftRegistry,
}: {
  entry: CustomSiloEntry;
  origin: [number, number, number];
  enableCustomGravity: boolean;
  craftRegistry: Map<string, CraftRegistryEntry>;
}) {
  const vehicleRef = useRef<EcctrlVehicleHandle | null>(null);
  const jointsRef = useRef<KhrVehicleJointsHandle | null>(null);
  const bundle = useMemo(() => cloneKhrBundle(entry.bundle), [entry.bundle]);
  const isFlight = entry.classification.silo === "hangar";
  const pos: [number, number, number] = [
    origin[0] + entry.spawnOffset[0],
    origin[1] + entry.spawnOffset[1],
    origin[2] + entry.spawnOffset[2],
  ];

  const vehEntity = useVehicleEntity({
    id: entry.id,
    label: entry.label,
    bundle,
    vehicleRef,
    jointsRef,
    enterRadius: 6.0,
  });

  const handleVehRef = useCallback(
    (inst: EcctrlVehicleHandle | null) => {
      vehicleRef.current = inst;
      return vehEntity.attachRef(inst);
    },
    [vehEntity],
  );

  const handleJointsRef = useCallback(
    (inst: KhrVehicleJointsHandle | null) => {
      jointsRef.current = inst;
      return vehEntity.attachJointsRef(inst);
    },
    [vehEntity],
  );

  useEffect(() => {
    craftRegistry.set(entry.id, {
      id: entry.id,
      label: entry.label,
      driveMode: isFlight ? "flight" : "car",
      silo: isFlight ? "hangar" : "garage",
      getBody: () => vehicleRef.current?.body ?? null,
      getVehicleHandle: () => vehicleRef.current,
      getJointsHandle: () => jointsRef.current,
      getVisualTemplate: () => bundle.scene,
    });
    return () => {
      craftRegistry.delete(entry.id);
    };
  }, [entry, bundle, isFlight, craftRegistry]);

  return (
    <KhrVehicle
      ref={handleVehRef}
      jointsRef={handleJointsRef}
      bundle={bundle}
      position={pos}
      enableCustomGravity={enableCustomGravity}
      gravityDirLerpSpeed={8}
      canSleep={false}
    />
  );
}

function RemotePeerAvatar({ entity }: { entity: Entity }) {
  const groupRef = useRef<THREE.Group>(null);
  const entityRef = useRef<Entity>(entity);
  entityRef.current = entity;
  const meta = entity.get(PeerMeta);

  useFrame((_, dt) => {
    const pose = entityRef.current.get(PeerPose);
    if (!pose || !groupRef.current) return;
    const lerp = 1 - Math.exp(-14 * dt);
    pose.x += (pose.tx - pose.x) * lerp;
    pose.y += (pose.ty - pose.y) * lerp;
    pose.z += (pose.tz - pose.z) * lerp;
    pose.ry += (pose.try - pose.ry) * lerp;
    groupRef.current.position.set(pose.x, pose.y, pose.z);
    groupRef.current.rotation.y = pose.ry;
  });

  return (
    <group ref={groupRef}>
      <ExplorerAvatarWithSocket suitColor={meta?.color ?? "#f59e0b"} />
    </group>
  );
}

interface PlayerRigProps {
  spawnPoint: [number, number, number];
  boatSpawn: { pos: [number, number, number]; rotY: number } | null;
  portalPose: { pos: [number, number, number]; rotY: number } | null;
  floorSamplerRef: React.RefObject<(x: number, z: number) => number>;
  netRef: React.RefObject<PartySyncHandle>;
}

const PARKED_VEHICLE_CMD = createEmptyVehicleCmd(true);
const _camTarget = new THREE.Vector3();
const _dampedLookTarget = new THREE.Vector3();
const _camPos = new THREE.Vector3();
const _rayAnchor = new THREE.Vector3();
const _rayDir = new THREE.Vector3();
const _camTangentZ = new THREE.Vector3();
const _camTangentX = new THREE.Vector3();
const _refForward = new THREE.Vector3(0, 0, 1);
const _refRight = new THREE.Vector3(1, 0, 0);
const _smoothedUp = new THREE.Vector3(0, 1, 0);
const _worldUp = new THREE.Vector3(0, 1, 0);
const _uprightQuat = new THREE.Quaternion();
const _activePosVec = new THREE.Vector3();
const _craftPosVec = new THREE.Vector3();
const _velVec = new THREE.Vector3();
const _exitPosVec = new THREE.Vector3();
const _shotOrigin = new THREE.Vector3();
const _shotEnd = new THREE.Vector3();
const _shotDir = new THREE.Vector3();
const _hitNormal = new THREE.Vector3();
const _fanDir = new THREE.Vector3();

export function PlayerRig({
  spawnPoint,
  boatSpawn,
  portalPose,
  floorSamplerRef,
  netRef,
}: PlayerRigProps) {
  const seed = useEditorStore((s) => s.seed);
  const tool = useEditorStore((s) => s.tool);
  const mode = useEditorStore((s) => s.mode);
  const driveMode = useEditorStore((s) => s.driveMode);
  const activeSilo = useEditorStore((s) => s.activeSilo);
  const pilotedCraftId = useEditorStore((s) => s.pilotedCraftId);
  const equippedHandheldId = useEditorStore((s) => s.equippedHandheldId);
  const garageSetupId = useEditorStore((s) => s.garageSetupId);
  const garageChassisId = useEditorStore((s) => s.garageChassisId);
  const customSilos = useEditorStore((s) => s.customSilos);
  const siloWarpNonce = useEditorStore((s) => s.siloWarpNonce);

  const setPilotedCraft = useEditorStore((s) => s.setPilotedCraft);
  const setEquippedHandheld = useEditorStore((s) => s.setEquippedHandheld);
  const setReplayStatus = useEditorStore((s) => s.setReplayStatus);

  const { rapier, world: rapierWorld } = useRapier();
  const { camera, gl, invalidate } = useThree();

  const peers = useQuery(PeerTag, PeerMeta, PeerPose);

  const ecctrlRef = useRef<EcctrlHandle | null>(null);
  const actorEntity = useActorEntity({ id: "pilot", ecctrlRef });
  const attachActorRef = useCallback(
    (inst: EcctrlHandle | null) => {
      ecctrlRef.current = inst;
      return actorEntity.attachRef(inst);
    },
    [actorEntity],
  );

  const handSocketRef = useRef<THREE.Group | null>(null);
  const camCtrlRef = useRef<EcctrlCameraControlsHandle>(null);
  const combatFxRef = useRef<CombatFxHandle | null>(null);

  const craftRegistryRef = useRef<Map<string, CraftRegistryEntry>>(new Map());
  const assemblyRegistryRef = useRef<Set<KhrAssemblyHandle>>(new Set());
  const boatEntitiesRef = useRef<Map<string, Entity>>(new Map());
  const brakeMatRef = useRef<THREE.MeshStandardMaterial | null>(null);
  const reverseMatRef = useRef<THREE.MeshStandardMaterial | null>(null);

  const lastActivePosRef = useRef<THREE.Vector3>(new THREE.Vector3(...spawnPoint));
  const lastActiveUpRef = useRef<THREE.Vector3>(new THREE.Vector3(0, 1, 0));
  const portalCooldownRef = useRef(0);
  const lastNetSendRef = useRef(0);
  const initializedCamRef = useRef(false);

  // Combat & handheld state refs
  const lastShotClockRef = useRef(-10);
  const recoilOffsetRef = useRef(0);
  const meleeTriggerClockRef = useRef(-10);
  const meleeHitHandlesRef = useRef<Set<number>>(new Set());
  const cameraTraumaRef = useRef(0);

  // KolmoSceneReplay recorder & scrubber
  const replayRef = useRef<KolmoSceneReplay>(new KolmoSceneReplay(1200));
  const replayRecordStartRef = useRef(0);
  const replayCursorRef = useRef(0);
  const lastReplayDeciSecRef = useRef(-1);

  // Cached telemetry integers to avoid redundant DOM text writes
  const lastSpeedIntRef = useRef(-1);
  const lastGearStrRef = useRef("");
  const lastRpmIntRef = useRef(-1);
  const lastSlipIntRef = useRef(-1);
  const lastSurfaceStrRef = useRef("");
  const lastPromptStrRef = useRef("");
  const doorsOpenRef = useRef(false);
  const hoodOpenRef = useRef(false);

  // Chase & cockpit camera state
  const cockpitModeRef = useRef(false);
  const orbitYawRef = useRef(0);
  const orbitPitchRef = useRef(0.24);
  const chaseZoomRef = useRef(1.0);
  const draggingLookRef = useRef(false);
  const ptrDownPosRef = useRef({ x: 0, y: 0 });
  const lastPtrRef = useRef({ x: 0, y: 0 });

  const rapierRay = useMemo(
    () => new rapier.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 1, z: 0 }),
    [rapier],
  );

  const planetSpecs = useMemo(
    () => (mode === "planet" ? getPlanetoidSpecs(seed) : []),
    [mode, seed],
  );

  const planetOceanSpec = useMemo(() => {
    if (mode !== "planet" || planetSpecs.length === 0) return null;
    const p = planetSpecs[0];
    return {
      kind: "spherical" as const,
      center: p.center.clone(),
      radiusM: p.oceanRadiusM,
      densityKgM3: 1025,
    };
  }, [mode, planetSpecs]);

  // Compute deterministic multi-silo hub layout around current topology spawn
  const hubLayout = useMemo(() => {
    const boatPose = boatSpawn
      ? {
          pos: [
            boatSpawn.pos[0],
            mode === "planet"
              ? boatSpawn.pos[1]
              : WATER_LEVEL + evaluateWaveDisplacement(boatSpawn.pos[0], boatSpawn.pos[2], 0) + 0.22,
            boatSpawn.pos[2],
          ] as [number, number, number],
          rotY: boatSpawn.rotY,
        }
      : null;
    return computeSiloHubLayout(spawnPoint, boatPose, floorSamplerRef.current, mode);
  }, [spawnPoint, boatSpawn, floorSamplerRef, mode]);

  const actorInitialSpawn = useMemo<[number, number, number]>(() => {
    if (
      pilotedCraftId === "foot" &&
      (activeSilo === "armory" || activeSilo === "melee") &&
      hubLayout.rangeTargets.length > 0
    ) {
      const midTarget = hubLayout.rangeTargets[1] ?? hubLayout.rangeTargets[0];
      const standX = midTarget.pos[0];
      const standZ = midTarget.pos[2] - (activeSilo === "melee" ? 2.15 : 6.2);
      const standY =
        Math.max(WATER_LEVEL + 0.45, floorSamplerRef.current(standX, standZ)) + 1.25;
      return [standX, standY, standZ];
    }
    return hubLayout.actorSpawn;
  }, [pilotedCraftId, activeSilo, hubLayout, floorSamplerRef]);

  // Partition user-imported .glb silos by runtime
  const customVehicleSilos = useMemo(
    () =>
      customSilos.filter(
        (c) => c.classification.silo === "garage" || c.classification.silo === "hangar",
      ),
    [customSilos],
  );
  const customMarinaSilos = useMemo(
    () => customSilos.filter((c) => c.classification.silo === "marina"),
    [customSilos],
  );
  const customWorldAssemblies = useMemo(
    () => customSilos.filter((c) => c.classification.silo === "c12"),
    [customSilos],
  );

  const activeHandheldBundle = useMemo<KhrAssetBundle | null>(() => {
    if (pilotedCraftId !== "foot") return null;
    if (equippedHandheldId === "armory_carbine") return createArmoryCarbineBundle();
    if (equippedHandheldId === "melee_blade") return createMeleeShockBladeBundle();
    const custom = customSilos.find((c) => c.id === equippedHandheldId);
    return custom ? custom.bundle : createArmoryCarbineBundle();
  }, [pilotedCraftId, equippedHandheldId, customSilos]);

  const activeHandheldIsMelee = useMemo(() => {
    if (equippedHandheldId === "melee_blade") return true;
    const custom = customSilos.find((c) => c.id === equippedHandheldId);
    return custom?.classification.silo === "melee";
  }, [equippedHandheldId, customSilos]);

  // Apply impact impulse across any matching <KhrAssembly> or <KhrVehicleJointsHandle> breakaway joint
  const dispatchBreakawayJointImpulse = useCallback(
    (hitBodyHandle: number, impulseNs: number) => {
      for (const asm of assemblyRegistryRef.current) {
        for (const name of asm.jointNames) {
          const partRb = asm.getBody(name);
          if (partRb && partRb.handle === hitBodyHandle) {
            asm.getJointRuntime(name)?.applyImpactImpulse(impulseNs);
          }
        }
      }
      for (const craft of craftRegistryRef.current.values()) {
        const jh = craft.getJointsHandle();
        if (!jh) continue;
        for (const name of jh.jointNames) {
          const partRb = jh.getBody(name);
          if (partRb && partRb.handle === hitBodyHandle) {
            jh.getJointRuntime(name)?.applyImpactImpulse(impulseNs);
          }
        }
      }
    },
    [],
  );

  const triggerHandheldAction = useCallback(() => {
    const st = useEditorStore.getState();
    if (st.tool !== "play" || st.pilotedCraftId !== "foot") return;
    const nowSec = performance.now() * 0.001;

    if (activeHandheldIsMelee) {
      if (nowSec - meleeTriggerClockRef.current < MELEE_CYCLE_DURATION_S * 0.85) return;
      meleeTriggerClockRef.current = nowSec;
      meleeHitHandlesRef.current.clear();
      invalidate();
      return;
    }

    // Armory Kinetic Slug Fire
    if (nowSec - lastShotClockRef.current < 0.15) return;
    lastShotClockRef.current = nowSec;
    recoilOffsetRef.current = -0.055;

    const actorBody = ecctrlRef.current?.body;
    const selfHandle = actorBody?.handle ?? -1;

    camera.getWorldDirection(_shotDir).normalize();
    if (handSocketRef.current) {
      handSocketRef.current.getWorldPosition(_shotOrigin);
      _shotOrigin.addScaledVector(_shotDir, 0.45);
    } else {
      _shotOrigin.copy(lastActivePosRef.current).addScaledVector(_smoothedUp, 0.55);
      _shotOrigin.addScaledVector(_shotDir, 0.65);
    }

    const maxRange = 180;
    rapierRay.origin.x = _shotOrigin.x;
    rapierRay.origin.y = _shotOrigin.y;
    rapierRay.origin.z = _shotOrigin.z;
    rapierRay.dir.x = _shotDir.x;
    rapierRay.dir.y = _shotDir.y;
    rapierRay.dir.z = _shotDir.z;

    const hit = rapierWorld.castRayAndGetNormal(
      rapierRay,
      maxRange,
      true,
      undefined,
      undefined,
      undefined,
      actorBody ?? undefined,
    );

    if (hit && hit.collider.parent()?.handle !== selfHandle) {
      const toi = hit.timeOfImpact;
      _shotEnd.copy(_shotOrigin).addScaledVector(_shotDir, toi);
      _hitNormal.set(hit.normal.x, hit.normal.y, hit.normal.z);
      combatFxRef.current?.spawnTracer(_shotOrigin, _shotEnd, "#38bdf8");
      combatFxRef.current?.spawnSparks(_shotEnd, _hitNormal, 10, "#fbbf24");

      const hitRb = hit.collider.parent();
      if (hitRb && hitRb.isValid()) {
        const imp = computeKineticSlugImpulse([_shotDir.x, _shotDir.y, _shotDir.z], 340);
        strikeBreakableJunk(hitRb.handle, imp);
        dispatchBreakawayJointImpulse(hitRb.handle, 340);
        if (hitRb.isDynamic()) {
          hitRb.wakeUp();
          hitRb.applyImpulseAtPoint(
            { x: imp[0], y: imp[1] + 28, z: imp[2] },
            { x: _shotEnd.x, y: _shotEnd.y, z: _shotEnd.z },
            true,
          );
        }
        cameraTraumaRef.current = Math.min(1, cameraTraumaRef.current + 0.24);
      }
    } else {
      _shotEnd.copy(_shotOrigin).addScaledVector(_shotDir, 85);
      combatFxRef.current?.spawnTracer(_shotOrigin, _shotEnd, "#38bdf8");
    }
    invalidate();
  }, [activeHandheldIsMelee, camera, dispatchBreakawayJointImpulse, invalidate, rapierRay, rapierWorld]);

  // Exit active craft to Foot or board nearest craft within proximity (or closest hub station)
  const boardOrExitNearest = useCallback(() => {
    const st = useEditorStore.getState();
    if (st.tool !== "play") return;

    const actorRb = ecctrlRef.current?.body;

    if (st.pilotedCraftId !== "foot") {
      // Disembark current craft cleanly at its lateral driverExit offset
      const craft = craftRegistryRef.current.get(st.pilotedCraftId);
      const craftRb = craft?.getBody();
      if (craftRb && craftRb.isValid()) {
        const ct = craftRb.translation();
        const cr = craftRb.rotation();
        _uprightQuat.set(cr.x, cr.y, cr.z, cr.w);
        const lateralExit = craft?.silo === "marina" ? 2.6 : 1.85;
        _exitPosVec.set(lateralExit, 0.85, 0.1).applyQuaternion(_uprightQuat).add(ct);
        if (st.mode !== "planet") {
          const groundY = floorSamplerRef.current(_exitPosVec.x, _exitPosVec.z);
          const safeMinY = Math.max(groundY, WATER_LEVEL + 0.15) + 1.15;
          if (_exitPosVec.y < safeMinY) _exitPosVec.y = safeMinY;
        }
      } else {
        _exitPosVec.copy(lastActivePosRef.current).addScaledVector(lastActiveUpRef.current, 1.35);
      }

      // Engage parking brake on exited vehicle
      craft?.getVehicleHandle()?.setMovement(PARKED_VEHICLE_CMD);

      if (actorRb && actorRb.isValid()) {
        if (!actorRb.isEnabled()) actorRb.setEnabled(true);
        actorRb.setTranslation(
          { x: _exitPosVec.x, y: _exitPosVec.y, z: _exitPosVec.z },
          true,
        );
        actorRb.setLinvel({ x: 0, y: 0, z: 0 }, true);
        actorRb.setAngvel({ x: 0, y: 0, z: 0 }, true);
        actorRb.wakeUp();
      }
      lastActivePosRef.current.copy(_exitPosVec);
      initializedCamRef.current = false;
      cockpitModeRef.current = false;
      orbitYawRef.current = 0;
      setPilotedCraft("foot", "foot");
      invalidate();
      return;
    }

    // On Foot -> find nearest persistent craft to board!
    const footPos =
      actorRb && actorRb.isValid() ? actorRb.translation() : lastActivePosRef.current;
    let bestCraft: CraftRegistryEntry | null = null;
    let bestDistSq = Infinity;

    for (const entry of craftRegistryRef.current.values()) {
      const rb = entry.getBody();
      if (!rb || !rb.isValid()) continue;
      const tr = rb.translation();
      const dx = tr.x - footPos.x;
      const dy = tr.y - footPos.y;
      const dz = tr.z - footPos.z;
      const dSq = dx * dx + dy * dy + dz * dz;
      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        bestCraft = entry;
      }
    }

    if (bestCraft) {
      if (actorRb && actorRb.isValid() && actorRb.isEnabled()) {
        actorRb.setLinvel({ x: 0, y: 0, z: 0 }, true);
        actorRb.setAngvel({ x: 0, y: 0, z: 0 }, true);
        actorRb.setEnabled(false);
      }
      bestCraft.getBody()?.wakeUp();
      initializedCamRef.current = false;
      cockpitModeRef.current = false;
      orbitYawRef.current = 0;
      setPilotedCraft(bestCraft.id, bestCraft.driveMode, bestCraft.silo);
      invalidate();
    }
  }, [floorSamplerRef, invalidate, setPilotedCraft]);

  const toggleCarDoors = useCallback(() => {
    const activeCraft = craftRegistryRef.current.get(useEditorStore.getState().pilotedCraftId);
    const j =
      activeCraft?.getJointsHandle() ??
      craftRegistryRef.current.get("garage_car")?.getJointsHandle();
    if (!j) return;
    const nextOpen = !doorsOpenRef.current;
    doorsOpenRef.current = nextOpen;
    j.setJointTarget("door_fl", nextOpen ? -1.04 : 0);
    j.setJointTarget("door_fr", nextOpen ? 1.04 : 0);
    invalidate();
  }, [invalidate]);

  const toggleCarHood = useCallback(() => {
    const activeCraft = craftRegistryRef.current.get(useEditorStore.getState().pilotedCraftId);
    const j =
      activeCraft?.getJointsHandle() ??
      craftRegistryRef.current.get("garage_car")?.getJointsHandle();
    if (!j) return;
    const nextOpen = !hoodOpenRef.current;
    hoodOpenRef.current = nextOpen;
    j.setJointTarget("hood", nextOpen ? -0.82 : 0);
    invalidate();
  }, [invalidate]);

  // Replay Recorder & GLB Animation Clip Exporter
  const toggleReplayRecord = useCallback(() => {
    const cur = useEditorStore.getState().replayState;
    if (cur === "recording") {
      setReplayStatus("idle", replayRef.current.durationSec > 0.05);
    } else {
      replayRef.current.clear();
      replayRecordStartRef.current = performance.now() * 0.001;
      lastReplayDeciSecRef.current = -1;
      setReplayStatus("recording", false);
    }
    invalidate();
  }, [invalidate, setReplayStatus]);

  const toggleReplayPlay = useCallback(() => {
    const cur = useEditorStore.getState().replayState;
    if (cur === "playing") {
      setReplayStatus("idle", replayRef.current.durationSec > 0.05);
    } else if (replayRef.current.durationSec > 0.05) {
      replayCursorRef.current = 0;
      setReplayStatus("playing", true);
    }
    invalidate();
  }, [invalidate, setReplayStatus]);

  const exportReplayGlb = useCallback(() => {
    const rep = replayRef.current;
    if (rep.durationSec <= 0.01) return;
    const exportScene = new THREE.Scene();
    for (const trackName of rep.trackNames) {
      let node: THREE.Object3D | null = null;
      const craft = craftRegistryRef.current.get(trackName);
      const tmpl = craft?.getVisualTemplate();
      if (tmpl) {
        node = tmpl.clone(true);
      } else if (trackName === "pilot") {
        node = buildExplorerSuitGroup("#e2e8f0").group;
      }
      if (!node) {
        node = new THREE.Object3D();
      }
      node.name = trackName;
      node.position.set(0, 0, 0);
      node.quaternion.set(0, 0, 0, 1);
      node.scale.set(1, 1, 1);
      exportScene.add(node);
    }
    void rep.exportGlb(exportScene, `KolmoReplay_${useEditorStore.getState().seed}`).then((bytes) => {
      const ab = bytes.buffer.slice(
        bytes.byteOffset,
        bytes.byteOffset + bytes.byteLength,
      ) as ArrayBuffer;
      const blob = new Blob([ab], { type: "model/gltf-binary" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `kolmo-replay-${useEditorStore.getState().seed.toLowerCase()}.glb`;
      a.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1500);
    });
  }, []);

  // Register imperative HUD callbacks
  useEffect(() => {
    vehicleTelemetrySink.toggleDoors = toggleCarDoors;
    vehicleTelemetrySink.toggleHood = toggleCarHood;
    vehicleTelemetrySink.triggerHandheldAction = triggerHandheldAction;
    vehicleTelemetrySink.boardOrExitNearest = boardOrExitNearest;
    vehicleTelemetrySink.toggleReplayRecord = toggleReplayRecord;
    vehicleTelemetrySink.toggleReplayPlay = toggleReplayPlay;
    vehicleTelemetrySink.exportReplayGlb = exportReplayGlb;
    return () => {
      vehicleTelemetrySink.toggleDoors = null;
      vehicleTelemetrySink.toggleHood = null;
      vehicleTelemetrySink.triggerHandheldAction = null;
      vehicleTelemetrySink.boardOrExitNearest = null;
      vehicleTelemetrySink.toggleReplayRecord = null;
      vehicleTelemetrySink.toggleReplayPlay = null;
      vehicleTelemetrySink.exportReplayGlb = null;
    };
  }, [
    toggleCarDoors,
    toggleCarHood,
    triggerHandheldAction,
    boardOrExitNearest,
    toggleReplayRecord,
    toggleReplayPlay,
    exportReplayGlb,
  ]);

  // Sync <Ecctrl> enabled/disabled state and position when switching Silo stations from the Dock
  useEffect(() => {
    if (tool !== "play") return;
    initializedCamRef.current = false;
    cockpitModeRef.current = false;
    orbitYawRef.current = driveMode === "boat" ? 0.32 : 0;
    orbitPitchRef.current = driveMode === "flight" ? 0.22 : driveMode === "boat" ? 0.26 : 0.24;

    const actorRb = ecctrlRef.current?.body;
    if (!actorRb || !actorRb.isValid()) return;

    if (pilotedCraftId === "foot") {
      if (!actorRb.isEnabled()) {
        actorRb.setEnabled(true);
      }
      // If warped directly to Armory / Melee / C12 station from dock or cold boot, position explorer facing the Proving Range
      if (siloWarpNonce > 0 && hubLayout.rangeTargets.length > 0) {
        const midTarget = hubLayout.rangeTargets[1] ?? hubLayout.rangeTargets[0];
        const standX = midTarget.pos[0];
        const standZ = midTarget.pos[2] - (activeSilo === "melee" ? 2.15 : 6.2);
        const standY = Math.max(WATER_LEVEL + 0.45, floorSamplerRef.current(standX, standZ)) + 1.25;
        actorRb.setTranslation({ x: standX, y: standY, z: standZ }, true);
        actorRb.setRotation({ x: 0, y: 0, z: 0, w: 1 }, true);
        actorRb.setLinvel({ x: 0, y: 0, z: 0 }, true);
        actorRb.setAngvel({ x: 0, y: 0, z: 0 }, true);
        lastActivePosRef.current.set(standX, standY, standZ);
      }
      actorRb.wakeUp();
    } else {
      if (actorRb.isEnabled()) {
        actorRb.setLinvel({ x: 0, y: 0, z: 0 }, true);
        actorRb.setAngvel({ x: 0, y: 0, z: 0 }, true);
        actorRb.setEnabled(false);
      }
    }
  }, [tool, pilotedCraftId, activeSilo, driveMode, siloWarpNonce, hubLayout, floorSamplerRef]);

  useEffect(() => {
    lastActivePosRef.current.set(spawnPoint[0], spawnPoint[1], spawnPoint[2]);
    lastActiveUpRef.current.set(0, 1, 0);
    _smoothedUp.set(0, 1, 0);
    initializedCamRef.current = false;
  }, [spawnPoint]);

  const keysRef = useRef({
    forward: false,
    backward: false,
    leftward: false,
    rightward: false,
    rollLeft: false,
    rollRight: false,
    run: false,
    crouchDescend: false,
    jump: false,
  });

  useEffect(() => {
    const handleKey = (e: KeyboardEvent, down: boolean) => {
      if (document.activeElement?.tagName === "INPUT" || document.activeElement?.tagName === "SELECT") {
        return;
      }
      switch (e.code) {
        case "KeyW":
        case "ArrowUp":
          keysRef.current.forward = down;
          break;
        case "KeyS":
        case "ArrowDown":
          keysRef.current.backward = down;
          break;
        case "KeyA":
        case "ArrowLeft":
          keysRef.current.leftward = down;
          break;
        case "KeyD":
        case "ArrowRight":
          keysRef.current.rightward = down;
          break;
        case "KeyQ":
        case "KeyZ":
          keysRef.current.rollLeft = down;
          break;
        case "KeyC":
          keysRef.current.rollRight = down;
          break;
        case "ShiftLeft":
        case "ShiftRight":
          keysRef.current.run = down;
          break;
        case "ControlLeft":
        case "ControlRight":
          keysRef.current.crouchDescend = down;
          break;
        case "Space":
          keysRef.current.jump = down;
          break;
        case "KeyF":
          if (down && !e.repeat) {
            triggerHandheldAction();
          }
          break;
        case "KeyG":
        case "Tab":
          if (down && !e.repeat && useEditorStore.getState().tool === "play") {
            if (useEditorStore.getState().pilotedCraftId === "foot") {
              e.preventDefault();
              const cur = useEditorStore.getState().equippedHandheldId;
              const next = cur === "melee_blade" ? "armory_carbine" : "melee_blade";
              setEquippedHandheld(next, next === "melee_blade" ? "melee" : "armory");
            }
          }
          break;
        case "KeyO":
          if (down && !e.repeat && useEditorStore.getState().tool === "play") {
            toggleCarDoors();
          }
          break;
        case "KeyU":
          if (down && !e.repeat && useEditorStore.getState().tool === "play") {
            toggleCarHood();
          }
          break;
        case "KeyV":
          if (down && !e.repeat && useEditorStore.getState().tool === "play") {
            cockpitModeRef.current = !cockpitModeRef.current;
            invalidate();
          }
          break;
        case "KeyE":
          if (down && !e.repeat && useEditorStore.getState().tool === "play") {
            boardOrExitNearest();
          }
          break;
        case "KeyR":
          if (down && !e.repeat && useEditorStore.getState().tool === "play") {
            const st = useEditorStore.getState();
            const craft = craftRegistryRef.current.get(st.pilotedCraftId);
            const activeRb = craft?.getBody();
            if (activeRb && activeRb.isValid()) {
              const u = lastActiveUpRef.current;
              _uprightQuat.setFromUnitVectors(_worldUp, u);
              const tr = activeRb.translation();
              activeRb.setTranslation(
                { x: tr.x + u.x * 1.8, y: tr.y + u.y * 1.8, z: tr.z + u.z * 1.8 },
                true,
              );
              activeRb.setRotation(
                { x: _uprightQuat.x, y: _uprightQuat.y, z: _uprightQuat.z, w: _uprightQuat.w },
                true,
              );
              activeRb.setLinvel({ x: 0, y: 0, z: 0 }, true);
              activeRb.setAngvel({ x: 0, y: 0, z: 0 }, true);
              craft?.getJointsHandle()?.syncBodiesToParent();
              orbitYawRef.current = 0;
            }
          }
          break;
      }
    };

    const onDown = (e: KeyboardEvent) => handleKey(e, true);
    const onUp = (e: KeyboardEvent) => handleKey(e, false);
    const clearHeld = () => {
      keysRef.current = {
        forward: false,
        backward: false,
        leftward: false,
        rightward: false,
        rollLeft: false,
        rollRight: false,
        run: false,
        crouchDescend: false,
        jump: false,
      };
      draggingLookRef.current = false;
    };

    window.addEventListener("keydown", onDown);
    window.addEventListener("keyup", onUp);
    window.addEventListener("blur", clearHeld);
    return () => {
      window.removeEventListener("keydown", onDown);
      window.removeEventListener("keyup", onUp);
      window.removeEventListener("blur", clearHeld);
    };
  }, [boardOrExitNearest, invalidate, setEquippedHandheld, toggleCarDoors, toggleCarHood, triggerHandheldAction]);

  // Pointer drag look for vehicles + quick-click fire/swing on Foot
  useEffect(() => {
    if (tool !== "play") {
      draggingLookRef.current = false;
      return;
    }

    const dom = gl.domElement;
    const onPointerDown = (e: PointerEvent) => {
      ptrDownPosRef.current = { x: e.clientX, y: e.clientY };
      if (useEditorStore.getState().pilotedCraftId === "foot") return;
      if (e.button !== 0 && e.button !== 2) return;
      draggingLookRef.current = true;
      lastPtrRef.current = { x: e.clientX, y: e.clientY };
    };
    const onPointerMove = (e: PointerEvent) => {
      if (!draggingLookRef.current) return;
      const dx = e.clientX - lastPtrRef.current.x;
      const dy = e.clientY - lastPtrRef.current.y;
      lastPtrRef.current = { x: e.clientX, y: e.clientY };
      orbitYawRef.current -= dx * 0.0055;
      orbitPitchRef.current = THREE.MathUtils.clamp(
        orbitPitchRef.current + dy * 0.0045,
        0.08,
        0.72,
      );
      invalidate();
    };
    const onPointerUp = (e: PointerEvent) => {
      draggingLookRef.current = false;
      if (e.button === 0 && useEditorStore.getState().pilotedCraftId === "foot") {
        const moved = Math.hypot(
          e.clientX - ptrDownPosRef.current.x,
          e.clientY - ptrDownPosRef.current.y,
        );
        if (moved < 6) {
          triggerHandheldAction();
        }
      }
    };
    const onWheel = (e: WheelEvent) => {
      if (useEditorStore.getState().pilotedCraftId === "foot") return;
      e.preventDefault();
      chaseZoomRef.current = THREE.MathUtils.clamp(
        chaseZoomRef.current + Math.sign(e.deltaY) * 0.1,
        0.62,
        2.3,
      );
      invalidate();
    };
    const onContext = (e: MouseEvent) => e.preventDefault();

    dom.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerUp);
    dom.addEventListener("wheel", onWheel, { passive: false });
    dom.addEventListener("contextmenu", onContext);

    return () => {
      dom.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerUp);
      dom.removeEventListener("wheel", onWheel);
      dom.removeEventListener("contextmenu", onContext);
    };
  }, [tool, gl, invalidate, triggerHandheldAction]);

  // Imperative refs for Rapier step hooks & useFrame (zero reactive closure captures in loops)
  const rapierRef = useRef(rapier);
  rapierRef.current = rapier;
  const rapierWorldRef = useRef(rapierWorld);
  rapierWorldRef.current = rapierWorld;
  const rapierRayRef = useRef(rapierRay);
  rapierRayRef.current = rapierRay;
  const spawnPointRef = useRef(spawnPoint);
  spawnPointRef.current = spawnPoint;
  const portalPoseRef = useRef(portalPose);
  portalPoseRef.current = portalPose;
  const planetSpecsRef = useRef(planetSpecs);
  planetSpecsRef.current = planetSpecs;
  const planetOceanSpecRef = useRef(planetOceanSpec);
  planetOceanSpecRef.current = planetOceanSpec;
  const activeHandheldIsMeleeRef = useRef(activeHandheldIsMelee);
  activeHandheldIsMeleeRef.current = activeHandheldIsMelee;
  const physicsClockRef = useRef(0);

  // Step movement commands, watercraft hydrodynamics, and planetary-only boat gravity strictly inside Rapier's fixed physics tick
  useBeforePhysicsStep((world) => {
    const st = useEditorStore.getState();
    const stepDt = world.timestep;
    if (st.tool !== "play" || st.replayState === "playing" || !(stepDt > 0)) return;

    physicsClockRef.current += stepDt;
    const k = keysRef.current;
    const { applyGravityField, gravityField } = useCustomGravity.getState();

    if (st.pilotedCraftId === "foot") {
      const chr = ecctrlRef.current;
      if (chr && chr.body && chr.body.isValid()) {
        if (!chr.body.isEnabled()) chr.body.setEnabled(true);
        chr.setMovement({
          forward: k.forward,
          backward: k.backward,
          leftward: k.leftward,
          rightward: k.rightward,
          run: k.run,
          jump: k.jump,
        });
      }
    }

    for (const [craftId, entry] of craftRegistryRef.current.entries()) {
      const isPiloted = st.pilotedCraftId === craftId;

      if (entry.silo === "marina") {
        const rb = entry.getBody();
        if (!rb || !rb.isValid() || !(rb.mass() > 25)) continue;

        // Only apply custom radial gravity on multi-planetoid topology; planar worlds use Rapier's native [0, -9.81, 0] solver!
        if (st.mode === "planet") {
          applyGravityField(rb, stepDt);
        }

        const tr = rb.translation();
        let activeWaterY = WATER_LEVEL;
        if (st.mode === "island") {
          if (Math.hypot(tr.x + 880, tr.z - 360) < 540 && tr.y > 40) {
            activeWaterY = LAKE_WATER_LEVEL;
          } else if (Math.hypot(tr.x - 920, tr.z - 540) < 220 && tr.y > 5) {
            activeWaterY = OASIS_WATER_LEVEL;
          }
        }
        const oceanSpec = planetOceanSpecRef.current;
        const waterSpec =
          st.mode === "planet" && oceanSpec
            ? oceanSpec
            : { kind: "planar" as const, levelY: activeWaterY, densityKgM3: 1025 };

        stepWatercraftHydrodynamics(
          rb,
          isPiloted
            ? {
                throttle: (k.forward ? 1 : 0) - (k.backward ? 0.65 : 0),
                steer: (k.leftward ? 1 : 0) - (k.rightward ? 1 : 0),
                boost: k.run,
              }
            : { throttle: 0, steer: 0, boost: false },
          gravityField,
          waterSpec,
          physicsClockRef.current,
          stepDt,
        );
        continue;
      }

      const veh = entry.getVehicleHandle();
      if (!veh || !veh.body || !veh.body.isValid()) continue;

      if (!isPiloted) {
        veh.setMovement(PARKED_VEHICLE_CMD);
      } else if (entry.silo === "hangar") {
        veh.setMovement({
          pitchForward: k.forward,
          pitchBackward: k.backward,
          yawLeft: k.leftward,
          yawRight: k.rightward,
          rollLeft: k.rollLeft,
          rollRight: k.rollRight,
          throttleUp: k.jump,
          throttleDown: k.run || k.crouchDescend,
          boost: k.run && k.jump,
        });
      } else {
        veh.setMovement({
          forward: k.forward,
          backward: k.backward,
          steerLeft: k.leftward,
          steerRight: k.rightward,
          brake: k.jump,
        });
      }
    }
  });

  // Sync post-step Rapier rigid-body state into Koota ECS traits & KolmoSceneReplay
  useAfterPhysicsStep(() => {
    const st = useEditorStore.getState();
    if (st.tool !== "play" || st.replayState === "playing") return;

    const xfStore = getStore(ecsWorld, TransformTrait);
    const velStore = getStore(ecsWorld, VelocityTrait);

    for (const [craftId, boatEnt] of boatEntitiesRef.current.entries()) {
      if (!boatEnt.isAlive()) continue;
      const rb = craftRegistryRef.current.get(craftId)?.getBody();
      if (!rb || !rb.isValid()) continue;
      const tr = rb.translation();
      const rot = rb.rotation();
      const lv = rb.linvel();
      const { entityId } = unpackEntity(boatEnt);
      xfStore.x[entityId] = tr.x;
      xfStore.y[entityId] = tr.y;
      xfStore.z[entityId] = tr.z;
      xfStore.qx[entityId] = rot.x;
      xfStore.qy[entityId] = rot.y;
      xfStore.qz[entityId] = rot.z;
      xfStore.qw[entityId] = rot.w;
      velStore.vx[entityId] = lv.x;
      velStore.vy[entityId] = lv.y;
      velStore.vz[entityId] = lv.z;
      velStore.speedKmh[entityId] = Math.hypot(lv.x, lv.y, lv.z) * 3.6;
    }

    ecsWorld.query(VehicleTrait, TransformTrait, VelocityTrait).updateEach(([v, xf, vel]) => {
      if (!v.handle || !v.handle.body || !v.handle.body.isValid()) return;
      const tr = v.handle.body.translation();
      const rr = v.handle.body.rotation();
      const lv = v.handle.body.linvel();
      xf.x = tr.x;
      xf.y = tr.y;
      xf.z = tr.z;
      xf.qx = rr.x;
      xf.qy = rr.y;
      xf.qz = rr.z;
      xf.qw = rr.w;
      vel.vx = lv.x;
      vel.vy = lv.y;
      vel.vz = lv.z;
      vel.speedKmh = Math.hypot(lv.x, lv.y, lv.z) * 3.6;
    });

    const chr = ecctrlRef.current;
    const aEnt = actorEntity.current;
    if (chr && chr.body && chr.body.isValid() && aEnt && aEnt.isAlive()) {
      const tr = chr.body.translation();
      const rr = chr.body.rotation();
      const lv = chr.body.linvel();
      const { entityId } = unpackEntity(aEnt);
      xfStore.x[entityId] = tr.x;
      xfStore.y[entityId] = tr.y;
      xfStore.z[entityId] = tr.z;
      xfStore.qx[entityId] = rr.x;
      xfStore.qy[entityId] = rr.y;
      xfStore.qz[entityId] = rr.z;
      xfStore.qw[entityId] = rr.w;
      velStore.vx[entityId] = lv.x;
      velStore.vy[entityId] = lv.y;
      velStore.vz[entityId] = lv.z;
      velStore.speedKmh[entityId] = Math.hypot(lv.x, lv.y, lv.z) * 3.6;
    }

    if (st.replayState === "recording") {
      const recElapsed = Math.max(0, performance.now() * 0.001 - replayRecordStartRef.current);
      replayRef.current.captureWorld(ecsWorld, recElapsed);
      const deci = Math.floor(recElapsed * 10);
      if (deci !== lastReplayDeciSecRef.current && vehicleTelemetrySink.replayTimeEl) {
        lastReplayDeciSecRef.current = deci;
        vehicleTelemetrySink.replayTimeEl.textContent = `Rec ${(deci * 0.1).toFixed(1)}s`;
      }
    }
  });

  useFrame((state, dt) => {
    const st = useEditorStore.getState();
    const cam = state.camera;
    const now = performance.now();
    const nowSec = now * 0.001;
    const frameDt = Math.min(dt, 0.05);

    if (st.tool !== "play") {
      if (now - lastNetSendRef.current > 100) {
        lastNetSendRef.current = now;
        netRef.current.sendPose(
          [
            Number((cam.position.x * 0.25).toFixed(2)),
            6,
            Number((cam.position.z * 0.25).toFixed(2)),
          ],
          Number(cam.rotation.y.toFixed(2)),
        );
      }
      return;
    }

    const rWorld = rapierWorldRef.current;
    const rRay = rapierRayRef.current;
    const rModule = rapierRef.current;

    // 1. Replay Scrubbing Override when replayState === "playing"
    if (st.replayState === "playing" && replayRef.current.durationSec > 0.05) {
      replayCursorRef.current += frameDt;
      if (replayCursorRef.current > replayRef.current.durationSec) {
        replayCursorRef.current = 0;
      }
      replayRef.current.applyToWorld(ecsWorld, rWorld, replayCursorRef.current);
      const deci = Math.floor(replayCursorRef.current * 10);
      if (deci !== lastReplayDeciSecRef.current && vehicleTelemetrySink.replayTimeEl) {
        lastReplayDeciSecRef.current = deci;
        vehicleTelemetrySink.replayTimeEl.textContent = `${(deci * 0.1).toFixed(1)}s / ${replayRef.current.durationSec.toFixed(1)}s`;
      }
    }

    const k = keysRef.current;

    // 2. Determine Active Subject & Update Telemetry + Handheld Combat Kinematics
    let activePos: THREE.Vector3 | null = null;
    let activeUp: THREE.Vector3 | null = null;
    let activeBody: RapierRigidBody | null = null;

    if (st.pilotedCraftId === "foot") {
      const chr = ecctrlRef.current;
      if (!chr || !chr.body || !chr.body.isValid()) return;
      if (!chr.body.isEnabled()) chr.body.setEnabled(true);

      const tr = chr.body.translation();
      const rr = chr.body.rotation();
      _activePosVec.set(tr.x, tr.y, tr.z);
      activePos = _activePosVec;
      activeUp = chr.upAxis;
      activeBody = chr.body;

      // Handheld Armory Recoil OR Melee 3-Phase Swing Kinematics + Active Cleave Fan
      if (handSocketRef.current) {
        if (activeHandheldIsMeleeRef.current) {
          const elapsed = nowSec - meleeTriggerClockRef.current;
          const pose = evaluateMeleeSwingKinematics(elapsed);
          handSocketRef.current.position.set(...pose.handOffset);
          handSocketRef.current.rotation.set(...pose.handRotation);

          if (pose.activeHitWindow) {
            _uprightQuat.set(rr.x, rr.y, rr.z, rr.w);
            cam.getWorldDirection(_shotDir);
            _shotDir.projectOnPlane(_smoothedUp);
            if (_shotDir.lengthSq() < 1e-4) _shotDir.set(0, 0, 1);
            _shotDir.normalize();
            _shotOrigin.copy(_activePosVec).addScaledVector(_smoothedUp, 0.48);

            for (let ri = -2; ri <= 2; ri++) {
              _fanDir.copy(_shotDir).applyAxisAngle(_smoothedUp, ri * 0.24);
              rRay.origin.x = _shotOrigin.x;
              rRay.origin.y = _shotOrigin.y;
              rRay.origin.z = _shotOrigin.z;
              rRay.dir.x = _fanDir.x;
              rRay.dir.y = _fanDir.y;
              rRay.dir.z = _fanDir.z;
              const hit = rWorld.castRayAndGetNormal(
                rRay,
                2.55,
                true,
                undefined,
                undefined,
                undefined,
                chr.body,
              );
              const hitRb = hit?.collider.parent();
              if (
                hit &&
                hitRb &&
                hitRb.isValid() &&
                hitRb.handle !== chr.body.handle &&
                !meleeHitHandlesRef.current.has(hitRb.handle)
              ) {
                meleeHitHandlesRef.current.add(hitRb.handle);
                _shotEnd.copy(_shotOrigin).addScaledVector(_fanDir, hit.timeOfImpact);
                _hitNormal.set(hit.normal.x, hit.normal.y, hit.normal.z);
                combatFxRef.current?.spawnSparks(_shotEnd, _hitNormal, 14, "#f59e0b");

                const imp = computeKineticSlugImpulse([_fanDir.x, 0.22, _fanDir.z], 460);
                strikeBreakableJunk(hitRb.handle, imp);
                dispatchBreakawayJointImpulse(hitRb.handle, 460);
                if (hitRb.isDynamic()) {
                  hitRb.wakeUp();
                  hitRb.applyImpulseAtPoint(
                    { x: imp[0], y: imp[1] + 55, z: imp[2] },
                    { x: _shotEnd.x, y: _shotEnd.y, z: _shotEnd.z },
                    true,
                  );
                }
                cameraTraumaRef.current = Math.min(1, cameraTraumaRef.current + 0.42);
              }
            }
          }
        } else {
          // Armory Carbine stance + spring bolt/hand recoil recovery (clear right-shoulder silhouette)
          recoilOffsetRef.current = THREE.MathUtils.damp(recoilOffsetRef.current, 0, 18, frameDt);
          handSocketRef.current.position.set(-0.36, 0.26, 0.36 + recoilOffsetRef.current);
          handSocketRef.current.rotation.set(recoilOffsetRef.current * 1.4, 0, 0);
          const bolt = handSocketRef.current.getObjectByName("bolt_carrier");
          if (bolt) {
            bolt.position.z = 0.09 + recoilOffsetRef.current * 0.95;
          }
        }
      }

      // Check nearest boardable craft for contextual prompt
      let nearLabel = "";
      let bestDSq = 6.2 * 6.2;
      for (const entry of craftRegistryRef.current.values()) {
        const rb = entry.getBody();
        if (!rb || !rb.isValid()) continue;
        const ct = rb.translation();
        const dSq =
          (ct.x - tr.x) * (ct.x - tr.x) +
          (ct.y - tr.y) * (ct.y - tr.y) +
          (ct.z - tr.z) * (ct.z - tr.z);
        if (dSq < bestDSq) {
          bestDSq = dSq;
          nearLabel = `Board ${entry.label} [E]`;
        }
      }
      if (nearLabel !== lastPromptStrRef.current && vehicleTelemetrySink.promptEl) {
        lastPromptStrRef.current = nearLabel;
        vehicleTelemetrySink.promptEl.textContent = nearLabel;
      }

      const walkKmh = Math.round(chr.currLinVel.length() * 3.6);
      if (walkKmh !== lastSpeedIntRef.current && vehicleTelemetrySink.speedEl) {
        lastSpeedIntRef.current = walkKmh;
        vehicleTelemetrySink.speedEl.textContent = `${walkKmh} km/h`;
      }
    } else {
      const craft = craftRegistryRef.current.get(st.pilotedCraftId);
      const rb = craft?.getBody();
      if (!craft || !rb || !rb.isValid()) return;

      const tr = rb.translation();
      _activePosVec.set(tr.x, tr.y, tr.z);
      activePos = _activePosVec;
      activeBody = rb;

      if (craft.silo === "marina") {
        if (st.mode === "planet") {
          const g = useCustomGravity.getState().gravityField(_activePosVec);
          lastActiveUpRef.current.copy(g).normalize().negate();
        } else {
          lastActiveUpRef.current.set(0, 1, 0);
        }
        activeUp = lastActiveUpRef.current;

        const lv = rb.linvel();
        const knotsKmh = Math.round(_velVec.set(lv.x, lv.y, lv.z).length() * 3.6);
        if (knotsKmh !== lastSpeedIntRef.current && vehicleTelemetrySink.speedEl) {
          lastSpeedIntRef.current = knotsKmh;
          vehicleTelemetrySink.speedEl.textContent = `${knotsKmh} km/h`;
        }
      } else {
        const veh = craft.getVehicleHandle();
        if (!veh) return;
        activeUp = veh.upAxis;

        const speedKmh = Math.round(veh.currLinVel.length() * 3.6);
        if (speedKmh !== lastSpeedIntRef.current && vehicleTelemetrySink.speedEl) {
          lastSpeedIntRef.current = speedKmh;
          vehicleTelemetrySink.speedEl.textContent = `${speedKmh} km/h`;
        }

        if (craft.silo === "garage") {
          const fwdVel = veh.currLinVel.dot(veh.bodyZAxis);
          const isBraking =
            k.jump || (k.backward && fwdVel > 1.2) || (k.forward && fwdVel < -1.2);
          const isReversing = k.backward && fwdVel <= 1.2;

          if (craft.id === "garage_car") {
            if (brakeMatRef.current) {
              brakeMatRef.current.emissiveIntensity = isBraking ? 3.8 : 1.05;
            }
            if (reverseMatRef.current) {
              reverseMatRef.current.emissiveIntensity = isReversing ? 2.6 : 0.0;
            }
          }

          const rpm = Math.max(850, Math.round(veh.engineRPM));
          let peakSlip = 0;
          for (const wRef of veh.wheelsInfo.values()) {
            const w = wRef.current;
            if (w && w.rayHit && w.slipStrength > peakSlip) peakSlip = w.slipStrength;
          }
          const slipPct = Math.min(99, Math.round(peakSlip * 100));
          const gearStr = isReversing
            ? "R"
            : speedKmh < 1 && !k.forward
              ? "N"
              : String((veh.gearIndex ?? 0) + 1);

          if (gearStr !== lastGearStrRef.current && vehicleTelemetrySink.gearEl) {
            lastGearStrRef.current = gearStr;
            vehicleTelemetrySink.gearEl.textContent = `G${gearStr}`;
          }
          if (Math.abs(rpm - lastRpmIntRef.current) >= 25 && vehicleTelemetrySink.rpmEl) {
            lastRpmIntRef.current = rpm;
            vehicleTelemetrySink.rpmEl.textContent = `${rpm} RPM`;
          }
          if (slipPct !== lastSlipIntRef.current && vehicleTelemetrySink.slipEl) {
            lastSlipIntRef.current = slipPct;
            vehicleTelemetrySink.slipEl.textContent = `Slip ${slipPct}%`;
          }

          const arid =
            st.mode === "island" && Math.hypot(tr.x - 920, tr.z - 540) < 620 ? 0.85 : 0;
          const surfId = resolveWorldSurfacePreset({
            altitudeY: tr.y,
            onRoad: Math.abs(tr.y - floorSamplerRef.current(tr.x, tr.z)) < 0.75 && tr.y < 145,
            aridWeight: arid,
            waterLevelY: WATER_LEVEL,
          });
          const surfLabel = ECCTRL_SURFACE_PRESETS[surfId].label;
          if (surfLabel !== lastSurfaceStrRef.current && vehicleTelemetrySink.surfaceEl) {
            lastSurfaceStrRef.current = surfLabel;
            vehicleTelemetrySink.surfaceEl.textContent = surfLabel;
          }
        } else if (craft.silo === "hangar") {
          const altM = Math.max(0, Math.round(tr.y - WATER_LEVEL));
          const altLabel = `Alt ${altM}m`;
          if (altLabel !== lastGearStrRef.current && vehicleTelemetrySink.gearEl) {
            lastGearStrRef.current = altLabel;
            vehicleTelemetrySink.gearEl.textContent = altLabel;
          }
        }
      }
    }

    if (!activePos || !activeUp || !activeBody) return;

    lastActivePosRef.current.copy(activePos);
    lastActiveUpRef.current.copy(activeUp);

    if (st.mode === "planet") {
      _smoothedUp.lerp(activeUp, 1 - Math.exp(-8 * frameDt)).normalize();
    } else {
      _smoothedUp.set(0, 1, 0);
    }

    // Decaying trauma shake for heavy Armory / Melee impacts
    if (cameraTraumaRef.current > 0.001) {
      cameraTraumaRef.current = Math.max(0, cameraTraumaRef.current - frameDt * 2.8);
    }
    const shakeMag = cameraTraumaRef.current * cameraTraumaRef.current * 0.09;
    const pSpecs = planetSpecsRef.current;

    // 3. Camera Framing & Anti-Subterranean Spring-Arm Guard
    if (st.pilotedCraftId === "foot") {
      if (camCtrlRef.current) {
        camCtrlRef.current.setUp(_smoothedUp);
        _camTarget.copy(activePos).addScaledVector(_smoothedUp, 0.92);

        const needFootSnap =
          !initializedCamRef.current || cam.position.distanceToSquared(_camTarget) > 900;

        if (needFootSnap) {
          initializedCamRef.current = true;
          const rot = activeBody.rotation();
          _uprightQuat.set(rot.x, rot.y, rot.z, rot.w);
          _camTangentZ.set(0, 0, 1).applyQuaternion(_uprightQuat).projectOnPlane(_smoothedUp);
          if (_camTangentZ.lengthSq() < 1e-4) _camTangentZ.copy(_refForward).projectOnPlane(_smoothedUp);
          if (_camTangentZ.lengthSq() < 1e-4) _camTangentZ.copy(_refRight).projectOnPlane(_smoothedUp);
          _camTangentZ.normalize();
          _camTangentX.crossVectors(_smoothedUp, _camTangentZ).normalize();

          _camPos
            .copy(activePos)
            .addScaledVector(_smoothedUp, 2.35)
            .addScaledVector(_camTangentZ, -4.8)
            .addScaledVector(_camTangentX, -0.58);

          if (st.mode === "planet") {
            clampCameraOutsidePlanetoids(_camPos, pSpecs, 1.5);
          } else {
            const minFloor = evaluateSafePlanarCameraFloor(
              st.mode,
              _camPos.x,
              _camPos.z,
              floorSamplerRef.current,
              1.4,
            );
            if (_camPos.y < minFloor) _camPos.y = minFloor;
          }

          cam.position.copy(_camPos);
          cam.lookAt(_camTarget);
          void camCtrlRef.current.setLookAt(
            _camPos.x,
            _camPos.y,
            _camPos.z,
            _camTarget.x,
            _camTarget.y,
            _camTarget.z,
            false,
          );
          camCtrlRef.current.update(0);
        } else {
          void camCtrlRef.current.moveTo(_camTarget.x, _camTarget.y, _camTarget.z, false);
        }

        _rayDir.subVectors(cam.position, _camTarget);
        const rayLen = _rayDir.length();
        if (rayLen > 0.35) {
          _rayDir.multiplyScalar(1 / rayLen);
          rRay.origin.x = _camTarget.x;
          rRay.origin.y = _camTarget.y;
          rRay.origin.z = _camTarget.z;
          rRay.dir.x = _rayDir.x;
          rRay.dir.y = _rayDir.y;
          rRay.dir.z = _rayDir.z;
          const hit = rWorld.castRay(
            rRay,
            rayLen,
            true,
            rModule.QueryFilterFlags.ONLY_FIXED,
          );
          if (hit && hit.timeOfImpact < rayLen) {
            cam.position
              .copy(_camTarget)
              .addScaledVector(_rayDir, Math.max(1.2, hit.timeOfImpact - 0.35));
          }
        }
        if (shakeMag > 1e-4) {
          cam.position.y += Math.sin(now * 0.065) * shakeMag;
        }
        if (st.mode === "planet") {
          clampCameraOutsidePlanetoids(cam.position, pSpecs, 1.35);
        } else {
          const minFootFloor = evaluateSafePlanarCameraFloor(
            st.mode,
            cam.position.x,
            cam.position.z,
            floorSamplerRef.current,
            1.3,
          );
          if (cam.position.y < minFootFloor) {
            cam.position.y = minFootFloor;
          }
        }
      }
    } else {
      const isCar = st.driveMode === "car";
      const isFlight = st.driveMode === "flight";
      const rot = activeBody.rotation();
      _uprightQuat.set(rot.x, rot.y, rot.z, rot.w);
      _camTangentZ.set(0, 0, 1).applyQuaternion(_uprightQuat).projectOnPlane(_smoothedUp);
      if (_camTangentZ.lengthSq() < 1e-4) _camTangentZ.copy(_refForward).projectOnPlane(_smoothedUp);
      if (_camTangentZ.lengthSq() < 1e-4) _camTangentZ.copy(_refRight).projectOnPlane(_smoothedUp);
      _camTangentZ.normalize();

      const lv = activeBody.linvel();
      const speedMs = Math.hypot(lv.x, lv.y, lv.z);
      if (!draggingLookRef.current && speedMs > 1.2 && Math.abs(orbitYawRef.current) > 1e-4) {
        orbitYawRef.current *= Math.exp(-2.4 * frameDt);
      }

      if (cockpitModeRef.current) {
        _camPos
          .copy(activePos)
          .addScaledVector(_smoothedUp, isCar ? 0.94 : isFlight ? 0.96 : 1.18)
          .addScaledVector(_camTangentZ, isCar ? 0.08 : isFlight ? 0.42 : -0.18);
        _camTarget
          .copy(activePos)
          .addScaledVector(_smoothedUp, isCar ? 0.86 : isFlight ? 0.88 : 1.06)
          .addScaledVector(_camTangentZ, 16.0);
        cam.position.copy(_camPos);
        cam.up.copy(_smoothedUp);
        cam.lookAt(_camTarget);
      } else {
        if (Math.abs(orbitYawRef.current) > 1e-5) {
          _camTangentZ.applyAxisAngle(_smoothedUp, orbitYawRef.current);
        }

        const baseDist = (isCar ? 6.8 : isFlight ? 8.4 : 9.6) * chaseZoomRef.current;
        const pitch = orbitPitchRef.current;

        _rayAnchor.copy(activePos).addScaledVector(_smoothedUp, isCar ? 1.18 : 1.42);
        _camPos
          .copy(activePos)
          .addScaledVector(_camTangentZ, -baseDist * Math.cos(pitch))
          .addScaledVector(_smoothedUp, (isCar ? 0.68 : 0.92) + baseDist * Math.sin(pitch));

        _rayDir.subVectors(_camPos, _rayAnchor);
        const rayLen = _rayDir.length();
        if (rayLen > 0.25) {
          _rayDir.multiplyScalar(1 / rayLen);
          rRay.origin.x = _rayAnchor.x;
          rRay.origin.y = _rayAnchor.y;
          rRay.origin.z = _rayAnchor.z;
          rRay.dir.x = _rayDir.x;
          rRay.dir.y = _rayDir.y;
          rRay.dir.z = _rayDir.z;
          const hit = rWorld.castRay(
            rRay,
            rayLen,
            true,
            rModule.QueryFilterFlags.ONLY_FIXED,
          );
          if (hit && hit.timeOfImpact < rayLen) {
            _camPos
              .copy(_rayAnchor)
              .addScaledVector(_rayDir, Math.max(1.75, hit.timeOfImpact - 0.42));
          }
        }

        if (st.mode === "planet") {
          clampCameraOutsidePlanetoids(_camPos, pSpecs, 1.65);
        } else {
          const minGoalFloor = evaluateSafePlanarCameraFloor(
            st.mode,
            _camPos.x,
            _camPos.z,
            floorSamplerRef.current,
            1.45,
          );
          if (_camPos.y < minGoalFloor) {
            _camPos.y = minGoalFloor;
          }
        }

        _camTarget
          .copy(activePos)
          .addScaledVector(_camTangentZ, isCar ? 3.6 : 4.4)
          .addScaledVector(_smoothedUp, isCar ? 0.72 : 0.92);

        if (!initializedCamRef.current || cam.position.distanceToSquared(_camPos) > 625) {
          initializedCamRef.current = true;
          cam.position.copy(_camPos);
          _dampedLookTarget.copy(_camTarget);
        } else {
          cam.position.lerp(_camPos, 1 - Math.exp(-10.5 * frameDt));
          _dampedLookTarget.lerp(_camTarget, 1 - Math.exp(-14.0 * frameDt));
        }

        if (st.mode === "planet") {
          clampCameraOutsidePlanetoids(cam.position, pSpecs, 1.45);
        } else {
          const postFloor = evaluateSafePlanarCameraFloor(
            st.mode,
            cam.position.x,
            cam.position.z,
            floorSamplerRef.current,
            1.3,
          );
          if (cam.position.y < postFloor) {
            cam.position.y = postFloor;
          }
        }

        cam.up.copy(_smoothedUp);
        cam.lookAt(_dampedLookTarget);
      }
    }

    // Island North Causeway Portal -> Warp straight into Infinite Procedural Highway
    const pPose = portalPoseRef.current;
    if (
      st.mode === "island" &&
      pPose &&
      now - portalCooldownRef.current > 2000 &&
      Math.hypot(activePos.x - pPose.pos[0], activePos.z - pPose.pos[2]) < 6.0
    ) {
      portalCooldownRef.current = now;
      st.setMode("highway");
      return;
    }

    if (st.mode === "highway") {
      const currentCz = Math.floor(activePos.z / CHUNK_SIZE);
      if (currentCz !== st.activeChunkZ) {
        st.setActiveChunkZ(currentCz);
      }
    }

    // Abyss safety respawn
    const sp = spawnPointRef.current;
    if (st.mode !== "planet" && activePos.y < -32) {
      activeBody.setTranslation(
        { x: sp[0], y: sp[1] + 2.5, z: sp[2] },
        true,
      );
      activeBody.setLinvel({ x: 0, y: 0, z: 0 }, true);
      activeBody.setAngvel({ x: 0, y: 0, z: 0 }, true);
      craftRegistryRef.current.get(st.pilotedCraftId)?.getJointsHandle()?.syncBodiesToParent();
      initializedCamRef.current = false;
    }

    if (now - lastNetSendRef.current > 50) {
      lastNetSendRef.current = now;
      netRef.current.sendPose(
        [
          Number(activePos.x.toFixed(2)),
          Number(activePos.y.toFixed(2)),
          Number(activePos.z.toFixed(2)),
        ],
        Number(cam.rotation.y.toFixed(2)),
      );
    }
  });

  const modeSeedKey = `${mode}-${seed}-${spawnPoint[0].toFixed(0)}-${spawnPoint[2].toFixed(0)}`;
  const usePlanetaryGravity = mode === "planet";

  return (
    <>
      {tool === "play" && (
        <>
          <CombatFxLayer fxRef={combatFxRef} />

          {/* Grounded Silo Hub Apron Pads, Marina Pier & Proving Range Sparring Dummies */}
          <KolmoSiloStations
            layout={hubLayout}
            modeSeedKey={modeSeedKey}
            customWorldAssemblies={customWorldAssemblies}
            assemblyRegistry={assemblyRegistryRef.current}
            enableCustomGravity={usePlanetaryGravity}
          />

          {/* 1. Persistent Garage Silo Car */}
          <PersistentGarageCar
            key={`garage-${modeSeedKey}-${garageChassisId}-${garageSetupId}`}
            position={hubLayout.garageCar.pos}
            rotY={hubLayout.garageCar.rotY}
            setupId={garageSetupId}
            chassisId={garageChassisId}
            enableCustomGravity={usePlanetaryGravity}
            craftRegistry={craftRegistryRef.current}
            brakeMatRef={brakeMatRef}
            reverseMatRef={reverseMatRef}
          />

          {/* 2. Persistent Hangar Silo Quad-VTOL */}
          <PersistentHangarVtol
            key={`hangar-${modeSeedKey}`}
            position={hubLayout.hangarVtol.pos}
            rotY={hubLayout.hangarVtol.rotY}
            enableCustomGravity={usePlanetaryGravity}
            craftRegistry={craftRegistryRef.current}
          />

          {/* 3. Persistent Marina Silo Offshore Runabout */}
          {hubLayout.marinaBoat && (
            <PersistentMarinaBoat
              key={`marina-${modeSeedKey}`}
              id="marina_boat"
              label="KHR-V28 Boat"
              position={hubLayout.marinaBoat.pos}
              rotY={hubLayout.marinaBoat.rotY}
              craftRegistry={craftRegistryRef.current}
              boatEntitiesRef={boatEntitiesRef}
            />
          )}

          {/* 4. User-Imported Custom Garage / Hangar / Marina .glb Craft */}
          {customVehicleSilos.map((entry) => (
            <PersistentCustomKhrVehicle
              key={entry.id}
              entry={entry}
              origin={hubLayout.actorSpawn}
              enableCustomGravity={usePlanetaryGravity}
              craftRegistry={craftRegistryRef.current}
            />
          ))}
          {customMarinaSilos.map((entry) => (
            <PersistentMarinaBoat
              key={entry.id}
              id={entry.id}
              label={entry.label}
              sourceBundle={entry.bundle}
              position={
                hubLayout.marinaBoat
                  ? [
                      hubLayout.marinaBoat.pos[0] - 5.5,
                      hubLayout.marinaBoat.pos[1] + 0.15,
                      hubLayout.marinaBoat.pos[2],
                    ]
                  : [
                      hubLayout.actorSpawn[0] + entry.spawnOffset[0],
                      hubLayout.actorSpawn[1] + entry.spawnOffset[1],
                      hubLayout.actorSpawn[2] + entry.spawnOffset[2],
                    ]
              }
              rotY={hubLayout.marinaBoat?.rotY ?? 0}
              craftRegistry={craftRegistryRef.current}
              boatEntitiesRef={boatEntitiesRef}
            />
          ))}

          {/* 5. Persistent On-Foot Explorer + Socket-Mounted Armory / Melee Silo */}
          {pilotedCraftId === "foot" && (
            <EcctrlCameraControls
              ref={camCtrlRef}
              minDistance={2.6}
              maxDistance={24}
              minPolarAngle={0.18}
              maxPolarAngle={mode === "planet" ? Math.PI - 0.18 : Math.PI * 0.43}
              smoothTime={0.07}
            />
          )}

          <Ecctrl
            key={`pilot-${modeSeedKey}`}
            ref={attachActorRef}
            position={actorInitialSpawn}
            enableCustomGravity={usePlanetaryGravity}
            gravityDirLerpSpeed={8}
            capsuleHalfHeight={0.4}
            capsuleRadius={0.32}
            maxWalkVel={5.8}
            maxRunVel={13.5}
            jumpVel={7.6}
            enableToggleRun={false}
            groundDetection="shapeCast"
            slopeMaxAngle={Math.PI / 2.3}
          >
            <ExplorerAvatarWithSocket
              suitColor={activeSilo === "melee" ? "#c084fc" : "#e2e8f0"}
              handheldBundle={activeHandheldBundle}
              handSocketRef={handSocketRef}
              visible={pilotedCraftId === "foot"}
            />
          </Ecctrl>
        </>
      )}

      {peers.map((entity) => (
        <RemotePeerAvatar key={entity.id()} entity={entity} />
      ))}
    </>
  );
}
