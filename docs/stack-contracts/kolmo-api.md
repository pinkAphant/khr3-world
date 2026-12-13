# `@pinkaphant/kolmo` API Reference

`@pinkaphant/kolmo` exposes three subpaths (plus a root barrel re-exporting all symbols) and zero wrapper components around `@react-three/fiber`, `@react-three/rapier`, `@pinkaphant/ecctrl`, or `@khr3/core`. Custom gravity is handled directly by `@pinkaphant/ecctrl/gravity` (`useCustomGravity`).

---

## `@pinkaphant/kolmo/ecs`

Koota ECS traits, relations, actions, and imperative hooks connecting `<Ecctrl>`, `<KhrVehicle>`, `<KhrAssembly>`, and `<EcctrlCameraControls>` inside Koota's `<WorldProvider>`.

### World & Traits
- `kolmoWorld`: Default Koota `World` singleton initialized with `WorldSessionTrait`.
- `WorldProvider`, `useWorld`: Re-exported directly from `koota/react`.
- `ensureWorldSession(world)`: Ensures `WorldSessionTrait` exists on `world`.
- `ActorTrait`: `{ id, handle: EcctrlHandle | null }`.
- `VehicleTrait`: `{ id, label, handle: EcctrlVehicleHandle | null, jointsHandle: KhrVehicleJointsHandle | null, seatOffset, exitOffset, isFlight, enterRadius }`.
- `AssemblyTrait`: `{ id, rootBodyName, handle: KhrAssemblyHandle | null, fixed }`.
- `TransformTrait`: SoA `{ x, y, z, qx, qy, qz, qw }`.
- `VelocityTrait`: SoA `{ vx, vy, vz, speedKmh }`.
- `VehicleTelemetryTrait`: SoA `{ rpm, gear, throttle, slip }`.
- `WorldSessionTrait`: `{ mode: "foot" | "car" | "flight", nearVehicleId, nearVehicleLabel, pilotedVehicleId, pilotedVehicleLabel }`.
- `PilotedTag`: Tag trait marking the currently piloted vehicle entity.
- `PilotLink`: Exclusive Koota `relation({ exclusive: true })` linking pilot actor to piloted vehicle.
- Queries: `actorSimQuery`, `vehicleSimQuery`, `assemblySimQuery`, `pilotedVehicleQuery`.

### Hooks & Actions
- `resolveVehicleSockets(bundle)`: Reads authored `seat` / `socket_seat` / `driver_seat` / `seat_cushion` and `exit` / `socket_exit` / `door_fl` nodes from a `KhrAssetBundle`, plus `isFlight`.
- `useActorEntity({ id?, ecctrlRef })`: Spawns and syncs an `ActorTrait` entity for `<Ecctrl ref={ecctrlRef}>`.
- `useVehicleEntity({ id, label?, bundle, vehicleRef, jointsRef?, seatOffset?, exitOffset?, enterRadius? })`: Spawns and syncs a boardable `VehicleTrait` entity for `<KhrVehicle vehicleRef={vehicleRef} jointsRef={jointsRef}>`.
- `useAssemblyEntity({ id, bundle?, rootBodyName?, assemblyRef, fixed? })`: Spawns and syncs an `AssemblyTrait` entity for `<KhrAssembly ref={assemblyRef}>`.
- `usePilotDriver({ ecctrlRef, camCtrlRef?, getKeys?, paused?, footEyeOffsetY?, vehicleEyeOffsetY? })`: Imperative `useFrame` controller driving foot movement, vehicle/flight controls, `[E]`/`[F]` enter/exit, `[R]` `upAxis`-aligned upright flip, SoA telemetry sync, and smooth `camera.up` + `<EcctrlCameraControls>` `setUp` target tracking with zero per-frame React state updates.
- `usePilotSession()`: Subscribes to discrete `WorldSessionTrait` transitions via `koota/react`'s `useTrait`.
- `readPilotTelemetry(world?, out?)`: Zero-allocation imperative reader returning `{ mode, vehicleLabel, speedKmh, rpm, gear, slip }` from Koota SoA stores for direct DOM `ref` updates inside `useFrame`.
- `kolmoActions(world)`:
  - `boardVehicle(rapierWorld, actorEntity, vehicleEntity): boolean`
  - `exitVehicle(rapierWorld, actorEntity): boolean`
  - `flipVehicleUpright(rapierWorld, vehicleEntity, liftM?): boolean`
- Helpers: `createEmptyVehicleCmd(brake?)`, `createEmptyFootCmd()`.

---

## `@pinkaphant/kolmo/replay`

Khronos glTF 2.0 `THREE.AnimationClip` `.glb` scene replay and live Rapier/Koota scrubber.

- `KolmoSceneReplay`:
  - `captureWorld(world, timeSec)`
  - `sampleNodeAt(nodeName, timeSec, posOut, quatOut, velOut?)`
  - `applyToWorld(world, rapierWorld, timeSec)`
  - `toAnimationClip(clipName?)` / `KolmoSceneReplay.fromAnimationClip(clip)`
  - `exportGlb(scene?, clipName?)` / `KolmoSceneReplay.parseGlb(glbBytes)`
- `sanitizeTrackNodeName(rawId)`

---

## `@pinkaphant/kolmo/vite`

- `KOLMO_SINGLETON_DEDUPE`: Singleton package list for Vite `resolve.dedupe`.
