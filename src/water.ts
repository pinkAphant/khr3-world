/**
 * @khr3/world/water: waves, hydrostatics and buoyancy for rigid bodies. No React, Rapier or ecctrl import: the
 * core only needs a body shaped like Rapier's `RigidBody`, and the one package it imports is `three`, for its convex
 * hull builder. It needs no DOM and runs under plain Node, which is how its tests run it. The React hooks are in
 * `@khr3/world/water/react`.
 */

export type { QuatLike, Vec3Like } from "./water/math";
export {
    WaveField,
    WaveSample,
    createWaveSpectrum,
    type WaveComponent,
    type WaveFieldOptions,
    type WaveSpectrumOptions,
    type WaveUniforms,
} from "./water/waves";
export {
    ClipScratch,
    Submerged,
    buildCells,
    cellSubmerged,
    clipPolyhedron,
    sphereSubmerged,
    totalVolume,
    type BuildCellsOptions,
    type HydroCell,
    type HydroShape,
    type HydroShapeEntry,
    type Polyhedron,
} from "./water/hydro";
export {
    WaterSurfaceSample,
    createFlatSurface,
    createSphereSurface,
    createWaveSurface,
    type FlatSurfaceOptions,
    type SphereSurfaceOptions,
    type WaterBounds,
    type WaterCurrent,
    type WaterSurface,
    type WaveSurfaceOptions,
} from "./water/surface";
export {
    BuoyancySolver,
    BuoyancyStats,
    RAPIER_SHAPE_TYPE,
    cellsFromRapierBody,
    resolveBuoyancyOptions,
    uniformGravity,
    type BuoyancyBody,
    type BuoyancyDrag,
    type BuoyancyOptions,
    type GravityFn,
    type RapierBodyShapes,
    type RapierColliderLike,
    type ResolvedBuoyancyOptions,
} from "./water/solver";
export {
    BuoyancyController,
    type BuoyancyControllerOptions,
    type WaterBody,
    type WaterWorld,
} from "./water/controller";
