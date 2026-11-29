import React, { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { useFrame, useThree } from "@react-three/fiber";
import { CuboidCollider } from "@react-three/rapier";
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
import { useQuery } from "koota/react";
import type { Entity } from "koota";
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
      {/* Primary Lower Tub */}
      <mesh position={[0, 0.34, 0]} castShadow receiveShadow>
        <boxGeometry args={[1.76, 0.46, 3.68]} />
        <meshStandardMaterial color="#e11d48" roughness={0.42} metalness={0.35} flatShading />
      </mesh>
      {/* Angled Cabin Greenhouse */}
      <mesh position={[0, 0.76, -0.18]} castShadow>
        <boxGeometry args={[1.46, 0.44, 1.82]} />
        <meshStandardMaterial color="#1e293b" roughness={0.25} metalness={0.72} flatShading />
      </mesh>
      {/* Roof Cap */}
      <mesh position={[0, 0.99, -0.2]} castShadow>
        <boxGeometry args={[1.38, 0.08, 1.62]} />
        <meshStandardMaterial color="#f8fafc" roughness={0.38} metalness={0.25} flatShading />
      </mesh>
      {/* Front Splitter Bumper (+Z) */}
      <mesh position={[0, 0.18, 1.88]} castShadow>
        <boxGeometry args={[1.82, 0.22, 0.24]} />
        <meshStandardMaterial color="#0f172a" roughness={0.75} metalness={0.2} flatShading />
      </mesh>
      {/* Rear Rally Wing (-Z) */}
      <mesh position={[0, 0.88, -1.72]} castShadow>
        <boxGeometry args={[1.68, 0.1, 0.34]} />
        <meshStandardMaterial color="#0f172a" roughness={0.5} metalness={0.45} flatShading />
      </mesh>
      {/* Twin Headlights (+Z) */}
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
      {/* Rear Taillight Bar (-Z) */}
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
  portalPose: { pos: [number, number, number]; rotY: number } | null;
  netRef: React.RefObject<PartySyncHandle>;
}

const _camTarget = new THREE.Vector3();
const _camPos = new THREE.Vector3();
const _smoothedUp = new THREE.Vector3(0, 1, 0);
const _worldUp = new THREE.Vector3(0, 1, 0);
const _uprightQuat = new THREE.Quaternion();

const CAR_CONFIG = {
  engineHorsepower: 28,
  engineMaxRPM: 6400,
  gearRatios: [12, 8, 5.4],
  finalDriveRatio: 1.1,
  maxSteerAngle: Math.PI / 5.4,
};

