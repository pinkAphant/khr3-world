# Kolmo Engine × `@khr3/world` — Cross-Repo Architecture & Session Handoff

> **Zero-Tax Resume Brief**: Paste or reference this file at the start of any session working on `Kolmo`, `@khr3/world`, `KolmoGrove`, or the `threejs-khr-*` / `khr3-*` CAD silos. All package versions, file paths, and invariants below are verified against `github.com/pinkAphant/*` and npm as of `2026-12-08`.

---

## 1. Coordinate & Physics Constitution (Non-Negotiable Across All Silos)

- **SI Right-Handed Frame**: `1.0 = 1.0 m`, `+Y` up, `+Z` forward, `+X` left, masses in `kg`, forces in `N`, torques in `N·m`, springs in `N/m`, damping in `N·s/m`.
- **Strict `[1, 1, 1]` Node Scale**: Every `THREE.Object3D` in any `KhrAssetBundle` MUST satisfy `scale === [1, 1, 1]` (`assertSceneIdentityWorldScale(bundle.scene)`). Bake dimensions into buffer geometry vertices (`bakeGateAssetGlb` in `@pinkaphant/kolmo/gate`), never `mesh.scale`.
- **`@khr3/core` `planAssembly` Hard Invariants**:
  1. Implicit `cylinder` collider shapes MUST have `radiusTop === radiusBottom` (`unitInertiaForShape` throws `KhrValidationError` on tapered cylinders; use `convexHull` or uniform cylinder).
  2. Every jointed child body's `THREE.Object3D` MUST be a scene-graph descendant of its `joint.connectedNodeName` parent body's `THREE.Object3D`, while `KhrBodySpec.localPosition` stores rest position in bundle-root (`bundle.scene`) coordinates.
- **`@dimforge/rapier3d-compat` Frame-0 Unstepped Mass Gotcha**:
  - `@react-three/rapier` `<CuboidCollider mass={M}>` calls `collider.setMass(M)` inside a `useEffect`, which does **not** recompute `rigidBody.mass()` (stays at default volume density `~6 kg`) until the next `world.step()`.
  - Any `useFrame` custom gravity or buoyancy force/impulse (`src/core/water.ts`, `src/scene/PlayerRig.tsx`) MUST guard `rb.mass() > 25` (or read authored mass after the first physics step) and clamp passive drag impulses to `<= 0.65 * m * |v|` so bodies never launch at `500+ km/h` on Frame 0.
- **`<Game>` Context Boundary**:
  - `@pinkaphant/kolmo` high-level R3F components (`<BreakableJunk>`, `<Vehicle>`, `<Actor>`, `<Firearm>`) call `usePlay()`, which throws outside `<Game>`.
  - Inside raw `<PhysicsWorld>` (`@khr3/core/react`) + `<WorldProvider world={kolmoWorld}>` (`koota/react`), mount `<KhrAssembly>`, `<KhrVehicleJoints>`, `<Ecctrl>`, and `@pinkaphant/ecctrl/vehicle`'s `<Vehicle>` directly, and register entities with `useActorEntity`, `useVehicleEntity`, and `useAssemblyEntity` from `@pinkaphant/kolmo/ecs` (which drives `KolmoSceneReplay` without `<Game>`).
- **R3F `<Canvas>` Koota Context**:
  - R3F's `<Canvas>` creates a separate React reconciler root. Wrap `<WorldProvider world={ecsWorld}>` **inside** `<Canvas>` as well as around the DOM tree so `useWorld()` / `useQuery()` resolve to the same Koota world in both trees.
- **Canonical Kolmo Flat-Lit Visual Style (`applyKolmoFlatStyle` + RGB555 Bayer `NearestFilter`)**:
  - Every mesh in the world — mountains, terrain chunks, ocean/inland water, planetoids, roads, C12 buildings, vehicles, boats, VTOLs, weapons, crates, targets, and imported `.glb`s — MUST be **100% flat-lit** (`flatShading: true` on all `MeshStandardMaterial`/`MeshPhysicalMaterial`, and `dFdx`/`dFdy` screen-space geometric face normals `kolmoGeometricFaceNormal` in custom `ShaderMaterial`s) with **crisp 4x4 Bayer RGB555 ordered-dithered `THREE.NearestFilter` procedural textures** (`quantizeRgb555BayerBuffer`). Never apply smooth Phong shading or blurry bilinear filtering.
