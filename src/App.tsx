import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { OrbitControls } from "@react-three/drei";
import type { OrbitControls as OrbitControlsImpl } from "three-stdlib";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { PhysicsWorld } from "@khr3/core/react";
import { useCustomGravity } from "@pinkaphant/ecctrl/gravity";
import { WorldProvider } from "koota/react";
import { seedFrom } from "@khr3/roads";
import { clampOrbitCameraAndTarget } from "./core/cameraGuard";
import { detectSoftwareGl } from "./core/glCapabilities";
import {
  CHUNK_SIZE,
  evaluateWildLand,
  ISLAND_CAMERA_PRESETS,
  sanitizeSeed,
  type IslandFocusId,
} from "./core/kolmogorov";
import {
  evaluateMultiPlanetGravity,
  getPlanetoidSpecs,
  type PlanetoidSpec,
} from "./core/planetoids";
import { inspectWorldGlbBytes } from "./core/siloLoader";
import { ecsWorld, useEditorStore } from "./ecs/world";
import { usePartySync } from "./net/usePartySync";
import { PlanetSystem } from "./scene/PlanetSystem";
import { PlayerRig } from "./scene/PlayerRig";
import { TerrainSystem } from "./scene/TerrainSystem";
import { SUN_DIRECTION } from "./shaders/dcps2Terrain";
import { ControlDock } from "./ui/ControlDock";

const IS_SOFTWARE_GL = detectSoftwareGl();

/** Yields post-draw WebGLSync compositor breathing room on software-WebGL while keeping play mode live */
function SoftwareFramePacer() {
  const tool = useEditorStore((s) => s.tool);
  const liveDebrisActive = useEditorStore((s) => s.liveDebrisActive);
  const gl = useThree((s) => s.gl);
  const invalidate = useThree((s) => s.invalidate);
  const advance = useThree((s) => s.advance);
  const shouldPace = tool === "play" || liveDebrisActive;

  useEffect(() => {
    if (!shouldPace) {
      invalidate();
      return;
    }

    let cancelled = false;
    let timerId = 0;
    let activeSync: WebGLSync | null = null;
    const glCtx = gl.getContext() as WebGL2RenderingContext;

    const tick = () => {
      if (cancelled) return;
      advance(performance.now());
      activeSync = glCtx.fenceSync ? glCtx.fenceSync(glCtx.SYNC_GPU_COMMANDS_COMPLETE, 0) : null;
      glCtx.flush?.();

      const poll = () => {
        if (cancelled) return;
        const status =
          activeSync && glCtx.getSyncParameter
            ? glCtx.getSyncParameter(activeSync, glCtx.SYNC_STATUS)
            : glCtx.SIGNALED;
        if (status === glCtx.UNSIGNALED) {
          timerId = window.setTimeout(poll, 8);
        } else {
          if (activeSync) {
            glCtx.deleteSync(activeSync);
            activeSync = null;
          }
          timerId = window.setTimeout(tick, 85);
        }
      };
      timerId = window.setTimeout(poll, 8);
    };

    timerId = window.setTimeout(tick, 16);

    return () => {
      cancelled = true;
      window.clearTimeout(timerId);
      if (activeSync && glCtx.deleteSync) {
        glCtx.deleteSync(activeSync);
        activeSync = null;
      }
    };
  }, [shouldPace, gl, invalidate, advance]);

  return null;
}

