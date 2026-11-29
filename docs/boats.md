# Boats & Shipyard Workbench Handoff (`boats.md`)

## Existing Stack & Builder Pattern (Match `threejs-khr-garage` & `threejs-khr-house`)
- **`threejs-khr-garage` Pattern (Vehicles)**:
  - **Build Mode**: Procedural paper-shell / parametric hull CAD with live part offsets and semantic roles.
  - **Trace Mode**: Ring-sequence cross-section shell tracer (`RING_SEQUENCE`-style lofted station ribs from bow to transom).
  - **Paint / Import Mode**: Universal mesh/CAD/GLB/USDZ (`tinyusdz`) import gate (`+Z` forward, `[1, 1, 1]` scale, SI metres) + `three-mesh-bvh` 3D face paintbrush segmentation into semantic boat parts (`hull`, `keel`, `rudder`, `outboard_prop`, `cabin_door`, `cleat`, `seat`) -> auto-rigging into `KHR_physics_rigid_bodies`.
  - **Test Pad Mode**: Live `<PhysicsWorld>` wave tank with buoyancy, X-ray CoM / center-of-buoyancy / metacenter overlays, `dcStyle` Dreamcast shader toggle, breakaway slug testing (`KhrBreakawaySpec`), and strict `.glb` validation report -> `exportKhrGlb`.
- **`threejs-khr-house` Pattern (Modular Rafts / Houseboats)**:
  - Invisible socket-face / gunwale edge-strip raycast colliders (`raycast` directly on socket quads, `raycast={() => null}` on `LineSegments`, `e.stopPropagation()` on `onPointerOver`) for snapping pontoons, deck tiles, cabins, helms, and outboard mounts with zero distance-heuristic guessing.
- **`@pinkaphant/ecctrl` & `@khr3/core` Runtime Primitives Already Built**:
  - `<Ecctrl>` **already** supports walking on pitching/heaving boat decks with two-way physical weight transfer (`followPlatform`, `applyCounterMass`, `applyCounterMoveImp`, `applyCounterJumpImp` are on by default).
  - `<EcctrlVehicle>` + `<ThrustPropeller>` + `CurveLUT` (`@pinkaphant/ecctrl/curves`) + `<KhrAssembly>` (`revolute` rudders/hatches/outboards, `KhrBreakawaySpec` breakable panels) + `@pinkaphant/kolmo/ecs` (`resolveVehicleSockets`, `useVehicleEntity`, `usePilotDriver`, `kolmoActions.boardVehicle` / `exitVehicle` / `flipVehicleUpright` aligned to `upAxis`).
  - Exact lumped mass & principal inertia (`computeShapeInertia`, `computeLumpedMassProps`, `jacobiPrincipalInertia`) in `@khr3/core`.

## Subsystems to Research & PoC
1. **glTF 2.0 Watercraft Extension / Node Schema (`@khr3/core` Compatible)**
   - Displacement proxy colliders (`buoyancy_hull` / `pontoon_*` `KHR_implicit_shapes` or `convexHull` nodes) decoupled from render meshes and dry collision hulls.
   - Hydrodynamic Foil & Propulsion specs serialized with `KhrCurveData` LUTs:
     - **Submerged Propellers / Waterjets**: Submersion-gated thrust (zero water thrust when airborne over waves), cavitation curve, reverse bucket, and outboard yawgimbal (`revolute` joint or thrust vectoring).
     - **Keel, Chine & Rudder Foils**: Lift/drag polars (`CurveData` angle-of-attack -> `C_L`, `C_D`) generating lateral resistance and turning torque proportional to water-relative flow velocity `(v_body - u_water)`.
     - **Planing Strakes**: Dynamic hydrodynamic lift transitions from Archimedes displacement hull to planing speedboat.
2. **Metacentric Stability & Static Trim Solver (Build-Time Validation)**
   - Mirror `@khr3/core/vehicle`'s `solveWheelLoads` with a build-time `solveHydrostaticEquilibrium(bundle, fluidDensity)` solver computing draft depth, static pitch/roll trim, center of buoyancy `B`, center of mass `G`, and transverse metacentric height `GM_T`—flagging top-heavy capsizing rigs inside the Shipyard Workbench before `.glb` export.
3. **Runtime `<KhrWatercraft>` / `useWatercraft` Brick**
   - Stateless runtime driver mounting `KhrAssetBundle` bodies/joints and applying per-step hydrostatics + foil/propeller impulses inside `<PhysicsWorld>`, controllable by `@pinkaphant/kolmo`'s existing `usePilotDriver` / `VehicleTrait` (`seat` / `exit` sockets).

## Known Pitfalls
- Isotropic Rapier `linearDamping` causes boats to drift sideways through turns; lateral keel/chine lift-drag polars in hull-local coordinates are mandatory.
- Applying un-gated propeller thrust when a wave trough exposes the prop launches boats unrealistically into orbit; scale thrust by prop disk submersion fraction `[0, 1]`.
- Internal collider contacts between modular welded pontoon/deck pieces destabilize Rapier joints unless `notCollideWithSystems` / `ATTACHED_PANEL_INTERACTION_GROUPS` are set.

---

## Google Search Grounding Prompt (Copy-Paste)

> Act as a Principal Naval Physics and CAD Tooling Architect. Using Google Search grounding against current real-time game hydrodynamics (GDC talks on *Sea of Thieves*, *Just Cause 3/4*, *Valheim*, Facepunch *Rust* tugboats/modular boats, *Stormworks*), Three.js (`three-mesh-bvh`, `WebGPURenderer`, `three/tsl`), Rapier3D (`@dimforge/rapier3d-compat`), `@pinkaphant/ecctrl` (`Ecctrl` two-way `followPlatform`/`applyCounterMass`, `ThrustPropeller`, `CurveLUT`), and Khronos `KHR_physics_rigid_bodies` / `KHR_implicit_shapes`, produce a technical specification and PoC design for:
>
> 1. A Shipyard CAD & Importer Workbench (mirroring a 4-mode procedural shell / station-rib loft tracer / `three-mesh-bvh` face-paintbrush part segmenter / live wave-tank test pad workflow) that exports validated SI-unit `.glb` watercraft with exact principal inertia and build-time hydrostatic equilibrium (`draft`, `CoM`, `CoB`, transverse metacentric height `GM_T`) validation.
> 2. A modular raft/houseboat snap builder using invisible raycasted socket-face colliders and compound/jointed `KHR_physics_rigid_bodies` assemblies.
> 3. A 60 Hz Rapier3D hydrodynamics model covering displacement-to-planing hull forces, wave slamming damping, submersion-gated propellers/waterjets, and `CurveLUT`-driven keel/rudder lift-drag polars relative to wave orbital + river flow velocity.
>
> Cite concrete naval architecture equations adapted for real-time rigid-body solvers, GDC references, and explicit Rapier3D numerical stability pitfalls.
