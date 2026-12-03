# `@khr3/world`

Bare repo for **Gemini 4 Carbon (High) / Deep Thinker + Google Search AI Mode + Google AI Studio** to research, invent, and architect our coupled world, road, biome, HD terrain, and water/buoyancy engine for Three.js (`three/webgpu` + `three/tsl`), PMNDRS / React Three Fiber (`@react-three/fiber`), Rapier (`@dimforge/rapier3d-compat`), `@pinkaphant/ecctrl@2.0.4-beta.6`, `@khr3/core@0.2.17`, `@khr3/c12@0.4.0`, and `@pinkaphant/kolmo@0.8.0`.

## Repo Layout

- `src/index.ts` — Clean bare entry point (zero pre-baked opinionated slop).
- `docs/` — Your authored research & domain prompts:
  - [`docs/research-prompt.md`](./docs/research-prompt.md)
  - [`docs/water.md`](./docs/water.md)
  - [`docs/landmass.md`](./docs/landmass.md)
  - [`docs/boats.md`](./docs/boats.md)
  - [`docs/spacelands.md`](./docs/spacelands.md)
- `docs/stack-contracts/` — Exact API references of the existing published stack so Cloud Gemini knows every existing primitive without reinventing them:
  - [`docs/stack-contracts/ecctrl-api.md`](./docs/stack-contracts/ecctrl-api.md) (`@pinkaphant/ecctrl@2.0.4-beta.6`)
  - [`docs/stack-contracts/khr3-core-api.md`](./docs/stack-contracts/khr3-core-api.md) (`@khr3/core@0.2.17`)
  - [`docs/stack-contracts/khr3-roads-api.md`](./docs/stack-contracts/khr3-roads-api.md) (`@khr3/roads@0.1.1` — `growRoad`, `makeTerrain`, `sampleRapierHeightfield`, `frontage`)
  - [`docs/stack-contracts/khr3-c12-api.md`](./docs/stack-contracts/khr3-c12-api.md) (`@khr3/c12@0.4.0` — `RoadLike`, `planSettlement`, cyclotomic $\mathbb{Z}[1/2, \sqrt{3}]$ sockets)
  - [`docs/stack-contracts/kolmo-api.md`](./docs/stack-contracts/kolmo-api.md) (`@pinkaphant/kolmo@0.8.0` — Koota ECS traits & replay)
  - [`docs/stack-contracts/threejs-khr-flight-readme.md`](./docs/stack-contracts/threejs-khr-flight-readme.md) (`threejs-khr-flight` — KHR Hangar 4-mode workbench pattern)

## Co-op room mutations

Set `WORLD_EDIT_TOKEN` to a strong shared secret. Production startup fails without it. Connect the UI with `?editToken=...`; the client removes the token from the visible URL and sends it when opening the room socket. `WORLD_MAX_ROOMS`, `WORLD_MAX_OPS`, and `WORLD_MAX_SEEN_OP_IDS` optionally override the bounded room-state defaults of 256 rooms, 4,096 operations, and 16,384 operation IDs.

## Package build

`npm run build` emits both the web application and the importable library entrypoint. `npm run pack:dry` verifies the publish contents.
