# `@khr3/roads` API Reference

`@khr3/roads` provides zero-dependency, deterministic spline-first road generation, road-conformed terrain heightfields with adaptive slope shoulders, and frontage lot layout for `@khr3/c12` settlements, `@khr3/core`, and `@pinkaphant/kolmo`.

---

## Import Paths

```ts
import {
  // Splines & roads
  growRoad,
  roadFromPoints,
  maxGrade,

  // Terrain & heightfields
  makeTerrain,
  sampleRapierHeightfield,
  sampleHeightfield,
  transposeHeightfield,
  SHOULDER_K,

  // Frontage lots
  frontage,

  // Deterministic PRNG & noise
  mulberry32,
  seedFrom,
  childSeed,
  valueNoise2,
  fbm2,

  // Types
  type V3,
  type Road,
  type RoadSample,
  type GrowRoadOptions,
  type Terrain,
  type TerrainOptions,
  type NearestOnRoad,
  type FrontageLot,
  type FrontageOptions,
  type FbmOptions,
  type Rng,
} from "@khr3/roads";
```

---

## Core Functions

| Function | Signature | Description |
| --- | --- | --- |
| `growRoad` | `(seed: number, opts: GrowRoadOptions) => Road` | Grows a seeded centripetal Catmull-Rom road resampled by arc length with bounded horizontal curvature (`maxTurn`) and vertical grade (`maxGrade`). |
| `roadFromPoints` | `(points: readonly V3[], halfWidth: number, step?: number) => Road` | Constructs an arc-length-resampled centripetal Catmull-Rom `Road` through authored 3D control points. |
| `maxGrade` | `(road: Road) => number` | Computes the maximum $|\Delta y / \Delta s|$ grade across consecutive samples. |
| `makeTerrain` | `(seed: number, road: Road, opts: TerrainOptions) => Terrain` | Builds a continuous terrain surface whose height equals exact road height across `halfWidth + verge` and blends into fractal FBM wild land with shoulder slope bounded by `maxSlope`. |
| `sampleRapierHeightfield` | `(t: Terrain, origin: V3, size: number, n: number, out?: Float32Array) => Float32Array` | Samples `(n + 1) * (n + 1)` elevations over `[origin[0], origin[0] + size] × [origin[2], origin[2] + size]` in **Rapier column-major** order (`out[xCol * (n + 1) + zRow]`). Pass directly to `@khr3/core` `<KhrHeightfield>`, `@pinkaphant/kolmo` `<Terrain>`, or `RAPIER.ColliderDesc.heightfield`. |
| `sampleHeightfield` | `(t: Terrain, origin: V3, size: number, n: number, out?: Float32Array) => Float32Array` | Samples `(n + 1) * (n + 1)` elevations in **row-major** order (`out[zRow * (n + 1) + xCol]`), matching Three.js `PlaneGeometry` vertex order. |
| `transposeHeightfield` | `(grid: ArrayLike<number>, n: number, out?: Float32Array) => Float32Array` | Transposes an `(n + 1) * (n + 1)` grid between row-major and Rapier column-major order. |
| `frontage` | `(road: Road, opts: FrontageOptions) => FrontageLot[]` | Emits road-facing building lots along `"left"` and/or `"right"` sides of `road` at `halfWidth + setback`. |
| `seedFrom` | `(text: string \| number) => number` | Hashes a string or number into an unsigned 32-bit seed (FNV-1a). |
| `childSeed` | `(seed: number, salt: string) => number` | Derives an independent deterministic child seed per subsystem. |
| `mulberry32` | `(seed: number) => () => number` | Fast deterministic 32-bit PRNG yielding floats in `[0, 1)`. |
| `valueNoise2` / `fbm2` | `(seed, x, z, opts?) => number` | $C^2$-continuous 2D value noise and multi-octave FBM in `[-1, 1]`. |

---

## Heightfield Layout Note (Rapier vs Three.js `PlaneGeometry`)

Rapier 0.19 `ColliderDesc.heightfield(nrows, ncols, heights, { x: size, y: 1, z: size })` indexes `heights` **column-major** (`xCol * (nrows + 1) + zRow`) and centers the collider at the rigid body's `[cx, 0, cz]` (`origin = [cx - size / 2, 0, cz - size / 2]`).

```tsx
// Centered at world [0, 0, 0] spanning [-200, +200] x [-200, +200]:
const heights = sampleRapierHeightfield(terrain, [-200, 0, -200], 400, 128);
// Use directly with @pinkaphant/kolmo <Terrain> or @khr3/core <KhrHeightfield>:
<Terrain heights={heights} segments={128} size={[400, 400]} position={[0, 0, 0]} />
```

---

## Frame & Units

- **SI Right-Handed Frame**: `1.0 unit === 1.0 metre`, `+Y` up, `+Z` forward (heading `0` faces `+Z`; positive heading turns `+Z` toward `+X`).
