/**
 * `@khr3/world/terrain`: the focused terrain library.
 * Seeded wild-land height per topology, roads coupled to terrain (via `@khr3/roads`),
 * geology, Rapier heightfields, water and multi-planetoid gravity.
 * Zero city, zoning, silo, ECS, networking or Kolmo code.
 */
export * from "./core/terrainField";
export * from "./core/roadNetwork";
export * from "./core/geologySplines";
export * from "./core/spatialGrid";
export * from "./core/spatialIndex";
export * from "./core/heightfield";
export * from "./core/water";
export * from "./core/planetoids";
export * from "./core/c12Basis";
export * from "./core/topologies/noise";
export {
  evaluateIslandGeologyFast,
  type IslandEvalOut,
} from "./core/topologies/island";
export {
  evaluateDesertBasinFloorFast,
  evaluateForeverMacroHorizonFast,
  evaluateHighwayWildLandFast,
} from "./core/topologies/highway";
export { evaluateRacetrackWildLandFast, generateRacetrackRoadNodes } from "./core/topologies/racetrack";
export { evaluateC12WildLandFast, generateC12RoadNodes } from "./core/topologies/c12";
export { KhrHeightfield } from "./scene/KhrHeightfield";
