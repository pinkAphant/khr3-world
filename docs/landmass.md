# Landmass & HD Terrain Handoff (`landmass.md`)

## Existing Stack Contracts (From `@khr3/core` & `@pinkaphant/ecctrl` Docs)
- **Column-Major Rapier Heightfields (`@khr3/core`)**:
  - Rapier 0.19 `ColliderDesc.heightfield(nrows, ncols, heights, scale, flags)` expects `(nrows + 1) * (ncols + 1)` heights in **column-major** order (`heights[xCol * (nrows + 1) + zRow]`), and `@react-three/rapier@2.2.0`'s `<HeightfieldCollider>` has a `scaleColliderArgs` bug (`s.x * scale.x * scale.y * scale.z`).
  - **Always use `@khr3/core`'s `<KhrHeightfield>`**, `KHR_HEIGHTFIELD_FLAGS` (`HeightFieldFlags.FIX_INTERNAL_EDGES = 1`), `sampleRapierHeightfield`, `transposeHeightfieldForRapier`, and `createHeightfieldGeometry` (whose cell diagonals and finite-difference normals match Rapier 1:1).
- **Static Architectural Compounding (`@khr3/core`)**:
  - `<KhrAssembly bundle={...} fixedRoot />` automatically merges multi-part kinematic architectural `.glb` assets into a **single `type="fixed"` Rapier `RigidBody`**, keeping monument/outpost collider overhead flat.
  - Trimesh rock/cliff inserts must apply `KHR_TRIMESH_FLAGS` so `<Ecctrl>` (`groundDetection="shapeCast"`) and `<ShapeCastWheel>` never snag internal triangle edges.
- **Character & Vehicle Ground Coupling (`@pinkaphant/ecctrl`)**:
  - `<Ecctrl>` reads `standFriction` from the contacted terrain collider (`slopeMaxAngle`, `slideGripFactor`) and `<ShapeCastWheel>` reads `rayHitNormal`, `rayHitFriciton`, and `slipStrength` per surface—enabling per-biome mud/sand/rock/asphalt grip & particle telemetry directly from collider friction + splat weights.
  - Non-solid foliage/trigger rigid bodies must set `userData={{ ecctrl: { excludeRay: true } } satisfies EcctrlUserDataType}` on the **parent `RigidBody`** (Ecctrl's cast filter inspects `collider.parent()?.userData`, not collider userData).

## Visual & Streaming Targets
- **Reference Benchmarks**:
  - **Facepunch *Rust***: Procedural island generation (biomes, cliff rock inserts, river/road SDF carving, monument flattening, `@khr3/c12` foundation clearance rules, dense wind-driven GPU foliage).
  - **Obsidian *Grounded***: Crisp stylized-PBR micro-relief, subsurface foliage translucency, atmospheric depth, readable material separation.
  - **Genesz *The Long Drive***: Multi-hundred-kilometer continuous deterministic road + desert/mountain streaming with zero main-thread collider hitches at high vehicle speeds.
- **Scalable Shader Tiers (`WebGPURenderer` + `three/tsl` + Ray Tracing)**:
  - **Retro+ Tiers (`N64++` / `PSX++` / `Dreamcast++` / `PS2+HDR`)**: Intentional vertex/texel quantization, crisp macro-splat blending, baked/analytic sky-occlusion, HDR bloom.
  - **HD WebGPU Tier**: Height-blended stochastic/triplanar TSL splatmaps (zero UV tiling repetition), WebGPU compute frustum + Hi-Z culled instanced foliage/clutter, and `three-mesh-bvh` / WGSL ray-traced shadows and ambient occlusion.

## Known Pitfalls
- Never use `@react-three/rapier`'s `<HeightfieldCollider>`; use `<KhrHeightfield>` or direct `ColliderDesc.heightfield` with `KHR_HEIGHTFIELD_FLAGS` in a pooled chunk manager.
- Mutating `heights` in-place on `<KhrHeightfield>` requires incrementing its `version` prop, and chunk generation should run in Web Workers using `sampleRapierHeightfield` into transferable `Float32Array` buffers to prevent frame spikes.
- Beyond ~8–16 km from `[0, 0, 0]`, `float32` vertex/Rapier coordinates jitter; rebase chunk origins around the active Koota actor/vehicle sector.

---

## Google Search Grounding Prompt (Copy-Paste)

> Act as a Principal Terrain & Rendering Engine Architect. Using Google Search grounding against late-2026–2027 Three.js r184+ (`three/webgpu` `WebGPURenderer`, `three/tsl` NodeMaterial, WGSL compute shaders, `three-mesh-bvh`), Rapier3D 0.19 column-major `HeightField` (`HeightFieldFlags.FIX_INTERNAL_EDGES`) + `TriMesh` colliders, and documented terrain pipelines from Facepunch's *Rust* (procedural island/biome/SDF road & river carving/monument flattening), Obsidian's *Grounded*, and *The Long Drive* (continuous long-distance vehicle streaming), produce a technical architecture and proof-of-concept specification for React Three Fiber + Koota ECS + `@khr3/core` + `@pinkaphant/ecctrl`.
>
> Cover:
> 1. Hitch-free terrain LOD & collider streaming: GPU Geometry Clipmaps or CDLOD quadtrees paired with Web-Worker-generated column-major Rapier heightfield chunks, cliff `trimesh` stitching (internal-edge safe), cave cutouts, and floating-origin sector rebasing for high-speed `ShapeCastWheel` vehicles.
> 2. SDF road/river spline carving, per-biome Rapier friction mapping (`standFriction` / `rayHitFriciton`), and foundation clearance validation for modular building pieces.
> 3. Scalable Three.js TSL shading & foliage: supporting intentional N64++ / PSX++ / Dreamcast++ / PS2+HDR aesthetic modes up to modern WebGPU height-blended stochastic PBR, GPU compute Hi-Z culled foliage instancing, and BVH/ray-traced AO & shadows.
>
> Cite concrete primary sources (GDC talks, papers, Three.js WebGPU/TSL APIs) and list explicit streaming, precision, and physics-solver pitfalls.
