import React, { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { useFrame, useThree } from "@react-three/fiber";
import { CuboidCollider, RigidBody, type RapierRigidBody } from "@react-three/rapier";
import { Ecctrl, type EcctrlHandle } from "@pinkaphant/ecctrl";
import {
  EcctrlVehicle,
  ShapeCastWheel,
  type EcctrlVehicleHandle,
} from "@pinkaphant/ecctrl/vehicle";
import {
  EcctrlCameraControls,
  type EcctrlCameraControlsHandle,
} from "@pinkaphant/ecctrl/camera";
import { useCustomGravity } from "@pinkaphant/ecctrl/gravity";
import { useQuery } from "koota/react";
import type { Entity } from "koota";
import { CHUNK_SIZE, LAKE_WATER_LEVEL, OASIS_WATER_LEVEL, WATER_LEVEL } from "../core/kolmogorov";
import { getPlanetoidSpecs } from "../core/planetoids";
import { stepWatercraftHydrodynamics } from "../core/water";
import { PeerMeta, PeerPose, PeerTag, useEditorStore } from "../ecs/world";
import type { PartySyncHandle } from "../net/usePartySync";

/** Composite 6-part flat-shaded explorer rig */
function ExplorerAvatarMesh({ suitColor }: { suitColor: string }) {
  return (
    <group position={[0, -0.55, 0]}>
      <mesh position={[0, 0.72, 0]} castShadow>
        <capsuleGeometry args={[0.26, 0.44, 4, 8]} />
        <meshStandardMaterial color={suitColor} roughness={0.65} metalness={0.12} flatShading />
      </mesh>
      <mesh position={[0, 0.78, -0.22]} castShadow>
        <boxGeometry args={[0.34, 0.42, 0.18]} />
        <meshStandardMaterial color="#334155" roughness={0.48} metalness={0.42} flatShading />
      </mesh>
      <mesh position={[0, 1.24, 0]} castShadow>
        <icosahedronGeometry args={[0.22, 1]} />
        <meshStandardMaterial color="#f1f5f9" roughness={0.32} metalness={0.25} flatShading />
      </mesh>
      <mesh position={[0, 1.24, 0.17]}>
        <boxGeometry args={[0.28, 0.12, 0.1]} />
        <meshStandardMaterial color="#0f172a" roughness={0.15} metalness={0.85} flatShading />
      </mesh>
      <mesh position={[-0.12, 0.16, 0.04]} castShadow>
        <boxGeometry args={[0.14, 0.24, 0.24]} />
        <meshStandardMaterial color="#1e293b" roughness={0.85} metalness={0.1} flatShading />
      </mesh>
      <mesh position={[0.12, 0.16, 0.04]} castShadow>
        <boxGeometry args={[0.14, 0.24, 0.24]} />
        <meshStandardMaterial color="#1e293b" roughness={0.85} metalness={0.1} flatShading />
      </mesh>
    </group>
  );
}

/** Composite 8-part flat-shaded rally coupe body (faces +Z, left +X) */
function RallyCarChassisMesh() {
  return (
    <group position={[0, 0.12, 0]}>
      <mesh position={[0, 0.34, 0]} castShadow receiveShadow>
        <boxGeometry args={[1.76, 0.46, 3.68]} />
        <meshStandardMaterial color="#e11d48" roughness={0.42} metalness={0.35} flatShading />
      </mesh>
      <mesh position={[0, 0.76, -0.18]} castShadow>
        <boxGeometry args={[1.46, 0.44, 1.82]} />
        <meshStandardMaterial color="#1e293b" roughness={0.25} metalness={0.72} flatShading />
      </mesh>
      <mesh position={[0, 0.99, -0.2]} castShadow>
        <boxGeometry args={[1.38, 0.08, 1.62]} />
        <meshStandardMaterial color="#f8fafc" roughness={0.38} metalness={0.25} flatShading />
      </mesh>
      <mesh position={[0, 0.18, 1.88]} castShadow>
        <boxGeometry args={[1.82, 0.22, 0.24]} />
        <meshStandardMaterial color="#0f172a" roughness={0.75} metalness={0.2} flatShading />
      </mesh>
      <mesh position={[0, 0.88, -1.72]} castShadow>
        <boxGeometry args={[1.68, 0.1, 0.34]} />
        <meshStandardMaterial color="#0f172a" roughness={0.5} metalness={0.45} flatShading />
      </mesh>
      <mesh position={[-0.58, 0.42, 1.86]}>
        <boxGeometry args={[0.32, 0.16, 0.08]} />
        <meshStandardMaterial
          color="#fef08a"
          emissive="#facc15"
          emissiveIntensity={0.85}
          flatShading
        />
      </mesh>
      <mesh position={[0.58, 0.42, 1.86]}>
        <boxGeometry args={[0.32, 0.16, 0.08]} />
        <meshStandardMaterial
          color="#fef08a"
          emissive="#facc15"
          emissiveIntensity={0.85}
          flatShading
        />
      </mesh>
      <mesh position={[0, 0.44, -1.86]}>
        <boxGeometry args={[1.54, 0.14, 0.06]} />
        <meshStandardMaterial
          color="#ef4444"
          emissive="#dc2626"
          emissiveIntensity={0.75}
          flatShading
        />
      </mesh>
    </group>
  );
}

function RallyWheelVisual() {
  return (
    <group rotation={[0, 0, Math.PI * 0.5]}>
      <mesh castShadow>
        <cylinderGeometry args={[0.38, 0.38, 0.26, 10]} />
        <meshStandardMaterial color="#18181b" roughness={0.88} metalness={0.08} flatShading />
      </mesh>
      <mesh>
        <cylinderGeometry args={[0.21, 0.21, 0.28, 8]} />
        <meshStandardMaterial color="#cbd5e1" roughness={0.35} metalness={0.68} flatShading />
      </mesh>
    </group>
  );
}

/** Composite 8-part flat-shaded Offshore V-Hull Speedboat (`docs/boats.md`, faces +Z) */
function SpeedboatHullMesh() {
  const bowGeo = useMemo(() => {
    const shape = new THREE.Shape();
    shape.moveTo(0, 2.55);
    shape.lineTo(1.02, 0.75);
    shape.lineTo(1.02, -2.25);
    shape.lineTo(-1.02, -2.25);
    shape.lineTo(-1.02, 0.75);
    shape.closePath();
    const g = new THREE.ExtrudeGeometry(shape, { depth: 0.62, bevelEnabled: false });
    g.rotateX(Math.PI * 0.5);
    g.translate(0, 0.28, 0);
    g.computeVertexNormals();
    return g;
  }, []);

  useEffect(() => {
    return () => bowGeo.dispose();
  }, [bowGeo]);

  return (
    <group>
      {/* Primary V-Chine Hull */}
      <mesh geometry={bowGeo} castShadow receiveShadow>
        <meshStandardMaterial color="#f8fafc" roughness={0.36} metalness={0.18} flatShading />
      </mesh>
      {/* Hull Racing Stripe & Keel Chine */}
      <mesh position={[0, -0.34, -0.15]} castShadow>
        <boxGeometry args={[1.42, 0.24, 4.1]} />
        <meshStandardMaterial color="#0284c7" roughness={0.45} metalness={0.28} flatShading />
      </mesh>
      {/* Teak Cockpit Deck */}
      <mesh position={[0, 0.31, -0.35]} receiveShadow>
        <boxGeometry args={[1.66, 0.08, 3.1]} />
        <meshStandardMaterial color="#92400e" roughness={0.78} metalness={0.06} flatShading />
      </mesh>
      {/* Angled Helm Windshield */}
      <mesh position={[0, 0.66, 0.52]} rotation={[-0.42, 0, 0]} castShadow>
        <boxGeometry args={[1.56, 0.48, 0.1]} />
        <meshStandardMaterial color="#0f172a" roughness={0.18} metalness={0.82} flatShading />
      </mesh>
      {/* Helm Console & Seat */}
      <mesh position={[0, 0.54, -0.18]} castShadow>
        <boxGeometry args={[1.18, 0.42, 0.56]} />
        <meshStandardMaterial color="#334155" roughness={0.62} metalness={0.25} flatShading />
      </mesh>
      {/* Radar Arch / Roll Bar */}
      <mesh position={[0, 1.05, -1.05]} castShadow>
        <boxGeometry args={[1.68, 0.14, 0.26]} />
        <meshStandardMaterial color="#e2e8f0" roughness={0.35} metalness={0.65} flatShading />
      </mesh>
      {/* Stern Outboard Motor Cowling */}
      <mesh position={[0, 0.34, -2.42]} castShadow>
        <boxGeometry args={[0.48, 0.68, 0.54]} />
        <meshStandardMaterial color="#1e293b" roughness={0.32} metalness={0.68} flatShading />
      </mesh>
      {/* Submerged Lower Unit Skeg */}
      <mesh position={[0, -0.24, -2.38]}>
        <boxGeometry args={[0.16, 0.56, 0.38]} />
        <meshStandardMaterial color="#0f172a" roughness={0.45} metalness={0.72} flatShading />
      </mesh>
    </group>
  );
}

function RemotePeerAvatar({ entity }: { entity: Entity }) {
  const groupRef = useRef<THREE.Group>(null);
  const meta = entity.get(PeerMeta);

  useFrame((_, dt) => {
    const pose = entity.get(PeerPose);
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
      <ExplorerAvatarMesh suitColor={meta?.color ?? "#f59e0b"} />
    </group>
  );
}

interface PlayerRigProps {
  spawnPoint: [number, number, number];
  boatSpawn: { pos: [number, number, number]; rotY: number } | null;
  portalPose: { pos: [number, number, number]; rotY: number } | null;
  netRef: React.RefObject<PartySyncHandle>;
}

const _camTarget = new THREE.Vector3();
const _camPos = new THREE.Vector3();
const _smoothedUp = new THREE.Vector3(0, 1, 0);
const _worldUp = new THREE.Vector3(0, 1, 0);
const _uprightQuat = new THREE.Quaternion();
const _boatPosVec = new THREE.Vector3();

const CAR_CONFIG = {
  engineHorsepower: 34,
  engineMaxRPM: 6800,
  gearRatios: [12, 7.8, 5.1],
  finalDriveRatio: 1.05,
  maxSteerAngle: Math.PI / 5.4,
};

export function PlayerRig({ spawnPoint, boatSpawn, portalPose, netRef }: PlayerRigProps) {
  const seed = useEditorStore((s) => s.seed);
  const tool = useEditorStore((s) => s.tool);
  const mode = useEditorStore((s) => s.mode);
  const driveMode = useEditorStore((s) => s.driveMode);
  const cycleDriveMode = useEditorStore((s) => s.cycleDriveMode);
  const setMode = useEditorStore((s) => s.setMode);
  const setActiveChunkZ = useEditorStore((s) => s.setActiveChunkZ);

  const [localSpawn, setLocalSpawn] = useState<[number, number, number]>(spawnPoint);
  const lastActivePosRef = useRef<THREE.Vector3>(new THREE.Vector3(...spawnPoint));
  const lastActiveUpRef = useRef<THREE.Vector3>(new THREE.Vector3(0, 1, 0));
  const portalCooldownRef = useRef(0);

  const peers = useQuery(PeerTag, PeerMeta, PeerPose);
  const ecctrlRef = useRef<EcctrlHandle>(null);
  const vehicleRef = useRef<EcctrlVehicleHandle>(null);
  const boatBodyRef = useRef<RapierRigidBody>(null);
  const camCtrlRef = useRef<EcctrlCameraControlsHandle>(null);
  const lastNetSendRef = useRef(0);
  const initializedCamRef = useRef(false);
  const { camera } = useThree();

  const planetOceanSpec = useMemo(() => {
    if (mode !== "planet") return null;
    const p = getPlanetoidSpecs(seed)[0];
    return {
      kind: "spherical" as const,
      center: p.center.clone(),
      radiusM: p.oceanRadiusM,
      densityKgM3: 1025,
    };
  }, [mode, seed]);

  useEffect(() => {
    setLocalSpawn(spawnPoint);
    lastActivePosRef.current.set(spawnPoint[0], spawnPoint[1], spawnPoint[2]);
    lastActiveUpRef.current.set(0, 1, 0);
    _smoothedUp.set(0, 1, 0);
    initializedCamRef.current = false;
  }, [spawnPoint]);

  // When switching into Boat mode, berth in nearest water body (Lake, Oasis, or Ocean)
  useEffect(() => {
    if (driveMode === "boat" && boatSpawn) {
      const p = lastActivePosRef.current;
      if (mode === "island") {
        const dLake = Math.hypot(p.x + 880, p.z - 360);
        const dOasis = Math.hypot(p.x - 920, p.z - 540);
        if (dLake < 900) {
          const pos: [number, number, number] = [-880, LAKE_WATER_LEVEL + 0.55, 360];
          setLocalSpawn(pos);
          lastActivePosRef.current.set(...pos);
        } else if (dOasis < 750) {
          const pos: [number, number, number] = [920, OASIS_WATER_LEVEL + 0.55, 540];
          setLocalSpawn(pos);
          lastActivePosRef.current.set(...pos);
        } else if (p.y > WATER_LEVEL + 2.2) {
          setLocalSpawn(boatSpawn.pos);
          lastActivePosRef.current.set(...boatSpawn.pos);
        }
      } else if (mode === "planet") {
        setLocalSpawn(boatSpawn.pos);
        lastActivePosRef.current.set(...boatSpawn.pos);
      }
      initializedCamRef.current = false;
    } else if (driveMode !== "boat" && mode === "island") {
      const p = lastActivePosRef.current;
      if (p.y < WATER_LEVEL + 1.2) {
        setLocalSpawn(spawnPoint);
      }
    }
  }, [driveMode, boatSpawn, mode, spawnPoint]);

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
      if (document.activeElement?.tagName === "INPUT") return;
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
        case "KeyE":
          if (down && !e.repeat && useEditorStore.getState().tool === "play") {
            const p = lastActivePosRef.current;
            const u = lastActiveUpRef.current;
            setLocalSpawn([p.x + u.x * 1.2, p.y + u.y * 1.2, p.z + u.z * 1.2]);
            initializedCamRef.current = false;
            cycleDriveMode();
          }
          break;
        case "KeyR":
          if (down && !e.repeat) {
            const u = lastActiveUpRef.current;
            _uprightQuat.setFromUnitVectors(_worldUp, u);
            const activeRb = vehicleRef.current?.body ?? boatBodyRef.current;
            if (activeRb && activeRb.isValid()) {
              const tr = activeRb.translation();
              activeRb.setTranslation(
                { x: tr.x + u.x * 1.8, y: tr.y + u.y * 1.8, z: tr.z + u.z * 1.8 },
                true,
              );
              activeRb.setRotation(
                { x: _uprightQuat.x, y: _uprightQuat.y, z: _uprightQuat.z, w: _uprightQuat.w },
                true,
              );
              activeRb.setAngvel({ x: 0, y: 0, z: 0 }, true);
            }
          }
          break;
      }
    };

    const onDown = (e: KeyboardEvent) => handleKey(e, true);
    const onUp = (e: KeyboardEvent) => handleKey(e, false);
    const onBlur = () => {
      keysRef.current = {
        forward: false,
        backward: false,
        leftward: false,
        rightward: false,
        run: false,
        jump: false,
      };
    };

    window.addEventListener("keydown", onDown);
    window.addEventListener("keyup", onUp);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onDown);
      window.removeEventListener("keyup", onUp);
      window.removeEventListener("blur", onBlur);
    };
  }, [cycleDriveMode]);

  useEffect(() => {
    if (tool === "play") initializedCamRef.current = false;
  }, [tool, driveMode]);

  useFrame((state, dt) => {
    const now = performance.now();

    if (tool !== "play") {
      if (now - lastNetSendRef.current > 100) {
        lastNetSendRef.current = now;
        netRef.current.sendPose(
          [
            Number((camera.position.x * 0.25).toFixed(2)),
            6,
            Number((camera.position.z * 0.25).toFixed(2)),
          ],
          Number(camera.rotation.y.toFixed(2)),
        );
      }
      return;
    }

    const k = keysRef.current;
    let activePos: THREE.Vector3 | null = null;
    let activeUp: THREE.Vector3 | null = null;
    let activeBody: RapierRigidBody | null = null;

    if (driveMode === "car") {
      const veh = vehicleRef.current;
      if (!veh) return;
      veh.setMovement({
        forward: k.forward,
        backward: k.backward,
        steerLeft: k.leftward,
        steerRight: k.rightward,
        brake: k.jump,
      });
      activePos = veh.currPos;
      activeUp = veh.upAxis;
      activeBody = veh.body;
    } else if (driveMode === "boat") {
      const rb = boatBodyRef.current;
      if (!rb || !rb.isValid()) return;
      const { applyGravityField, gravityField } = useCustomGravity.getState();
      const clampedDt = Math.min(dt, 1 / 30);
      applyGravityField(rb, clampedDt);

      const tr = rb.translation();
      _boatPosVec.set(tr.x, tr.y, tr.z);

      let activeWaterY = WATER_LEVEL;
      if (mode === "island") {
        if (Math.hypot(tr.x + 880, tr.z - 360) < 540 && tr.y > 40) {
          activeWaterY = LAKE_WATER_LEVEL;
        } else if (Math.hypot(tr.x - 920, tr.z - 540) < 220 && tr.y > 5) {
          activeWaterY = OASIS_WATER_LEVEL;
        }
      }

      const throttle = (k.forward ? 1 : 0) - (k.backward ? 0.65 : 0);
      const steer = (k.leftward ? 1 : 0) - (k.rightward ? 1 : 0);
      const waterSpec =
        mode === "planet" && planetOceanSpec
          ? planetOceanSpec
          : { kind: "planar" as const, levelY: activeWaterY, densityKgM3: 1025 };

      stepWatercraftHydrodynamics(
        rb,
        { throttle, steer, boost: k.run },
        gravityField,
        waterSpec,
        state.clock.elapsedTime,
        clampedDt,
      );
      const g = gravityField(_boatPosVec);
      lastActiveUpRef.current.copy(g).normalize().negate();
      activePos = _boatPosVec;
      activeUp = lastActiveUpRef.current;
      activeBody = rb;
    } else {
      const chr = ecctrlRef.current;
      if (!chr) return;
      chr.setMovement({
        forward: k.forward,
        backward: k.backward,
        leftward: k.leftward,
        rightward: k.rightward,
        run: k.run,
        jump: k.jump,
      });
      activePos = chr.currPos;
      activeUp = chr.upAxis;
      activeBody = chr.body;
    }

    if (!activePos || !activeUp || !activeBody) return;

    lastActivePosRef.current.copy(activePos);
    lastActiveUpRef.current.copy(activeUp);

    if (camCtrlRef.current) {
      if (mode === "planet") {
        _smoothedUp.lerp(activeUp, 1 - Math.exp(-8 * dt)).normalize();
        camCtrlRef.current.setUp(_smoothedUp);
      } else if (_smoothedUp.distanceToSquared(_worldUp) > 1e-4) {
        _smoothedUp.set(0, 1, 0);
        camCtrlRef.current.setUp(_smoothedUp);
      }

      const eyeLift = driveMode === "foot" ? 0.9 : 1.35;
      _camTarget.copy(activePos).addScaledVector(_smoothedUp, eyeLift);

      if (!initializedCamRef.current) {
        initializedCamRef.current = true;
        const backOffset = driveMode === "foot" ? -8.0 : -11.5;
        _camPos
          .copy(activePos)
          .addScaledVector(_smoothedUp, 4.4)
          .add(new THREE.Vector3(0, 0, backOffset));
        void camCtrlRef.current.setLookAt(
          _camPos.x,
          _camPos.y,
          _camPos.z,
          _camTarget.x,
          _camTarget.y,
          _camTarget.z,
          false,
        );
      } else {
        void camCtrlRef.current.moveTo(_camTarget.x, _camTarget.y, _camTarget.z, true);
      }
    }

    // Island North Causeway Portal -> Warp straight into Infinite Procedural Highway
    if (
      mode === "island" &&
      portalPose &&
      now - portalCooldownRef.current > 2000 &&
      Math.hypot(activePos.x - portalPose.pos[0], activePos.z - portalPose.pos[2]) < 6.0
    ) {
      portalCooldownRef.current = now;
      setMode("highway");
      return;
    }

    // True Infinite Deterministic Chunk Streaming along Z ("The Long Drive" — zero teleporting!)
    if (mode === "highway") {
      const currentCz = Math.floor(activePos.z / CHUNK_SIZE);
      setActiveChunkZ(currentCz);
    }

    // Abyss safety respawn
    if (mode !== "planet" && activePos.y < -32) {
      activeBody.setTranslation(
        { x: spawnPoint[0], y: spawnPoint[1] + 2.5, z: spawnPoint[2] },
        true,
      );
      activeBody.setLinvel({ x: 0, y: 0, z: 0 }, true);
      activeBody.setAngvel({ x: 0, y: 0, z: 0 }, true);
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
        Number(camera.rotation.y.toFixed(2)),
      );
    }
  });

  return (
    <>
      {tool === "play" && (
        <>
          <EcctrlCameraControls
            ref={camCtrlRef}
            minDistance={3.5}
            maxDistance={38}
            maxPolarAngle={mode === "planet" ? Math.PI : Math.PI * 0.485}
            smoothTime={0.07}
          />

          {driveMode === "car" && (
            <EcctrlVehicle
              ref={vehicleRef}
              position={localSpawn}
              enableCustomGravity
              gravityDirLerpSpeed={8}
              carConfig={CAR_CONFIG}
              canSleep={false}
            >
              <CuboidCollider args={[0.88, 0.36, 1.82]} position={[0, 0.48, 0]} density={1.0} />
              <RallyCarChassisMesh />

              <ShapeCastWheel
                name="FL"
                position={[0.92, 0.28, 1.24]}
                rayShapeR={0.38}
                rayShapeH={0.13}
                rayLength={0.48}
                wheelModelRadius={0.38}
                springK={220}
                dampingC={18}
                steerWheel
                driveWheel
                brakeWheel
                tireGripFactor={1.85}
              >
                <RallyWheelVisual />
              </ShapeCastWheel>

              <ShapeCastWheel
                name="FR"
                position={[-0.92, 0.28, 1.24]}
                rayShapeR={0.38}
                rayShapeH={0.13}
                rayLength={0.48}
                wheelModelRadius={0.38}
                springK={220}
                dampingC={18}
                steerWheel
                driveWheel
                brakeWheel
                tireGripFactor={1.85}
              >
                <RallyWheelVisual />
              </ShapeCastWheel>

              <ShapeCastWheel
                name="RL"
                position={[0.92, 0.28, -1.24]}
                rayShapeR={0.38}
                rayShapeH={0.13}
                rayLength={0.48}
                wheelModelRadius={0.38}
                springK={220}
                dampingC={18}
                driveWheel
                brakeWheel
                tireGripFactor={1.95}
              >
                <RallyWheelVisual />
              </ShapeCastWheel>

              <ShapeCastWheel
                name="RR"
                position={[-0.92, 0.28, -1.24]}
                rayShapeR={0.38}
                rayShapeH={0.13}
                rayLength={0.48}
                wheelModelRadius={0.38}
                springK={220}
                dampingC={18}
                driveWheel
                brakeWheel
                tireGripFactor={1.95}
              >
                <RallyWheelVisual />
              </ShapeCastWheel>
            </EcctrlVehicle>
          )}

          {driveMode === "boat" && (
            <RigidBody
              ref={boatBodyRef}
              position={localSpawn}
              colliders={false}
              canSleep={false}
            >
              {/* Low CoM marine hull collider (~680kg) */}
              <CuboidCollider args={[0.98, 0.34, 2.25]} position={[0, -0.05, 0]} density={0.19} friction={0.25} />
              <SpeedboatHullMesh />
            </RigidBody>
          )}

          {driveMode === "foot" && (
            <Ecctrl
              ref={ecctrlRef}
              position={localSpawn}
              enableCustomGravity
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
              <ExplorerAvatarMesh suitColor="#e2e8f0" />
            </Ecctrl>
          )}
        </>
      )}

      {peers.map((entity) => (
        <RemotePeerAvatar key={entity.id()} entity={entity} />
      ))}
    </>
  );
}
