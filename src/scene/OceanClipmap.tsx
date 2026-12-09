import React, { useCallback, useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { useFrame } from "@react-three/fiber";
import { seedFrom } from "@khr3/roads";
import {
  buildRiverRibbonGeometry,
  type IslandRiverSpline,
} from "../core/geologySplines";
import {
  evaluateWildLand,
  sanitizeSeed,
  WATER_LEVEL,
  type InlandWaterBody,
} from "../core/kolmogorov";
import {
  createInlandWaterMaterial,
  createRiverWaterMaterial,
} from "../shaders/dcps2Terrain";

const NOOP_RAYCAST = () => null;

/**
 * Camera-Concentrated Grid-Snapped Concentric Radial Ocean Clipmap (`420 km` radius):
 * Places ~3.2 m inner wave facets right under the camera/shoreline and expands smoothly
 * out to a ±420,000 m NOFOG horizon, snapping XZ in quantized steps so wave facets never shimmer.
 */
export function CameraConcentratedOcean({
  seed,
  mode,
  material,
}: {
  seed: string;
  mode: "island" | "racetrack" | "c12";
  material: THREE.ShaderMaterial;
}) {
  const meshRef = useRef<THREE.Mesh>(null);
  const lastCellRef = useRef<{ ix: number; iz: number; key: string }>({
    ix: 999999,
    iz: 999999,
    key: "",
  });

  const seedInt = useMemo(() => seedFrom(sanitizeSeed(seed) || "K7M9P2QR"), [seed]);

  const { geometry, localXZ } = useMemo(() => {
    const rings = 128;
    const sectors = 120;
    const maxRadius = 420000;
    const vertCount = 1 + rings * sectors;
    const positions = new Float32Array(vertCount * 3);
    const seabed = new Float32Array(vertCount);
    const lxz = new Float32Array(vertCount * 2);

    positions[0] = 0;
    positions[1] = 0;
    positions[2] = 0;
    lxz[0] = 0;
    lxz[1] = 0;

    let ptr = 1;
    for (let r = 1; r <= rings; r++) {
      const u = r / rings;
      const rad = 3.2 * r + maxRadius * Math.pow(u, 3.85);
      for (let s = 0; s < sectors; s++) {
        const theta = (s / sectors) * Math.PI * 2;
        const lx = Math.cos(theta) * rad;
        const lz = Math.sin(theta) * rad;
        positions[ptr * 3] = lx;
        positions[ptr * 3 + 1] = 0;
        positions[ptr * 3 + 2] = lz;
        lxz[ptr * 2] = lx;
        lxz[ptr * 2 + 1] = lz;
        ptr++;
      }
    }

    const triCount = sectors + (rings - 1) * sectors * 2;
    const indices = new Uint32Array(triCount * 3);
    let iPtr = 0;

    for (let s = 0; s < sectors; s++) {
      const nextS = (s + 1) % sectors;
      indices[iPtr++] = 0;
      indices[iPtr++] = 1 + nextS;
      indices[iPtr++] = 1 + s;
    }

    for (let r = 0; r < rings - 1; r++) {
      const ring0 = 1 + r * sectors;
      const ring1 = 1 + (r + 1) * sectors;
      for (let s = 0; s < sectors; s++) {
        const nextS = (s + 1) % sectors;
        const a = ring0 + s;
        const b = ring0 + nextS;
        const c = ring1 + s;
        const d = ring1 + nextS;
        indices[iPtr++] = a;
        indices[iPtr++] = b;
        indices[iPtr++] = c;
        indices[iPtr++] = b;
        indices[iPtr++] = d;
        indices[iPtr++] = c;
      }
    }

    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    g.setAttribute("aSeabedY", new THREE.BufferAttribute(seabed, 1));
    g.setIndex(new THREE.BufferAttribute(indices, 1));
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), maxRadius * 1.25);
    return { geometry: g, localXZ: lxz };
  }, []);

  useEffect(() => {
    return () => geometry.dispose();
  }, [geometry]);

  const refreshSeabedAt = useCallback(
    (snapX: number, snapZ: number) => {
      const seabedAttr = geometry.getAttribute("aSeabedY") as THREE.BufferAttribute;
      const arr = seabedAttr.array as Float32Array;
      const count = arr.length;
      for (let i = 0; i < count; i++) {
        const wx = snapX + localXZ[i * 2]!;
        const wz = snapZ + localXZ[i * 2 + 1]!;
        arr[i] = evaluateWildLand(seedInt, mode, wx, wz);
      }
      seabedAttr.needsUpdate = true;
    },
    [geometry, localXZ, mode, seedInt],
  );

  useEffect(() => {
    const startX = mode === "c12" ? -144 : 0;
    const startZ = mode === "c12" ? -144 : 0;
    refreshSeabedAt(startX, startZ);
    lastCellRef.current = {
      ix: Math.round(startX / 24),
      iz: Math.round(startZ / 24),
      key: `${seedInt}:${mode}:24`,
    };
    if (meshRef.current) {
      meshRef.current.position.set(startX, WATER_LEVEL, startZ);
    }
  }, [mode, refreshSeabedAt, seedInt]);

  useFrame((state) => {
    material.uniforms.uTime.value = state.clock.elapsedTime;
    const cam = state.camera;
    const distOrigin = Math.hypot(cam.position.x, cam.position.z);
    const trackFactor = distOrigin < 12000 ? 0.38 : 0.75;
    const stepM = distOrigin < 12000 ? 24 : 48;
    const clampedX = Math.max(-140000, Math.min(140000, cam.position.x * trackFactor));
    const clampedZ = Math.max(-140000, Math.min(140000, cam.position.z * trackFactor));
    const ix = Math.round(clampedX / stepM);
    const iz = Math.round(clampedZ / stepM);
    const key = `${seedInt}:${mode}:${stepM}`;
    if (
      ix !== lastCellRef.current.ix ||
      iz !== lastCellRef.current.iz ||
      key !== lastCellRef.current.key
    ) {
      lastCellRef.current = { ix, iz, key };
      const snapX = ix * stepM;
      const snapZ = iz * stepM;
      if (meshRef.current) {
        meshRef.current.position.set(snapX, WATER_LEVEL, snapZ);
      }
      refreshSeabedAt(snapX, snapZ);
    }
  });

  return (
    <mesh
      ref={meshRef}
      position={[0, WATER_LEVEL, 0]}
      geometry={geometry}
      material={material}
      frustumCulled={false}
      raycast={NOOP_RAYCAST}
      renderOrder={2}
    />
  );
}

