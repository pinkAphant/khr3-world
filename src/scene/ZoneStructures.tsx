import React, { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { CuboidCollider, RigidBody } from "@react-three/rapier";
import {
  DOOR_HINGE_SPEC,
  SIDE_METRES,
  STOREY_METRES,
  triangleCorners,
  type InstanceBatch,
  type PieceKind,
} from "@khr3/c12";
import type { ZonePlacement } from "../core/kolmogorov";

function buildEquilateralPrism(height: number, yCenter: number): THREE.BufferGeometry {
  const corners = triangleCorners();
  const shape = new THREE.Shape();
  shape.moveTo(corners[0][0], corners[0][2]);
  shape.lineTo(corners[1][0], corners[1][2]);
  shape.lineTo(corners[2][0], corners[2][2]);
  shape.closePath();
  const geo = new THREE.ExtrudeGeometry(shape, { depth: height, bevelEnabled: false });
  geo.rotateX(Math.PI * 0.5);
  geo.translate(0, yCenter + height * 0.5, 0);
  geo.computeVertexNormals();
  return geo;
}

function createC12PieceGeometry(kind: PieceKind): THREE.BufferGeometry {
  switch (kind) {
    case "FoundationSquare": {
      const g = new THREE.BoxGeometry(SIDE_METRES - 0.04, 0.36, SIDE_METRES - 0.04);
      g.translate(0, 0.18, 0);
      return g;
    }
    case "FoundationTriangle":
      return buildEquilateralPrism(0.36, 0);
    case "Street": {
      const g = new THREE.BoxGeometry(SIDE_METRES - 0.02, 0.1, SIDE_METRES - 0.02);
      g.translate(0, 0.05, 0);
      return g;
    }
    case "Wall": {
      const g = new THREE.BoxGeometry(SIDE_METRES, STOREY_METRES - 0.2, 0.22);
      g.translate(0, STOREY_METRES * 0.5 + 0.1, 0);
      return g;
    }
    case "Doorway": {
      // Single merged lintel + jamb doorway profile matching DOOR_HINGE_SPEC (0.9m x 2.1m opening)
      const w = SIDE_METRES * 0.5;
      const dw = DOOR_HINGE_SPEC.openingWidthM * 0.5;
      const dh = DOOR_HINGE_SPEC.openingHeightM;
      const sh = STOREY_METRES;
      const shape = new THREE.Shape();
      shape.moveTo(-w, 0);
      shape.lineTo(-dw, 0);
      shape.lineTo(-dw, dh);
      shape.lineTo(dw, dh);
      shape.lineTo(dw, 0);
      shape.lineTo(w, 0);
      shape.lineTo(w, sh);
      shape.lineTo(-w, sh);
      shape.closePath();
      const g = new THREE.ExtrudeGeometry(shape, { depth: 0.24, bevelEnabled: false });
      g.translate(0, 0, -0.12);
      g.computeVertexNormals();
      return g;
    }
    case "DoorLeaf": {
      const g = new THREE.BoxGeometry(
        DOOR_HINGE_SPEC.openingWidthM - 0.04,
        DOOR_HINGE_SPEC.openingHeightM - 0.04,
        0.07,
      );
      g.translate(0, DOOR_HINGE_SPEC.openingHeightM * 0.5, 0.04);
      return g;
    }
    case "Floor": {
      const g = new THREE.BoxGeometry(SIDE_METRES, 0.2, SIDE_METRES);
      g.translate(0, 0.0, 0);
      return g;
    }
    case "FloorTriangle":
      return buildEquilateralPrism(0.2, -0.1);
    case "Roof": {
      const g = new THREE.BoxGeometry(SIDE_METRES + 0.16, 0.26, SIDE_METRES + 0.16);
      g.translate(0, 0.13, 0);
      return g;
    }
    case "RoofTriangle":
      return buildEquilateralPrism(0.26, 0);
    case "Stairs": {
      const g = new THREE.BoxGeometry(SIDE_METRES * 0.78, 0.2, Math.hypot(SIDE_METRES, STOREY_METRES));
      g.rotateX(-Math.PI * 0.25);
      g.translate(0, STOREY_METRES * 0.5, 0);
      return g;
    }
  }
}

const C12_PIECE_STYLE: Record<PieceKind, { color: string; roughness: number; metalness: number }> = {
  FoundationSquare: { color: "#5f666d", roughness: 0.88, metalness: 0.08 },
  FoundationTriangle: { color: "#5f666d", roughness: 0.88, metalness: 0.08 },
  Street: { color: "#363b42", roughness: 0.9, metalness: 0.05 },
  Wall: { color: "#889199", roughness: 0.75, metalness: 0.16 },
  Doorway: { color: "#768089", roughness: 0.72, metalness: 0.2 },
  DoorLeaf: { color: "#c26a27", roughness: 0.52, metalness: 0.35 },
  Floor: { color: "#687078", roughness: 0.82, metalness: 0.12 },
  FloorTriangle: { color: "#687078", roughness: 0.82, metalness: 0.12 },
  Roof: { color: "#3c4652", roughness: 0.56, metalness: 0.42 },
  RoofTriangle: { color: "#3c4652", roughness: 0.56, metalness: 0.42 },
  Stairs: { color: "#94a3b8", roughness: 0.48, metalness: 0.55 },
};

function C12InstancedKind({ batch }: { batch: InstanceBatch }) {
  const meshRef = useRef<THREE.InstancedMesh>(null);
  const geo = useMemo(() => createC12PieceGeometry(batch.kind), [batch.kind]);
  const style = C12_PIECE_STYLE[batch.kind];

  useEffect(() => {
    return () => geo.dispose();
  }, [geo]);

  useEffect(() => {
    const mesh = meshRef.current;
    if (!mesh) return;
    mesh.count = batch.count;
    mesh.instanceMatrix = new THREE.InstancedBufferAttribute(batch.matrices, 16);
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();
  }, [batch]);

  // Extract transforms for solid Rapier collision on structural pieces
  const colliders = useMemo(() => {
    if (
      batch.kind !== "FoundationSquare" &&
      batch.kind !== "Wall" &&
      batch.kind !== "Floor" &&
      batch.kind !== "Roof"
    ) {
      return [];
    }
    const items: Array<{ pos: [number, number, number]; rotY: number }> = [];
    const m = batch.matrices;
    for (let i = 0; i < batch.count; i++) {
      const o = i * 16;
      const px = m[o + 12];
      const py = m[o + 13];
      const pz = m[o + 14];
      const rotY = Math.atan2(m[o + 8], m[o + 10]);
      items.push({ pos: [px, py, pz], rotY });
    }
    return items;
  }, [batch]);

  return (
    <group>
      <instancedMesh
        ref={meshRef}
        args={[geo, undefined, Math.max(1, batch.count)]}
        castShadow
        receiveShadow
        raycast={() => null}
      >
        <meshStandardMaterial
          color={style.color}
          roughness={style.roughness}
          metalness={style.metalness}
          flatShading
        />
      </instancedMesh>
      {colliders.length > 0 && (
        <RigidBody type="fixed" colliders={false} friction={0.85}>
          {colliders.map((c, idx) => {
            if (batch.kind === "Wall") {
              return (
                <CuboidCollider
                  key={idx}
                  args={[SIDE_METRES * 0.5, STOREY_METRES * 0.5, 0.12]}
                  position={[c.pos[0], c.pos[1] + STOREY_METRES * 0.5, c.pos[2]]}
                  rotation={[0, c.rotY, 0]}
                />
              );
            }
            return (
              <CuboidCollider
                key={idx}
                args={[SIDE_METRES * 0.5, 0.18, SIDE_METRES * 0.5]}
                position={[c.pos[0], c.pos[1] + 0.16, c.pos[2]]}
                rotation={[0, c.rotY, 0]}
              />
            );
          })}
        </RigidBody>
      )}
    </group>
  );
}

/** Renders all `@khr3/c12` `instanceBatches` in 1 draw call per `PieceKind` */
export function C12BatchRenderer({ batches }: { batches: InstanceBatch[] }) {
  if (batches.length === 0) return null;
  return (
    <group name="C12SettlementRoot">
      {batches.map((b) => (
        <C12InstancedKind key={b.kind} batch={b} />
      ))}
    </group>
  );
}

/** North Causeway Portal Gate on Home Hub Island -> warps into infinite `highway` ("The Long Drive") */
export function LongDrivePortalGate({
  pose,
}: {
  pose: { pos: [number, number, number]; rotY: number };
}) {
  return (
    <group position={pose.pos} rotation={[0, pose.rotY, 0]}>
      <RigidBody type="fixed" colliders={false}>
        <CuboidCollider args={[0.7, 3.6, 0.9]} position={[-4.2, 3.6, 0]} />
        <CuboidCollider args={[0.7, 3.6, 0.9]} position={[4.2, 3.6, 0]} />
        <CuboidCollider args={[5.1, 0.7, 0.9]} position={[0, 7.2, 0]} />

        <mesh position={[-4.2, 3.6, 0]} castShadow receiveShadow>
          <boxGeometry args={[1.4, 7.2, 1.8]} />
          <meshStandardMaterial color="#334155" roughness={0.7} metalness={0.35} flatShading />
        </mesh>
        <mesh position={[4.2, 3.6, 0]} castShadow receiveShadow>
          <boxGeometry args={[1.4, 7.2, 1.8]} />
          <meshStandardMaterial color="#334155" roughness={0.7} metalness={0.35} flatShading />
        </mesh>
        <mesh position={[0, 7.2, 0]} castShadow>
          <boxGeometry args={[10.2, 1.4, 2.0]} />
          <meshStandardMaterial color="#1e293b" roughness={0.6} metalness={0.45} flatShading />
        </mesh>
        {/* Amber highway sign header */}
        <mesh position={[0, 7.2, 1.04]}>
          <boxGeometry args={[7.4, 0.65, 0.12]} />
          <meshStandardMaterial
            color="#f59e0b"
            emissive="#d97706"
            emissiveIntensity={0.65}
            roughness={0.35}
            flatShading
          />
        </mesh>
        {/* Translucent Horizon Portal Curtain */}
        <mesh position={[0, 3.3, 0]}>
          <planeGeometry args={[6.8, 6.4]} />
          <meshBasicMaterial
            color="#38bdf8"
            transparent
            opacity={0.38}
            side={THREE.DoubleSide}
            depthWrite={false}
          />
        </mesh>
      </RigidBody>
    </group>
  );
}

/** Racetrack Start/Finish Gantry across main straight */
export function RacetrackStartGantry({
  pos,
  rotY,
  halfWidth,
}: {
  pos: [number, number, number];
  rotY: number;
  halfWidth: number;
}) {
  const pillarX = halfWidth + 1.1;
  return (
    <group position={pos} rotation={[0, rotY, 0]}>
      <RigidBody type="fixed" colliders={false}>
        <CuboidCollider args={[0.45, 3.2, 0.45]} position={[-pillarX, 3.2, 0]} />
        <CuboidCollider args={[0.45, 3.2, 0.45]} position={[pillarX, 3.2, 0]} />
        <mesh position={[-pillarX, 3.2, 0]} castShadow>
          <boxGeometry args={[0.85, 6.4, 0.85]} />
          <meshStandardMaterial color="#334155" roughness={0.5} metalness={0.6} flatShading />
        </mesh>
        <mesh position={[pillarX, 3.2, 0]} castShadow>
          <boxGeometry args={[0.85, 6.4, 0.85]} />
          <meshStandardMaterial color="#334155" roughness={0.5} metalness={0.6} flatShading />
        </mesh>
        <mesh position={[0, 6.1, 0]} castShadow>
          <boxGeometry args={[pillarX * 2 + 1.2, 0.95, 1.1]} />
          <meshStandardMaterial color="#0f172a" roughness={0.45} metalness={0.65} flatShading />
        </mesh>
        {/* 5 Red FIA Start Lights */}
        {[-2.4, -1.2, 0, 1.2, 2.4].map((lx) => (
          <mesh key={lx} position={[lx, 5.95, 0.6]}>
            <boxGeometry args={[0.45, 0.45, 0.18]} />
            <meshStandardMaterial
              color="#ef4444"
              emissive="#dc2626"
              emissiveIntensity={0.8}
              flatShading
            />
          </mesh>
        ))}
      </RigidBody>
    </group>
  );
}

/** Industrial brutalist deep-dive tunnel portals, KHR_ garage/house shells, shafts, and bunkers */
export function ZoneStructure({ zone }: { zone: ZonePlacement }) {
  const isDeepDive = zone.code === "KHR3-C12";
  const isKHR3 = zone.code === "KHR3";

  return (
    <group position={[zone.x, zone.y, zone.z]} rotation={[0, zone.rot, 0]}>
      <RigidBody type="fixed" colliders={false} friction={0.9}>
        {/* Concrete Blast Apron Slab + Perimeter Curb */}
        <CuboidCollider args={[zone.r * 0.56, 0.25, zone.r * 0.56]} position={[0, -0.16, 0]} />
        <mesh position={[0, 0.04, 0]} receiveShadow>
          <boxGeometry args={[zone.r * 1.12, 0.22, zone.r * 1.12]} />
          <meshStandardMaterial color="#555b60" roughness={0.88} metalness={0.08} flatShading />
        </mesh>
        <mesh position={[-zone.r * 0.52, 0.22, 0]} castShadow>
          <boxGeometry args={[0.45, 0.28, zone.r * 1.06]} />
          <meshStandardMaterial color="#6a7176" roughness={0.75} metalness={0.18} flatShading />
        </mesh>
        <mesh position={[zone.r * 0.52, 0.22, 0]} castShadow>
          <boxGeometry args={[0.45, 0.28, zone.r * 1.06]} />
          <meshStandardMaterial color="#6a7176" roughness={0.75} metalness={0.18} flatShading />
        </mesh>

        {(isDeepDive || isKHR3) && (
          <group position={[0, 0, -2.4]}>
            <CuboidCollider args={[1.25, 3.2, 2.2]} position={[-4.8, 3.1, 0]} />
            <CuboidCollider args={[1.25, 3.2, 2.2]} position={[4.8, 3.1, 0]} />
            <CuboidCollider args={[6.1, 1.3, 2.2]} position={[0, 6.25, 0]} />

            <mesh position={[-4.8, 3.1, 0]} castShadow receiveShadow>
              <boxGeometry args={[2.5, 6.4, 4.4]} />
              <meshStandardMaterial color="#697075" roughness={0.8} metalness={0.15} flatShading />
            </mesh>
            <mesh position={[4.8, 3.1, 0]} castShadow receiveShadow>
              <boxGeometry args={[2.5, 6.4, 4.4]} />
              <meshStandardMaterial color="#697075" roughness={0.8} metalness={0.15} flatShading />
            </mesh>
            <mesh position={[0, 6.25, 0]} castShadow receiveShadow>
              <boxGeometry args={[12.2, 2.6, 4.7]} />
              <meshStandardMaterial color="#585f63" roughness={0.76} metalness={0.22} flatShading />
            </mesh>

            <mesh position={[0, 5.05, 2.38]}>
              <boxGeometry args={[8.4, 0.58, 0.24]} />
              <meshStandardMaterial
                color={isDeepDive ? "#f59e0b" : "#ea580c"}
                roughness={0.38}
                metalness={0.62}
                flatShading
              />
            </mesh>

            <mesh position={[0, 1.9, -6.4]} rotation={[0.24, 0, 0]}>
              <boxGeometry args={[7.2, 5.4, 14.2]} />
              <meshBasicMaterial color="#090b0f" side={THREE.BackSide} />
            </mesh>
            <mesh position={[0, 4.7, -6.4]} rotation={[0.24, 0, 0]} castShadow>
              <boxGeometry args={[8.4, 0.85, 14.2]} />
              <meshStandardMaterial color="#464c50" roughness={0.85} metalness={0.18} flatShading />
            </mesh>

            {isDeepDive && (
              <>
                <mesh position={[-3.5, 9.3, -1.1]} castShadow>
                  <cylinderGeometry args={[0.72, 0.92, 3.9, 8]} />
                  <meshStandardMaterial color="#454d54" roughness={0.5} metalness={0.58} flatShading />
                </mesh>
                <mesh position={[3.5, 9.3, -1.1]} castShadow>
                  <cylinderGeometry args={[0.72, 0.92, 3.9, 8]} />
                  <meshStandardMaterial color="#454d54" roughness={0.5} metalness={0.58} flatShading />
                </mesh>
                <mesh position={[0, 7.85, 2.25]}>
                  <boxGeometry args={[0.75, 0.75, 0.75]} />
                  <meshStandardMaterial
                    color="#fb923c"
                    emissive="#ea580c"
                    emissiveIntensity={0.85}
                    roughness={0.25}
                    flatShading
                  />
                </mesh>
              </>
            )}
          </group>
        )}

        {zone.code === "SHAFT" && (
          <group>
            <mesh position={[0, 0.95, 0]} castShadow>
              <cylinderGeometry args={[4.5, 5.0, 1.9, 10, 1, true]} />
              <meshStandardMaterial
                color="#646a6e"
                roughness={0.78}
                metalness={0.22}
                side={THREE.DoubleSide}
                flatShading
              />
            </mesh>
            <mesh position={[0, -2.8, 0]}>
              <cylinderGeometry args={[4.0, 4.0, 6.4, 10]} />
              <meshBasicMaterial color="#07090d" />
            </mesh>
            <CuboidCollider args={[0.4, 2.8, 0.4]} position={[-4.6, 2.8, 0]} />
            <CuboidCollider args={[0.4, 2.8, 0.4]} position={[4.6, 2.8, 0]} />
            <mesh position={[-4.6, 2.8, 0]} castShadow>
              <boxGeometry args={[0.75, 5.6, 0.75]} />
              <meshStandardMaterial color="#3c444c" roughness={0.45} metalness={0.68} flatShading />
            </mesh>
            <mesh position={[4.6, 2.8, 0]} castShadow>
              <boxGeometry args={[0.75, 5.6, 0.75]} />
              <meshStandardMaterial color="#3c444c" roughness={0.45} metalness={0.68} flatShading />
            </mesh>
            <mesh position={[0, 5.45, 0]} castShadow>
              <boxGeometry args={[10.4, 0.65, 0.9]} />
              <meshStandardMaterial color="#d97706" roughness={0.42} metalness={0.55} flatShading />
            </mesh>
          </group>
        )}

        {zone.code === "BUNKER" && (
          <group>
            {/* Drive-in KHR Service Garage / Bunker with open bay, side windows & roof truss */}
            <CuboidCollider args={[0.35, 2.1, 4.4]} position={[-4.6, 2.1, 0]} />
            <CuboidCollider args={[0.35, 2.1, 4.4]} position={[4.6, 2.1, 0]} />
            <CuboidCollider args={[4.95, 2.1, 0.35]} position={[0, 2.1, -4.2]} />
            <CuboidCollider args={[5.1, 0.3, 4.6]} position={[0, 4.35, 0]} />

            {/* Left & Right Walls with Window Cutouts */}
            <mesh position={[-4.6, 2.1, 0]} castShadow receiveShadow>
              <boxGeometry args={[0.65, 4.2, 8.8]} />
              <meshStandardMaterial color="#5c636a" roughness={0.82} metalness={0.14} flatShading />
            </mesh>
            <mesh position={[4.6, 2.1, 0]} castShadow receiveShadow>
              <boxGeometry args={[0.65, 4.2, 8.8]} />
              <meshStandardMaterial color="#5c636a" roughness={0.82} metalness={0.14} flatShading />
            </mesh>
            {/* Rear Wall */}
            <mesh position={[0, 2.1, -4.2]} castShadow receiveShadow>
              <boxGeometry args={[9.8, 4.2, 0.65]} />
              <meshStandardMaterial color="#52585f" roughness={0.84} metalness={0.14} flatShading />
            </mesh>
            {/* Rolled-Up Sectional Garage Door Header */}
            <mesh position={[0, 3.65, 4.2]} castShadow>
              <boxGeometry args={[8.6, 0.9, 0.45]} />
              <meshStandardMaterial color="#d97706" roughness={0.45} metalness={0.52} flatShading />
            </mesh>
            {/* Flat Roof Overhang */}
            <mesh position={[0, 4.35, 0]} castShadow receiveShadow>
              <boxGeometry args={[10.4, 0.55, 9.6]} />
              <meshStandardMaterial color="#3b424b" roughness={0.62} metalness={0.35} flatShading />
            </mesh>
            {/* Side Glazed Windows */}
            <mesh position={[-4.96, 2.35, 0]}>
              <boxGeometry args={[0.08, 1.3, 4.2]} />
              <meshStandardMaterial color="#93c5fd" roughness={0.2} metalness={0.75} flatShading />
            </mesh>
            <mesh position={[4.96, 2.35, 0]}>
              <boxGeometry args={[0.08, 1.3, 4.2]} />
              <meshStandardMaterial color="#93c5fd" roughness={0.2} metalness={0.75} flatShading />
            </mesh>
          </group>
        )}
      </RigidBody>
    </group>
  );
}
