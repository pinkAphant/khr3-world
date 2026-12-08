import React, { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { CuboidCollider, CylinderCollider, RigidBody } from "@react-three/rapier";
import { cloneKhrBundle, type KhrAssetBundle } from "@khr3/core";
import { KhrAssembly, type KhrAssemblyHandle } from "@khr3/core/react";
import { useAssemblyEntity } from "@pinkaphant/kolmo/ecs";
import {
  createBreakableSupplyCrateBundle,
  createProvingRangeTargetBundle,
  type SiloHubLayout,
  type SiloStationPose,
} from "../core/kolmoSilos";
import type { CustomSiloEntry } from "../ecs/world";

/** Grounded composite 6-part Garage Service Apron + Gantry Frame */
function GarageStationPad({ pose }: { pose: SiloStationPose }) {
  const [x, y, z] = pose.pos;
  // Car spawns at `ground + 0.14`; place slab top at `ground + 0.10` with embedded foundation skirt
  const slabY = y - 0.08;

  return (
    <RigidBody type="fixed" position={[x, slabY, z]} rotation={[0, pose.rotY, 0]} colliders={false}>
      <CuboidCollider args={[3.4, 0.08, 4.4]} position={[0, -0.04, 0]} friction={1.0} />
      {/* 1. Primary concrete dyno slab with embedded foundation skirt */}
      <mesh position={[0, -0.04, 0]} receiveShadow>
        <boxGeometry args={[6.8, 0.16, 8.8]} />
        <meshStandardMaterial color="#334155" roughness={0.84} metalness={0.08} flatShading />
      </mesh>
      {/* 2. Raised twin dark asphalt wheel runner tracks (+0.024m above slab top -> zero Z-fighting) */}
      <mesh position={[-0.86, 0.052, 0]} receiveShadow>
        <boxGeometry args={[0.72, 0.024, 7.6]} />
        <meshStandardMaterial color="#1e293b" roughness={0.62} metalness={0.14} flatShading />
      </mesh>
      <mesh position={[0.86, 0.052, 0]} receiveShadow>
        <boxGeometry args={[0.72, 0.024, 7.6]} />
        <meshStandardMaterial color="#1e293b" roughness={0.62} metalness={0.14} flatShading />
      </mesh>
      {/* 3. Amber safety curb borders */}
      <mesh position={[-3.26, 0.08, 0]} castShadow>
        <boxGeometry args={[0.22, 0.08, 8.4]} />
        <meshStandardMaterial color="#d97706" roughness={0.48} metalness={0.22} flatShading />
      </mesh>
      <mesh position={[3.26, 0.08, 0]} castShadow>
        <boxGeometry args={[0.22, 0.08, 8.4]} />
        <meshStandardMaterial color="#d97706" roughness={0.48} metalness={0.22} flatShading />
      </mesh>
      {/* 4. Low-profile flanking pit diagnostic bollards (keeps rear chase-camera horizon 100% clear) */}
      {[-3.4, 0, 3.4].map((bz, idx) => (
        <React.Fragment key={idx}>
          <mesh position={[-3.26, 0.38, bz]} castShadow>
            <boxGeometry args={[0.18, 0.56, 0.18]} />
            <meshStandardMaterial color="#475569" roughness={0.38} metalness={0.72} flatShading />
          </mesh>
          <mesh position={[-3.26, 0.69, bz]}>
            <boxGeometry args={[0.14, 0.08, 0.14]} />
            <meshStandardMaterial
              color="#f59e0b"
              emissive="#d97706"
              emissiveIntensity={0.85}
              roughness={0.25}
              flatShading
            />
          </mesh>
          <mesh position={[3.26, 0.38, bz]} castShadow>
            <boxGeometry args={[0.18, 0.56, 0.18]} />
            <meshStandardMaterial color="#475569" roughness={0.38} metalness={0.72} flatShading />
          </mesh>
          <mesh position={[3.26, 0.69, bz]}>
            <boxGeometry args={[0.14, 0.08, 0.14]} />
            <meshStandardMaterial
              color="#f59e0b"
              emissive="#d97706"
              emissiveIntensity={0.85}
              roughness={0.25}
              flatShading
            />
          </mesh>
        </React.Fragment>
      ))}
    </RigidBody>
  );
}

/** Grounded composite 7-part Hangar Octagonal Helipad */
function HangarHelipad({ pose }: { pose: SiloStationPose }) {
  const [x, y, z] = pose.pos;
  const padY = y - 0.10;

  const beaconAngles = useMemo(
    () => Array.from({ length: 8 }, (_, i) => (i * Math.PI) / 4 + Math.PI / 8),
    [],
  );

  return (
    <RigidBody type="fixed" position={[x, padY, z]} rotation={[0, pose.rotY, 0]} colliders={false}>
      <CylinderCollider args={[0.11, 4.1]} position={[0, -0.07, 0]} friction={0.9} />
      {/* 1. Octagonal structural concrete apron with embedded ground skirt */}
      <mesh position={[0, -0.07, 0]} receiveShadow>
        <cylinderGeometry args={[4.1, 4.45, 0.22, 8]} />
        <meshStandardMaterial color="#273242" roughness={0.82} metalness={0.12} flatShading />
      </mesh>
      {/* 2. Raised inner landing deck (+0.025m disjoint Y) */}
      <mesh position={[0, 0.055, 0]} receiveShadow>
        <cylinderGeometry args={[3.35, 3.35, 0.03, 16]} />
        <meshStandardMaterial color="#18212e" roughness={0.68} metalness={0.18} flatShading />
      </mesh>
      {/* 3. Crisp "H" VTOL touchdown bars (+0.076m Y -> zero Z-fighting) */}
      <mesh position={[-0.85, 0.076, 0]}>
        <boxGeometry args={[0.32, 0.014, 2.2]} />
        <meshStandardMaterial color="#38bdf8" emissive="#0284c7" emissiveIntensity={0.45} roughness={0.35} flatShading />
      </mesh>
      <mesh position={[0.85, 0.076, 0]}>
        <boxGeometry args={[0.32, 0.014, 2.2]} />
        <meshStandardMaterial color="#38bdf8" emissive="#0284c7" emissiveIntensity={0.45} roughness={0.35} flatShading />
      </mesh>
      <mesh position={[0, 0.076, 0]}>
        <boxGeometry args={[1.4, 0.014, 0.32]} />
        <meshStandardMaterial color="#38bdf8" emissive="#0284c7" emissiveIntensity={0.45} roughness={0.35} flatShading />
      </mesh>
      {/* 4. Perimeter approach beacon bollards */}
      {beaconAngles.map((ang, idx) => (
        <group key={idx} position={[Math.cos(ang) * 3.82, 0.12, Math.sin(ang) * 3.82]}>
          <mesh castShadow>
            <cylinderGeometry args={[0.07, 0.09, 0.16, 8]} />
            <meshStandardMaterial color="#475569" roughness={0.42} metalness={0.65} flatShading />
          </mesh>
          <mesh position={[0, 0.1, 0]}>
            <sphereGeometry args={[0.055, 8, 6]} />
            <meshStandardMaterial
              color="#38bdf8"
              emissive="#0ea5e9"
              emissiveIntensity={1.1}
              roughness={0.2}
              flatShading
            />
          </mesh>
        </group>
      ))}
    </RigidBody>
  );
}

/** Composite floating timber & pontoon Marina Pier positioned cleanly beside the boat berth */
function MarinaBerthPier({ boatPose }: { boatPose: SiloStationPose }) {
  const cos = Math.cos(boatPose.rotY);
  const sin = Math.sin(boatPose.rotY);
  // Offset 2.85m starboard of the 1.96m-wide hull so the pier sits right alongside the driverExit socket
  const pierX = boatPose.pos[0] + cos * 2.85;
  const pierY = boatPose.pos[1] + 0.18;
  const pierZ = boatPose.pos[2] - sin * 2.85;

  return (
    <RigidBody
      type="fixed"
      position={[pierX, pierY, pierZ]}
      rotation={[0, boatPose.rotY, 0]}
      colliders={false}
    >
      <CuboidCollider args={[1.2, 0.16, 3.6]} position={[0, 0, 0]} friction={0.95} />
      {/* Twin HDPE flotation pontoons */}
      <mesh position={[-0.85, -0.18, 0]}>
        <boxGeometry args={[0.48, 0.32, 7.0]} />
        <meshStandardMaterial color="#1e293b" roughness={0.55} metalness={0.2} flatShading />
      </mesh>
      <mesh position={[0.85, -0.18, 0]}>
        <boxGeometry args={[0.48, 0.32, 7.0]} />
        <meshStandardMaterial color="#1e293b" roughness={0.55} metalness={0.2} flatShading />
      </mesh>
      {/* Timber deck planking */}
      <mesh position={[0, 0.04, 0]} receiveShadow castShadow>
        <boxGeometry args={[2.4, 0.12, 7.2]} />
        <meshStandardMaterial color="#7c5836" roughness={0.86} metalness={0.05} flatShading />
      </mesh>
      {/* Mooring bollards */}
      {[-2.6, 0, 2.6].map((mz, idx) => (
        <mesh key={idx} position={[-0.96, 0.24, mz]} castShadow>
          <cylinderGeometry args={[0.08, 0.1, 0.28, 10]} />
          <meshStandardMaterial color="#06b6d4" roughness={0.38} metalness={0.62} flatShading />
        </mesh>
      ))}
    </RigidBody>
  );
}

/** Reactive spring-hinged sparring & ballistic breakaway dummy mounted via <KhrAssembly> + Koota */
function MountedRangeTarget({
  id,
  pose,
  assemblyRegistry,
  enableCustomGravity,
}: {
  id: string;
  pose: SiloStationPose;
  assemblyRegistry: Set<KhrAssemblyHandle>;
  enableCustomGravity: boolean;
}) {
  const bundle = useMemo(() => cloneKhrBundle(createProvingRangeTargetBundle()), []);
  const asmRef = useRef<KhrAssemblyHandle | null>(null);
  const asmEntity = useAssemblyEntity({
    id,
    bundle,
    assemblyRef: asmRef,
    fixed: true,
    position: pose.pos,
  });

  const handleRef = useMemo(
    () => (inst: KhrAssemblyHandle | null) => {
      if (asmRef.current) {
        assemblyRegistry.delete(asmRef.current);
      }
      asmRef.current = inst;
      if (inst) {
        assemblyRegistry.add(inst);
      }
      return asmEntity.attachRef(inst);
    },
    [assemblyRegistry, asmEntity],
  );

  useEffect(() => {
    return () => {
      if (asmRef.current) {
        assemblyRegistry.delete(asmRef.current);
      }
    };
  }, [assemblyRegistry]);

  return (
    <KhrAssembly
      ref={handleRef}
      bundle={bundle}
      position={pose.pos}
      rotation={[0, pose.rotY, 0]}
      fixedRoot
      enableCustomGravity={enableCustomGravity}
    />
  );
}

/** Dynamic breakaway salvage crate mounted via <KhrAssembly> + Koota for Armory/Melee/Replay */
function MountedBreakableCrate({
  id,
  position,
  accentHex,
  assemblyRegistry,
  enableCustomGravity,
}: {
  id: string;
  position: [number, number, number];
  accentHex: string;
  assemblyRegistry: Set<KhrAssemblyHandle>;
  enableCustomGravity: boolean;
}) {
  const bundle = useMemo(() => createBreakableSupplyCrateBundle(accentHex), [accentHex]);
  const asmRef = useRef<KhrAssemblyHandle | null>(null);
  const asmEntity = useAssemblyEntity({
    id,
    bundle,
    assemblyRef: asmRef,
    fixed: false,
    position,
  });

  const handleRef = useMemo(
    () => (inst: KhrAssemblyHandle | null) => {
      if (asmRef.current) assemblyRegistry.delete(asmRef.current);
      asmRef.current = inst;
      if (inst) assemblyRegistry.add(inst);
      return asmEntity.attachRef(inst);
    },
    [assemblyRegistry, asmEntity],
  );

  useEffect(() => {
    return () => {
      if (asmRef.current) assemblyRegistry.delete(asmRef.current);
    };
  }, [assemblyRegistry]);

  return (
    <KhrAssembly
      ref={handleRef}
      bundle={bundle}
      position={position}
      fixedRoot={false}
      enableCustomGravity={enableCustomGravity}
    />
  );
}

/** User-dropped C12 / prop / building .glb mounted as a live physical <KhrAssembly> */
function MountedCustomWorldAssembly({
  entry,
  origin,
  assemblyRegistry,
  enableCustomGravity,
}: {
  entry: CustomSiloEntry;
  origin: [number, number, number];
  assemblyRegistry: Set<KhrAssemblyHandle>;
  enableCustomGravity: boolean;
}) {
  const bundle = useMemo(() => cloneKhrBundle(entry.bundle), [entry.bundle]);
  const pos: [number, number, number] = [
    origin[0] + entry.spawnOffset[0],
    origin[1] + entry.spawnOffset[1],
    origin[2] + entry.spawnOffset[2],
  ];
  const allFixed = useMemo(
    () => bundle.bodies.length > 0 && bundle.bodies.every((b) => b.isKinematic || b.mass <= 0),
    [bundle],
  );
  const asmRef = useRef<KhrAssemblyHandle | null>(null);
  const asmEntity = useAssemblyEntity({
    id: entry.id,
    bundle,
    assemblyRef: asmRef,
    fixed: allFixed,
    position: pos,
  });

  const handleRef = useMemo(
    () => (inst: KhrAssemblyHandle | null) => {
      if (asmRef.current) assemblyRegistry.delete(asmRef.current);
      asmRef.current = inst;
      if (inst) assemblyRegistry.add(inst);
      return asmEntity.attachRef(inst);
    },
    [assemblyRegistry, asmEntity],
  );

  return (
    <KhrAssembly
      ref={handleRef}
      bundle={bundle}
      position={pos}
      fixedRoot={allFixed}
      enableCustomGravity={enableCustomGravity}
    />
  );
}

export function KolmoSiloStations({
  layout,
  modeSeedKey,
  customWorldAssemblies,
  assemblyRegistry,
  enableCustomGravity = false,
}: {
  layout: SiloHubLayout;
  modeSeedKey: string;
  customWorldAssemblies: readonly CustomSiloEntry[];
  assemblyRegistry: Set<KhrAssemblyHandle>;
  enableCustomGravity?: boolean;
}) {
  return (
    <group name="kolmo_silo_hub_stations">
      <GarageStationPad pose={layout.garageCar} />
      <HangarHelipad pose={layout.hangarVtol} />
      {layout.marinaBoat && <MarinaBerthPier boatPose={layout.marinaBoat} />}

      {layout.rangeTargets.map((pose, idx) => (
        <MountedRangeTarget
          key={`tgt-${modeSeedKey}-${idx}`}
          id={`range_target_${idx}`}
          pose={pose}
          assemblyRegistry={assemblyRegistry}
          enableCustomGravity={enableCustomGravity}
        />
      ))}

      {/* Destructible breakaway salvage crates beside the Armory/Melee range */}
      {layout.rangeTargets.length > 0 && (
        <>
          <MountedBreakableCrate
            key={`crate-a-${modeSeedKey}`}
            id="range_crate_0"
            position={[
              layout.rangeTargets[0].pos[0] - 1.9,
              layout.rangeTargets[0].pos[1] + 0.42,
              layout.rangeTargets[0].pos[2] - 0.6,
            ]}
            accentHex="#d97706"
            assemblyRegistry={assemblyRegistry}
            enableCustomGravity={enableCustomGravity}
          />
          <MountedBreakableCrate
            key={`crate-b-${modeSeedKey}`}
            id="range_crate_1"
            position={[
              layout.rangeTargets[layout.rangeTargets.length - 1].pos[0] + 1.9,
              layout.rangeTargets[layout.rangeTargets.length - 1].pos[1] + 0.42,
              layout.rangeTargets[layout.rangeTargets.length - 1].pos[2] - 0.6,
            ]}
            accentHex="#0284c7"
            assemblyRegistry={assemblyRegistry}
            enableCustomGravity={enableCustomGravity}
          />
        </>
      )}

      {customWorldAssemblies.map((entry) => (
        <MountedCustomWorldAssembly
          key={entry.id}
          entry={entry}
          origin={layout.actorSpawn}
          assemblyRegistry={assemblyRegistry}
          enableCustomGravity={enableCustomGravity}
        />
      ))}
    </group>
  );
}
