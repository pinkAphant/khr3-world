# Water Engine & Authoring Spec Handoff (`water.md`)

## Existing Stack Contracts (Do Not Reinvent)
- **SI Frame (`@khr3/core`)**: Right-handed `1.0 unit === 1.0 m`, `+Y` up (or radial `-gravityDir` under custom gravity), `+Z` forward, baked unit scale `[1, 1, 1]`, strict `KhrValidationError` validation (zero silent fallbacks).
- **Custom Gravity (`@pinkaphant/ecctrl/gravity`)**: `useCustomGravity` (`setGravityField((bodyPos) => vec)` reading mutable refs with `<PhysicsWorld gravity={[0, 0, 0]}>`, plus `applyGravityField(body, world.timestep)`). Buoyancy must query local `gravityDir` / `gravityMag` from `useCustomGravity.getState().gravityField(pos)` rather than hardcoding `(0, -9.81, 0)` so planar oceans, rivers, and spherical/cylindrical custom-gravity water shells share one hydrostatic law: `F_buoyancy = -rho_fluid * V_submerged * g_local(pos)`.
- **Character & Moving-Surface Coupling (`@pinkaphant/ecctrl`)**: `<Ecctrl>` already runs ShapeCast ground detection and applies two-way `followPlatform`, `applyCounterMass`, `applyCounterMoveImp`, and `applyCounterJumpImp` onto floating bodies; swimming/wading should compose cleanly alongside `<Ecctrl>` state without wrapping `<Ecctrl>`. Any Rapier water-volume sensor `RigidBody` **must** set `userData={{ ecctrl: { excludeRay: true } } satisfies EcctrlUserDataType}` on the **parent `RigidBody`** (Ecctrl's cast filter checks `collider.parent()?.userData`, not collider userData) so `<Ecctrl>` and `<ShapeCastWheel>` never stand or drive on top of water triggers.
- **Curves & Time (`@pinkaphant/ecctrl/curves`, `@pinkaphant/ecctrl/time`)**: `CurveData` / `bakeCurveLUT` / `evaluateCurveLUT` already exist for authoring non-linear drag, depth-absorption, and wave-steepness LUTs serialized in `.glb` extras.
- **glTF Export/Import (`@khr3/core`)**: `exportKhrGlb` / `patchGlbJsonChunk` / `loadKhrGlb` / `useKhrGlb` + exact mass/inertia solvers (`computeShapeInertia`, `jacobiPrincipalInertia`, `computeLumpedMassProps`).

## Subsystems to Research & PoC
1. **Deterministic Shared Wave & Flow Evaluator (WebGPU TSL + CPU/WASM)**
   - Identical wave elevation `h(x, t)`, surface normal `n(x, t)`, and flow velocity `u_flow(x, t)` evaluated in `three/tsl` `NodeMaterial` on GPU (`WebGPURenderer`) and synchronously in TypeScript/WASM for 60 Hz Rapier sub-volume buoyancy queries.
   - Support planar infinite oceans, bounded lake volumes, spline-carved rivers with flow maps, and equipotential water shells perpendicular to `useCustomGravity` fields.
2. **Sub-Volume / Clipped-Hull Hydrostatics & Anisotropic Drag**
   - Evaluate submerged volume and center-of-buoyancy directly against `@khr3/core` `KhrColliderShape` primitives (`box`, `sphere`, `cylinder`, `capsule`, `convexHull`) rather than unstable point springs.
   - Added-mass clamping and velocity-relative linear + quadratic drag so light debris and heavy hulls both remain rock-solid at `dt = 1/60` in Rapier WASM.
3. **Scalable Aesthetic Tiers (`WebGPURenderer` + `TSL` + Ray Tracing)**
   - **Retro+ Tiers (`dcStyle` Dreamcast++ / N64++ / PSX++ / PS2+HDR)**: Dual-scroll Voronoi/caustic layers, crisp shoreline step-foam, vertex/texel quantization toggles, and HDR specular bloom.
   - **HD Tier (*Rust* / *Grounded* fidelity)**: Beer-Lambert depth absorption & scattering, depth-buffer + SDF shoreline foam, refraction, SSR / planar / BVH ray-traced reflections (`three-mesh-bvh` / WGSL ray queries), wetness darkening above waterline, and crisp underwater camera meniscus transition.
4. **Declarative Water Spec & Workbench Builder**
   - Authoring/import tool exporting validated `.glb` water volumes/splines via `exportKhrGlb` `sceneExtras` / node extensions, consumed in R3F via stateless hooks (zero scene-wrapper components).

## Known Pitfalls
- Applying buoyancy impulses above/below CoM without submerged-fraction clamping or added-mass limits causes thin bodies to violent-oscillate in Rapier.
- Diverging GPU shader clock from Rapier physics simulation clock (`@pinkaphant/ecctrl/time` / paused `<PhysicsWorld>`) desynchronizes visual waves from floating hulls.
- Never call React `setState` inside `useFrame` for splash/submersion telemetry.

---

## Google Search Grounding Prompt (Copy-Paste)

> Act as a Principal Graphics and Physics Simulation Architect. Using Google Search grounding against late-2026–2027 Three.js r184+ (`three/webgpu` `WebGPURenderer`, `three/tsl` NodeMaterial, WGSL compute, `three-mesh-bvh`), Rapier3D (`@dimforge/rapier3d-compat`), `@pinkaphant/ecctrl` (`useCustomGravity` arbitrary vector fields, `CurveLUT`), and Khronos `KHR_physics_rigid_bodies` / `KHR_implicit_shapes`, produce a technical specification and proof-of-concept architecture for a production real-time water system in React Three Fiber + Koota ECS.
>
> Cover:
> 1. Deterministic CPU/GPU wave & river-flow parity: analytical Trochoidal/Gerstner cascades vs. WebGPU compute FFT oceans when Rapier3D requires synchronous 60 Hz elevation, normal, and flow-velocity queries on CPU/Worker threads—including curved water surfaces orthogonal to arbitrary `useCustomGravity` vector fields.
> 2. Exact/approximate submerged-volume hydrostatics, center-of-buoyancy torque, slamming damping, and added-mass stabilization for `KHR_implicit_shapes` (`box`, `sphere`, `capsule`, `cylinder`) and `convexHull` colliders in Rapier3D without solver jitter.
> 3. Scalable Three.js TSL `NodeMaterial` pipeline supporting intentional N64++ / PSX++ / Dreamcast++ / PS2+HDR stylized modes alongside HD PBR (*Rust* / *Grounded* tier: Beer-Lambert absorption, depth/SDF foam, refraction, SSR + BVH ray-traced reflections, underwater post-process meniscus).
> 4. A declarative glTF 2.0 schema (`sceneExtras` / node extension) for oceans, lakes, and spline rivers compatible with `KHR_physics_rigid_bodies`.
>
> Cite concrete primary sources (GDC talks, papers, Three.js WebGPU/TSL docs) and explicitly document numerical and solver failure modes.
