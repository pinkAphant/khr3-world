import React, { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import type { ClutterInstance } from "../core/kolmogorov";

const _dummy = new THREE.Object3D();
const _color = new THREE.Color();

interface BiomeClutterProps {
  trees: ClutterInstance[];
  boulders: ClutterInstance[];
  arid: boolean;
}

export function BiomeClutter({ trees, boulders, arid }: BiomeClutterProps) {
  const trunkRef = useRef<THREE.InstancedMesh>(null);
  const lowerCanopyRef = useRef<THREE.InstancedMesh>(null);
  const upperCanopyRef = useRef<THREE.InstancedMesh>(null);
  const boulderRef = useRef<THREE.InstancedMesh>(null);

  const treeCount = Math.max(1, trees.length);
  const boulderCount = Math.max(1, boulders.length);

  // Pivot-grounded geometries
  const trunkGeo = useMemo(() => {
    const g = new THREE.CylinderGeometry(0.18, 0.3, 1.8, 6);
    g.translate(0, 0.9, 0);
    return g;
  }, []);

  const lowerCanopyGeo = useMemo(() => {
    const g = new THREE.ConeGeometry(1.55, 2.9, 7);
    g.translate(0, 2.65, 0);
    return g;
  }, []);

  const upperCanopyGeo = useMemo(() => {
    const g = new THREE.ConeGeometry(1.12, 2.4, 7);
    g.translate(0, 4.15, 0);
    return g;
  }, []);

  const boulderGeo = useMemo(() => {
    const g = new THREE.DodecahedronGeometry(0.95, 0);
    g.scale(1.15, 0.72, 0.95);
    g.translate(0, 0.42, 0);
    return g;
  }, []);

  useEffect(() => {
    return () => {
      trunkGeo.dispose();
      lowerCanopyGeo.dispose();
      upperCanopyGeo.dispose();
      boulderGeo.dispose();
    };
  }, [trunkGeo, lowerCanopyGeo, upperCanopyGeo, boulderGeo]);

  useEffect(() => {
    const trunkMesh = trunkRef.current;
    const lowMesh = lowerCanopyRef.current;
    const upMesh = upperCanopyRef.current;
    if (!trunkMesh || !lowMesh || !upMesh) return;

    if (trees.length === 0) {
      trunkMesh.count = 0;
      lowMesh.count = 0;
      upMesh.count = 0;
      return;
    }

    trunkMesh.count = trees.length;
    lowMesh.count = trees.length;
    upMesh.count = trees.length;

    for (let i = 0; i < trees.length; i++) {
      const t = trees[i];
      _dummy.position.set(t.x, t.y, t.z);
      _dummy.rotation.set(0, t.rotY, 0);
      _dummy.scale.setScalar(t.scale);
      _dummy.updateMatrix();

      trunkMesh.setMatrixAt(i, _dummy.matrix);
      lowMesh.setMatrixAt(i, _dummy.matrix);
      upMesh.setMatrixAt(i, _dummy.matrix);

      if (arid) {
        _color.setHSL(0.11 + t.tint * 0.15, 0.36, 0.32 + t.tint * 0.25);
      } else {
        _color.setHSL(0.32 + t.tint * 0.16, 0.42, 0.22 + t.tint * 0.25);
      }
      lowMesh.setColorAt(i, _color);
      _color.offsetHSL(0.01, 0.03, 0.04);
      upMesh.setColorAt(i, _color);
    }

    trunkMesh.instanceMatrix.needsUpdate = true;
    lowMesh.instanceMatrix.needsUpdate = true;
    upMesh.instanceMatrix.needsUpdate = true;
    if (lowMesh.instanceColor) lowMesh.instanceColor.needsUpdate = true;
    if (upMesh.instanceColor) upMesh.instanceColor.needsUpdate = true;
    trunkMesh.computeBoundingSphere();
    lowMesh.computeBoundingSphere();
    upMesh.computeBoundingSphere();
  }, [trees, arid]);

  useEffect(() => {
    const rockMesh = boulderRef.current;
    if (!rockMesh) return;

    if (boulders.length === 0) {
      rockMesh.count = 0;
      return;
    }

    rockMesh.count = boulders.length;
    for (let i = 0; i < boulders.length; i++) {
      const b = boulders[i];
      _dummy.position.set(b.x, b.y, b.z);
      _dummy.rotation.set(0, b.rotY, 0);
      _dummy.scale.setScalar(b.scale);
      _dummy.updateMatrix();
      rockMesh.setMatrixAt(i, _dummy.matrix);

      if (arid) {
        _color.setHSL(0.05 + b.tint * 0.08, 0.42, 0.38 + b.tint * 0.2);
      } else {
        _color.setHSL(0.08, 0.06, 0.40 + b.tint * 0.22);
      }
      rockMesh.setColorAt(i, _color);
    }

    rockMesh.instanceMatrix.needsUpdate = true;
    if (rockMesh.instanceColor) rockMesh.instanceColor.needsUpdate = true;
    rockMesh.computeBoundingSphere();
  }, [boulders, arid]);

  return (
    <group>
      <instancedMesh
        ref={trunkRef}
        args={[trunkGeo, undefined, treeCount]}
        raycast={() => null}
        castShadow
      >
        <meshStandardMaterial color="#4b382a" roughness={0.92} metalness={0.04} flatShading />
      </instancedMesh>
      <instancedMesh
        ref={lowerCanopyRef}
        args={[lowerCanopyGeo, undefined, treeCount]}
        raycast={() => null}
        castShadow
      >
        <meshStandardMaterial color="#ffffff" roughness={0.82} metalness={0.05} flatShading />
      </instancedMesh>
      <instancedMesh
        ref={upperCanopyRef}
        args={[upperCanopyGeo, undefined, treeCount]}
        raycast={() => null}
        castShadow
      >
        <meshStandardMaterial color="#ffffff" roughness={0.78} metalness={0.05} flatShading />
      </instancedMesh>
      <instancedMesh
        ref={boulderRef}
        args={[boulderGeo, undefined, boulderCount]}
        raycast={() => null}
        castShadow
        receiveShadow
      >
        <meshStandardMaterial color="#ffffff" roughness={0.88} metalness={0.08} flatShading />
      </instancedMesh>
    </group>
  );
}
