import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import * as THREE from "three";
import { createWorld } from "koota";
import { assertSceneIdentityWorldScale } from "@khr3/core";
import { transposeHeightfield } from "@khr3/roads";
import { latticePose, type PlacedPiece } from "@khr3/c12";
import {
  ISLAND_DIAMETER,
  MATH_CAR_SPECS,
  RCI_CELL_METRES,
  RCI_STREET_METRES,
  WorldImpulseTrait,
  acquireMathCarInstance,
  applyCraterToChunk,
  applyValheimBrushToChunk,
  applyWorldImpulse,
  buildExplorerSuitGroup,
  buildForeverRoadNetwork,
  buildIslandRingNetwork,
  buildKolmogorovWorld,
  buildParametricSpeedboatGroup,
  buildPlanetoidMesh,
  buildRciZonePreviewLayout,
  buildRiverRibbonGeometry,
  clampOrbitCameraAndTarget,
  createFacetedCliffOutcropGeometry,
  createHeightfieldGeometry,
  createMathCarTemplateBundle,
  evaluateMultiPlanetGravity,
  evaluateTectonicMassifRelief,
  evaluateTrochoidalWave,
  evaluateWildLand,
  generateIslandRingNodes2D,
  generateWorldCliffOutcrops,
  getC12CyclotomicBasis,
  getIslandAlpineRiver,
  getIslandTectonicMassif,
  getPlanetoidSpecs,
  patchHeightfieldGeometryRegion,
  planRciZoneNetwork,
  sampleRapierHeightfield,
  snapRciZoneBoxToC12,
  snapRoadTangentToC12Yaw,
  solveC12StructuralCollapse,
  transposeHeightfieldForRapier,
} from "../src/index";

test("KHR-GT380 analytical coupe, speedboat, and explorer suit satisfy [1, 1, 1] SI scale and articulated KHR bodies", () => {
  const bundle = createMathCarTemplateBundle();
  assertSceneIdentityWorldScale(bundle.scene);
  assert.equal(bundle.wheels.length, 4, "KHR-GT380 must expose 4 analytical Lathe radial wheels");
  for (const w of bundle.wheels) {
    assert.ok(Math.abs(w.radius - MATH_CAR_SPECS.wheelRadiusM) < 1e-4);
  }

  const chassis = bundle.bodies.find((b) => b.nodeName === "chassis");
  assert.ok(chassis, "KHR-GT380 chassis body must exist");
  assert.equal(chassis.mass, MATH_CAR_SPECS.chassisMassKg);

  for (const panelName of ["door_fl", "door_fr", "hood"]) {
    const panel = bundle.bodies.find((b) => b.nodeName === panelName);
    assert.ok(panel?.joint, `KHR-GT380 articulated panel "${panelName}" must carry a revolute joint`);
    assert.equal(panel.joint.kind, "revolute");
  }

  const inst = acquireMathCarInstance();
  assertSceneIdentityWorldScale(inst.bundle.scene);
  assert.ok(inst.brakeMat instanceof THREE.MeshStandardMaterial);
  assert.ok(inst.reverseMat instanceof THREE.MeshStandardMaterial);
  inst.dispose();

  const boat = buildParametricSpeedboatGroup();
  boat.group.updateMatrixWorld(true);
  assertSceneIdentityWorldScale(boat.group);
  boat.dispose();

  const suit = buildExplorerSuitGroup("#38bdf8");
  suit.group.updateMatrixWorld(true);
  assertSceneIdentityWorldScale(suit.group);
  suit.dispose();
});

