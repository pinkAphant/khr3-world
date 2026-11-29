import * as THREE from "three";
import { childSeed, mulberry32, seedFrom } from "@khr3/roads";
import { SeededNoise2D } from "./kolmogorov";

export interface PlanetoidSpec {
  id: string;
  center: THREE.Vector3;
  radiusM: number;
  surfaceGravity: number;
  hasOcean: boolean;
  oceanRadiusM: number;
  palette: "terra" | "moon";
}

export interface BuiltPlanetoidMesh {
  spec: PlanetoidSpec;
  geometry: THREE.BufferGeometry;
  vertices: Float32Array;
  indices: Uint32Array;
}

export function getPlanetoidSpecs(seed: string): PlanetoidSpec[] {
  const rng = mulberry32(childSeed(seedFrom(seed), "planetoids"));
  const moonAngle = rng() * Math.PI * 2;
  const moonDist = 74;

  return [
    {
      id: "alpha-terra",
      center: new THREE.Vector3(0, 0, 0),
      radiusM: 30,
      surfaceGravity: 11.5,
      hasOcean: true,
      oceanRadiusM: 29.55,
      palette: "terra",
    },
    {
      id: "beta-moon",
      center: new THREE.Vector3(
        Math.cos(moonAngle) * moonDist,
        24,
        Math.sin(moonAngle) * moonDist,
      ),
      radiusM: 14.5,
      surfaceGravity: 5.8,
      hasOcean: false,
      oceanRadiusM: 0,
      palette: "moon",
    },
  ];
}

/**
 * Evaluates multi-planetary Super Mario Galaxy style gravity:
 * Dominated by nearest-surface gravitational well with smooth handoff in space.
 */
export function evaluateMultiPlanetGravity(
  pos: THREE.Vector3,
  planets: readonly PlanetoidSpec[],
  out: THREE.Vector3,
): THREE.Vector3 {
  if (planets.length === 0) return out.set(0, -9.81, 0);

  let bestIdx = 0;
  let bestClearance = Infinity;
  for (let i = 0; i < planets.length; i++) {
    const p = planets[i];
    const dist = pos.distanceTo(p.center) - p.radiusM;
    if (dist < bestClearance) {
      bestClearance = dist;
      bestIdx = i;
    }
  }

  const primary = planets[bestIdx];
  out.subVectors(primary.center, pos);
  const len = out.length();
  if (len < 1e-4) return out.set(0, -primary.surfaceGravity, 0);
  return out.multiplyScalar(primary.surfaceGravity / len);
}

/**
 * Builds welded indexed icosahedron planetoid geometry + vertex colors
 * compatible with @khr3/core <KhrCollider> trimesh (FIX_INTERNAL_EDGES = 144).
 */
export function buildPlanetoidMesh(seed: string, spec: PlanetoidSpec): BuiltPlanetoidMesh {
  const noise = new SeededNoise2D(childSeed(seedFrom(seed), spec.id));
  const ico = new THREE.IcosahedronGeometry(spec.radiusM, spec.palette === "terra" ? 4 : 3);

  // Weld vertices on a quantized spatial map so collider trimesh has watertight shared edges
  const rawPos = ico.attributes.position as THREE.BufferAttribute;
  const vertMap = new Map<string, number>();
  const uniqueVerts: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i < rawPos.count; i++) {
    const vx = rawPos.getX(i);
    const vy = rawPos.getY(i);
    const vz = rawPos.getZ(i);
    const key = `${Math.round(vx * 1000)}_${Math.round(vy * 1000)}_${Math.round(vz * 1000)}`;
    let idx = vertMap.get(key);
    if (idx === undefined) {
      const len = Math.hypot(vx, vy, vz) || 1;
      const nx = vx / len;
      const ny = vy / len;
      const nz = vz / len;

      let disp = 0;
      if (spec.palette === "terra") {
        const continent = noise.fbm(nx * 2.1 + 3.4, nz * 2.1 - ny * 1.9, 4) * 3.6;
        const ridge = noise.ridged(nx * 3.5 - ny * 1.4, nz * 3.5 + 2.1, 3) * 2.4;
        disp = continent + Math.max(0, continent) * ridge * 0.35;
      } else {
        const craters = Math.abs(noise.sample(nx * 3.2, nz * 3.2 - ny * 2.5));
        disp = (craters - 0.38) * 2.6 + noise.fbm(nx * 4.5, ny * 4.5 + nz * 2.2, 3) * 1.2;
      }

      const finalR = spec.radiusM + disp;
      idx = uniqueVerts.length / 3;
      uniqueVerts.push(nx * finalR, ny * finalR, nz * finalR);
      vertMap.set(key, idx);
    }
    indices.push(idx);
  }

  ico.dispose();

  const verticesArr = new Float32Array(uniqueVerts);
  const indicesArr = new Uint32Array(indices);

  // Build non-indexed flat-shaded visual geometry with biome vertex colors
  const visualGeo = new THREE.BufferGeometry();
  const triVerts = new Float32Array(indicesArr.length * 3);
  const triColors = new Float32Array(indicesArr.length * 3);
  const cTmp = new THREE.Color();

  for (let t = 0; t < indicesArr.length; t += 3) {
    const ia = indicesArr[t] * 3;
    const ib = indicesArr[t + 1] * 3;
    const ic = indicesArr[t + 2] * 3;

    const ax = verticesArr[ia], ay = verticesArr[ia + 1], az = verticesArr[ia + 2];
    const bx = verticesArr[ib], by = verticesArr[ib + 1], bz = verticesArr[ib + 2];
    const cx = verticesArr[ic], cy = verticesArr[ic + 1], cz = verticesArr[ic + 2];

    const avgR =
      (Math.hypot(ax, ay, az) + Math.hypot(bx, by, bz) + Math.hypot(cx, cy, cz)) / 3;

    if (spec.palette === "terra") {
      const alt = avgR - spec.oceanRadiusM;
      if (alt < 0.25) cTmp.setRGB(0.76, 0.69, 0.50);
      else if (alt < 1.8) cTmp.setRGB(0.28, 0.48, 0.25);
      else if (alt < 3.1) cTmp.setRGB(0.39, 0.38, 0.35);
      else cTmp.setRGB(0.88, 0.91, 0.94);
    } else {
      const alt = avgR - spec.radiusM;
      if (alt < -0.3) cTmp.setRGB(0.36, 0.34, 0.38);
      else if (alt < 0.8) cTmp.setRGB(0.52, 0.50, 0.54);
      else cTmp.setRGB(0.68, 0.65, 0.62);
    }

    triVerts.set([ax, ay, az, bx, by, bz, cx, cy, cz], t * 3);
    for (let k = 0; k < 3; k++) {
      triColors[(t + k) * 3] = cTmp.r;
      triColors[(t + k) * 3 + 1] = cTmp.g;
      triColors[(t + k) * 3 + 2] = cTmp.b;
    }
  }

  visualGeo.setAttribute("position", new THREE.BufferAttribute(triVerts, 3));
  visualGeo.setAttribute("color", new THREE.BufferAttribute(triColors, 3));
  visualGeo.computeVertexNormals();

  return {
    spec,
    geometry: visualGeo,
    vertices: verticesArr,
    indices: indicesArr,
  };
}
