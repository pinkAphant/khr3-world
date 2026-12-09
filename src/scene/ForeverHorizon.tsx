import React, { useEffect, useMemo } from "react";
import * as THREE from "three";
import { seedFrom } from "@khr3/roads";
import {
  C12_ROAD_HALF_WIDTH,
  CHUNK_SIZE,
  evaluateInfiniteHighwayX,
  evaluateInfiniteHighwayY,
  sanitizeSeed,
} from "../core/kolmogorov";
import {
  buildForeverRoadNetwork,
  buildNetworkRibbonGeometry,
  type RoadBranchBuilt,
  type RoadSamplePoint,
} from "../core/roadNetwork";
import { getSeedBank } from "../core/topologies/noise";
import {
  evaluateDesertBasinFloorFast,
  evaluateForeverMacroHorizonFast,
} from "../core/topologies/highway";
import { SUN_DIRECTION } from "../shaders/dcps2Terrain";

const NOOP_RAYCAST = () => null;

/**
 * Forever Road ±420 km Camera-Tracking Continental Clipmap (`NOFOG`):
 * Centers its inner detail ring and active cutout directly on `(activeChunkX, activeChunkZ)`
 * so 2D `(X, Z)` streaming past `|x| > 640 m` always joins seamlessly with the active 4×5 `<KhrHeightfield>` grid.
 */
export function ForeverHorizonSkirt({
  seed,
  activeChunkX,
  activeChunkZ,
  sampleCorridorGround,
  evaluateMacroHorizonHeight,
  material,
}: {
  seed: string;
  activeChunkX: number;
  activeChunkZ: number;
  sampleCorridorGround: (x: number, z: number) => number;
  evaluateMacroHorizonHeight: (x: number, z: number) => number;
  material: THREE.ShaderMaterial;
}) {
  const geo = useMemo(() => {
    const segs = 160;
    const halfSpan = 420000;
    const minActX = (activeChunkX - 2) * CHUNK_SIZE;
    const maxActX = (activeChunkX + 2) * CHUNK_SIZE;
    const minActZ = (activeChunkZ - 1) * CHUNK_SIZE;
    const maxActZ = (activeChunkZ + 4) * CHUNK_SIZE;

    const centerX = (minActX + maxActX) * 0.5;
    const centerZ = (minActZ + maxActZ) * 0.5;

    const stride = segs + 1;
    const count = stride * stride;
    const positions = new Float32Array(count * 3);
    const normals = new Float32Array(count * 3);
    const uvs = new Float32Array(count * 2);
    const roadMask = new Float32Array(count);
    const scorch = new Float32Array(count);
    const biome = new Float32Array(count * 4);
    const wxGrid = new Float32Array(count);
    const wzGrid = new Float32Array(count);

    const sampleSkirtY = (wx: number, wz: number): number => {
      const dxOut = Math.max(minActX - wx, 0, wx - maxActX);
      const dzOut = Math.max(minActZ - wz, 0, wz - maxActZ);
      const distOut = Math.hypot(dxOut, dzOut);
      if (distOut <= 0.001) {
        const inX = Math.min(wx - minActX, maxActX - wx);
        const inZ = Math.min(wz - minActZ, maxActZ - wz);
        const inDepth = Math.max(0, Math.min(inX, inZ));
        return sampleCorridorGround(wx, wz) - 0.5 - Math.min(20.0, inDepth * 0.3);
      }
      const macroH = evaluateMacroHorizonHeight(wx, wz);
      if (distOut < 520.0) {
        const nearH = sampleCorridorGround(wx, wz);
        const t = distOut / 520.0;
        const s = t * t * (3 - 2 * t);
        return (nearH - 0.5 * (1.0 - s)) * (1.0 - s) + macroH * s;
      }
      return macroH;
    };

    const warp = (u: number): number => u * (0.028 + 0.972 * u * u);

    for (let r = 0; r <= segs; r++) {
      const uz = (r / segs) * 2 - 1;
      const wz = centerZ + halfSpan * warp(uz);
      for (let c = 0; c <= segs; c++) {
        const ux = (c / segs) * 2 - 1;
        const wx = centerX + halfSpan * warp(ux);
        const idx = r * stride + c;
        const wy = sampleSkirtY(wx, wz);
        wxGrid[idx] = wx;
        wzGrid[idx] = wz;
        positions[idx * 3] = wx;
        positions[idx * 3 + 1] = wy;
        positions[idx * 3 + 2] = wz;
        uvs[idx * 2] = wx * 0.01;
        uvs[idx * 2 + 1] = wz * 0.01;
      }
    }

    for (let r = 0; r <= segs; r++) {
      const rD = Math.max(0, r - 1);
      const rU = Math.min(segs, r + 1);
      for (let c = 0; c <= segs; c++) {
        const cL = Math.max(0, c - 1);
        const cR = Math.min(segs, c + 1);
        const idx = r * stride + c;
        const iL = r * stride + cL;
        const iR = r * stride + cR;
        const iD = rD * stride + c;
        const iU = rU * stride + c;

        const spanX = Math.max(1, wxGrid[iR]! - wxGrid[iL]!);
        const spanZ = Math.max(1, wzGrid[iU]! - wzGrid[iD]!);
        const dhdx = (positions[iR * 3 + 1]! - positions[iL * 3 + 1]!) / spanX;
        const dhdz = (positions[iU * 3 + 1]! - positions[iD * 3 + 1]!) / spanZ;
        const invLen = 1 / Math.hypot(dhdx, 1, dhdz);

        normals[idx * 3] = -dhdx * invLen;
        normals[idx * 3 + 1] = invLen;
        normals[idx * 3 + 2] = -dhdz * invLen;

        const wy = positions[idx * 3 + 1]!;
        biome[idx * 4] = wy > 560 ? Math.max(0, 1 - (wy - 560) / 140) : 0.96;
        biome[idx * 4 + 1] = 0.0;
        biome[idx * 4 + 2] = 0.0;
        biome[idx * 4 + 3] = Math.max(0, Math.min(1, (wy - 580) / 150));
      }
    }

    const triIndices = new Uint32Array(segs * segs * 6);
    let p = 0;
    for (let r = 0; r < segs; r++) {
      for (let c = 0; c < segs; c++) {
        const i00 = r * stride + c;
        const i10 = i00 + 1;
        const i01 = i00 + stride;
        const i11 = i01 + 1;
        const y00 = positions[i00 * 3 + 1]!;
        const y10 = positions[i10 * 3 + 1]!;
        const y01 = positions[i01 * 3 + 1]!;
        const y11 = positions[i11 * 3 + 1]!;
        if (Math.abs(y00 - y11) + 0.02 < Math.abs(y10 - y01)) {
          triIndices[p++] = i00;
          triIndices[p++] = i01;
          triIndices[p++] = i11;
          triIndices[p++] = i00;
          triIndices[p++] = i11;
          triIndices[p++] = i10;
        } else {
          triIndices[p++] = i00;
          triIndices[p++] = i01;
          triIndices[p++] = i10;
          triIndices[p++] = i10;
          triIndices[p++] = i01;
          triIndices[p++] = i11;
        }
      }
    }

    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    g.setAttribute("normal", new THREE.BufferAttribute(normals, 3));
    g.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
    g.setAttribute("aRoad", new THREE.BufferAttribute(roadMask, 1));
    g.setAttribute("aScorch", new THREE.BufferAttribute(scorch, 1));
    g.setAttribute("aBiome", new THREE.BufferAttribute(biome, 4));
    g.setIndex(new THREE.BufferAttribute(triIndices, 1));
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(centerX, 0, centerZ), halfSpan * 1.5);
    return g;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seed, activeChunkX, activeChunkZ, sampleCorridorGround, evaluateMacroHorizonHeight]);

  useEffect(() => {
    return () => geo.dispose();
  }, [geo]);

  return (
    <mesh
      geometry={geo}
      material={material}
      frustumCulled={false}
      raycast={NOOP_RAYCAST}
      receiveShadow
    />
  );
}