test("heightfield @khr3/roads transposition parity, curvature-aligned quad diagonal flipping, and localized region patching", () => {
  const rowMajor = new Float32Array([
    1, 2, 3,
    4, 5, 6,
    7, 8, 9,
  ]);
  const colMajor = transposeHeightfieldForRapier(rowMajor, 2, 2);
  const roadsColMajor = transposeHeightfield(rowMajor, 2);
  assert.deepEqual(Array.from(colMajor), [1, 4, 7, 2, 5, 8, 3, 6, 9]);
  assert.deepEqual(Array.from(colMajor), Array.from(roadsColMajor));

  const geoCol = createHeightfieldGeometry(colMajor, 10, 10, 2, 2, "rapier-column-major");
  const geoRow = createHeightfieldGeometry(rowMajor, 10, 10, 2, 2, "row-major");
  const posCol = geoCol.getAttribute("position");
  const posRow = geoRow.getAttribute("position");
  assert.equal(posCol.count, 9);
  for (let i = 0; i < posCol.count; i++) {
    assert.ok(Math.abs(posCol.getY(i) - posRow.getY(i)) < 1e-6);
  }
  geoCol.dispose();

  // Verify curvature-aligned quad diagonal flip aligns crease along lower-elevation-delta diagonal
  const ridgeA = createHeightfieldGeometry(new Float32Array([12, 12, 12, 0]), 10, 10, 1, 1, "row-major");
  const ridgeB = createHeightfieldGeometry(new Float32Array([12, 12, 0, 12]), 10, 10, 1, 1, "row-major");
  const idxA = Array.from(ridgeA.getIndex()!.array);
  const idxB = Array.from(ridgeB.getIndex()!.array);
  assert.notDeepEqual(idxA, idxB, "Opposite 45-degree cliff shoulders must flip quad triangulation crease");
  ridgeA.dispose();
  ridgeB.dispose();

  // Verify localized in-place vertex + scorch sub-rectangle patching
  const deltaHeights = new Float32Array(9);
  deltaHeights[4] = 22.5; // 5 + 22.5 = 27.5
  const scorch = new Float32Array(9);
  scorch[4] = 0.85;
  patchHeightfieldGeometryRegion(
    geoRow,
    rowMajor,
    deltaHeights,
    scorch,
    10,
    10,
    2,
    {
      minCol: 1,
      maxCol: 1,
      minRow: 1,
      maxRow: 1,
    },
  );
  assert.ok(Math.abs(geoRow.getAttribute("position").getY(4) - 27.5) < 1e-5);
  assert.ok(Math.abs((geoRow.getAttribute("aScorch") as THREE.BufferAttribute).getX(4) - 0.85) < 1e-5);
  geoRow.dispose();

  const sampled = sampleRapierHeightfield((x, z) => x * 2 + z, -5, -5, 10, 10, 2, 2);
  assert.equal(sampled.length, 9);
  assert.equal(sampled[0], -15);
  assert.equal(sampled[8], 15);
});

test("Rust-inspired spline mountain massif, monotonic downhill alpine river, and road-safe faceted cliff outcrops", () => {
  const massif = getIslandTectonicMassif(42);
  assert.ok(massif.segments.length >= 12, "Tectonic massif must build branched 3D arête spline segments");
  assert.ok(massif.cirques.length >= 2, "Tectonic massif must include concave glacial cirque basins");

  const summitRelief = evaluateTectonicMassifRelief(massif, -340, -190, 8, 4);
  assert.ok(summitRelief > 120, `Expected high alpine summit relief near primary arête crest, got ${summitRelief}`);

  const river = getIslandAlpineRiver(42, 76.0);
  assert.ok(river.samples.length > 20, "Alpine river must sample continuous spline stations from lake to sea");
  assert.ok(river.samples[0]!.y >= 74.0 && river.samples[0]!.y <= 76.5, "River headwaters must originate at cirque lake level (~76m)");
  for (let i = 1; i < river.samples.length; i++) {
    assert.ok(
      river.samples[i]!.y <= river.samples[i - 1]!.y + 1e-5,
      `River elevation must descend monotonically: sample ${i - 1}=${river.samples[i - 1]!.y} -> ${i}=${river.samples[i]!.y}`,
    );
  }
  const mouthY = river.samples[river.samples.length - 1]!.y;
  assert.ok(mouthY <= 0.25, `River mouth must reach sea level (<= 0.25m), got ${mouthY}`);

  const riverGeo = buildRiverRibbonGeometry(river);
  assert.ok(riverGeo.getAttribute("position").count > 40);
  riverGeo.dispose();

  const cliffGeo = createFacetedCliffOutcropGeometry();
  assert.ok(cliffGeo.getAttribute("position").count > 24);
  cliffGeo.dispose();

  const outcrops = generateWorldCliffOutcrops({
    seedInt: 42,
    isHighway: false,
    minX: -1200,
    maxX: 200,
    minZ: -900,
    maxZ: 500,
    gridStepM: 55,
    maxOutcrops: 48,
    sampleHeightAndRoad: (x, z) => ({
      h: evaluateWildLand(42, "island", x, z),
      roadMask: Math.abs(x) < 40 && Math.abs(z) < 40 ? 1 : 0,
      desert: 0,
      snow: 0,
    }),
  });
  assert.ok(outcrops.length > 0, "Expected steep alpine slopes to spawn faceted cliff outcrops");
  for (const c of outcrops) {
    assert.ok(!(Math.abs(c.x) < 40 && Math.abs(c.z) < 40), "Cliff outcrops must respect road/zone exclusion");
    assert.ok(c.y > -8.0, "Cliff outcrops must anchor above ocean abyss");
  }
});