export function PlayerRig({ spawnPoint, portalPose, netRef }: PlayerRigProps) {
  const tool = useEditorStore((s) => s.tool);
  const mode = useEditorStore((s) => s.mode);
  const driveMode = useEditorStore((s) => s.driveMode);
  const toggleDriveMode = useEditorStore((s) => s.toggleDriveMode);
  const setMode = useEditorStore((s) => s.setMode);
  const advanceScrollZ = useEditorStore((s) => s.advanceScrollZ);

  const [localSpawn, setLocalSpawn] = useState<[number, number, number]>(spawnPoint);
  const lastActivePosRef = useRef<THREE.Vector3>(new THREE.Vector3(...spawnPoint));
  const lastActiveUpRef = useRef<THREE.Vector3>(new THREE.Vector3(0, 1, 0));
  const portalCooldownRef = useRef(0);

  const peers = useQuery(PeerTag, PeerMeta, PeerPose);
  const ecctrlRef = useRef<EcctrlHandle>(null);
  const vehicleRef = useRef<EcctrlVehicleHandle>(null);
  const camCtrlRef = useRef<EcctrlCameraControlsHandle>(null);
  const lastNetSendRef = useRef(0);
  const initializedCamRef = useRef(false);
  const { camera } = useThree();

  useEffect(() => {
    setLocalSpawn(spawnPoint);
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
            setLocalSpawn([p.x + u.x * 1.1, p.y + u.y * 1.1, p.z + u.z * 1.1]);
            initializedCamRef.current = false;
            toggleDriveMode();
          }
          break;
        case "KeyR":
          if (down && !e.repeat && vehicleRef.current?.body) {
            const v = vehicleRef.current;
            const p = v.currPos;
            const u = v.upAxis;
            _uprightQuat.setFromUnitVectors(_worldUp, u);
            v.body.setTranslation(
              { x: p.x + u.x * 1.6, y: p.y + u.y * 1.6, z: p.z + u.z * 1.6 },
              true,
            );
            v.body.setRotation(
              { x: _uprightQuat.x, y: _uprightQuat.y, z: _uprightQuat.z, w: _uprightQuat.w },
              true,
            );
            v.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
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
  }, [toggleDriveMode]);

  useEffect(() => {
    if (tool === "play") {
      initializedCamRef.current = false;
    }
  }, [tool, driveMode]);

  useFrame((_, dt) => {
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
    let activeBody = ecctrlRef.current?.body ?? null;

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

    // Update camera up-axis for multi-planetary Super Mario Galaxy custom gravity
    if (camCtrlRef.current) {
      if (mode === "planet") {
        _smoothedUp.lerp(activeUp, 1 - Math.exp(-8 * dt)).normalize();
        camCtrlRef.current.setUp(_smoothedUp);
      } else if (_smoothedUp.distanceToSquared(_worldUp) > 1e-4) {
        _smoothedUp.set(0, 1, 0);
        camCtrlRef.current.setUp(_smoothedUp);
      }

      const eyeLift = driveMode === "car" ? 1.15 : 0.85;
      _camTarget.copy(activePos).addScaledVector(_smoothedUp, eyeLift);

      if (!initializedCamRef.current) {
        initializedCamRef.current = true;
        const backOffset = driveMode === "car" ? -9.5 : 7.5;
        _camPos
          .copy(activePos)
          .addScaledVector(_smoothedUp, 3.8)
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

    // Island Causeway Portal -> Warp straight into Forever Procedural Highway ("The Long Drive")
    if (
      mode === "island" &&
      portalPose &&
      now - portalCooldownRef.current > 2000 &&
      Math.hypot(activePos.x - portalPose.pos[0], activePos.z - portalPose.pos[2]) < 5.2
    ) {
      portalCooldownRef.current = now;
      setMode("highway");
      return;
    }

    // Infinite Straight Highway Z-Treadmill Rebasing ("The Long Drive")
    if (mode === "highway" && Math.abs(activePos.z) > 85) {
      const shift = Math.sign(activePos.z) * 80;
      advanceScrollZ(shift);
      activeBody.setTranslation(
        { x: activePos.x, y: activePos.y + 0.35, z: activePos.z - shift },
        true,
      );
      initializedCamRef.current = false;
    }

    // Abyss safety respawn (only on planar modes)
    if (mode !== "planet" && activePos.y < -18) {
      activeBody.setTranslation(
        { x: spawnPoint[0], y: spawnPoint[1] + 2.2, z: spawnPoint[2] },
        true,
      );
      activeBody.setLinvel({ x: 0, y: 0, z: 0 }, true);
      activeBody.setAngvel({ x: 0, y: 0, z: 0 }, true);
      initializedCamRef.current = false;
    }

    // 20Hz pose broadcast to 1-8 player co-op room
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
            minDistance={3.2}
            maxDistance={26}
            maxPolarAngle={mode === "planet" ? Math.PI : Math.PI * 0.485}
            smoothTime={0.07}
          />

          {driveMode === "car" ? (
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
                rayLength={0.46}
                wheelModelRadius={0.38}
                springK={210}
                dampingC={18}
                steerWheel
                driveWheel
                brakeWheel
                tireGripFactor={1.75}
              >
                <RallyWheelVisual />
              </ShapeCastWheel>

              <ShapeCastWheel
                name="FR"
                position={[-0.92, 0.28, 1.24]}
                rayShapeR={0.38}
                rayShapeH={0.13}
                rayLength={0.46}
                wheelModelRadius={0.38}
                springK={210}
                dampingC={18}
                steerWheel
                driveWheel
                brakeWheel
                tireGripFactor={1.75}
              >
                <RallyWheelVisual />
              </ShapeCastWheel>

              <ShapeCastWheel
                name="RL"
                position={[0.92, 0.28, -1.24]}
                rayShapeR={0.38}
                rayShapeH={0.13}
                rayLength={0.46}
                wheelModelRadius={0.38}
                springK={210}
                dampingC={18}
                driveWheel
                brakeWheel
                tireGripFactor={1.85}
              >
                <RallyWheelVisual />
              </ShapeCastWheel>

              <ShapeCastWheel
                name="RR"
                position={[-0.92, 0.28, -1.24]}
                rayShapeR={0.38}
                rayShapeH={0.13}
                rayLength={0.46}
                wheelModelRadius={0.38}
                springK={210}
                dampingC={18}
                driveWheel
                brakeWheel
                tireGripFactor={1.85}
              >
                <RallyWheelVisual />
              </ShapeCastWheel>
            </EcctrlVehicle>
          ) : (
            <Ecctrl
              ref={ecctrlRef}
              position={localSpawn}
              enableCustomGravity
              gravityDirLerpSpeed={8}
              capsuleHalfHeight={0.4}
              capsuleRadius={0.32}
              maxWalkVel={5.4}
              maxRunVel={12.0}
              jumpVel={7.4}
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
