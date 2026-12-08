# `@khr3/world`

Coupled spline-road, continuous island/highway terrain, trochoidal ocean hydrodynamics, multi-planetoid gravity, and analytical $C^1/C^2$ parametric GT car (`KHR-GT380`) library for `@khr3/core`, `@khr3/roads`, `@khr3/c12`, and `@pinkaphant/ecctrl`.

- **SI Right-Handed Frame**: `1.0 = 1.0 m`, `+Y` up, `+Z` forward, `+X` left, unit `[1, 1, 1]` node scale.
- **Entrypoint**: [`src/index.ts`](./src/index.ts)

## Modules & Exports

- **Kolmogorov World & Infinite Highway (`src/core/kolmogorov.ts`)**:
  - `CHUNK_SIZE`, `CHUNK_SEGMENTS`, `C12_ROAD_HALF_WIDTH`, `TRACK_HALF_WIDTH`, `WATER_LEVEL`, `ISLAND_CAMERA_PRESETS`
  - `createHighwayWindowRoad`, `evaluateInfiniteHighwayX`, `evaluateInfiniteHighwayY`, `closedRoadFromPoints`, `generateDefaultRoadNodes`, `evaluateWildLand`, `buildKolmogorovWorld`, `buildRoadRibbonGeometry`, `ingestWorkerStreamedChunk`
- **Hermite & Forever Spline Networks (`src/core/roadNetwork.ts`)**:
  - `FOREVER_SECTOR_LEN`, `sampleRoadPoints`, `createPeriodicSplineRoad`, `createHermiteChainRoad`, `generateIslandRingNodes2D`, `buildIslandRingNetwork`, `evaluateForeverSectorGate`, `evaluateForeverCorridor`, `buildForeverRoadNetwork`, `buildNetworkRibbonGeometry`, `buildSplitGoreGeometry`
- **Spatial Indexing & Smooth Min (`src/core/spatialGrid.ts`)**:
  - `FlatSpatialGrid`, `sminPoly`
- **Trochoidal Waves & Watercraft Hydrodynamics (`src/core/water.ts`)**:
  - `OCEAN_CASCADES`, `evaluateTrochoidalWave`, `evaluateWaveDisplacement`, `sampleSubmersionDepth`, `stepCustomGravityBuoyancy`, `stepWatercraftHydrodynamics`
- **Multi-Planetoid Gravity & Meshes (`src/core/planetoids.ts`)**:
  - `getPlanetoidSpecs`, `evaluateMultiPlanetGravity`, `buildPlanetoidMesh`
- **Analytical Station-Rib Math Car & Vessels (`src/core/mathCar.ts`)**:
  - `MATH_CAR_SPECS`, `MATH_CAR_TUNE`, `createMathCarTemplateBundle` ($C^1/C^2$ lofted coupe + concentric `LatheGeometry` radial tires with `0.000 mm` runout), `acquireMathCarInstance`, `buildParametricSpeedboatGroup`, `buildExplorerSuitGroup`
- **Pacejka Magic Formula & Ecctrl Dynamics Curves (`src/core/ecctrlPresets.ts`)**:
  - `evaluatePacejkaMagic`, `compilePacejkaToCurveData`, 15 calibrated 8-knot monotone Hermite `KhrCurveData` presets, `GARAGE_SETUP_PRESETS`, `ECCTRL_SURFACE_PRESETS`, `applyGarageSetupToBundle`, `resolveWorldSurfacePreset`
- **Kolmo Multi-Silo Runtime, Hydrostatics & `.GLB` Gate Loader (`src/core/kolmoSilos.ts`, `src/core/siloLoader.ts`)**:
  - `classifyKhrSiloBundle`, `solveHydrostaticEquilibrium` ($GM_T$), `createMarinaSpeedboatBundle`, `createHangarVtolBundle`, `createArmoryCarbineBundle`, `createMeleeShockBladeBundle`, `createProvingRangeTargetBundle`, `createBreakableSupplyCrateBundle`, `exportSiloBundleToGlb`, `ingestSiloGlbBytes`
- **Cross-Repo Engineering Handoff**: [`docs/kolmo-handoff.md`](./docs/kolmo-handoff.md)

## Scripts

```sh
npm test
npm run typecheck
npm run build
npm run pack:dry
```