test("uncaged camera guard preserves far planetary-scale inspection while preventing underground clipping", () => {
  const farCam = new THREE.Vector3(18500, 14200, -26400);
  const farTarget = new THREE.Vector3(6400, 140, -9800);
  const clampedFar = clampOrbitCameraAndTarget(
    "highway",
    0,
    farCam,
    farTarget,
    () => 12.0,
    [],
  );
  assert.equal(clampedFar, false, "Uncaged camera guard must NOT pull far horizon inspection back into an artificial box");
  assert.equal(farCam.x, 18500);
  assert.equal(farCam.y, 14200);
  assert.equal(farTarget.z, -9800);

  const subCam = new THREE.Vector3(120, -18, 80);
  const subTarget = new THREE.Vector3(100, -12, 60);
  const clampedSub = clampOrbitCameraAndTarget(
    "island",
    0,
    subCam,
    subTarget,
    () => 28.0,
    [],
  );
  assert.equal(clampedSub, true, "Underground camera and target must be lifted cleanly above terrain floor");
  assert.ok(subCam.y >= 29.0);
  assert.ok(subTarget.y >= 26.0);
});

test("Valheim localized chunk-delta brushes and Koota ECS destructive crater + @khr3/c12 structural BFS collapse", () => {
  const segments = 16;
  const verts = segments + 1;
  const baseHeights = new Float32Array(verts * verts).fill(20.0);
  const deltaHeights = new Float32Array(verts * verts);
  const scorch = new Float32Array(verts * verts);
  const chunkSpec = { originX: -80, originZ: -80, size: 160, segments };

  // 1. Valheim Flatten brush converges terrain smoothly toward targetY = 32m
  const dirtyFlatten = applyValheimBrushToChunk({
    chunk: chunkSpec,
    baseRowHeights: baseHeights,
    deltaRowHeights: deltaHeights,
    mode: "flatten",
    wx: 0,
    wz: 0,
    radiusM: 35,
    strength: 6,
    targetY: 32.0,
  });
  assert.ok(dirtyFlatten !== null, "Valheim brush overlapping chunk center must return dirty vertex bounds");
  const centerIdx = 8 * verts + 8;
  assert.ok(
    baseHeights[centerIdx]! + deltaHeights[centerIdx]! > 20.5 &&
      baseHeights[centerIdx]! + deltaHeights[centerIdx]! <= 32.01,
    `Flatten brush must pull 20m center vertex toward 32m target, got ${baseHeights[centerIdx]! + deltaHeights[centerIdx]!}`,
  );

  // 2. Crater carves depressed bowl + raised ejecta rim + scorch weight
  deltaHeights.fill(0);
  const dirtyCrater = applyCraterToChunk({
    chunk: chunkSpec,
    deltaRowHeights: deltaHeights,
    scorchWeights: scorch,
    wx: 0,
    wz: 0,
    radiusM: 30,
    depthM: 9.0,
  });
  assert.ok(dirtyCrater !== null);
  assert.ok(deltaHeights[centerIdx]! < -6.0, `Crater center must carve deep negative bowl, got ${deltaHeights[centerIdx]}`);
  assert.ok(scorch[centerIdx]! > 0.8, `Crater center must record high scorch weight, got ${scorch[centerIdx]}`);
  // Rim sample at x = +30m (col = 11 -> x = 30m -> u = 1.0 inside 0.82..1.24 ejecta lip)
  const rimIdx = 8 * verts + 11;
  assert.ok(deltaHeights[rimIdx]! > 0.2, `Crater ejecta lip at r=30m must raise positive rim, got ${deltaHeights[rimIdx]}`);

  // 3. Koota WorldImpulseTrait + @khr3/c12 Foundation-BFS structural collapse
  const isolatedWorld = createWorld();
  const impEnt = applyWorldImpulse({ x: 0, y: 20, z: 0, radius: 12, depth: 4.5 }, isolatedWorld, false);
  const impData = impEnt.get(WorldImpulseTrait);
  assert.ok(impData && impData.radius === 12 && impData.depth === 4.5);

  // Build two C12 structures: Building A at (0, 0) inside blast radius, Building B at (36m = 144 steps, 0) untouched
  const pieces: PlacedPiece[] = [
    { id: "a_found", kind: "FoundationSquare", pose: latticePose(0, 0, 0, 80) },
    { id: "a_wall", kind: "Wall", pose: latticePose(0, -6, 0, 80) },
    { id: "a_roof", kind: "Roof", pose: latticePose(0, 0, 0, 92) },
    { id: "b_found", kind: "FoundationSquare", pose: latticePose(144, 0, 0, 80) },
    { id: "b_wall", kind: "Wall", pose: latticePose(144, -6, 0, 80) },
  ];

  const collapse = solveC12StructuralCollapse({
    pieces,
    crater: { x: 0, y: 20, z: 0, radius: 8.0, depth: 5.0 },
    samplePostBlastGround: () => 20.0,
  });
  assert.equal(collapse.collapsed.length, 3, "Severing Building A foundation must collapse its foundation, wall, and unsupported roof");
  assert.equal(collapse.surviving.length, 2, "Untouched Building B outside blast radius must remain standing");
  for (const frag of collapse.collapsed) {
    assert.ok(frag.linvel[1] > 0, "Collapsed debris fragments must receive upward/outward blast impulse");
  }
  isolatedWorld.destroy();
});

