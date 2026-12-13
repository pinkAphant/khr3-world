import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { useFrame, useThree } from "@react-three/fiber";
import {
  CuboidCollider,
  RigidBody,
  useRapier,
  type RapierRigidBody,
} from "@react-three/rapier";
import { cloneKhrBundle, loadKhrGlb, type KhrAssetBundle } from "@khr3/core";
import type { KhrAssemblyHandle } from "@khr3/core/react";
import { KhrVehicle, type KhrVehicleJointsHandle } from "@khr3/core/ecctrl";
import { Ecctrl, type EcctrlHandle } from "@pinkaphant/ecctrl";
import type { EcctrlVehicleHandle } from "@pinkaphant/ecctrl/vehicle";
import {
  EcctrlCameraControls,
  type EcctrlCameraControlsHandle,
} from "@pinkaphant/ecctrl/camera";
import { useCustomGravity } from "@pinkaphant/ecctrl/gravity";
import type { Entity } from "koota";
import { useQuery } from "koota/react";
import { damp3, dampAngle } from "maath/easing";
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
  computeSiloHubLayout,
  createMarinaSpeedboatBundle,
} from "../core/kolmoSilos";
import {
  buildExplorerSuitGroup,
  createMathCarTemplateBundle,
} from "../core/mathCar";
import { getPlanetoidSpecs } from "../core/planetoids";
import { evaluateWaveDisplacement, stepWatercraftHydrodynamics } from "../core/water";
import { publishQuantizedPose } from "../net/posePublish";
import {
  PeerMeta,
  PeerPose,
  PeerTag,
  useEditorStore,
  vehicleTelemetrySink,
  type CustomSiloEntry,
  type DriveMode,
} from "../ecs/world";
import type { PartySyncHandle } from "../net/usePartySync";
import { KolmoSiloStations } from "./KolmoSiloStations";

const PARKED_VEHICLE_CMD = {
  forward: false,
  backward: false,
  steerLeft: false,
  steerRight: false,
  brake: true,
} as const;

const HOSTED_GARAGE_GLB_LABELS: Record<string, string> = {
  "veh_coupe_group_b.glb": "Group B Rally Coupe",
  "veh_pickup_4x4.glb": "4x4 Utility Pickup",
  "veh_sedan_cruiser_98.glb": "98 Cruiser Interceptor",
  "veh_derby_racer_1p.glb": "Derby Open-Wheel 1P",
};

const hostedGlbBundleCache = new Map<string, KhrAssetBundle>();

/* ── Parametric On-Foot Explorer Avatar ───────────────────────────────────── */
function ExplorerAvatar({
  suitColor,
  visible = true,
}: {
  suitColor: string;
  visible?: boolean;
}) {
  const asset = useMemo(() => buildExplorerSuitGroup(suitColor), [suitColor]);
  useEffect(() => () => asset.dispose(), [asset]);

  return (
    <group visible={visible}>
      <primitive object={asset.group} />
    </group>
  );
}

/* ── Persistent Craft Registry Entry ──────────────────────────────────────── */
export interface CraftRegistryEntry {
  readonly id: string;
  readonly label: string;
  readonly driveMode: DriveMode;
  readonly silo: "garage" | "marina";
  getBody: () => RapierRigidBody | null;
  getVehicleHandle: () => EcctrlVehicleHandle | null;
  getJointsHandle: () => KhrVehicleJointsHandle | null;
}