function createRgb555MacroRoadMaterial(roadTex: THREE.Texture): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3,
    uniforms: {
      uRoadTex: { value: roadTex },
      uSunDir: { value: SUN_DIRECTION.clone() },
      uFogColor: { value: new THREE.Color("#d4e6f7") },
      uFogNear: { value: 115000.0 },
      uFogFar: { value: 340000.0 },
      uStrictNoFog: { value: 1.0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vWorldPos;
      varying vec3 vNormal;
      void main() {
        vUv = uv;
        vNormal = normalize(mat3(modelMatrix) * normal);
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uRoadTex;
      uniform vec3 uSunDir;
      uniform vec3 uFogColor;
      uniform float uFogNear;
      uniform float uFogFar;
      uniform float uStrictNoFog;
      varying vec2 vUv;
      varying vec3 vWorldPos;
      varying vec3 vNormal;

      float bayer4(vec2 p) {
        vec2 c = floor(mod(p, 2.0));
        vec2 c2 = floor(mod(p * 0.5, 2.0));
        float b0 = c.x + c.y * 2.0;
        if (b0 > 2.5) b0 = 1.0;
        else if (b0 > 1.5) b0 = 3.0;
        else if (b0 > 0.5) b0 = 2.0;
        float b1 = c2.x + c2.y * 2.0;
        if (b1 > 2.5) b1 = 1.0;
        else if (b1 > 1.5) b1 = 3.0;
        else if (b1 > 0.5) b1 = 2.0;
        return (b0 * 4.0 + b1) / 16.0 - 0.5;
      }

      void main() {
        float camDist = length(cameraPosition - vWorldPos);
        // Filter high-frequency dashed lane markings into sun-bleached desert asphalt past 1.8 km to prevent grazing pixel stipple
        vec3 nearTex = texture2D(uRoadTex, vUv).rgb;
        vec3 farAsphalt = vec3(0.36, 0.35, 0.33);
        vec3 base = mix(nearTex, farAsphalt, smoothstep(1400.0, 5200.0, camDist));
        float ndl = max(dot(normalize(vNormal), uSunDir), 0.0);
        float litFactor = 0.48 + step(0.12, ndl) * 0.22 + ndl * 0.42;
        vec3 col = clamp(base * litFactor, 0.0, 1.0);
        col = floor(col * 31.0 + 0.5 + bayer4(gl_FragCoord.xy) * 0.75) / 31.0;
        float farRim = (1.0 - step(0.5, uStrictNoFog)) * smoothstep(uFogNear, uFogFar, camDist);
        col = mix(col, uFogColor, farRim);
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
}

function clipBranchOutsideActiveWindow(
  br: RoadBranchBuilt,
  minActX: number,
  maxActX: number,
  minActZ: number,
  maxActZ: number,
  sampleMacroY: (x: number, z: number) => number,
): RoadBranchBuilt[] {
  const out: RoadBranchBuilt[] = [];
  let run: RoadSamplePoint[] = [];
  let sub = 0;

  const flush = () => {
    if (run.length >= 2) {
      const decimated: RoadSamplePoint[] = [run[0]!];
      for (let i = 1; i < run.length - 1; i += 3) {
        decimated.push(run[i]!);
      }
      decimated.push(run[run.length - 1]!);
      out.push({
        ...br,
        id: `${br.id}-macro-${sub++}`,
        samples: decimated.map((p) => {
          const dxOut = Math.max(minActX - p.x, 0, p.x - maxActX);
          const dzOut = Math.max(minActZ - p.z, 0, p.z - maxActZ);
          const distOut = Math.hypot(dxOut, dzOut);
          const macroY = sampleMacroY(p.x, p.z);
          const blendT = Math.min(1, distOut / 520.0);
          const blendS = blendT * blendT * (3 - 2 * blendT);
          const skirtSurfaceY = p.y * (1 - blendS) + Math.max(p.y, macroY) * blendS;
          // Lift gently with distance to stay cleanly proud of coarser horizon skirt triangles without floating near seam
          const lift = 0.28 + Math.min(4.2, distOut * 0.0014);
          return { ...p, y: skirtSurfaceY + lift };
        }),
        startSplitTaperM: 0,
        endSplitTaperM: 0,
      });
    }
    run = [];
  };

  for (let i = 0; i < br.samples.length; i++) {
    const sp = br.samples[i]!;
    const insideActive =
      sp.x > minActX + 4 && sp.x < maxActX - 4 && sp.z > minActZ + 4 && sp.z < maxActZ - 4;
    if (!insideActive) {
      run.push(sp);
    } else {
      if (run.length > 0) run.push(sp);
      flush();
    }
  }
  flush();
  return out;
}

/**
 * Forever Road Regional Multi-Branch Split Network (`±15 km` real diamond Y-splits & odd-sector spurs)
 * + Far-Horizon Trunk Ribbon (`±140 km`) rendered with custom RGB555-quantized asphalt shading.
 */
export function InfiniteForeverRoadMacroRibbon({
  seed,
  activeChunkX,
  activeChunkZ,
  roadTex,
  strictNoFog,
}: {
  seed: string;
  activeChunkX: number;
  activeChunkZ: number;
  roadTex: THREE.Texture;
  strictNoFog: boolean;
}) {
  const mat = useMemo(() => createRgb555MacroRoadMaterial(roadTex), [roadTex]);

  useEffect(() => {
    mat.uniforms.uStrictNoFog.value = strictNoFog ? 1.0 : 0.0;
  }, [mat, strictNoFog]);

  useEffect(() => {
    return () => mat.dispose();
  }, [mat]);

  const { regionalSplitGeo, farTrunkGeo } = useMemo(() => {
    const seedInt = seedFrom(sanitizeSeed(seed) || "K7M9P2QR");
    const bank = getSeedBank(seedInt);

    const minActX = (activeChunkX - 2) * CHUNK_SIZE;
    const maxActX = (activeChunkX + 2) * CHUNK_SIZE;
    const minActZ = (activeChunkZ - 1) * CHUNK_SIZE;
    const maxActZ = (activeChunkZ + 4) * CHUNK_SIZE;
    const centerZ = (minActZ + maxActZ) * 0.5;

    // 1. Real multi-branch Forever Road network (diamond Y-splits & spurs) across ±14.4 km around activeChunkZ!
    const regZMin = centerZ - 14400;
    const regZMax = centerZ + 14400;
    const regionalNet = buildForeverRoadNetwork(
      seedInt,
      regZMin,
      regZMax,
      (bx, bz) => evaluateDesertBasinFloorFast(bank, bx, bz),
      C12_ROAD_HALF_WIDTH,
    );

    const clippedRegionalBranches: RoadBranchBuilt[] = [];
    const sampleMacroY = (mx: number, mz: number) =>
      evaluateForeverMacroHorizonFast(bank, mx, mz);
    for (const br of regionalNet.branches) {
      clippedRegionalBranches.push(
        ...clipBranchOutsideActiveWindow(br, minActX, maxActX, minActZ, maxActZ, sampleMacroY),
      );
    }
    const regGeo = buildNetworkRibbonGeometry(clippedRegionalBranches);

    // 2. Far-horizon trunk continuation outside ±14.4 km out to ±140 km
    const step = 64;
    const baseHalfW = 5.4;
    const segments: Array<{ z0: number; z1: number }> = [
      { z0: centerZ - 140000, z1: regZMin + 24 },
      { z0: regZMax - 24, z1: centerZ + 140000 },
    ];

    const posList: number[] = [];
    const normList: number[] = [];
    const uvList: number[] = [];
    const idxList: number[] = [];

    for (const seg of segments) {
      const stepsCount = Math.max(2, Math.ceil((seg.z1 - seg.z0) / step));
      const baseVert = posList.length / 3;
      let distAcc = 0;
      let prevX = 0;
      let prevZ = 0;

      for (let i = 0; i <= stepsCount; i++) {
        const t = i / stepsCount;
        const z = seg.z0 + (seg.z1 - seg.z0) * t;
        const cx = evaluateInfiniteHighwayX(seedInt, z);
        const cy = Math.max(
          evaluateInfiniteHighwayY(seedInt, z),
          sampleMacroY(cx, z),
        ) + 3.2;

        if (i > 0) {
          distAcc += Math.hypot(cx - prevX, z - prevZ);
        }
        prevX = cx;
        prevZ = z;

        const dx =
          evaluateInfiniteHighwayX(seedInt, z + 8) - evaluateInfiniteHighwayX(seedInt, z - 8);
        const dz = 16;
        const invLen = 1 / Math.hypot(dx, dz);
        const nx = dz * invLen;
        const nz = -dx * invLen;

        const absDz = Math.abs(z - centerZ);
        const taper =
          absDz <= 105000
            ? 1
            : absDz >= 140000
              ? 0.05
              : 1 - ((absDz - 105000) / 35000) * 0.95;
        const halfW = baseHalfW * taper;

        posList.push(cx - nx * halfW, cy - 0.08, z - nz * halfW);
        posList.push(cx, cy + 0.08, z);
        posList.push(cx + nx * halfW, cy - 0.08, z + nz * halfW);

        normList.push(0, 1, 0, 0, 1, 0, 0, 1, 0);
        const vCoord = distAcc / 16.0;
        uvList.push(0, vCoord, 0.5, vCoord, 1, vCoord);

        if (i < stepsCount) {
          const r0 = baseVert + i * 3;
          const r1 = r0 + 3;
          idxList.push(r0, r1, r0 + 1, r0 + 1, r1, r1 + 1);
          idxList.push(r0 + 1, r1 + 1, r0 + 2, r0 + 2, r1 + 1, r1 + 2);
        }
      }
    }

    const trunkGeo = new THREE.BufferGeometry();
    trunkGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(posList), 3));
    trunkGeo.setAttribute("normal", new THREE.BufferAttribute(new Float32Array(normList), 3));
    trunkGeo.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(uvList), 2));
    trunkGeo.setIndex(new THREE.BufferAttribute(new Uint32Array(idxList), 1));
    trunkGeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, centerZ), 155000);

    return { regionalSplitGeo: regGeo, farTrunkGeo: trunkGeo };
  }, [seed, activeChunkX, activeChunkZ]);

  useEffect(() => {
    return () => {
      regionalSplitGeo.dispose();
      farTrunkGeo.dispose();
    };
  }, [regionalSplitGeo, farTrunkGeo]);

  return (
    <group name="InfiniteForeverRoadMacroNetwork">
      {Boolean(regionalSplitGeo.getAttribute("position")) && (
        <mesh
          geometry={regionalSplitGeo}
          material={mat}
          frustumCulled={false}
          raycast={NOOP_RAYCAST}
        />
      )}
      <mesh
        geometry={farTrunkGeo}
        material={mat}
        frustumCulled={false}
        raycast={NOOP_RAYCAST}
      />
    </group>
  );
}
