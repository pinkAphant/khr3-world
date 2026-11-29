import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { Canvas, useThree } from "@react-three/fiber";
import { OrbitControls } from "@react-three/drei";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { PhysicsWorld } from "@khr3/core";
import { useCustomGravity } from "@pinkaphant/ecctrl/gravity";
import { WorldProvider } from "koota/react";
import { detectSoftwareGl } from "./core/glCapabilities";
import { evaluateMultiPlanetGravity, getPlanetoidSpecs, type PlanetoidSpec } from "./core/planetoids";
import { ecsWorld, useEditorStore } from "./ecs/world";
import { usePartySync } from "./net/usePartySync";
import { PlanetSystem } from "./scene/PlanetSystem";
import { PlayerRig } from "./scene/PlayerRig";
import { TerrainSystem } from "./scene/TerrainSystem";
import { ControlDock } from "./ui/ControlDock";

const IS_SOFTWARE_GL = detectSoftwareGl();

/** Procedural PMREM studio environment reflection + background/fog horizon sync */
function SceneAtmosphere() {
  const mode = useEditorStore((s) => s.mode);
  const { gl, scene } = useThree();

  useEffect(() => {
    const pmrem = new THREE.PMREMGenerator(gl);
    const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = envTex;
    pmrem.dispose();
    return () => {
      envTex.dispose();
    };
  }, [gl, scene]);

  useEffect(() => {
    const bgHex =
      mode === "planet"
        ? "#070b14"
        : mode === "highway"
          ? "#c99a74"
          : "#88a8bd";
    scene.background = new THREE.Color(bgHex);
    scene.fog =
      mode === "planet"
        ? new THREE.Fog("#070b14", 140, 420)
        : new THREE.Fog(bgHex, 105, 310);
  }, [mode, scene]);

  return null;
}

/**
 * Installs a single stable closure into `@pinkaphant/ecctrl/gravity`'s `useCustomGravity`
 * store while `<PhysicsWorld gravity={[0, 0, 0]}>` prevents double-application.
 */
function CustomGravityBridge() {
  const seed = useEditorStore((s) => s.seed);
  const mode = useEditorStore((s) => s.mode);
  const setGravityField = useCustomGravity((s) => s.setGravityField);

  const modeRef = useRef(mode);
  const specsRef = useRef<PlanetoidSpec[]>([]);
  const gravOut = useMemo(() => new THREE.Vector3(0, -9.81, 0), []);

  useEffect(() => {
    modeRef.current = mode;
    specsRef.current = mode === "planet" ? getPlanetoidSpecs(seed) : [];
  }, [mode, seed]);

  useEffect(() => {
    setGravityField((pos: THREE.Vector3) => {
      if (modeRef.current === "planet") {
        return evaluateMultiPlanetGravity(pos, specsRef.current, gravOut);
      }
      return gravOut.set(0, -9.81, 0);
    });
  }, [setGravityField, gravOut]);

  return null;
}

export function App() {
  const netRef = usePartySync();
  const mode = useEditorStore((s) => s.mode);
  const tool = useEditorStore((s) => s.tool);

  const [spawnPoint, setSpawnPoint] = useState<[number, number, number]>([0, 6, 0]);
  const [portalPose, setPortalPose] = useState<{
    pos: [number, number, number];
    rotY: number;
  } | null>(null);
  const [orbitEnabled, setOrbitEnabled] = useState(true);

  const handleSpawnReady = useCallback((sp: [number, number, number]) => {
    setSpawnPoint(sp);
  }, []);

  const handlePortalPose = useCallback(
    (pose: { pos: [number, number, number]; rotY: number } | null) => {
      setPortalPose(pose);
    },
    [],
  );

  return (
    <WorldProvider world={ecsWorld}>
      <div className="relative w-full h-full overflow-hidden bg-[#070b14]">
        <Canvas
          shadows={!IS_SOFTWARE_GL}
          dpr={IS_SOFTWARE_GL ? 1 : [1, 2]}
          gl={{
            antialias: !IS_SOFTWARE_GL,
            powerPreference: "high-performance",
            toneMapping: THREE.ACESFilmicToneMapping,
            toneMappingExposure: 1.08,
          }}
          camera={{ position: [86, 68, 98], fov: 48, near: 0.25, far: 900 }}
        >
          <SceneAtmosphere />
          <CustomGravityBridge />

          {/* Warm Directional Key + Cool Hemisphere Sky/Ground Fill */}
          <hemisphereLight args={["#b8d8f0", "#3a352c", 0.72]} />
          <directionalLight
            position={[92, 128, 64]}
            intensity={1.55}
            color="#fff3dc"
            castShadow={!IS_SOFTWARE_GL}
            shadow-mapSize={[2048, 2048]}
            shadow-camera-left={-145}
            shadow-camera-right={145}
            shadow-camera-top={145}
            shadow-camera-bottom={-145}
            shadow-camera-near={10}
            shadow-camera-far={340}
            shadow-bias={-0.0005}
            shadow-normalBias={0.02}
          />

          {tool !== "play" && (
            <OrbitControls
              makeDefault
              enabled={orbitEnabled}
              enableDamping={!IS_SOFTWARE_GL}
              dampingFactor={0.08}
              maxDistance={320}
              minDistance={8}
              maxPolarAngle={mode === "planet" ? Math.PI : Math.PI * 0.485}
            />
          )}

          <PhysicsWorld gravity={[0, 0, 0]}>
            {mode === "planet" ? (
              <PlanetSystem
                onSpawnReady={handleSpawnReady}
                onPortalPose={handlePortalPose}
              />
            ) : (
              <TerrainSystem
                onSpawnReady={handleSpawnReady}
                onPortalPose={handlePortalPose}
                setOrbitEnabled={setOrbitEnabled}
              />
            )}

            <PlayerRig
              spawnPoint={spawnPoint}
              portalPose={portalPose}
              netRef={netRef}
            />
          </PhysicsWorld>
        </Canvas>

        <ControlDock />
      </div>
    </WorldProvider>
  );
}