- **Native Rapier Solver + Fixed-Tick Hooks + Imperative Refs in `useFrame`**:
  - Planar topologies (`island`, `highway`, `racetrack`, `c12`) run native Rapier `<PhysicsWorld gravity={[0, -9.81, 0]}>` with `enableCustomGravity={false}` on `<Ecctrl>`, `<KhrVehicle>`, and `<KhrAssembly>` (reserving `gravity={[0, 0, 0]}` + `enableCustomGravity={true}` strictly for `mode === "planet"`).
  - Step movement inputs and `stepWatercraftHydrodynamics` inside `@react-three/rapier`'s `useBeforePhysicsStep((world) => ...)` using `world.timestep`, sync post-step Koota ECS traits + `KolmoSceneReplay` inside `useAfterPhysicsStep`, and read state inside `useFrame` strictly via imperative `useRef`s and `useEditorStore.getState()`.

---

## 2. Live Cross-Repo Silo Inventory (`github.com/pinkAphant/*` + npm)

| Silo / Role | Repo | npm Package & Version | Ground-Truth Contents | Integration Status |
| :--- | :--- | :--- | :--- | :--- |
| **Engine Kernel** | `pinkAphant/Kolmo` | `@pinkaphant/kolmo@0.25.8` | Koota ECS (`./ecs`), BoxCar evolution + CAD loft (`./cars`), `[1,1,1]` SI Asset Gate (`./gate`), glTF 2.0 `KolmoSceneReplay` (`./replay`), `./shatter`, `./decals`, `./suika`, `./radar`, `./vault`, `./water`, `./world` (C12 kit + $SO(3)$ Darboux `computeSurfaceSpawnPose`), `./mcp-server`, 6 `create-kolmo` templates (`longline` uses `@khr3/world`). | Published; consumed here (`0.25.7` pinned in `khr3-world`, `0.25.8` live on npm). |
| **World + Multi-Silo Sandbox** | `pinkAphant/khr3-world` (this repo) | `@khr3/world@0.2.1` | 4.5 km Kolmogorov Island, Forever Road Hermite splits, Racetrack, C12, Multi-Planetoid gravity, Rapier `<KhrHeightfield>`, trochoidal hydrodynamics, `KHR-GT380` coupe, **Pacejka -> `KhrCurveData` compiler (`ecctrlPresets.ts`)**, **6-silo hub + naval $GM_T$ solver + `.glb` round-trip (`kolmoSilos.ts`, `siloLoader.ts`)**. | Live & passing `9/9` unit tests + full lib/app build. |
| **Neighborhood & Marina Hull CAD** | `pinkAphant/threejs-khr-world` | Unpublished app (`1.0.0`) | `src/core/boatHull.ts` (`SPEEDBOAT_HULL_CONTRACT` deep-V quadrature), `neighborhoodGenerator.ts` + RCI catalog + `houseRecipes.ts`, C12 mechanism controllers (`drawbridgeController.ts`, `elevatorController.ts`, `escalatorController.ts`, `hotelEntranceController.ts`). | Ready to port pure modules into `@khr3/world` (`src/core/`). |
| **Armory / Ballistics** | `pinkAphant/khr3-launchers` | `@khr3/launchers@0.3.3` | Pure-TS 240 Hz mechanism & ballistics solver (`simSolver.ts`, `ballistics.ts`: MOA, optic zeroing, projectile sweep), `WEAPON_CATALOG`, `WEAPON_ARCHETYPES`, `buildKhr6DofJoint`, `glbPhysicsExporter.ts`, `audioSynth.ts`, `<KhrLauncher>` (`./react`). | **Already on npm (`0.3.3`)** — can be installed directly into `@khr3/world` or `@pinkaphant/kolmo` to replace synthetic carbine raycast with real 240 Hz catalog weapons. |
| **Melee CAD Forge** | `pinkAphant/threejs-khr-melee` | Unpublished app (`1.0.0`) | `src/cad/kolmoMelee.ts` & `buildMeleeWeapon.ts` (13 `WeaponKind`s: swords, scimitar, dagger, spear, crowbar, tire iron, mace, hatchet, chainsaw, bright saber), exact `polyhedralInertia.ts`, 5-finger `HandGrip` IK sockets, `chainPath.ts`, `meleeCombat.ts`. | Standalone app (no `exports` map yet). Pure `src/cad/*` + `src/types/melee.ts` has zero DOM deps and can extract cleanly as `@khr3/melee` or `src/core/meleeCad.ts`. |
| **Hangar / Flight CAD** | `pinkAphant/threejs-khr-flight` | Unpublished app (`1.0.0`) | 6 procedural aircraft archetypes (`helicopter` + `singleMainRotorMixer.ts`, `quad-drone`, `prop-plane`, `supersonic-jet`, `starfighter`, `jetpack`), `1g-atmo` / `0g-vacuum` `flightAcceptance.ts`, `cadLoft.ts`, `nozzleGeometry.ts`, `ThrusterPlumeEmitter.tsx`. | Standalone app. Pure `src/engine/*` builders emit `KhrFlightConfig` / `@khr3/core` bundles ready to extract into `@khr3/vehicles` or `@khr3/flight`. |
| **Land Fleet & Paper-Shell** | `pinkAphant/khr3-cars` / `khr3-vehicles` | `@khr3/vehicles@0.2.5` | `paper-shell` station lofting, panel breakaways, analytical mass/CoM, multi-vehicle fleet recipes. | Published on npm (`0.2.5`). |
| **Body & Modular NPC / Shatter** | `pinkAphant/khr3-body`, `r3f-modular-npc` | `@khr3/body@0.2.1` + unpublished `r3f-modular-npc` | `@khr3/body` character rig (already in `@pinkaphant/kolmo` deps); `r3f-modular-npc` has `fingerPoser.ts` (matches `threejs-khr-melee` `HandGrip`!), `bvhShatter.ts`, `DestructibleTarget.tsx`, `RiggedGlbNpc.tsx`. | `fingerPoser.ts` + `HandGrip` bridges Melee CAD directly onto rigged NPC/player hands. |
| **Multiplayer Vertical Slice** | `pinkAphant/KolmoGrove` | App (`0.1.0`) | 1–18 player Cloudflare Workers + PartyServer SQLite town slice consuming `@pinkaphant/kolmo` + `@khr3/world`, with `MeleeHotbar.tsx`, `VillagerNpc.tsx`, `RemotePlayers.tsx`. | Downstream consumer proving `@pinkaphant/kolmo` + `@khr3/world` multiplayer stack. |
| **Text-to-KHR Vault** | `pinkAphant/no-fake-doors` | Python compiler + `.glb` vault | `compiler/export_khr.py`, `compiler/gate.py`, verified interactive `.glb` vault (`KHR_interactivity` + `KHR_physics_rigid_bodies`). | Any `.glb` from `no-fake-doors/vault/` drops straight into `@khr3/world` via `ingestSiloGlbBytes`. |

