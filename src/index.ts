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
  getIslandTectonicMassif,
  evaluateTectonicMassifRelief,
  getIslandAlpineRiver,
  buildRiverRibbonGeometry,
  createFacetedCliffOutcropGeometry,
  generateWorldCliffOutcrops,
  type CirqueBasinSpec,
  type IslandTectonicMassif,
  type RiverSampleNode,
  type RiverCarveHit,
  type IslandRiverSpline,
  type CliffOutcropInstance,
} from "./core/geologySplines";

export {
  evaluateCraterProfile,
  applyValheimBrushToChunk,
  applyCraterToChunk,
  syncChunkRapierColumnHeights,
  solveC12StructuralCollapse,
  solveRciCraterDestruction,
  type CraterSample,
  type ChunkGridSpec,
  type CollapsedDebrisPiece,
  type C12CollapseResult,
  type RciDebrisFragment,
  type RciCraterDestructionResult,
} from "./core/destruction";

export {
  evaluateSafePlanarCameraFloor,
  clampCameraOutsidePlanetoids,
  clampOrbitCameraAndTarget,
} from "./core/cameraGuard";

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
  patchHeightfieldGeometryRegion,
  type HeightfieldLayout,
  type DirtyGridRegion,
} from "./core/heightfield";

export {
  evaluatePacejkaMagic,
  compilePacejkaToCurveData,
  HYPERCAR_DRY_LNG_CURVE,
  HYPERCAR_DRY_LAT_CURVE,
  STREET_DRIFT_90S_LNG_CURVE,
  STREET_DRIFT_90S_LAT_CURVE,
  OFFROAD_6X6_AT_LNG_CURVE,
  OFFROAD_6X6_AT_LAT_CURVE,
  GRAVEL_RALLY_LNG_CURVE,
  GRAVEL_RALLY_LAT_CURVE,
  WET_ASPHALT_LNG_CURVE,
  WET_ASPHALT_LAT_CURVE,
  SNOW_ICE_LNG_CURVE,
  SNOW_ICE_LAT_CURVE,
  W16_QUAD_TURBO_TORQUE_CURVE,
  NA_SCREAMER_TORQUE_CURVE,
  HEAVY_TURBO_DIESEL_TORQUE_CURVE,
  EV_DIRECT_DRIVE_TORQUE_CURVE,
  HYPERCAR_GT_STEER_CURVE,
  HEAVY_6X6_ANTI_ROLLOVER_STEER_CURVE,
  STREET_DRIFT_COUNTERSTEER_CURVE,
  ECCTRL_SURFACE_PRESETS,
  GARAGE_SETUP_PRESETS,
  GARAGE_SETUP_ORDER,
  applyGarageSetupToBundle,
  resolveWorldSurfacePreset,
  type PacejkaMagicParams,
  type EcctrlSurfacePresetId,
  type EcctrlSurfacePreset,
  type GarageSetupPresetId,
  type GarageSetupPreset,
} from "./core/ecctrlPresets";

export {
  KOLMO_SILO_ORDER,
  KOLMO_SILO_META,
  MARINA_SPEEDBOAT_PROXIES,
  MELEE_CYCLE_DURATION_S,
  classifyKhrSiloBundle,
  solveHydrostaticEquilibrium,
  createMarinaSpeedboatBundle,
  createHangarVtolBundle,
  createArmoryCarbineBundle,
  createMeleeShockBladeBundle,
  createProvingRangeTargetBundle,
  createBreakableSupplyCrateBundle,
  acquireBuiltInSiloBundle,
  evaluateMeleeSwingKinematics,
  computeKineticSlugImpulse,
  computeSiloHubLayout,
  exportSiloBundleToGlb,
  type KolmoSiloKind,
  type KolmoMountRuntime,
  type KolmoSiloMeta,
  type KolmoSiloClassification,
  type HullBuoyancyStation,
  type HydrostaticEquilibriumReport,
  type MeleeSwingPose,
  type SiloStationPose,
  type SiloHubLayout,
} from "./core/kolmoSilos";

export {
  CURATED_PUBLIC_GLB_CATALOG,
  applyKolmoFlatStyle,
  inspectWorldGlbBytes,
  finalizeWorldGlbMount,
  fetchPublicWorldGlb,
  ingestSiloGlbBytes,
  type CuratedPublicGlbEntry,
  type StagedWorldGlb,
  type WorldGlbMountOptions,
} from "./core/siloLoader";

export {
  ecsWorld,
  WorldImpulseTrait,
  DebrisFragmentTrait,
  applyWorldImpulse,
  clearAllDebris,
} from "./ecs/world";

export {
  quantizeRgb555BayerBuffer,
  createFlatTerrainMaterial,
  createOceanWaterMaterial,
  createRiverWaterMaterial,
  createInlandWaterMaterial,
} from "./shaders/dcps2Terrain";

export {
  RCI_CELL_METRES,
  RCI_STREET_METRES,
  RCI_MIN_CELLS,
  RCI_DEFAULT_TAP_CELLS,
  RCI_MAX_CELLS,
  getC12CyclotomicBasis,
  snapRoadTangentToC12Yaw,
  snapRciZoneBoxToC12,
  computeZoneStreetTileLines,
  buildRciZonePreviewLayout,
  planRciZoneNetwork,
  type C12CyclotomicBasis,
  type SnappedRciZoneBox,
  type RciZoneOpInput,
  type RciGlbPlacement,
  type RciColliderBox,
  type RciLotOverlayDecal,
  type PlannedRciNetwork,
  type RciPreviewCell,
} from "./core/rciZoning";

export {
  CITY_PRESET_ORDER,
  CITY_PRESET_LABELS,
  compileSplitGrammarBuilding,
  getCityPresetGridDimensions,
  generateProceduralCity,
  type SplitGrammarKind,
  type SplitGrammarBuildingSpec,
  type CompiledBuildingOutput,
  type CityPadSpec,
  type CityFunctionSpec,
  type GeneratedCityResult,
} from "./core/cityGenerator";

export {
  buildWorldExportScene,
  exportWorldToKhrGlb,
  type WorldExportSceneBuilt,
} from "./scene/GlbWorldExporter";

export type {
  MapTopology,
  ValheimBrushMode,
  PiecePoseJSON,
  ZoneCode,
  RciArchetype,
  CityPresetId,
  RciStyleFilter,
  MapOp,
  NetMessage,
} from "./types/protocol";

export { KhrHeightfield, type KhrHeightfieldProps } from "./scene/KhrHeightfield";