test("Kolmogorov 4.5 km island, Forever Road macro horizon, multi-planet gravity, and trochoidal waves are deterministic", () => {
  assert.equal(ISLAND_DIAMETER, 4500);
  const hA = evaluateWildLand(42, "island", 240, -180);
  const hB = evaluateWildLand(42, "island", 240, -180);
  assert.equal(hA, hB);
  assert.ok(Number.isFinite(hA));

  const ringNodes = generateIslandRingNodes2D(42);
  const ringNet = buildIslandRingNetwork(ringNodes, (x, z) => evaluateWildLand(42, "island", x, z));
  assert.ok(ringNet.branches.length >= 1);
  assert.ok(ringNet.primaryBranch && ringNet.primaryBranch.samples.length > 32);

  const foreverNet = buildForeverRoadNetwork(42, 0, 960, (x, z) => evaluateWildLand(42, "highway", x, z));
  assert.ok(foreverNet.branches.length >= 1);

  const highwayWorld = buildKolmogorovWorld("K7M9P2QR", "highway", [], 0);
  assert.ok(highwayWorld.chunks.length > 0);
  assert.equal(highwayWorld.spawnPoint.length, 3);
  for (const br of highwayWorld.roadBranches) {
    for (const sp of br.samples) {
      assert.ok(
        sp.x >= -640 && sp.x <= 640 && sp.z >= -320 && sp.z <= 1280,
        `Road sample (${sp.x}, ${sp.z}) exceeded highway terrain bounds`,
      );
    }
  }
  const farMesaH = highwayWorld.evaluateMacroHorizonHeight(8500, 12000);
  assert.ok(Number.isFinite(farMesaH) && farMesaH > 25, `Forever Road macro horizon must generate distant cordillera relief, got ${farMesaH}`);

  const planets = getPlanetoidSpecs("K7M9P2QR");
  assert.equal(planets.length, 3);
  const grav = evaluateMultiPlanetGravity(
    new THREE.Vector3(0, planets[0]!.radiusM + 10, 0),
    planets,
    new THREE.Vector3(),
  );
  assert.ok(grav.y < -5, `Expected inward gravity toward alpha-terra north pole, got ${grav.toArray()}`);

  const builtPlanet = buildPlanetoidMesh("K7M9P2QR", planets[0]!);
  assert.ok(builtPlanet.colliderVertices.length > 100);
  assert.ok(builtPlanet.colliderIndices.length > 100);
  builtPlanet.geometry.dispose();
  builtPlanet.oceanGeometry?.dispose();

  const wave = evaluateTrochoidalWave(12.5, -8.0, 1.25);
  assert.ok(Number.isFinite(wave.dispY));
  assert.ok(wave.jacobian > 0, `Trochoidal surface Jacobian must stay non-self-intersecting (>0), got ${wave.jacobian}`);
});