---

## 3. Dependency DAG Guardrail (`@khr3/world` vs `@pinkaphant/kolmo`)

Watch the package graph direction before publishing `@khr3/world@0.3.0`:
- `@pinkaphant/kolmo@0.25.8` lists `@khr3/world` in `devDependencies` and `templates/longline/package.json` depends on `@khr3/world`.
- `KolmoGrove` depends on **both** `@pinkaphant/kolmo` and `@khr3/world`.
- In `@khr3/world`:
  - `src/core/kolmoSilos.ts`, `src/core/ecctrlPresets.ts`, `src/core/kolmogorov.ts`, `src/core/roadNetwork.ts`, `src/core/water.ts`, `src/core/planetoids.ts`, `src/core/heightfield.ts`, and `src/core/mathCar.ts` depend **only** on `three`, `@khr3/core`, `@khr3/roads`, `@khr3/c12`, and `@pinkaphant/ecctrl` types (**zero** runtime import from `@pinkaphant/kolmo`).
  - Only `src/core/siloLoader.ts` imports `bakeGateAssetGlb` from `@pinkaphant/kolmo/gate` (marked `optional: true` in `peerDependenciesMeta` and externalized in `vite.lib.config.ts`). If you want `@pinkaphant/kolmo` core to import `@khr3/world` directly without any peer cycle, either keep `siloLoader.ts` as a separate `./loader` subpath export or pass `fallbackGateNormalizer` via DI.

