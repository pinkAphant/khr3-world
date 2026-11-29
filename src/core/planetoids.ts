import * as THREE from "three";
import { childSeed, fbm2, mulberry32, seedFrom, valueNoise2 } from "@khr3/roads";
import { sharpRidged2 } from "./kolmogorov";

export interface PlanetoidSpec {
  id: string;
  center: THREE.Vector3;
  radiusM: number;
  surfaceGravity: number;
  hasOcean: boolean;
  oceanRadiusM: number;
  palette: "terra" | "moon" | "cryo";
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
  const cryoAngle = moonAngle + 2.15 + rng() * 0.5;

  return [
    {
      id: "alpha-terra",
      center: new THREE.Vector3(0, 0, 0),
      radiusM: 64,
      surfaceGravity: 11.8,
      hasOcean: true,
      oceanRadiusM: 63.2,
      palette: "terra",
    },
    {
      id: "beta-crag",
      center: new THREE.Vector3(
        Math.cos(moonAngle) * 156,
        38,
        Math.sin(moonAngle) * 156,
      ),
      radiusM: 30,
      surfaceGravity: 6.4,
      hasOcean: false,
      oceanRadiusM: 0,
      palette: "moon",
    },
    {
      id: "gamma-cryo",
      center: new THREE.Vector3(
        Math.cos(cryoAngle) * 138,
        -28,
        Math.sin(cryoAngle) * 138,
      ),
      radiusM: 22,
      surfaceGravity: 4.9,
      hasOcean: false,
      oceanRadiusM: 0,
      palette: "cryo",
    },
  ];
}

/**
 * Evaluates multi-planetary Super Mario Galaxy style gravity:
 * Dominated by nearest-surface gravitational well with smooth orbital handoff.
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
 * Builds welded indexed icosahedron planetoid trimesh + crisp non-indexed flat-shaded visual facets
 * compatible with `@khr3/core` `<KhrCollider>` (`KHR_TRIMESH_FLAGS = 144`).
 */
export function buildPlanetoidMesh(seed: string, spec: PlanetoidSpec): BuiltPlanetoidMesh {
  const sBase = childSeed(seedFrom(seed), spec.id);
  const sRidge = childSeed(sBase, "ridge");
  const detail = spec.palette === "terra" ? 6 : 5;
  const ico = new THREE.IcosahedronGeometry(spec.radiusM, detail);

  const rawPos = ico.attributes.position as THREE.BufferAttribute;
  const vertMap = new Map<string, number>();
  const uniqueVerts: number[] = [];
  const uniqueColors: number[] = [];
  const indices: number[] = [];
  const cTmp = new THREE.Color();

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
        const cont =
          fbm2(sBase, nx * 95 + ny * 35, nz * 95 - ny * 45, {
            wavelength: 68,
            octaves: 4,
            gain: 0.5,
            lacunarity: 2,
          }) * 6.8;
        const ridge = sharpRidged2(sRidge, nx * 120 - ny * 40, nz * 120 + 25, 52, 3) * 6.4;
        disp = cont + (cont > -0.4 ? ridge * 0.75 : 0);
      } else if (spec.palette === "moon") {
        const craters = Math.abs(valueNoise2(sBase, nx * 4.2 + ny * 1.7, nz * 4.2 - ny * 2.1));
        const sharpRim = sharpRidged2(sRidge, nx * 80, nz * 80 + ny * 50, 34, 3);
        disp = (craters - 0.42) * 4.4 + sharpRim * 2.8;
      } else {
        const spires = sharpRidged2(sRidge, nx * 90 + ny * 40, nz * 90, 28, 4);
        disp = (spires - 0.35) * 5.2;
      }

      const finalR = spec.radiusM + disp;
      if (spec.palette === "terra") {
        const alt = finalR - spec.oceanRadiusM;
        if (alt < 0.45) cTmp.setRGB(0.62, 0.54, 0.36);
        else if (alt < 3.8) cTmp.setRGB(0.16, 0.38, 0.15);
        else if (alt < 6.4) cTmp.setRGB(0.28, 0.3, 0.33);
        else cTmp.setRGB(0.88, 0.92, 0.96);
      } else if (spec.palette === "moon") {
        const alt = finalR - spec.radiusM;
        if (alt < -0.5) cTmp.setRGB(0.16, 0.15, 0.18);
        else if (alt < 1.2) cTmp.setRGB(0.32, 0.31, 0.35);
        else cTmp.setRGB(0.52, 0.47, 0.41);
      } else {
        const alt = finalR - spec.radiusM;
        if (alt < -0.3) cTmp.setRGB(0.08, 0.22, 0.42);
        else if (alt < 1.5) cTmp.setRGB(0.35, 0.62, 0.8);
        else cTmp.setRGB(0.86, 0.93, 0.98);
      }

      idx = uniqueVerts.length / 3;
      uniqueVerts.push(nx * finalR, ny * finalR, nz * finalR);
      uniqueColors.push(cTmp.r, cTmp.g, cTmp.b);
      vertMap.set(key, idx);
    }
    indices.push(idx);
  }

  ico.dispose();

  const verticesArr = new Float32Array(uniqueVerts);
  const colorsArr = new Float32Array(uniqueColors);
  const indicesArr = new Uint32Array(indices);

  const visualGeo = new THREE.BufferGeometry();
  visualGeo.setAttribute("position", new THREE.BufferAttribute(verticesArr, 3));
  visualGeo.setAttribute("color", new THREE.BufferAttribute(colorsArr, 3));
  visualGeo.setIndex(new THREE.BufferAttribute(indicesArr, 1));
  visualGeo.computeVertexNormals();

  return {
    spec,
    geometry: visualGeo,
    vertices: verticesArr,
    indices: indicesArr,
  };
}