/* ── Persistent Garage Car Mount (KHR-GT380 or Hosted /assets/glb/veh_*.glb) ─ */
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
  const [hostedBase, setHostedBase] = useState<KhrAssetBundle | null>(() =>
    chassisId.endsWith(".glb") ? (hostedGlbBundleCache.get(chassisId) ?? null) : null,
  );

  useEffect(() => {
    if (!chassisId.endsWith(".glb")) {
      setHostedBase(null);
      return;
    }
    const cached = hostedGlbBundleCache.get(chassisId);
    if (cached) {
      setHostedBase(cached);
      return;
    }
    let cancelled = false;
    void fetch(`/assets/glb/${encodeURIComponent(chassisId)}`)
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.arrayBuffer();
      })
      .then((buf) => loadKhrGlb(buf, { dracoDecoderPath: false }))
      .then((loaded) => {
        hostedGlbBundleCache.set(chassisId, loaded);
        if (!cancelled) {
          setHostedBase(loaded);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setHostedBase(null);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [chassisId]);

  const tuned = useMemo(() => {
    const base =
      chassisId.endsWith(".glb") && hostedBase
        ? cloneKhrBundle(hostedBase)
        : createMathCarTemplateBundle();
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
      chassisId.endsWith(".glb") && hostedBase
        ? (HOSTED_GARAGE_GLB_LABELS[chassisId] ?? chassisId.replace(/\.glb$/i, ""))
        : "KHR-GT380";
    return { bundle: applied, brakeMat: mats.brakeMat, reverseMat: mats.reverseMat, label };
  }, [chassisId, hostedBase, setupId]);

  const handleVehRef = useCallback((inst: EcctrlVehicleHandle | null) => {
    vehicleRef.current = inst;
  }, []);

  const handleJointsRef = useCallback((inst: KhrVehicleJointsHandle | null) => {
    jointsRef.current = inst;
  }, []);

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
      key={chassisId.endsWith(".glb") && hostedBase ? `glb-${chassisId}` : "math-gt380"}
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

/* ── Persistent Marina Offshore Speedboat Mount (6DOF Wave Hydrodynamics) ── */
function PersistentMarinaBoat({
  id,
  label,
  sourceBundle,
  position,
  rotY,
  craftRegistry,
}: {
  id: string;
  label: string;
  sourceBundle?: KhrAssetBundle;
  position: [number, number, number];
  rotY: number;
  craftRegistry: Map<string, CraftRegistryEntry>;
}) {
  const rbRef = useRef<RapierRigidBody | null>(null);
  const bundle = useMemo(
    () => cloneKhrBundle(sourceBundle ?? createMarinaSpeedboatBundle()),
    [sourceBundle],
  );

  const attachBoatBodyRef = useCallback((inst: RapierRigidBody | null) => {
    rbRef.current = inst;
  }, []);

  useEffect(() => {
    craftRegistry.set(id, {
      id,
      label,
      driveMode: "boat",
      silo: "marina",
      getBody: () => rbRef.current,
      getVehicleHandle: () => null,
      getJointsHandle: () => null,
    });
    return () => {
      craftRegistry.delete(id);
    };
  }, [id, label, craftRegistry]);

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

/* ── User-Mounted / Catalog Custom <KhrVehicle> Craft ────────────────────── */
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
  const pos: [number, number, number] = [
    origin[0] + entry.spawnOffset[0],
    origin[1] + entry.spawnOffset[1],
    origin[2] + entry.spawnOffset[2],
  ];

  const handleVehRef = useCallback((inst: EcctrlVehicleHandle | null) => {
    vehicleRef.current = inst;
  }, []);

  const handleJointsRef = useCallback((inst: KhrVehicleJointsHandle | null) => {
    jointsRef.current = inst;
  }, []);

  useEffect(() => {
    craftRegistry.set(entry.id, {
      id: entry.id,
      label: entry.label,
      driveMode: "car",
      silo: "garage",
      getBody: () => vehicleRef.current?.body ?? null,
      getVehicleHandle: () => vehicleRef.current,
      getJointsHandle: () => jointsRef.current,
    });
    return () => {
      craftRegistry.delete(entry.id);
    };
  }, [entry, craftRegistry]);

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

const _peerTarget = new THREE.Vector3();
/** maath omega is 2/smoothTime. 0.14 matches the old exp(-14*dt) rate. */
const PEER_SMOOTH_S = 0.14;
const PEER_SNAP_M2 = 40 * 40;

function RemotePeerAvatar({ entity }: { entity: Entity }) {
  const groupRef = useRef<THREE.Group>(null);
  const entityRef = useRef<Entity>(entity);
  entityRef.current = entity;
  const posRef = useRef(new THREE.Vector3());
  const yawRef = useRef({ ry: 0 });
  const primedRef = useRef(false);
  const meta = entity.get(PeerMeta);

  useFrame((_, dt) => {
    const pose = entityRef.current.get(PeerPose);
    const group = groupRef.current;
    if (!pose || !group) return;
    const frameDt = Math.min(dt, 0.05);
    _peerTarget.set(pose.tx, pose.ty, pose.tz);
    const pos = posRef.current;
    const yaw = yawRef.current;
    if (!primedRef.current || pos.distanceToSquared(_peerTarget) > PEER_SNAP_M2) {
      primedRef.current = true;
      pos.copy(_peerTarget);
      yaw.ry = pose.try;
      delete (pos as { __damp?: unknown }).__damp;
      delete (yaw as { __damp?: unknown }).__damp;
    } else {
      damp3(pos, _peerTarget, PEER_SMOOTH_S, frameDt);
      dampAngle(yaw, "ry", pose.try, PEER_SMOOTH_S, frameDt);
    }
    group.position.copy(pos);
    group.rotation.y = yaw.ry;
  });

  return (
    <group ref={groupRef}>
      <ExplorerAvatar suitColor={meta?.color ?? "#f59e0b"} />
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
const _velVec = new THREE.Vector3();
const _exitPosVec = new THREE.Vector3();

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
  const pilotedCraftId = useEditorStore((s) => s.pilotedCraftId);
  const garageSetupId = useEditorStore((s) => s.garageSetupId);
  const garageChassisId = useEditorStore((s) => s.garageChassisId);
  const customSilos = useEditorStore((s) => s.customSilos);
  const siloWarpNonce = useEditorStore((s) => s.siloWarpNonce);

  const setPilotedCraft = useEditorStore((s) => s.setPilotedCraft);

  const { rapier, world: rapierWorld } = useRapier();
  const { gl, invalidate } = useThree();

  const peers = useQuery(PeerTag, PeerMeta, PeerPose);

  const ecctrlRef = useRef<EcctrlHandle | null>(null);
  const attachActorRef = useCallback((inst: EcctrlHandle | null) => {
    ecctrlRef.current = inst;
  }, []);

  const camCtrlRef = useRef<EcctrlCameraControlsHandle>(null);

  const craftRegistryRef = useRef<Map<string, CraftRegistryEntry>>(new Map());
  const assemblyRegistryRef = useRef<Set<KhrAssemblyHandle>>(new Set());
  const brakeMatRef = useRef<THREE.MeshStandardMaterial | null>(null);
  const reverseMatRef = useRef<THREE.MeshStandardMaterial | null>(null);

  const lastActivePosRef = useRef<THREE.Vector3>(new THREE.Vector3(...spawnPoint));
  const lastActiveUpRef = useRef<THREE.Vector3>(new THREE.Vector3(0, 1, 0));
  const portalCooldownRef = useRef(0);
  const lastNetSendRef = useRef(0);
  const lastSentPoseRef = useRef({ x: Number.NaN, y: Number.NaN, z: Number.NaN, yaw: Number.NaN });
  const initializedCamRef = useRef(false);

  // Cached telemetry values to prevent redundant DOM text writes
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
    const p = planetSpecs[0]!;
    return {
      kind: "spherical" as const,
      center: p.center.clone(),
      radiusM: p.oceanRadiusM,
      densityKgM3: 1025,
    };
  }, [mode, planetSpecs]);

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

  // Partition user-mounted / catalog .glb assets by runtime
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
    () =>
      customSilos.filter(
        (c) =>
          c.classification.silo !== "garage" &&
          c.classification.silo !== "hangar" &&
          c.classification.silo !== "marina",
      ),
    [customSilos],
  );

  // Exit active craft to Foot or board nearest craft within proximity
  const boardOrExitNearest = useCallback(() => {
    const st = useEditorStore.getState();
    if (st.tool !== "play") return;

    const actorRb = ecctrlRef.current?.body;

    if (st.pilotedCraftId !== "foot") {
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

  useEffect(() => {
    vehicleTelemetrySink.toggleDoors = toggleCarDoors;
    vehicleTelemetrySink.toggleHood = toggleCarHood;
    vehicleTelemetrySink.boardOrExitNearest = boardOrExitNearest;
    return () => {
      vehicleTelemetrySink.toggleDoors = null;
      vehicleTelemetrySink.toggleHood = null;
      vehicleTelemetrySink.boardOrExitNearest = null;
    };
  }, [toggleCarDoors, toggleCarHood, boardOrExitNearest]);

  // Sync <Ecctrl> enabled/disabled state when switching traversal rigs
  useEffect(() => {
    if (tool !== "play") return;
    initializedCamRef.current = false;
    cockpitModeRef.current = false;
    orbitYawRef.current = driveMode === "boat" ? 0.32 : 0;
    orbitPitchRef.current = driveMode === "boat" ? 0.26 : 0.24;

    const actorRb = ecctrlRef.current?.body;
    if (!actorRb || !actorRb.isValid()) return;

    if (pilotedCraftId === "foot") {
      if (!actorRb.isEnabled()) {
        actorRb.setEnabled(true);
      }
      if (siloWarpNonce > 0) {
        const [sx, sy, sz] = hubLayout.actorSpawn;
        actorRb.setTranslation({ x: sx, y: sy, z: sz }, true);
        actorRb.setRotation({ x: 0, y: 0, z: 0, w: 1 }, true);
        actorRb.setLinvel({ x: 0, y: 0, z: 0 }, true);
        actorRb.setAngvel({ x: 0, y: 0, z: 0 }, true);
        lastActivePosRef.current.set(sx, sy, sz);
      }
      actorRb.wakeUp();
    } else {
      if (actorRb.isEnabled()) {
        actorRb.setLinvel({ x: 0, y: 0, z: 0 }, true);
        actorRb.setAngvel({ x: 0, y: 0, z: 0 }, true);
        actorRb.setEnabled(false);
      }
    }
  }, [tool, pilotedCraftId, driveMode, siloWarpNonce, hubLayout]);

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
    run: false,
    jump: false,
  });

  useEffect(() => {
    const handleKey = (e: KeyboardEvent, down: boolean) => {
      if (
        document.activeElement?.tagName === "INPUT" ||
        document.activeElement?.tagName === "SELECT"
      ) {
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
        case "ShiftLeft":
        case "ShiftRight":
          keysRef.current.run = down;
          break;
        case "Space":
          keysRef.current.jump = down;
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
        run: false,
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
  }, [boardOrExitNearest, invalidate, toggleCarDoors, toggleCarHood]);

  // Pointer drag look & wheel zoom for vehicles/watercraft in Play mode
  useEffect(() => {
    if (tool !== "play") {
      draggingLookRef.current = false;
      return;
    }

    const dom = gl.domElement;
    const onPointerDown = (e: PointerEvent) => {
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
    const onPointerUp = () => {
      draggingLookRef.current = false;
    };
    const onWheel = (e: WheelEvent) => {
      if (useEditorStore.getState().pilotedCraftId === "foot") return;
      e.preventDefault();
      chaseZoomRef.current = THREE.MathUtils.clamp(
        chaseZoomRef.current + Math.sign(e.deltaY) * 0.1,
        0.62,
        2.6,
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
  }, [tool, gl, invalidate]);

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
  const physicsClockRef = useRef(0);

  // Frame-Sandwich <PhysicsWorld> Loop: step movement & hydrodynamics in useFrame, then frame camera & telemetry
  useFrame((state, dt) => {
    const st = useEditorStore.getState();
    const cam = state.camera;
    const now = performance.now();
    const frameDt = Math.min(dt, 0.05);

    if (st.tool !== "play") {
      publishQuantizedPose(
        now,
        lastNetSendRef,
        lastSentPoseRef.current,
        100,
        cam.position.x * 0.25,
        6,
        cam.position.z * 0.25,
        cam.rotation.y,
        netRef.current.sendPose,
      );
      return;
    }

    const rWorld = rapierWorldRef.current;
    const rRay = rapierRayRef.current;
    const rModule = rapierRef.current;
    // TimestepPresync writes world.timestep before this callback. Impulses use that, not the render delta.
    const simDt = rWorld.timestep;
    if (simDt > 0) physicsClockRef.current += simDt;

    const k = keysRef.current;
    const { applyGravityField, gravityField } = useCustomGravity.getState();

    // 1. Feed movement commands & step 6DOF watercraft hydrodynamics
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
        if (!rb || !rb.isValid() || !(rb.mass() > 25) || !(simDt > 0)) continue;

        if (st.mode === "planet") {
          applyGravityField(rb, simDt);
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
          simDt,
        );
        continue;
      }

      const veh = entry.getVehicleHandle();
      if (!veh || !veh.body || !veh.body.isValid()) continue;

      if (!isPiloted) {
        veh.setMovement(PARKED_VEHICLE_CMD);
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

    // 2. Read active rig pose & update imperative telemetry DOM refs
    let activePos: THREE.Vector3 | null = null;
    let activeUp: THREE.Vector3 | null = null;
    let activeBody: RapierRigidBody | null = null;

    if (st.pilotedCraftId === "foot") {
      const chr = ecctrlRef.current;
      if (!chr || !chr.body || !chr.body.isValid()) return;
      if (!chr.body.isEnabled()) chr.body.setEnabled(true);

      const tr = chr.body.translation();
      _activePosVec.set(tr.x, tr.y, tr.z);
      activePos = _activePosVec;
      activeUp = chr.upAxis;
      activeBody = chr.body;

      let nearLabel = "";
      let bestDSq = 6.5 * 6.5;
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
          const g = gravityField(_activePosVec);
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
          .addScaledVector(_smoothedUp, isCar ? 0.94 : 1.18)
          .addScaledVector(_camTangentZ, isCar ? 0.08 : -0.18);
        _camTarget
          .copy(activePos)
          .addScaledVector(_smoothedUp, isCar ? 0.86 : 1.06)
          .addScaledVector(_camTangentZ, 16.0);
        cam.position.copy(_camPos);
        cam.up.copy(_smoothedUp);
        cam.lookAt(_camTarget);
      } else {
        if (Math.abs(orbitYawRef.current) > 1e-5) {
          _camTangentZ.applyAxisAngle(_smoothedUp, orbitYawRef.current);
        }

        const baseDist = (isCar ? 6.8 : 9.6) * chaseZoomRef.current;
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

    // Island North Causeway Portal -> Warp straight into Forever Road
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
      const currentCx = Math.round(activePos.x / CHUNK_SIZE);
      const currentCz = Math.floor(activePos.z / CHUNK_SIZE);
      if (currentCx !== st.activeChunkX || currentCz !== st.activeChunkZ) {
        st.setActiveChunkXZ(currentCx, currentCz);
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

    publishQuantizedPose(
      now,
      lastNetSendRef,
      lastSentPoseRef.current,
      50,
      activePos.x,
      activePos.y,
      activePos.z,
      cam.rotation.y,
      netRef.current.sendPose,
    );
  });

  const modeSeedKey = `${mode}-${seed}-${spawnPoint[0].toFixed(0)}-${spawnPoint[2].toFixed(0)}`;
  const usePlanetaryGravity = mode === "planet";

  return (
    <>
      {(tool === "play" || customWorldAssemblies.length > 0) && (
        <KolmoSiloStations
          layout={hubLayout}
          modeSeedKey={modeSeedKey}
          customWorldAssemblies={customWorldAssemblies}
          assemblyRegistry={assemblyRegistryRef.current}
          enableCustomGravity={usePlanetaryGravity}
          showTraversalPads={tool === "play"}
        />
      )}

      {tool === "play" && (
        <>
          {/* 1. Persistent Garage Road Car (KHR-GT380 or /assets/glb/veh_*.glb) */}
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

          {/* 2. Persistent Marina Offshore Runabout (6DOF Wave Hydrodynamics) */}
          {hubLayout.marinaBoat && (
            <PersistentMarinaBoat
              key={`marina-${modeSeedKey}`}
              id="marina_boat"
              label="KHR-V28 Boat"
              position={hubLayout.marinaBoat.pos}
              rotY={hubLayout.marinaBoat.rotY}
              craftRegistry={craftRegistryRef.current}
            />
          )}

          {/* 3. User-Mounted / Catalog Custom .glb Vehicles & Watercraft */}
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
            />
          ))}

          {/* 4. Persistent On-Foot Explorer */}
          {pilotedCraftId === "foot" && (
            <EcctrlCameraControls
              ref={camCtrlRef}
              minDistance={2.6}
              maxDistance={32}
              minPolarAngle={0.18}
              maxPolarAngle={mode === "planet" ? Math.PI - 0.18 : Math.PI * 0.46}
              smoothTime={0.07}
            />
          )}

          <Ecctrl
            key={`pilot-${modeSeedKey}`}
            ref={attachActorRef}
            position={hubLayout.actorSpawn}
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
            <ExplorerAvatar
              suitColor="#e2e8f0"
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