---

## 4. What Is Built & Verified Inside `@khr3/world` Right Now

### Pure Core Modules (All Exported from `src/index.ts`)
1. **`src/core/ecctrlPresets.ts`**:
   - `evaluatePacejkaMagic` & `compilePacejkaToCurveData`: Compiles Pacejka $(B, C, D, E)$ parameters into normalized 8-knot monotone Hermite `KhrCurveData` (`[0, 1]` domain).
   - 15 calibrated curve presets (Hypercar Dry, 90s Street Drift, 6x6 Off-Road AT, Gravel Rally, Wet Asphalt, Snow/Ice slip curves; W16 Quad-Turbo, NA Screamer, Heavy Turbo-Diesel, EV Direct-Drive torque curves; Hypercar GT, Heavy 6x6 Anti-Rollover, Street Drift Countersteer speed-sensitive steering curves).
   - `GARAGE_SETUP_PRESETS`, `applyGarageSetupToBundle`, `ECCTRL_SURFACE_PRESETS`, `resolveWorldSurfacePreset`.
2. **`src/core/kolmoSilos.ts`**:
   - `classifyKhrSiloBundle`: Deterministic classifier routing any `KhrAssetBundle` to `garage`, `hangar`, `marina`, `armory`, `melee`, or `c12`.
   - `solveHydrostaticEquilibrium`: Archimedes displacement + waterplane second-moment solver verifying positive transverse metacentric height $GM_T = KB + BM_T - KG > 0$.
   - Built-in `[1, 1, 1]` SI `KhrAssetBundle` builders: `createMarinaSpeedboatBundle` (`KHR-V28`), `createHangarVtolBundle` (`KHR-VX4` quad-VTOL), `createArmoryCarbineBundle` (`KHR-K9`), `createMeleeShockBladeBundle` (`KHR-B4`), `createProvingRangeTargetBundle` (`KHR-TGT1`), `createBreakableSupplyCrateBundle` (`KHR-CRT2`), `acquireBuiltInSiloBundle`.
   - `evaluateMeleeSwingKinematics`, `computeKineticSlugImpulse`, `computeSiloHubLayout`, `exportSiloBundleToGlb`.
3. **`src/core/siloLoader.ts`**:
   - `ingestSiloGlbBytes(bytes, fileName)`: Loads rigged `.glb` binaries via `loadKhrGlb`, auto-normalizes raw non-`[1, 1, 1]` `.glb` exports through `bakeGateAssetGlb`, aliases `Socket_*` / `IK_*` names, and classifies the resulting bundle.

### Live Sandbox Scene & UI (`src/scene/*`, `src/ui/ControlDock.tsx`)
- **`src/scene/KolmoSiloStations.tsx`**: Grounded Garage dyno service apron (with flanking pit bollards, clear chase-cam horizon), octagonal cyan `"H"` Hangar helipad, composite pontoon/timber Marina pier at `WATER_LEVEL`, and Proving Range (`3x KHR-TGT1` spring-hinged `<KhrAssembly>` sparring dummies + `2x KHR-CRT2` breakaway crates).
- **`src/scene/PlayerRig.tsx`**: Concurrent Koota-registered craft (`PersistentGarageCar` supporting `KHR-GT380` + all `@pinkaphant/kolmo/cars` `CAR_RECIPE_PRESETS`, `PersistentHangarVtol`, `PersistentMarinaBoat`, plus user-dropped `.glb` silos), `[E]` proximity boarding/exiting, right-hand socket-mounted Armory/Melee combat, and `KolmoSceneReplay` recording/playback/glTF 2.0 `.glb` export.
- **URL Deep-Links**:
  - `?autostart=1` (enters `Play` mode in `garage`)
  - `?autostart=1&silo=hangar` | `marina` | `armory` | `melee`

### Verification Commands
```sh
npx --yes tsx --test test/world.test.ts test/silos.test.ts
npm run typecheck
npm run build
```