/** Procedural Rayleigh/Mie Sky Dome sized to 135 km for uncaged NOFOG planetary-scale inspection */
function AtmosphericSkyDome() {
  const mode = useEditorStore((s) => s.mode);
  const meshRef = useRef<THREE.Mesh>(null);

  const skyMat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        side: THREE.BackSide,
        depthWrite: false,
        uniforms: {
          uSunDir: { value: SUN_DIRECTION.clone() },
          uHorizonColor: { value: new THREE.Color("#b9d3ea") },
          uZenithColor: { value: new THREE.Color("#2b629e") },
        },
        vertexShader: /* glsl */ `
          varying vec3 vDir;
          void main() {
            vDir = normalize(position);
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: /* glsl */ `
          uniform vec3 uSunDir;
          uniform vec3 uHorizonColor;
          uniform vec3 uZenithColor;
          varying vec3 vDir;

          void main() {
            vec3 d = normalize(vDir);
            float h = clamp(d.y, 0.0, 1.0);
            float skyT = smoothstep(0.0, 0.88, h) * 0.65 + pow(h, 0.85) * 0.35;
            vec3 sky = mix(uHorizonColor, uZenithColor, skyT);

            float sunAmt = max(dot(d, uSunDir), 0.0);
            vec3 mieGlow = vec3(1.0, 0.92, 0.76) * (pow(sunAmt, 12.0) * 0.24 + pow(sunAmt, 240.0) * 0.85);
            sky += mieGlow * smoothstep(0.0, 0.18, d.y);

            gl_FragColor = vec4(sky, 1.0);
          }
        `,
      }),
    [],
  );

  useEffect(() => {
    if (mode === "highway") {
      skyMat.uniforms.uHorizonColor.value.set("#d4e6f7");
      skyMat.uniforms.uZenithColor.value.set("#1550a6");
    } else {
      skyMat.uniforms.uHorizonColor.value.set("#c2def6");
      skyMat.uniforms.uZenithColor.value.set("#1954a6");
    }
  }, [mode, skyMat]);

  useEffect(() => {
    return () => skyMat.dispose();
  }, [skyMat]);

  useFrame((state) => {
    if (meshRef.current) {
      meshRef.current.position.copy(state.camera.position);
    }
  });

  if (mode === "planet") return null;

  return (
    <mesh
      ref={meshRef}
      material={skyMat}
      renderOrder={-10}
      frustumCulled={false}
      raycast={() => null}
    >
      <sphereGeometry args={[600000, 32, 24]} />
    </mesh>
  );
}

/** Procedural PMREM studio environment reflection + strict NOFOG atmosphere */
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
        ? "#03060e"
        : mode === "highway"
          ? "#d4e6f7"
          : "#c2def6";
    scene.background = new THREE.Color(bgHex);
    // NOFOG invariant: zero atmospheric curtain across all topologies
    scene.fog = null;
  }, [mode, scene]);

  return null;
}

/** Uncaged anti-subterranean collision guard + live Forever Road editor-pan chunk streaming */
function EditorCameraGuard({
  orbitRef,
  floorSamplerRef,
}: {
  orbitRef: React.RefObject<OrbitControlsImpl | null>;
  floorSamplerRef: React.RefObject<(x: number, z: number) => number>;
}) {
  const seed = useEditorStore((s) => s.seed);
  const mode = useEditorStore((s) => s.mode);
  const tool = useEditorStore((s) => s.tool);
  const activeChunkX = useEditorStore((s) => s.activeChunkX);
  const activeChunkZ = useEditorStore((s) => s.activeChunkZ);
  const { camera, invalidate } = useThree();

  const planetSpecs = useMemo(
    () => (mode === "planet" ? getPlanetoidSpecs(seed) : []),
    [mode, seed],
  );
  const planetSpecsRef = useRef<PlanetoidSpec[]>(planetSpecs);
  planetSpecsRef.current = planetSpecs;

  useEffect(() => {
    if (tool !== "play" && mode !== "planet") {
      camera.up.set(0, 1, 0);
    }
  }, [tool, mode, camera]);

  useEffect(() => {
    const ctrl = orbitRef.current;
    if (!ctrl || tool === "play") return;

    let guarding = false;
    const onChange = () => {
      if (guarding) return;
      guarding = true;
      const st = useEditorStore.getState();

      if (st.mode === "highway" && st.tool !== "play") {
        const targetCx = Math.round(ctrl.target.x / CHUNK_SIZE);
        const targetCz = Math.floor(ctrl.target.z / CHUNK_SIZE);
        if (targetCx !== st.activeChunkX || targetCz !== st.activeChunkZ) {
          st.setActiveChunkXZ(targetCx, targetCz);
        }
      }

      const clamped = clampOrbitCameraAndTarget(
        st.mode,
        st.activeChunkZ,
        camera.position,
        ctrl.target,
        floorSamplerRef.current,
        planetSpecs,
      );
      if (clamped) {
        camera.lookAt(ctrl.target);
      }
      if (IS_SOFTWARE_GL) {
        invalidate();
      }
      guarding = false;
    };

    ctrl.addEventListener("change", onChange);
    onChange();
    return () => {
      ctrl.removeEventListener("change", onChange);
    };
  }, [orbitRef, floorSamplerRef, mode, tool, activeChunkX, activeChunkZ, planetSpecs, camera, invalidate]);

  useFrame((state) => {
    const ctrl = orbitRef.current;
    const st = useEditorStore.getState();
    if (!ctrl || st.tool === "play") return;

    if (st.mode === "highway") {
      const targetCx = Math.round(ctrl.target.x / CHUNK_SIZE);
      const targetCz = Math.floor(ctrl.target.z / CHUNK_SIZE);
      if (targetCx !== st.activeChunkX || targetCz !== st.activeChunkZ) {
        st.setActiveChunkXZ(targetCx, targetCz);
      }
    }

    if (
      clampOrbitCameraAndTarget(
        st.mode,
        st.activeChunkZ,
        state.camera.position,
        ctrl.target,
        floorSamplerRef.current,
        planetSpecsRef.current,
      )
    ) {
      state.camera.lookAt(ctrl.target);
      if (IS_SOFTWARE_GL) state.invalidate();
    }
  });

  return null;
}

/** Smoothly frames camera across topologies and 4,500m Island Biome Landmarks */
function TopologyCameraFramer({
  orbitRef,
}: {
  orbitRef: React.RefObject<OrbitControlsImpl | null>;
}) {
  const mode = useEditorStore((s) => s.mode);
  const tool = useEditorStore((s) => s.tool);
  const islandFocus = useEditorStore((s) => s.islandFocus);
  const focusNonce = useEditorStore((s) => s.focusNonce);
  const { camera, invalidate } = useThree();

  const prevModeRef = useRef<string>("");
  const prevNonceRef = useRef<number>(-1);
  const animActiveRef = useRef(false);
  const goalPosRef = useRef(new THREE.Vector3(2380, 1420, 2860));
  const goalTargetRef = useRef(new THREE.Vector3(-60, 125, -80));

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const qFocus = params.get("focus") as IslandFocusId | null;
    if (qFocus && qFocus in ISLAND_CAMERA_PRESETS) {
      useEditorStore.getState().setIslandFocus(qFocus);
    }
  }, []);

  useEffect(() => {
    const ctrl = orbitRef.current;
    if (!ctrl) return;
    const onStart = () => {
      animActiveRef.current = false;
    };
    ctrl.addEventListener("start", onStart);
    return () => {
      ctrl.removeEventListener("start", onStart);
    };
  }, [orbitRef]);

  useEffect(() => {
    if (tool === "play") {
      animActiveRef.current = false;
      return;
    }

    const modeChanged = prevModeRef.current !== mode;
    const focusChanged = prevNonceRef.current !== focusNonce;
    if (!modeChanged && !focusChanged) return;

    const isFirstMount = prevModeRef.current === "";
    prevModeRef.current = mode;
    prevNonceRef.current = focusNonce;

    if (mode === "island") {
      const preset = ISLAND_CAMERA_PRESETS[islandFocus] ?? ISLAND_CAMERA_PRESETS.overview;
      goalPosRef.current.set(...preset.pos);
      goalTargetRef.current.set(...preset.target);

      if (isFirstMount || modeChanged || IS_SOFTWARE_GL) {
        camera.position.copy(goalPosRef.current);
        orbitRef.current?.target.copy(goalTargetRef.current);
        orbitRef.current?.update();
        animActiveRef.current = false;
        invalidate();
      } else {
        animActiveRef.current = true;
        invalidate();
      }
      return;
    }

    animActiveRef.current = false;
    if (mode === "highway") {
      camera.position.set(104, 48, 76);
      orbitRef.current?.target.set(34, 13, 218);
    } else if (mode === "racetrack") {
      camera.position.set(255, 148, 275);
      orbitRef.current?.target.set(0, 10, 0);
    } else if (mode === "c12") {
      camera.position.set(-24, 82, 22);
      orbitRef.current?.target.set(-156, 16, -128);
    } else if (mode === "planet") {
      camera.position.set(-105, 72, 345);
      orbitRef.current?.target.set(0, 4, 16);
    }
    orbitRef.current?.update();
    invalidate();
  }, [mode, tool, islandFocus, focusNonce, camera, orbitRef, invalidate]);

  useFrame((state, dt) => {
    const ctrl = orbitRef.current;
    if (!animActiveRef.current || !ctrl || useEditorStore.getState().tool === "play") return;
    const clampedDt = Math.min(dt, 0.05);
    const alpha = 1 - Math.exp(-6.5 * clampedDt);
    state.camera.position.lerp(goalPosRef.current, alpha);
    ctrl.target.lerp(goalTargetRef.current, alpha);
    ctrl.update();
    state.invalidate();

    if (
      state.camera.position.distanceToSquared(goalPosRef.current) < 4.0 &&
      ctrl.target.distanceToSquared(goalTargetRef.current) < 1.0
    ) {
      state.camera.position.copy(goalPosRef.current);
      ctrl.target.copy(goalTargetRef.current);
      ctrl.update();
      animActiveRef.current = false;
    }
  });

  return null;
}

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
  const seed = useEditorStore((s) => s.seed);
  const mode = useEditorStore((s) => s.mode);
  const tool = useEditorStore((s) => s.tool);
  const liveDebrisActive = useEditorStore((s) => s.liveDebrisActive);
  const activeSilo = useEditorStore((s) => s.activeSilo);
  const pilotedCraftId = useEditorStore((s) => s.pilotedCraftId);
  const reticleAimEnabled = useEditorStore((s) => s.reticleAimEnabled);
  const setStagedGlb = useEditorStore((s) => s.setStagedGlb);
  const setLastImportNote = useEditorStore((s) => s.setLastImportNote);
  const orbitRef = useRef<OrbitControlsImpl>(null);
  const [dragActive, setDragActive] = useState(false);

  useEffect(() => {
    document.body.dataset.state = tool === "play" ? "playing" : "editing";
    document.body.dataset.silo = activeSilo;
    document.body.dataset.craft = pilotedCraftId;
  }, [tool, activeSilo, pilotedCraftId]);

  const fallbackSampler = useMemo(() => {
    const seedInt = seedFrom(sanitizeSeed(seed) || "K7M9P2QR");
    return (x: number, z: number) => evaluateWildLand(seedInt, mode, x, z);
  }, [seed, mode]);

  const floorSamplerRef = useRef<(x: number, z: number) => number>(fallbackSampler);
  useEffect(() => {
    floorSamplerRef.current = fallbackSampler;
  }, [fallbackSampler]);

  const [spawnPoint, setSpawnPoint] = useState<[number, number, number]>([680, 42, 420]);
  const [boatSpawn, setBoatSpawn] = useState<{
    pos: [number, number, number];
    rotY: number;
  } | null>({ pos: [320, 0.55, 2240], rotY: 0.25 });
  const [portalPose, setPortalPose] = useState<{
    pos: [number, number, number];
    rotY: number;
  } | null>(null);
  const [orbitEnabled, setOrbitEnabled] = useState(true);

  const handleSpawnReady = useCallback((sp: [number, number, number]) => {
    setSpawnPoint(sp);
  }, []);

  const handleBoatSpawnReady = useCallback(
    (pose: { pos: [number, number, number]; rotY: number } | null) => {
      setBoatSpawn(pose);
    },
    [],
  );

  const handlePortalPose = useCallback(
    (pose: { pos: [number, number, number]; rotY: number } | null) => {
      setPortalPose(pose);
    },
    [],
  );

  const handleFloorSamplerReady = useCallback((fn: (x: number, z: number) => number) => {
    floorSamplerRef.current = fn;
  }, []);

  const handleDropGlb = useCallback(
    (e: React.DragEvent<HTMLDivElement>) => {
      e.preventDefault();
      setDragActive(false);
      const file = Array.from(e.dataTransfer.files).find((f) =>
        /\.(glb|gltf)$/i.test(f.name),
      );
      if (!file) return;
      void file
        .arrayBuffer()
        .then((buf) => inspectWorldGlbBytes(buf, file.name))
        .then((staged) => {
          setStagedGlb(staged);
          setLastImportNote(`Staged ${staged.cleanStem} for SI Gate review`);
        })
        .catch(() => {
          setLastImportNote("GLB inspection failed");
        });
    },
    [setStagedGlb, setLastImportNote],
  );

  return (
    <WorldProvider world={ecsWorld}>
      <div
        className="relative w-full h-full overflow-hidden bg-[#0b1320]"
        onDragOver={(e) => {
          e.preventDefault();
          if (!dragActive) setDragActive(true);
        }}
        onDragLeave={(e) => {
          if (e.currentTarget === e.target) setDragActive(false);
        }}
        onDrop={handleDropGlb}
      >
        <Canvas
          frameloop={
            IS_SOFTWARE_GL
              ? tool === "play" || liveDebrisActive
                ? "never"
                : "demand"
              : "always"
          }
          shadows={!IS_SOFTWARE_GL}
          dpr={IS_SOFTWARE_GL ? 1 : [1, 2]}
          gl={{
            antialias: !IS_SOFTWARE_GL,
            powerPreference: "high-performance",
            toneMapping: THREE.ACESFilmicToneMapping,
            toneMappingExposure: 1.05,
          }}
          camera={{ position: [2380, 1380, 2860], fov: 45, near: 1.2, far: 680000 }}
        >
          {IS_SOFTWARE_GL && <SoftwareFramePacer />}
          <SceneAtmosphere />
          <AtmosphericSkyDome />
          <CustomGravityBridge />
          <TopologyCameraFramer orbitRef={orbitRef} />
          <EditorCameraGuard orbitRef={orbitRef} floorSamplerRef={floorSamplerRef} />

          {/* Crisp 6th-Gen Arcade Golden Key Sun + Cerulean Sky Hemisphere Fill */}
          <hemisphereLight args={["#cce4fc", "#594836", 0.80]} />
          <directionalLight
            position={[
              SUN_DIRECTION.x * 2600,
              SUN_DIRECTION.y * 2600,
              SUN_DIRECTION.z * 2600,
            ]}
            intensity={1.62}
            color="#fff2d6"
            castShadow={!IS_SOFTWARE_GL}
            shadow-mapSize={[2048, 2048]}
            shadow-camera-left={-1800}
            shadow-camera-right={1800}
            shadow-camera-top={1800}
            shadow-camera-bottom={-1800}
            shadow-camera-near={200}
            shadow-camera-far={6200}
            shadow-bias={-0.0005}
            shadow-normalBias={0.05}
          />

          {tool !== "play" && (
            <OrbitControls
              ref={orbitRef}
              makeDefault
              enabled={orbitEnabled}
              enableDamping={!IS_SOFTWARE_GL}
              dampingFactor={0.08}
              screenSpacePanning={false}
              zoomSpeed={1.05}
              rotateSpeed={0.78}
              panSpeed={0.95}
              maxDistance={90000}
              minDistance={2}
              maxPolarAngle={mode === "planet" ? Math.PI : Math.PI * 0.492}
            />
          )}

          <WorldProvider world={ecsWorld}>
            <PhysicsWorld gravity={mode === "planet" ? [0, 0, 0] : [0, -9.81, 0]}>
              {mode === "planet" ? (
                <PlanetSystem
                  onSpawnReady={handleSpawnReady}
                  onBoatSpawnReady={handleBoatSpawnReady}
                  onPortalPose={handlePortalPose}
                />
              ) : (
                <TerrainSystem
                  onSpawnReady={handleSpawnReady}
                  onBoatSpawnReady={handleBoatSpawnReady}
                  onPortalPose={handlePortalPose}
                  onFloorSamplerReady={handleFloorSamplerReady}
                  setOrbitEnabled={setOrbitEnabled}
                />
              )}

              <PlayerRig
                spawnPoint={spawnPoint}
                boatSpawn={boatSpawn}
                portalPose={portalPose}
                floorSamplerRef={floorSamplerRef}
                netRef={netRef}
              />
            </PhysicsWorld>
          </WorldProvider>
        </Canvas>

        {/* World-Builder Center Aiming Reticle for Touch/Mobile & Precision Reticle Placement */}
        {tool !== "play" && mode !== "planet" && reticleAimEnabled && (
          <div
            aria-hidden="true"
            data-testid="world-builder-reticle"
            className="fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 z-10 pointer-events-none"
          >
            <svg width="28" height="28" viewBox="0 0 28 28" fill="none">
              <circle
                cx="14"
                cy="14"
                r="7.5"
                stroke={tool === "crater" ? "#f97316" : "#38bdf8"}
                strokeWidth="1.5"
                strokeOpacity="0.9"
              />
              <line x1="14" y1="2" x2="14" y2="7" stroke="#f8fafc" strokeWidth="1.5" />
              <line x1="14" y1="21" x2="14" y2="26" stroke="#f8fafc" strokeWidth="1.5" />
              <line x1="2" y1="14" x2="7" y2="14" stroke="#f8fafc" strokeWidth="1.5" />
              <line x1="21" y1="14" x2="26" y2="14" stroke="#f8fafc" strokeWidth="1.5" />
              <circle
                cx="14"
                cy="14"
                r="1.75"
                fill={tool === "crater" ? "#f97316" : "#f59e0b"}
              />
            </svg>
          </div>
        )}

        {dragActive && (
          <div className="fixed inset-0 z-30 pointer-events-none flex items-center justify-center bg-[#0b0e12]/85 border-2 border-sky-400">
            <div className="px-5 py-3 bg-[#11161d] border border-[#28313d] text-sm font-mono text-sky-300">
              Drop Khronos .GLB to inspect SI dimensions &amp; mount into @khr3/world
            </div>
          </div>
        )}

        <ControlDock />
      </div>
    </WorldProvider>
  );
}
