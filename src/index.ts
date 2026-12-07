export {
  CHUNK_SIZE,
  CHUNK_SEGMENTS,
  CHUNK_VERTS,
  ISLAND_DIAMETER,
  ISLAND_CHUNK_SIZE,
  ISLAND_CHUNK_SEGMENTS,
  WATER_LEVEL,
  LAKE_WATER_LEVEL,
  OASIS_WATER_LEVEL,
  ISLAND_CAMERA_PRESETS,
  C12_ROAD_HALF_WIDTH,
  TRACK_HALF_WIDTH,
  sanitizeSeed,
  randomSeed,
  gradNoise2D,
  sharpRidged2,
  closedRoadFromPoints,
  createHighwayWindowRoad,
  evaluateInfiniteHighwayX,
  evaluateInfiniteHighwayY,
  generateDefaultRoadNodes,
  evaluateWildLand,
  buildKolmogorovWorld,
  buildRoadRibbonGeometry,
  ingestWorkerStreamedChunk,
  type BuildKolmogorovOptions,
  type IslandFocusId,
  type InlandWaterBody,
  type RoadNode2D,
  type ZonePlacement,
  type ClutterInstance,
  type TerrainChunkBuilt,
  type CausewaySpan,
  type BuiltWorld,
} from "./core/kolmogorov";

export {
  FlatSpatialGrid,
  sminPoly,
  type SmoothMinOut,
} from "./core/spatialGrid";

export {
  FOREVER_SECTOR_LEN,
  sampleRoadPoints,
  createPeriodicSplineRoad,
  createHermiteChainRoad,
  generateIslandRingNodes2D,
  buildIslandRingNetwork,
  evaluateForeverSectorGate,
  evaluateForeverCorridor,
  buildForeverRoadNetwork,
  buildNetworkRibbonGeometry,
  buildSplitGoreGeometry,
  type HermiteNode3D,
  type RoadSamplePoint,
  type RoadBranchBuilt,
  type RoadSplitGoreSpec,
  type RoadSignInstance,
  type BuiltRoadNetwork,
  type ForeverGateState,
  type CorridorProfile,
} from "./core/roadNetwork";

export {
  OCEAN_CASCADES,
  evaluateTrochoidalWave,
  evaluateWaveDisplacement,
  sampleSubmersionDepth,
  stepCustomGravityBuoyancy,
  stepWatercraftHydrodynamics,
  type TrochoidalCascade,
  type WaveSample,
  type WaterSurfaceSpec,
  type BuoyantProxy,
  type WatercraftControlInput,
} from "./core/water";

export {
  getPlanetoidSpecs,
  evaluateMultiPlanetGravity,
  buildPlanetoidMesh,
  type PlanetoidSpec,
  type BuiltPlanetoidMesh,
} from "./core/planetoids";

export {
  MATH_CAR_SPECS,
  MATH_CAR_TUNE,
  createMathCarTemplateBundle,
  acquireMathCarInstance,
  buildParametricSpeedboatGroup,
  buildExplorerSuitGroup,
  type MathCarInstance,
} from "./core/mathCar";

export {
  KHR_HEIGHTFIELD_FLAGS,
  transposeHeightfieldForRapier,
  sampleRapierHeightfield,
  createHeightfieldGeometry,
  type HeightfieldLayout,
} from "./core/heightfield";

export type {
  MapTopology,
  ZoneCode,
  MapOp,
  NetMessage,
} from "./types/protocol";
