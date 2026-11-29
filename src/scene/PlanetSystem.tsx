import React, { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { useFrame } from "@react-three/fiber";
import { CuboidCollider, RigidBody, type RapierRigidBody } from "@react-three/rapier";
import { KhrCollider } from "@khr3/core";
import { useCustomGravity } from "@pinkaphant/ecctrl/gravity";
import { buildPlanetoidMesh, getPlanetoidSpecs } from "../core/planetoids";
import { stepCustomGravityBuoyancy, type BuoyantProxy } from "../core/water";
import { useEditorStore } from "../ecs/world";
import { createSphericalWaterMaterial } from "../shaders/dcps2Terrain";

interface PlanetSystemProps {
  onSpawnReady: (spawn: [number, number, number]) => void;
  onPortalPose: (pose: { pos: [number, number, number]; rotY: number } | null) => void;
}

const CRATE_OFFSETS: Array<[number, number, number]> = [
  [12, 26, 8],
  [-15, 25, -9],
  [9, -24, 16],
  [-18, 12, 22],
];

export function PlanetSystem({ onSpawnReady, onPortalPose }: PlanetSystemProps) {
  const seed = useEditorStore((s) => s.seed);
  const waterMat = useMemo(() => createSphericalWaterMaterial(), []);
  const crateRefs = useRef<Array<RapierRigidBody | null>>([null, null, null, null]);

  const builtPlanets = useMemo(() => {
    const specs = getPlanetoidSpecs(seed);
    return specs.map((spec) => buildPlanetoidMesh(seed, spec));
  }, [seed]);

  useEffect(() => {
    return () => {
      waterMat.dispose();
      for (const p of builtPlanets) {
        p.geometry.dispose();
      }
    };
  }, [builtPlanets, waterMat]);

  useEffect(() => {
    onPortalPose(null);
    const primary = builtPlanets[0]?.spec;
    if (primary) {
      onSpawnReady([
        primary.center.x,
        primary.center.y + primary.radiusM + 5.2,
        primary.center.z,
      ]);
    }
  }, [builtPlanets, onSpawnReady, onPortalPose]);

  const primaryOceanSpec = useMemo(() => {
    const p = builtPlanets[0]?.spec;
    if (!p) return null;
    return {
      kind: "spherical" as const,
      center: p.center.clone(),
      radiusM: p.oceanRadiusM,
      densityKgM3: 1025,
    };
  }, [builtPlanets]);

  useFrame((state, dt) => {
    waterMat.uniforms.uTime.value = state.clock.elapsedTime;
    if (!primaryOceanSpec) return;

    const { applyGravityField, gravityField } = useCustomGravity.getState();
    const clampedDt = Math.min(dt, 1 / 30);
    const proxies: BuoyantProxy[] = [];

    for (const rb of crateRefs.current) {
      if (rb && rb.isValid()) {
        applyGravityField(rb, clampedDt);
        proxies.push({ body: rb, volumeM3: 1.9, halfHeightM: 0.55 });
      }
    }

    stepCustomGravityBuoyancy(
      proxies,
      gravityField,
      primaryOceanSpec,
      state.clock.elapsedTime,
      clampedDt,
    );
  });

  return (
    <group name="MultiPlanetSystem">
      {builtPlanets.map(({ spec, geometry, vertices, indices }) => (
        <group
          key={spec.id}
          position={[spec.center.x, spec.center.y, spec.center.z]}
        >
          <RigidBody type="fixed" colliders={false} friction={0.95}>
            <KhrCollider
              c={{
                shape: {
                  type: "trimesh",
                  vertices,
                  indices,
                  meshNodeName: spec.id,
                },
                localPosition: [0, 0, 0],
                localQuaternion: [0, 0, 0, 1],
                friction: 0.95,
              }}
            />
            <mesh geometry={geometry} castShadow receiveShadow>
              <meshStandardMaterial
                vertexColors
                roughness={0.86}
                metalness={0.06}
                flatShading
              />
            </mesh>
          </RigidBody>

          {spec.hasOcean && (
            <mesh material={waterMat} renderOrder={2} raycast={() => null}>
              <icosahedronGeometry args={[spec.oceanRadiusM, 4]} />
            </mesh>
          )}
        </group>
      ))}

      {/* Orbital Jump Pads / Navigation Beacons on Alpha Terra north pole */}
      <group position={[0, (builtPlanets[0]?.spec.radiusM ?? 30) + 1.8, 4]}>
        <mesh castShadow>
          <cylinderGeometry args={[0.35, 0.55, 2.8, 6]} />
          <meshStandardMaterial color="#f59e0b" roughness={0.45} metalness={0.5} flatShading />
        </mesh>
      </group>

      {/* Dynamic Buoyant Orbital Cargo Crates floating in spherical ocean */}
      {CRATE_OFFSETS.map((pos, idx) => (
        <RigidBody
          key={`${seed}-crate-${idx}`}
          ref={(rb) => {
            crateRefs.current[idx] = rb;
          }}
          position={pos}
          colliders={false}
          canSleep={false}
          density={0.55}
        >
          <CuboidCollider args={[0.55, 0.55, 0.55]} density={0.55} friction={0.7} />
          <mesh castShadow receiveShadow>
            <boxGeometry args={[1.1, 1.1, 1.1]} />
            <meshStandardMaterial color="#d97706" roughness={0.58} metalness={0.28} flatShading />
          </mesh>
          <mesh>
            <boxGeometry args={[1.14, 0.22, 1.14]} />
            <meshStandardMaterial color="#1e293b" roughness={0.42} metalness={0.65} flatShading />
          </mesh>
        </RigidBody>
      ))}
    </group>
  );
}
