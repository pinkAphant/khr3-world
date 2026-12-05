import React, { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { useFrame, useThree } from "@react-three/fiber";
import { CuboidCollider, RigidBody, useRapier, type RapierRigidBody } from "@react-three/rapier";
import { Ecctrl, type EcctrlHandle } from "@pinkaphant/ecctrl";
import type { EcctrlVehicleHandle } from "@pinkaphant/ecctrl/vehicle";
import {
  EcctrlCameraControls,
  type EcctrlCameraControlsHandle,
} from "@pinkaphant/ecctrl/camera";
import { useCustomGravity } from "@pinkaphant/ecctrl/gravity";
import { KhrVehicle, type KhrVehicleJointsHandle } from "@khr3/core/vehicle";
import { useQuery } from "koota/react";
import type { Entity } from "koota";
import {
  clampCameraOutsidePlanetoids,
  evaluateSafePlanarCameraFloor,
} from "../core/cameraGuard";
import { CHUNK_SIZE, LAKE_WATER_LEVEL, OASIS_WATER_LEVEL, WATER_LEVEL } from "../core/kolmogorov";
import {
  acquireMathCarInstance,
  buildExplorerSuitGroup,
  buildParametricSpeedboatGroup,
} from "../core/mathCar";
import { getPlanetoidSpecs } from "../core/planetoids";
import { evaluateWaveDisplacement, stepWatercraftHydrodynamics } from "../core/water";
import {
  PeerMeta,
  PeerPose,
  PeerTag,
  useEditorStore,
  vehicleTelemetrySink,
} from "../ecs/world";
import type { PartySyncHandle } from "../net/usePartySync";

/** Smooth parametric articulated explorer suit (zero BoxGeometry / zero flatShading) */
function ExplorerAvatarMesh({ suitColor }: { suitColor: string }) {
  const asset = useMemo(() => buildExplorerSuitGroup(suitColor), [suitColor]);
  useEffect(() => () => asset.dispose(), [asset]);
  return <primitive object={asset.group} />;
}

/** Parametric C1 station-rib lofted Deep-V Offshore Speedboat */
function SpeedboatHullMesh() {
  const asset = useMemo(() => buildParametricSpeedboatGroup(), []);
  useEffect(() => () => asset.dispose(), [asset]);
  return <primitive object={asset.group} />;
}

/** Cloned @khr3/core KHR-GT380 mathematical coupe mounted on <KhrVehicle> */
function MountedMathCar({
  position,
  vehicleRef,
  jointsRef,
  brakeMatRef,
  reverseMatRef,
}: {
  position: [number, number, number];
  vehicleRef: React.RefObject<EcctrlVehicleHandle | null>;
  jointsRef: React.RefObject<KhrVehicleJointsHandle | null>;
  brakeMatRef: React.MutableRefObject<THREE.MeshStandardMaterial | null>;
  reverseMatRef: React.MutableRefObject<THREE.MeshStandardMaterial | null>;
}) {
  const instance = useMemo(() => acquireMathCarInstance(), []);

  useEffect(() => {
    brakeMatRef.current = instance.brakeMat;
    reverseMatRef.current = instance.reverseMat;
    return () => {
      brakeMatRef.current = null;
      reverseMatRef.current = null;
      instance.dispose();
    };
  }, [instance, brakeMatRef, reverseMatRef]);

  return (
    <KhrVehicle
      ref={vehicleRef}
      jointsRef={jointsRef}
      bundle={instance.bundle}
      position={position}
      enableCustomGravity
      gravityDirLerpSpeed={8}
      canSleep={false}
    />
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
const _boatPosVec = new THREE.Vector3();
const _velVec = new THREE.Vector3();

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
  const cycleDriveMode = useEditorStore((s) => s.cycleDriveMode);
  const setMode = useEditorStore((s) => s.setMode);
  const setActiveChunkZ = useEditorStore((s) => s.setActiveChunkZ);
  const { rapier, world: rapierWorld } = useRapier();

  const [localSpawn, setLocalSpawn] = useState<[number, number, number]>(spawnPoint);
  const lastActivePosRef = useRef<THREE.Vector3>(new THREE.Vector3(...spawnPoint));
  const lastActiveUpRef = useRef<THREE.Vector3>(new THREE.Vector3(0, 1, 0));
  const portalCooldownRef = useRef(0);

  const peers = useQuery(PeerTag, PeerMeta, PeerPose);
  const ecctrlRef = useRef<EcctrlHandle>(null);
  const vehicleRef = useRef<EcctrlVehicleHandle>(null);
  const jointsRef = useRef<KhrVehicleJointsHandle>(null);
  const brakeMatRef = useRef<THREE.MeshStandardMaterial | null>(null);
  const reverseMatRef = useRef<THREE.MeshStandardMaterial | null>(null);
  const boatBodyRef = useRef<RapierRigidBody>(null);
  const camCtrlRef = useRef<EcctrlCameraControlsHandle>(null);
  const lastNetSendRef = useRef(0);
  const initializedCamRef = useRef(false);

  // Cached telemetry integers to avoid redundant DOM text writes
  const lastSpeedIntRef = useRef(-1);
  const lastGearStrRef = useRef("");
  const lastRpmIntRef = useRef(-1);
  const lastSlipIntRef = useRef(-1);
  const doorsOpenRef = useRef(false);
  const hoodOpenRef = useRef(false);

  const { camera, gl, invalidate } = useThree();

  // Kolmo-style centered vehicle chase + [V] cockpit camera state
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
    const p = planetSpecs[0];
    return {
      kind: "spherical" as const,
      center: p.center.clone(),
      radiusM: p.oceanRadiusM,
      densityKgM3: 1025,
    };
  }, [mode, planetSpecs]);

  const toggleCarDoors = useMemo(
    () => () => {
      const j = jointsRef.current;
      if (!j) return;
      const nextOpen = !doorsOpenRef.current;
      doorsOpenRef.current = nextOpen;
      j.setJointTarget("door_fl", nextOpen ? -1.04 : 0);
      j.setJointTarget("door_fr", nextOpen ? 1.04 : 0);
      invalidate();
    },
    [invalidate],
  );

  const toggleCarHood = useMemo(
    () => () => {
      const j = jointsRef.current;
      if (!j) return;
      const nextOpen = !hoodOpenRef.current;
      hoodOpenRef.current = nextOpen;
      j.setJointTarget("hood", nextOpen ? -0.82 : 0);
      invalidate();
    },
    [invalidate],
  );

  // Register imperative door & hood joint toggles for HUD buttons
  useEffect(() => {
    vehicleTelemetrySink.toggleDoors = toggleCarDoors;
    vehicleTelemetrySink.toggleHood = toggleCarHood;
    return () => {
      vehicleTelemetrySink.toggleDoors = null;
      vehicleTelemetrySink.toggleHood = null;
    };
  }, [toggleCarDoors, toggleCarHood]);

  useEffect(() => {
    doorsOpenRef.current = false;
    hoodOpenRef.current = false;
  }, [driveMode, mode, tool]);

  useEffect(() => {
    setLocalSpawn(spawnPoint);
    lastActivePosRef.current.set(spawnPoint[0], spawnPoint[1], spawnPoint[2]);
    lastActiveUpRef.current.set(0, 1, 0);
    _smoothedUp.set(0, 1, 0);
    initializedCamRef.current = false;
  }, [spawnPoint]);

  // Compute exact boat berth + wave-compensated waterline so <RigidBody> mounts at 0 km/h hydrostatic equilibrium
  const effectiveBoatPose = useMemo<{ pos: [number, number, number]; rotY: number }>(() => {
    if (driveMode !== "boat" || !boatSpawn) {
      return { pos: localSpawn, rotY: 0 };
    }
    const p = lastActivePosRef.current;
    if (mode === "island") {
      const dLake = Math.hypot(p.x + 880, p.z - 360);
      const dOasis = Math.hypot(p.x - 920, p.z - 540);
      if (dLake < 520) {
        const wy = evaluateWaveDisplacement(-880, 360, 0);
        return { pos: [-880, LAKE_WATER_LEVEL + wy + 0.22, 360], rotY: 0 };
      }
      if (dOasis < 240) {
        const wy = evaluateWaveDisplacement(920, 540, 0);
        return { pos: [920, OASIS_WATER_LEVEL + wy + 0.22, 540], rotY: 0 };
      }
      if (p.y > WATER_LEVEL + 2.2) {
        const [bx, , bz] = boatSpawn.pos;
        const wy = evaluateWaveDisplacement(bx, bz, 0);
        return { pos: [bx, WATER_LEVEL + wy + 0.22, bz], rotY: boatSpawn.rotY };
      }
    } else if (mode === "planet") {
      return boatSpawn;
    }
    return { pos: localSpawn, rotY: 0 };
  }, [driveMode, boatSpawn, mode, localSpawn]);

  useEffect(() => {
    if (driveMode === "boat") {
      lastActivePosRef.current.set(...effectiveBoatPose.pos);
      initializedCamRef.current = false;
    } else if (mode === "island") {
      const p = lastActivePosRef.current;
      if (p.y < WATER_LEVEL + 1.2) {
        setLocalSpawn(spawnPoint);
      }
    }
  }, [driveMode, effectiveBoatPose, mode, spawnPoint]);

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
            const p = lastActivePosRef.current;
            const u = lastActiveUpRef.current;
            setLocalSpawn([p.x + u.x * 1.2, p.y + u.y * 1.2, p.z + u.z * 1.2]);
            initializedCamRef.current = false;
            cockpitModeRef.current = false;
            orbitYawRef.current = 0;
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
              activeRb.setLinvel({ x: 0, y: 0, z: 0 }, true);
              activeRb.setAngvel({ x: 0, y: 0, z: 0 }, true);
              jointsRef.current?.syncBodiesToParent();
              orbitYawRef.current = 0;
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
      draggingLookRef.current = false;
    };

    window.addEventListener("keydown", onDown);
    window.addEventListener("keyup", onUp);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onDown);
      window.removeEventListener("keyup", onUp);
      window.removeEventListener("blur", onBlur);
    };
  }, [cycleDriveMode, toggleCarDoors, toggleCarHood, invalidate]);

  // Pointer-drag free-look & wheel zoom for Car / Boat chase camera (clamped to safe positive pitch)
  useEffect(() => {
    if (tool !== "play" || driveMode === "foot") {
      draggingLookRef.current = false;
      return;
    }

    const dom = gl.domElement;
    const onPointerDown = (e: PointerEvent) => {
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
        0.68,
      );
      invalidate();
    };
    const onPointerUp = () => {
      draggingLookRef.current = false;
    };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      chaseZoomRef.current = THREE.MathUtils.clamp(
        chaseZoomRef.current + Math.sign(e.deltaY) * 0.1,
        0.62,
        2.2,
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
  }, [tool, driveMode, gl, invalidate]);

  useEffect(() => {
    if (tool === "play") {
      initializedCamRef.current = false;
      cockpitModeRef.current = false;
      orbitYawRef.current = 0;
      orbitPitchRef.current = driveMode === "boat" ? 0.27 : 0.24;
      chaseZoomRef.current = 1.0;
    }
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
      if (!veh || !veh.body || !veh.body.isValid()) return;
      veh.setMovement({
        forward: k.forward,
        backward: k.backward,
        steerLeft: k.leftward,
        steerRight: k.rightward,
        brake: k.jump,
      });
      const tr = veh.body.translation();
      _boatPosVec.set(tr.x, tr.y, tr.z);
      activePos = _boatPosVec;
      activeUp = veh.upAxis;
      activeBody = veh.body;

      // Dynamic LED Brake & Reverse Light Emissive Modulation
      const fwdVel = veh.currLinVel.dot(veh.bodyZAxis);
      const isBraking = k.jump || (k.backward && fwdVel > 1.2) || (k.forward && fwdVel < -1.2);
      const isReversing = k.backward && fwdVel <= 1.2;

      if (brakeMatRef.current) {
        brakeMatRef.current.emissiveIntensity = isBraking ? 3.8 : 1.05;
      }
      if (reverseMatRef.current) {
        reverseMatRef.current.emissiveIntensity = isReversing ? 2.6 : 0.0;
      }

      // Zero-Allocation Imperative Telemetry Update
      const speedKmh = Math.round(veh.currLinVel.length() * 3.6);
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

      if (speedKmh !== lastSpeedIntRef.current && vehicleTelemetrySink.speedEl) {
        lastSpeedIntRef.current = speedKmh;
        vehicleTelemetrySink.speedEl.textContent = `${speedKmh} km/h`;
      }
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

      const lv = rb.linvel();
      const knotsKmh = Math.round(_velVec.set(lv.x, lv.y, lv.z).length() * 3.6);
      if (knotsKmh !== lastSpeedIntRef.current && vehicleTelemetrySink.speedEl) {
        lastSpeedIntRef.current = knotsKmh;
        vehicleTelemetrySink.speedEl.textContent = `${knotsKmh} km/h`;
      }
    } else {
      const chr = ecctrlRef.current;
      if (!chr || !chr.body || !chr.body.isValid()) return;
      chr.setMovement({
        forward: k.forward,
        backward: k.backward,
        leftward: k.leftward,
        rightward: k.rightward,
        run: k.run,
        jump: k.jump,
      });
      const tr = chr.body.translation();
      _boatPosVec.set(tr.x, tr.y, tr.z);
      activePos = _boatPosVec;
      activeUp = chr.upAxis;
      activeBody = chr.body;
      const walkKmh = Math.round(chr.currLinVel.length() * 3.6);
      if (walkKmh !== lastSpeedIntRef.current && vehicleTelemetrySink.speedEl) {
        lastSpeedIntRef.current = walkKmh;
        vehicleTelemetrySink.speedEl.textContent = `${walkKmh} km/h`;
      }
    }

    if (!activePos || !activeUp || !activeBody) return;

    lastActivePosRef.current.copy(activePos);
    lastActiveUpRef.current.copy(activeUp);

    const frameDt = Math.min(dt, 0.05);
    if (mode === "planet") {
      _smoothedUp.lerp(activeUp, 1 - Math.exp(-8 * frameDt)).normalize();
    } else {
      _smoothedUp.set(0, 1, 0);
    }

    if (driveMode === "foot") {
      if (camCtrlRef.current) {
        camCtrlRef.current.setUp(_smoothedUp);
        _camTarget.copy(activePos).addScaledVector(_smoothedUp, 0.92);

        if (!initializedCamRef.current) {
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
            .addScaledVector(_smoothedUp, 2.65)
            .addScaledVector(_camTangentZ, -5.8)
            .addScaledVector(_camTangentX, 0.65);

          if (mode === "planet") {
            clampCameraOutsidePlanetoids(_camPos, planetSpecs, 1.5);
          } else {
            const minFloor = evaluateSafePlanarCameraFloor(
              mode,
              _camPos.x,
              _camPos.z,
              floorSamplerRef.current,
              1.4,
            );
            if (_camPos.y < minFloor) _camPos.y = minFloor;
          }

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
          void camCtrlRef.current.moveTo(_camTarget.x, _camTarget.y, _camTarget.z, false);
        }

        // Spring-arm fixed-geometry raycast + hard floor clamp so foot camera can never clip underground
        _rayDir.subVectors(camera.position, _camTarget);
        const rayLen = _rayDir.length();
        if (rayLen > 0.35) {
          _rayDir.multiplyScalar(1 / rayLen);
          rapierRay.origin.x = _camTarget.x;
          rapierRay.origin.y = _camTarget.y;
          rapierRay.origin.z = _camTarget.z;
          rapierRay.dir.x = _rayDir.x;
          rapierRay.dir.y = _rayDir.y;
          rapierRay.dir.z = _rayDir.z;
          const hit = rapierWorld.castRay(
            rapierRay,
            rayLen,
            true,
            rapier.QueryFilterFlags.ONLY_FIXED,
          );
          if (hit && hit.timeOfImpact < rayLen) {
            camera.position
              .copy(_camTarget)
              .addScaledVector(_rayDir, Math.max(1.2, hit.timeOfImpact - 0.35));
          }
        }
        if (mode === "planet") {
          clampCameraOutsidePlanetoids(camera.position, planetSpecs, 1.35);
        } else {
          const minFootFloor = evaluateSafePlanarCameraFloor(
            mode,
            camera.position.x,
            camera.position.z,
            floorSamplerRef.current,
            1.3,
          );
          if (camera.position.y < minFootFloor) {
            camera.position.y = minFootFloor;
          }
        }
      }
    } else {
      // @pinkaphant/kolmo KolmoVehicleMount-aligned centered damped chase + [V] cockpit camera
      const isCar = driveMode === "car";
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
        camera.position.copy(_camPos);
        camera.up.copy(_smoothedUp);
        camera.lookAt(_camTarget);
      } else {
        if (Math.abs(orbitYawRef.current) > 1e-5) {
          _camTangentZ.applyAxisAngle(_smoothedUp, orbitYawRef.current);
        }

        const baseDist = (isCar ? 6.8 : 9.6) * chaseZoomRef.current;
        const pitch = orbitPitchRef.current;

        _rayAnchor.copy(activePos).addScaledVector(_smoothedUp, isCar ? 1.18 : 1.45);
        _camPos
          .copy(activePos)
          .addScaledVector(_camTangentZ, -baseDist * Math.cos(pitch))
          .addScaledVector(_smoothedUp, (isCar ? 0.68 : 0.88) + baseDist * Math.sin(pitch));

        // 1. Rapier ONLY_FIXED spring-arm raycast (ignores vehicle chassis, doors, & hood!)
        _rayDir.subVectors(_camPos, _rayAnchor);
        const rayLen = _rayDir.length();
        if (rayLen > 0.25) {
          _rayDir.multiplyScalar(1 / rayLen);
          rapierRay.origin.x = _rayAnchor.x;
          rapierRay.origin.y = _rayAnchor.y;
          rapierRay.origin.z = _rayAnchor.z;
          rapierRay.dir.x = _rayDir.x;
          rapierRay.dir.y = _rayDir.y;
          rapierRay.dir.z = _rayDir.z;
          const hit = rapierWorld.castRay(
            rapierRay,
            rayLen,
            true,
            rapier.QueryFilterFlags.ONLY_FIXED,
          );
          if (hit && hit.timeOfImpact < rayLen) {
            _camPos
              .copy(_rayAnchor)
              .addScaledVector(_rayDir, Math.max(1.75, hit.timeOfImpact - 0.42));
          }
        }

        // 2. Analytical terrain + water + planetoid safety floor on goal
        if (mode === "planet") {
          clampCameraOutsidePlanetoids(_camPos, planetSpecs, 1.65);
        } else {
          const minGoalFloor = evaluateSafePlanarCameraFloor(
            mode,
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
          .addScaledVector(_camTangentZ, isCar ? 3.6 : 4.6)
          .addScaledVector(_smoothedUp, isCar ? 0.72 : 0.92);

        if (!initializedCamRef.current || camera.position.distanceToSquared(_camPos) > 625) {
          initializedCamRef.current = true;
          camera.position.copy(_camPos);
          _dampedLookTarget.copy(_camTarget);
        } else {
          camera.position.lerp(_camPos, 1 - Math.exp(-10.5 * frameDt));
          _dampedLookTarget.lerp(_camTarget, 1 - Math.exp(-14.0 * frameDt));
        }

        // 3. Post-damping hard floor guarantee so inter-frame ridge crossings never clip 1mm underground
        if (mode === "planet") {
          clampCameraOutsidePlanetoids(camera.position, planetSpecs, 1.45);
        } else {
          const postFloor = evaluateSafePlanarCameraFloor(
            mode,
            camera.position.x,
            camera.position.z,
            floorSamplerRef.current,
            1.3,
          );
          if (camera.position.y < postFloor) {
            camera.position.y = postFloor;
          }
        }

        camera.up.copy(_smoothedUp);
        camera.lookAt(_dampedLookTarget);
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
      jointsRef.current?.syncBodiesToParent();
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
          {driveMode === "foot" && (
            <EcctrlCameraControls
              ref={camCtrlRef}
              minDistance={2.8}
              maxDistance={24}
              minPolarAngle={0.18}
              maxPolarAngle={mode === "planet" ? Math.PI - 0.18 : Math.PI * 0.43}
              smoothTime={0.07}
            />
          )}

          {driveMode === "car" && (
            <MountedMathCar
              key={`car-${mode}-${seed}-${localSpawn[0].toFixed(1)}-${localSpawn[2].toFixed(1)}`}
              position={localSpawn}
              vehicleRef={vehicleRef}
              jointsRef={jointsRef}
              brakeMatRef={brakeMatRef}
              reverseMatRef={reverseMatRef}
            />
          )}

          {driveMode === "boat" && (
            <RigidBody
              key={`boat-${mode}-${effectiveBoatPose.pos[0]}-${effectiveBoatPose.pos[2]}`}
              ref={boatBodyRef}
              position={effectiveBoatPose.pos}
              rotation={[0, effectiveBoatPose.rotY, 0]}
              colliders={false}
              canSleep={false}
            >
              {/* Low CoM SI marine hull collider (1,120 kg displacement offshore runabout) */}
              <CuboidCollider
                args={[0.98, 0.34, 2.25]}
                position={[0, -0.08, 0]}
                mass={1120}
                friction={0.25}
              />
              <SpeedboatHullMesh />
            </RigidBody>
          )}

          {driveMode === "foot" && (
            <Ecctrl
              key={`foot-${mode}-${seed}-${localSpawn[0].toFixed(1)}-${localSpawn[2].toFixed(1)}`}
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
