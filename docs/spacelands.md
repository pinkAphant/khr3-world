# Spacelands & Custom-Gravity Worlds Handoff (`spacelands.md`)

## Existing Stack Contracts (From `@pinkaphant/ecctrl` & `@khr3/core` Docs)
- **Custom Gravity Is Already Built Into `@pinkaphant/ecctrl/gravity` (`useCustomGravity`)**:
  - Set `<PhysicsWorld gravity={[0, 0, 0]}>` so Rapier's global gravity vector does not stack with the custom field.
  - Install a single **stable** function via `useCustomGravity((s) => s.setGravityField)` that reads mutable refs (attractor positions, masses, cylinder axes, torus/ringworld splines) and writes into a reusable `THREE.Vector3`—zero React or Zustand updates per frame.
  - Pass `enableCustomGravity` (and tune `gravityDirLerpSpeed`, default `6`) on `<Ecctrl>` and `<KhrVehicle>` (`<EcctrlVehicle>`).
  - For dynamic `<KhrAssembly>` / Rapier rigid bodies outside Ecctrl, call `useCustomGravity.getState().applyGravityField(body, world.timestep)` per step (automatically multiplies by `body.mass() * body.gravityScale() * timeStep` and skips sleeping bodies).
  - Drive `<EcctrlCameraControls>` (`@pinkaphant/ecctrl/camera`) by lerping camera up toward `ecctrl.current.upAxis` / `vehicle.current.upAxis` and calling `cameraControls.current.setUp(smoothedUp)`.
- **Drone / Thruster Flight (`@pinkaphant/ecctrl/vehicle` & `@khr3/core/vehicle`)**:
  - `<KhrVehicle>` already decodes `extras.ecctrlPropeller` (`EcctrlPropellerTag`) and `scene.extras.droneTune` (`KhrDroneConfig`) into `<EcctrlVehicle>` + `<ThrustPropeller name="...">` mixer rigs (`maxThrust`, `torqueRatio`, `TILT_P/D`, `VERT_POS_P/D`, `HORIZ_POS_P/D`). Note: heavy custom-density spacecraft must scale `maxThrust` and PD gains proportionally to `totalDynamicMass` (`computeLumpedMassProps`).
- **Collider Constraints on Curved Worlds (`@khr3/core`)**:
  - Rapier `HeightField` colliders only project along local `+Y`, so spherical planets, moons, ringworlds, O'Neill cylinders, and asteroids must stream curved `trimesh` / convex collider patches with `KHR_TRIMESH_FLAGS` (`FIX_INTERNAL_EDGES`) so `<Ecctrl>` `ShapeCast` and `<ShapeCastWheel>` roll smoothly across chunk boundaries.
  - Non-solid atmosphere/gravity-zone trigger rigid bodies must set `userData={{ ecctrl: { excludeRay: true } } satisfies EcctrlUserDataType}` on the parent `RigidBody`.

## Subsystems to Research & PoC
1. **Multi-Topology Planetary & Megastructure Meshing**
   - Cube-sphere CDLOD (analytic tangent-warp 6-face quadtrees) for planets/moons, SDF / dual-contouring for irregular asteroids/caves, and analytic cylindrical/toroidal parameterizations for O'Neill cylinders and Halo-style ringworlds.
   - Web-Worker generation of crack-free visual chunks + `KHR_TRIMESH_FLAGS` Rapier collider patches around active Koota entities.
2. **`Float64` Orbital Coordinates & Reference-Frame Transitions**
   - `Float64Array` world/orbital coordinates in Koota SoA traits with camera-relative `Float32` WebGPU rendering and local Rapier world origin rebasing, plus smooth handoff between rotating surface frames and inertial multi-attractor orbital space (`useCustomGravity` Plummer-softened Newtonian sum).
3. **TSL Atmosphere, Spherical Water Shells & Ray-Traced Shadows**
   - Hillaire / Bruneton multi-scattering sky + aerial perspective in `three/tsl` `NodeMaterial` (`WebGPURenderer`), equipotential spherical/cylindrical water shells (`water.md` querying `useCustomGravity.getState().gravityField(pos)`), planetary ring/eclipse ray-traced shadows, and scalable `Dreamcast++` / `PS2+HDR` stylized bands up to full spectral HDR.

## Known Pitfalls
- Forgetting `gravity={[0, 0, 0]}` on `<PhysicsWorld>` double-applies `-9.81Y` on top of `useCustomGravity`.
- Calling `setGravityField(...)` every frame instead of mutating refs read by one stable `gravityField(pos)` closure triggers Zustand store churn.
- Leaving default `maxThrust={500}` on multi-ton `KHR_physics_rigid_bodies` landers (`totalDynamicMass > 1000 kg`) leaves thrusters unable to overcome planetary `gravityMag`.

---

## Google Search Grounding Prompt (Copy-Paste)

> Act as a Principal Planetary Simulation & WebGPU Engine Architect. Using Google Search grounding against late-2026–2027 Three.js r184+ (`three/webgpu` `WebGPURenderer`, `three/tsl` NodeMaterial, WGSL compute), Rapier3D 0.19 (`TriMeshFlags.FIX_INTERNAL_EDGES`), `@pinkaphant/ecctrl` (`useCustomGravity` ref-stable arbitrary vector fields, `applyGravityField`, `Ecctrl` / `EcctrlVehicle` `enableCustomGravity`, `ThrustPropeller` 6-DOF mixer, `EcctrlCameraControls.setUp`), and planetary engine architectures (*Outer Wilds*, *Kerbal Space Program 2*, Sebastien Hillaire's *Unreal Sky & Atmosphere*, Cube-Sphere CDLOD), produce a technical specification and PoC plan for seamless ground-to-orbit planets, asteroids, and rotating megastructures in React Three Fiber + Koota ECS + `@khr3/core`.
>
> Cover:
> 1. Cube-sphere quadtree LOD, asteroid SDF/dual-contouring, and ringworld/cylinder meshing paired with Worker-streamed `FIX_INTERNAL_EDGES` Rapier3D trimesh collider patches around active entities.
> 2. `Float64` Koota SoA coordinate storage, camera-relative `Float32` WebGPU rendering, local Rapier origin rebasing, and rotating-surface-to-inertial N-body reference-frame transitions driven through `useCustomGravity`.
> 3. Mass-scaled 6-DOF spacecraft/lander thruster & aerodynamic foil tuning (`KhrAssetBundle.totalDynamicMass` + `ThrustPropeller` + `CurveLUT`).
> 4. Three.js TSL Hillaire/Bruneton atmospheres, equipotential spherical/cylindrical oceans, eclipse/ring ray-traced shadows, and intentional Dreamcast++ / PS2+HDR stylized modes alongside photorealistic HDR PBR.
>
> Cite primary papers, GDC talks, and current Three.js WebGPU/TSL APIs, and list explicit float32 precision, collider-seam, and solver pitfalls.
