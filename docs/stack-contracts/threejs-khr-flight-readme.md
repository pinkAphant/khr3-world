# `@pinkaphant/threejs-khr-flight` — KHR Hangar

Browser-based CAD & flight-physics workbench for authoring, painting, tracing, exporting, and live-flying **Helicopters, Quadrotors, STOL Bush Planes, Delta Spaceplanes, 6DOF Starfighters, and Wearable Jetpacks** on `@pinkaphant/ecctrl` (`feature/propulsionThruster`) + `@khr3/core` + `@react-three/rapier`.

## Core Boundary Rule: Engine Defines Physics & Telemetry — Never Art
- **`@pinkaphant/ecctrl` + `@khr3/core` (Engine Layer):** Pure Rapier WASM impulses, helicopter anti-torque yaw mixing, bank-to-turn `FLIGHT` lift/drag aerodynamics, `6DOF` spacecraft translation/attitude mixing, spinning `.glb` rotor subtrees around their local `+Y` shaft, and per-thruster live telemetry (`finalThrottle`, `worldThrustPos`, `worldThrustDir`, `thrustImpulse`). Zero flame cones, zero particle shaders, zero procedural art.
- **`.glb` Asset (`KHR_physics_rigid_bodies` + `OMI_vehicle_thruster` + `OMI_vehicle_wheel`):** Owns 100% of meshes, materials, pivots, colliders, landing gear, propellers (`spinVisual: true`), static rocket/RCS nozzles (`spinVisual: false`, `torqueRatio: 0`), and `scene.extras.flightTune`.
- **Viewer / Example Layer (`src/components/ThrusterPlumeEmitter.tsx`):** Reads `vehicleRef.current.propellersInfo` imperatively in `useFrame` at 120 FPS to drive three non-cringe regimes (`ambient` idle glow -> `on` active exhaust cone -> `max` Mach shock diamonds + streaming sparks) on static booster bells without baking VFX into `ecctrl` or `@khr3/core`.

## 6 Procedural Harlequin Flight Archetypes (`[1]`–`[6]`)
1. **AH-6 Scout Helicopter (`helicopter`)** — Overhead `main_rotor` (`torqueRatio: 0.35`) + side anti-torque `tail_rotor` (`+X` thrust at `z = -3.68m`), `<ShapeCastWheel>` skids, hinged doors, and breakaway stub-wing pylons. Press **`[X]` (`Shoot Tail Rotor`)** on the Flight Range to disable `tail_rotor` in real time and watch the main rotor's reaction torque spin the helicopter out!
2. **Heavy Tactical Quadrotor (`quad-drone`)** — 4 counter-rotating propellers (`VELOCITY` mode), belly cargo ramp, nose gimbal, and optional aft pusher booster.
3. **STOL Bush Plane (`prop-plane`)** — High wing (`wingArea: 16.8 m²`), spinning nose tractor propeller (`+Z` thrust), Tundra `<ShapeCastWheel>` taildragger gear, hinged wing flaps & doors (`FLIGHT` mode).
4. **Delta Spaceplane (`supersonic-jet`)** — Swept delta wing (`wingArea: 22 m²`), twin non-spinning afterburning turbofan bells (`spinVisual: false`), hinged bubble canopy, tricycle landing gear, and optional 0g RCS pods.
5. **6DOF Orbital Interceptor (`starfighter`)** — Twin main rocket bells, forward retro-braking nozzles, and 12 point-anywhere RCS attitude/translation pods (`6DOF` mode in `0g Vacuum`, seamless `FLIGHT` mode in `1g Atmosphere`).
6. **Wearable Rocket Jetpack (`jetpack`)** — Dorsal twin cryo tanks, dual canted vector bells, 6 attitude RCS nozzles, and revolute pilot control arms.

## Modes & Controls
- **Build:** Tune wingspan, fuselage, landing gear, blade count, thrust scale, afterburner boost multiplier, inspect CoM / Center of Thrust / Aerodynamic Center gizmos, and export validated binary `.glb`.
- **Trace:** Ghost Shell Tracer with C0 shared-edge boundary snapping for canopies, radomes, wings, flaps, and belly ramps.
- **Paint:** Import any uncut `.glb` / `.usd` / `.py`, orient `+Z` nose & SI meters in the Import Gate, tag islands as `Propeller (Spinning Blades)` vs `Booster / Jet / RCS Nozzle` (outward normal-aligned static bell) vs `Wheel` vs `Canopy`, and fly immediately.
- **Test (Flight Range):** Toggle **`1g Atmosphere`** (1,200m runway + helipad tower + banked aerial slalom rings) vs **`0g Vacuum`** (orbital launch cradle + 6DOF docking rings + asteroid field) with **`[G]`**, **`Shoot Tail Rotor [X]`**, **`Canopy/Flaps [O]`**, **`Kinetic Slug [F]`**, and **`Respawn [R]`**.

## Scripts
```bash
npm install --install-links
npm run dev      # Launch Vite workbench
npm run lint     # tsc --noEmit
npm test         # Headless Node + Rapier WASM + glTF round-trip test suite
npm run build    # Production bundle
```
