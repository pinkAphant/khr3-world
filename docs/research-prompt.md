# Unified Research & PoC Grounding Prompt (`research-prompt.md`)

Related domain specs:
- [`water.md`](./water.md)
- [`boats.md`](./boats.md)
- [`landmass.md`](./landmass.md)
- [`spacelands.md`](./spacelands.md)

## Master Google Search Grounding Prompt (Copy-Paste)

```text
Act as a Principal Graphics and Physics Simulation Architect. Using Google Search grounding against late-2026–2027 Three.js r184+ (`three/webgpu` `WebGPURenderer`, `three/tsl` NodeMaterial, WGSL compute, `three-mesh-bvh`), Rapier3D 0.19 (`@dimforge/rapier3d-compat` with `HeightFieldFlags.FIX_INTERNAL_EDGES` and `TriMeshFlags.FIX_INTERNAL_EDGES`), Koota ECS, Khronos `KHR_physics_rigid_bodies` / `KHR_implicit_shapes` (SI metres, unit scale, analytic Jacobi principal inertia), and an existing controller layer (`@pinkaphant/ecctrl` + `@khr3/core`) that already provides ShapeCast character/wheel ground detection, `EcctrlUserDataType` parent-RigidBody ray exclusion, two-way moving-platform counter-mass impulses (`followPlatform`, `applyCounterMass`, `applyCounterMoveImp`, `applyCounterJumpImp`), weighted Hermite `CurveLUT` evaluation, 6-DOF `ThrustPropeller` mixing, column-major `<KhrHeightfield>`, static multi-root `<KhrAssembly fixedRoot>` compounding, and ref-stable per-position `useCustomGravity` (`gravityField(pos)` / `applyGravityField(body, dt)`):

Produce a technical research brief and proof-of-concept specification for four interoperable modules:
1. Water: Deterministic CPU/GPU wave and spline-river flow parity, submerged-volume hydrostatics + added-mass stabilization against `KHR_implicit_shapes` / `convexHull` colliders orthogonal to arbitrary `gravityField(pos)` vectors, and scalable Three.js TSL rendering from N64++ / PSX++ / Dreamcast++ / PS2+HDR stylized modes up to HD PBR (Beer-Lambert absorption, SDF/depth foam, refraction, SSR + BVH ray-traced reflections).
2. Watercraft & Shipyard Builder: A 4-mode CAD/importer workbench (parametric hull, station-rib loft tracer, `three-mesh-bvh` face-paintbrush part segmenter, live wave-tank test pad) plus raycasted socket-face modular raft snapping that validates static draft, CoM/CoB, and transverse metacentric height (`GM_T`) before `.glb` export, paired with `CurveLUT` keel/rudder lift-drag polars and submersion-gated propellers at 60 Hz.
3. Landmass: Hitch-free Web-Worker column-major Rapier heightfield + cliff trimesh streaming, SDF road/river carving, modular building foundation clearance, and scalable TSL stochastic height-blended splatmaps + GPU compute Hi-Z culled foliage matching the terrain quality and streaming continuity of Facepunch's Rust, Grounded, and The Long Drive.
4. Spacelands: Cube-sphere, asteroid SDF/dual-contouring, and rotating megastructure chunk meshing, `Float64` Koota SoA coordinate rebasing, rotating-surface-to-inertial N-body frame transitions, spherical oceans, and TSL Hillaire/Bruneton multi-scattering atmospheres.

Cite concrete GDC talks, papers, formulas, and current Three.js WebGPU/TSL APIs, and list explicit numerical, streaming, and solver pitfalls.
```
