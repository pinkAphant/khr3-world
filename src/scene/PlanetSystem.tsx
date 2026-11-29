import React, { useEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import { RigidBody } from "@react-three/rapier";
import { KhrCollider } from "@khr3/core";
import { buildPlanetoidMesh, getPlanetoidSpecs } from "../core/planetoids";
import { useEditorStore } from "../ecs/world";
import { createSphericalWaterMaterial } from "../shaders/dcps2Terrain";

interface PlanetSystemProps {
  onSpawnReady: (spawn: [number, number, number]) => void;
  onBoatSpawnReady: (pose: { pos: [number, number, number]; rotY: number } | null) => void;
  onPortalPose: (pose: { pos: [number, number, number]; rotY: number } | null) => void;
}

export function PlanetSystem({
  onSpawnReady,
  onBoatSpawnReady,
  onPortalPose,
}: PlanetSystemProps) {
  const seed = useEditorStore((s) => s.seed);
  const waterMat = useMemo(() => createSphericalWaterMaterial(), []);

  const builtPlanets = useMemo(() => {
    const specs = getPlanetoidSpecs(seed);
    return specs.map((spec) => buildPlanetoidMesh(seed, spec));
  }, [seed]);

  useEffect(() => {
    return () => {
      waterMat.dispose();
      for (const p of builtPlanets) p.geometry.dispose();
    };
  }, [builtPlanets, waterMat]);

  useEffect(() => {
    onPortalPose(null);
    const primary = builtPlanets[0]?.spec;
    if (primary) {
      onSpawnReady([
        primary.center.x,
        primary.center.y + primary.radiusM + 8.5,
        primary.center.z,
      ]);
      onBoatSpawnReady({
        pos: [primary.center.x + 16, primary.center.y + primary.oceanRadiusM + 1.5, primary.center.z],
        rotY: 0,
      });
    }
  }, [builtPlanets, onSpawnReady, onBoatSpawnReady, onPortalPose]);

  useFrame((state) => {
    waterMat.uniforms.uTime.value = state.clock.elapsedTime;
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
                roughness={0.84}
                metalness={0.06}
              />
            </mesh>
          </RigidBody>

          {spec.hasOcean && (
            <mesh material={waterMat} renderOrder={2} raycast={() => null}>
              <icosahedronGeometry args={[spec.oceanRadiusM, 6]} />
            </mesh>
          )}
        </group>
      ))}
    </group>
  );
}
