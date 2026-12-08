Needle Tooling for Planet-67 — Research & Plan
July 11, 2026 · Research doc, no code changes. Stack stays: Vite + R3F + ecctrl 2.0 + Rapier.


________________


The one-sentence answer
Needle's asset pipeline is cherry-pickable without adopting their engine — the two useful pieces are @needle-tools/gltf-progressive (a standalone npm package that explicitly supports React Three Fiber) and Needle Cloud (upload a GLB, get back a Draco/KTX2/LOD-optimized version + CDN URL). No Unity, no Godot, no engine migration.


________________


What Needle actually is (the parts map)
Piece
	What it is
	Usable with your R3F stack?
	Needle Engine
	Full web 3D engine built on a forked three.js, with its own component system, physics (Rapier), XR, networking
	❌ No — the fork collides with R3F's three version, and it wants to own the render loop that ecctrl/TimeControl owns
	Unity / Blender integrations
	Design in Unity/Blender → export glTF web app
	❌ Not your workflow
	Needle Cloud
	Web service: upload glTF/GLB/FBX/VRM → automatic Draco + KTX2 + Meshopt + mesh/texture LOD generation + global CDN hosting
	✅ Yes — engine-agnostic. You can also just download the optimized GLB and self-host it
	@needle-tools/gltf-progressive
	Standalone npm package, works with "vanilla three.js, React Three Fiber" (their words). Progressive mesh+texture LOD streaming, one function call
	✅ Yes
	FastHDR
	KTX2 UASTC HDR environment maps — ~10× faster load than EXR, ~95% less GPU memory. 27+ free ready-made environments
	✅ Yes (plain KTX2, loads in any three.js)
	

The key insight: the thing you saw in that browser overlay (Needle's inspector tools) is separate from the engine too. Their whole optimization pipeline is built on open standards — glTF, Draco, KTX2, Meshopt — so the outputs work anywhere.


________________


Piece 1: Needle Cloud (the GLB optimizer)
What it does when you drop a GLB on the website:


* Mesh compression: Draco (static, ~20× geometry reduction) or Meshopt (animated — preserves morph targets & animation data that Draco discards)
* Texture compression: KTX2 ETC1S (color maps) / UASTC (normal/roughness) / WebP — stays compressed in GPU memory, unlike PNG/JPG/WebP which decompress
* Auto mesh LODs (up to 6 levels) + progressive texture LODs (loads 128px first, streams up)
* Claimed ~90% bandwidth and memory savings vs unoptimized
* Every upload gets a versioned CDN URL; originals kept for download


Two optimization profiles:




	World
	Product
	Use case
	Games, environments ← yours
	E-commerce hero shots
	Mesh LOD levels
	6
	3
	Min texture size
	128px
	512px
	Priority
	Fast load, low bandwidth
	Max fidelity
	

Pricing/licensing (verify on their site — dollar amounts not published in what I could fetch):


* Free tier: non-commercial use, Needle logo visible, works today
* Pro license: required for commercial use, includes Needle Cloud, unlocks higher storage
* Their FAQ confirms: "you can download your files as glTF for use in other programs" — so the free tier can act as a one-shot optimizer even if you self-host the result


⚠️ Critical check before trusting it with the rover: your code does scene.getObjectByName('WHEEL_FL') etc. Draco/Meshopt/KTX2 compress data, not the node graph — names should survive. But verify on one file first: upload moon-rover.glb, download optimized, load it, log the node names. This is the make-or-break test and it takes 5 minutes.


________________


Piece 2: gltf-progressive (the loader)
npm i @needle-tools/gltf-progressive


One function call attaches to your existing GLTFLoader; after that, loading is automatic:


* LOD selection by screen density (not just distance) — the rover far away on the planet's horizon loads/renders low-poly automatically
* Progressive textures: low-res first, full-res streams in when visible
* Faster raycasting — raycasts against the low-poly LOD instead of the full mesh (relevant: your ENTER_RADIUS checks and any future aiming raycasts)
* Handles KTX2/Draco/Meshopt decoding setup for you
* Mobile data-saver support


The catch: the loader is free and standalone, but the LOD assets it streams have to be generated somewhere — and generation happens via Needle Cloud (or a Needle Engine build). So the realistic pairing is: assets on Needle Cloud + this loader in Planet-67. Without Needle Cloud, this package has nothing progressive to load.


R3F integration reality-check: drei's useGLTF uses a shared GLTFLoader under the hood — gltf-progressive hooks GLTFLoader, and their docs name React Three Fiber support explicitly. Still: prototype on ONE asset (a prop, not the girl) before rolling it across the game.


________________


The no-vendor alternative (for honesty)
Everything Needle Cloud does except progressive LOD streaming, you can do free/local with gltf-transform (open-source CLI):


npx @gltf-transform/cli optimize moon-rover.glb rover-opt.glb \


  --compress draco --texture-compress ktx2


* Same Draco/Meshopt/KTX2 open standards, run on your own machine, zero accounts
* No CDN, no auto-LOD-streaming, no versioning — just a smaller file you host yourself
* This is the right call if Needle's commercial licensing turns out to cost more than it's worth for an indie project


Decision shape: gltf-transform = 80% of the win (file size), free forever. Needle Cloud + gltf-progressive = the last 20% (streaming LODs, density-based quality, faster raycasts, CDN) for a license fee once the game is commercial.


________________


Concrete plan for Planet-67 (when you say go — nothing touched yet)
1. Test the pipeline on one asset — upload moon-rover.glb to Needle Cloud free tier → download the "Optimized" version → verify WHEEL_FL…BOOSTER_R node names survive → compare file size + load time.
2. The girl needs Meshopt, not Draco — she has named animation clips; Draco discards animation-adjacent data, Meshopt preserves it. Needle Cloud picks automatically, but verify her clips (Idle, Walk, etc.) all still play.
3. fitToSpan is unaffected — it measures the loaded scene graph; compression changes bytes, not dimensions. Wheel radius/width measurements from Box3.setFromObject should be identical. Verify once.
4. If test passes: decide hosting — (a) keep GLBs in public/ but optimized (gltf-transform or downloaded from Needle Cloud, free, zero new dependencies), or (b) load from Needle Cloud CDN URLs + add gltf-progressive (streaming LODs, needs their URL scheme).
5. FastHDR bonus: grab a free space-y environment map from their HDR library for image-based lighting on the planet — cheap visual upgrade, plain KTX2 file, no lock-in.
6. License checkpoint: before Planet-67 is ever commercial, check current Needle Pro pricing (engine.needle.tools/docs → pricing) or fall back to the gltf-transform path.


________________


Open questions (things I could NOT verify — not guesses)
* Exact Needle Pro dollar pricing (their pricing page didn't come through in research; check directly)
* Whether Needle Cloud free-tier assets served from their CDN carry usage limits/watermarks beyond the logo requirement
* gltf-progressive's license (it's on GitHub at needle-tools/gltf-progressive — check the LICENSE file before shipping)
* Whether progressive mesh LODs interact badly with Rapier trimesh colliders (colliders should come from the original geometry, not a streamed LOD — your chassis is a CuboidCollider so likely fine, but the planet mesh matters if it's a trimesh)


________________




Sources: engine.needle.tools/docs/cloud, engine.needle.tools/docs/gltf-progressive, engine.needle.tools/docs/how-to-guides/optimization, cloud.needle.tools + FAQ, github.com/needle-tools/gltf-progressive, engine.needle.tools/docs/three