/** Flowing Flat-Lit RGB555 Alpine River Ribbon draining the +76m Cirque Lake to the sea */
export function AlpineRiverMesh({ river }: { river: IslandRiverSpline }) {
  const mat = useMemo(() => createRiverWaterMaterial(), []);
  const geo = useMemo(() => buildRiverRibbonGeometry(river), [river]);

  useEffect(() => {
    return () => {
      geo.dispose();
      mat.dispose();
    };
  }, [geo, mat]);

  useFrame((state) => {
    mat.uniforms.uTime.value = state.clock.elapsedTime;
  });

  if (!geo.getAttribute("position")) return null;
  return (
    <mesh
      geometry={geo}
      material={mat}
      raycast={NOOP_RAYCAST}
      renderOrder={3}
    />
  );
}

export function InlandWaterMesh({
  body,
  sampleGround,
  fogHex,
}: {
  body: InlandWaterBody;
  sampleGround: (x: number, z: number) => number;
  fogHex: string;
}) {
  const mat = useMemo(() => createInlandWaterMaterial(body.style), [body.style]);
  const matRef = useRef<THREE.ShaderMaterial>(mat);
  matRef.current = mat;

  useEffect(() => {
    mat.uniforms.uFogColor.value.set(fogHex);
  }, [mat, fogHex]);

  useEffect(() => {
    return () => mat.dispose();
  }, [mat]);

  const geo = useMemo(() => {
    const g = new THREE.PlaneGeometry(body.spanX, body.spanZ, body.segments, body.segments);
    g.rotateX(-Math.PI * 0.5);
    const pos = g.attributes.position as THREE.BufferAttribute;
    const seabed = new Float32Array(pos.count);
    const basinR = new Float32Array(pos.count);
    for (let i = 0; i < pos.count; i++) {
      const lx = pos.getX(i);
      const lz = pos.getZ(i);
      const wx = body.centerX + lx;
      const wz = body.centerZ + lz;
      seabed[i] = sampleGround(wx, wz);
      basinR[i] = Math.hypot(lx / body.rx, lz / body.rz);
    }
    g.setAttribute("aSeabedY", new THREE.BufferAttribute(seabed, 1));
    g.setAttribute("aBasinR", new THREE.BufferAttribute(basinR, 1));
    g.computeBoundingSphere();
    return g;
  }, [body, sampleGround]);

  useEffect(() => {
    return () => geo.dispose();
  }, [geo]);

  useFrame((state) => {
    matRef.current.uniforms.uTime.value = state.clock.elapsedTime;
  });

  return (
    <mesh
      position={[body.centerX, body.levelY, body.centerZ]}
      geometry={geo}
      material={mat}
      raycast={NOOP_RAYCAST}
      renderOrder={3}
    />
  );
}