test("SimCity RCI C12 cyclotomic zoning snaps to 3m/6m lattice, forms flat-graded streets, and spawns valid hosted Residential, Commercial, and Industrial GLBs", () => {
  assert.equal(RCI_CELL_METRES, 3.0);
  assert.equal(RCI_STREET_METRES, 6.0);

  // 1. Exact @khr3/c12 12-yaw cyclotomic basis & 6m street phase-locking across 0°, 30°, and 90°
  for (const yawStep of [0, 1, 3, 7, 11]) {
    const basis = getC12CyclotomicBasis(yawStep);
    const orthoDot = basis.ux * basis.vx + basis.uz * basis.vz;
    assert.ok(Math.abs(orthoDot) < 1e-6, `C12 basis at yawStep=${yawStep} must be orthonormal`);

    const tapBox = snapRciZoneBoxToC12(14.2, -21.7, 14.4, -21.5, yawStep);
    assert.equal(tapBox.widthCells % 2, 0, "Snapped C12 zone widthCells must phase-lock to 6m street pairs");
    assert.equal(tapBox.depthCells % 2, 0, "Snapped C12 zone depthCells must phase-lock to 6m street pairs");
    assert.equal(Math.abs(tapBox.uCell0 % 2), 0);
    assert.equal(Math.abs(tapBox.vCell0 % 2), 0);

    const previewCells = buildRciZonePreviewLayout(tapBox);
    assert.ok(previewCells.some((c) => c.role === "street"), "Preview layout must include C12 street lanes");
    assert.ok(previewCells.some((c) => c.role === "lot"), "Preview layout must include buildable RCI lots");
  }

  // Verify road tangent snapping to nearest 30° C12 yaw step
  assert.equal(snapRoadTangentToC12Yaw(0, 1), 0);
  assert.equal(snapRoadTangentToC12Yaw(0.5, Math.sqrt(3) * 0.5), 1);
  assert.equal(snapRoadTangentToC12Yaw(1, 0), 3);

  // 2. Plan a connected multi-district Residential + Commercial + Industrial town (including all 5 commercial styles & both industrial styles)
  const boxRes = snapRciZoneBoxToC12(0, 0, 56, 44, 0);
  const boxComAuto = snapRciZoneBoxToC12(boxRes.cx + boxRes.widthM * 0.5 + 2, 0, boxRes.cx + boxRes.widthM * 0.5 + 72, 44, 0);
  const boxIndAuto = snapRciZoneBoxToC12(0, boxRes.cz + boxRes.depthM * 0.5 + 2, 62, boxRes.cz + boxRes.depthM * 0.5 + 48, 0);

  const network = planRciZoneNetwork(
    20261209,
    [
      {
        id: "z-res-auto",
        archetype: "residential",
        style: "auto",
        cx: boxRes.cx,
        cz: boxRes.cz,
        yawStep: 0,
        widthCells: boxRes.widthCells,
        depthCells: boxRes.depthCells,
        groundY: 12.0,
      },
      {
        id: "z-com-auto",
        archetype: "commercial",
        style: "auto",
        cx: boxComAuto.cx,
        cz: boxComAuto.cz,
        yawStep: 0,
        widthCells: boxComAuto.widthCells,
        depthCells: boxComAuto.depthCells,
        groundY: 12.0,
      },
      {
        id: "z-com-hotel",
        archetype: "commercial",
        style: "hotel",
        cx: -66,
        cz: 0,
        yawStep: 0,
        widthCells: 14,
        depthCells: 12,
        groundY: 12.0,
      },
      {
        id: "z-com-jewelry",
        archetype: "commercial",
        style: "jewelry",
        cx: -66,
        cz: 42,
        yawStep: 0,
        widthCells: 12,
        depthCells: 12,
        groundY: 12.0,
      },
      {
        id: "z-com-computer",
        archetype: "commercial",
        style: "computer",
        cx: -66,
        cz: -42,
        yawStep: 0,
        widthCells: 14,
        depthCells: 12,
        groundY: 12.0,
      },
      {
        id: "z-ind-auto",
        archetype: "industrial",
        style: "auto",
        cx: boxIndAuto.cx,
        cz: boxIndAuto.cz,
        yawStep: 0,
        widthCells: boxIndAuto.widthCells,
        depthCells: boxIndAuto.depthCells,
        groundY: 12.0,
      },
      {
        id: "z-ind-power",
        archetype: "industrial",
        style: "power_plant",
        cx: 96,
        cz: 78,
        yawStep: 0,
        widthCells: 16,
        depthCells: 14,
        groundY: 12.0,
      },
    ],
    [],
  );

  assert.ok(network.instances.length > 60, `Expected rich multi-district RCI GLB placements, got ${network.instances.length}`);
  assert.ok(network.colliders.length > 12, `Expected solid Rapier building & fence colliders, got ${network.colliders.length}`);
  assert.ok(network.lotOverlays.length >= 6, `Expected color-coded RCI lot ground pads, got ${network.lotOverlays.length}`);

  const assetsUsed = new Set(network.instances.map((i) => i.asset));
  const subStylesUsed = new Set(network.instances.map((i) => i.subStyle));

  // Verify C12 streets, intersections, sidewalks, streetlights, and chain-link perimeter fences
  assert.ok(assetsUsed.has("R_Straight_6x6.glb"), "RCI districts must form 6x6 C12 street tiles");
  assert.ok(
    assetsUsed.has("R_Intersection_6x6.glb") || assetsUsed.has("R_Crosswalk_6x6.glb"),
    "Adjacent/crossed C12 streets must weld intersections or crosswalks",
  );
  assert.ok(assetsUsed.has("S_Straight_3x6.glb"), "RCI districts must lay 3x6 C12 sidewalks");
  assert.ok(assetsUsed.has("L_LightPole_12gon.glb"), "RCI districts must place 12-gon streetlamps");
  assert.ok(
    assetsUsed.has("fence_chainlink_straight_6m.glb") || assetsUsed.has("fence_chainlink_straight_3m.glb"),
    "Industrial districts must enclose lots in chain-link security fencing",
  );
  assert.ok(
    assetsUsed.has("fence_chainlink_double_gate_6m.glb"),
    "Industrial districts must place a street-facing 6m chain-link double gate",
  );

  // Verify all 3 archetypes + named commercial/industrial sub-styles appear
  for (const expectedStyle of ["hotel", "jewelry", "computer", "power_plant"]) {
    assert.ok(subStylesUsed.has(expectedStyle), `Expected subStyle "${expectedStyle}" in planned RCI network`);
  }

  // Verify every single referenced GLB asset exists on disk in public/assets/glb/
  const glbDir = path.resolve(process.cwd(), "public/assets/glb");
  for (const assetName of assetsUsed) {
    const fullPath = path.join(glbDir, assetName);
    assert.ok(fs.existsSync(fullPath), `Referenced RCI GLB asset missing on disk: ${fullPath}`);
  }

  // 3. Verify buildKolmogorovWorld grades flat C12 pad under rci_zone and filters crater-destroyed buildings
  const zoneOp = {
    id: "op-rci-1",
    t: "rci_zone" as const,
    archetype: "commercial" as const,
    style: "bodega" as const,
    cx: 36,
    cz: 36,
    yawStep: 1, // 30-degree cyclotomic rotation!
    widthCells: 12,
    depthCells: 12,
  };
  const worldBaseC12 = buildKolmogorovWorld("K7M9P2QR", "c12", [], 0);
  const sampleExisting = worldBaseC12.c12Pieces[0]!;
  assert.ok(sampleExisting, "Default c12 topology must spawn baseline procedural C12 pieces");

  // Zone directly over an existing procedural C12 building -> bulldozer rule clears overlapping procedural boxes
  const worldBulldozed = buildKolmogorovWorld(
    "K7M9P2QR",
    "c12",
    [
      {
        id: "op-rci-bulldoze",
        t: "rci_zone",
        archetype: "residential",
        style: "auto",
        cx: -160,
        cz: -138,
        yawStep: 0,
        widthCells: 18,
        depthCells: 18,
      },
    ],
    0,
  );
  assert.ok(
    worldBulldozed.c12Pieces.length < worldBaseC12.c12Pieces.length,
    "SimCity RCI zone must clear overlapping procedural C12 gray-box settlement pieces inside its OBB",
  );

  const worldZoned = buildKolmogorovWorld("K7M9P2QR", "c12", [zoneOp], 0);
  assert.ok(worldZoned.rciNetwork.instances.length > 10);

  const centerH = worldZoned.sampleSeabedOrGround(36, 36);
  const cornerH = worldZoned.sampleSeabedOrGround(36 + 8, 36 - 8);
  assert.ok(
    Math.abs(centerH - cornerH) < 0.05,
    `Graded C12 RCI pad must be dead-flat (<0.05m delta), got center=${centerH} vs offset=${cornerH}`,
  );

  // Apply a Koota crater directly over the zoned district center -> buildings inside blast radius are destroyed
  const worldBlasted = buildKolmogorovWorld(
    "K7M9P2QR",
    "c12",
    [
      zoneOp,
      {
        id: "op-crater-1",
        t: "crater",
        x: 36,
        z: 36,
        r: 28,
        depth: 9.5,
      },
    ],
    0,
  );
  assert.ok(
    worldBlasted.rciNetwork.instances.length < worldZoned.rciNetwork.instances.length,
    "Koota crater blast overlapping RCI district must destroy affected buildings/props",
  );
});
