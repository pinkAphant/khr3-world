export {
  MAP_SIZE,
  GRID_RES,
  VERTS,
  WATER_LEVEL,
  C12_ROAD_HALF_WIDTH,
  TRACK_HALF_WIDTH,
  SeededNoise2D,
  sanitizeSeed,
  randomSeed,
  createSplineRoadLike,
  generateDefaultRoadNodes,
  evaluateBaseHeight,
  buildKolmogorovTerrain,
  buildRoadRibbonGeometry,
  type RoadNode2D,
  type ZonePlacement,
  type ClutterInstance,
  type BuiltTerrain,
} from "./core/kolmogorov";

export {
  evaluateWaveDisplacement,
  sampleSubmersionDepth,
  stepCustomGravityBuoyancy,
  type WaterSurfaceSpec,
  type BuoyantProxy,
} from "./core/water";

export {
  getPlanetoidSpecs,
  evaluateMultiPlanetGravity,
  buildPlanetoidMesh,
  type PlanetoidSpec,
  type BuiltPlanetoidMesh,
} from "./core/planetoids";

export type {
  MapTopology,
  ShaderStyle,
  ZoneCode,
  MapOp,
  NetMessage,
} from "./types/protocol";
