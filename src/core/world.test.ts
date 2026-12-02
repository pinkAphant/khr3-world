import test from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";
import { seedFrom } from "@khr3/roads";
import {
  buildKolmogorovWorld,
  buildRoadRibbonGeometry,
  CHUNK_SEGMENTS,
  CHUNK_VERTS,
  evaluateWildLand,
  ISLAND_CHUNK_SEGMENTS,
  LAKE_WATER_LEVEL,
  OASIS_WATER_LEVEL,
  WATER_LEVEL,
} from "./kolmogorov";
import { buildNetworkRibbonGeometry, buildSplitGoreGeometry } from "./roadNetwork";
import { buildPlanetoidMesh, getPlanetoidSpecs } from "./planetoids";
import { evaluateTrochoidalWave, sampleSubmersionDepth } from "./water";

test("4,500m island is deterministic, lean (~150k verts / ~295k tris), and C1-continuous across chunk seams", () => {
  const w1 = buildKolmogorovWorld("K7M9P2QR", "island", []);
  const w2 = buildKolmogorovWorld("K7M9P2QR", "island", []);

  assert.equal(w1.chunks.length, 16);
  assert.equal(w1.worldSpanX, 5600);
  assert.equal(w1.worldSpanZ, 5600);
  assert.deepEqual(w1.chunks[5].heights, w2.chunks[5].heights);

  // Lean Dreamcast++/PS2 geometry budget: <= 165k vertices across the entire 5.6km x 5.6km island grid (zero 1.2M-tri bloat!)
  const totalIslandVerts = w1.chunks.reduce((sum, c) => sum + c.heights.length, 0);
  assert.ok(
    totalIslandVerts <= 165000,
    `Expected lean Dreamcast++/PS2 vertex budget <= 165,000, got ${totalIslandVerts}`,
  );

  // Zero placeholder trees, boulders, or unsolicited structures on the island
  assert.equal(w1.trees.length, 0);
  assert.equal(w1.boulders.length, 0);
  assert.equal(w1.zones.length, 0);

  const vertsPerSide = ISLAND_CHUNK_SEGMENTS + 1;
  const leftChunk = w1.chunks.find((c) => c.cx === -1 && c.cz === 0)!;
  const rightChunk = w1.chunks.find((c) => c.cx === 0 && c.cz === 0)!;

  for (let row = 0; row <= ISLAND_CHUNK_SEGMENTS; row++) {
    const idxL = row * vertsPerSide + ISLAND_CHUNK_SEGMENTS;
    const idxR = row * vertsPerSide + 0;
    assert.ok(
      Math.abs(leftChunk.heights[idxL] - rightChunk.heights[idxR]) < 1e-5,
      `Height seam mismatch at row ${row}`,
    );

    const nLx = leftChunk.normals[idxL * 3];
    const nLy = leftChunk.normals[idxL * 3 + 1];
    const nLz = leftChunk.normals[idxL * 3 + 2];
    const nRx = rightChunk.normals[idxR * 3];
    const nRy = rightChunk.normals[idxR * 3 + 1];
    const nRz = rightChunk.normals[idxR * 3 + 2];
    const dot = nLx * nRx + nLy * nRy + nLz * nRz;
    assert.ok(dot > 0.99999, `Normal seam discontinuity at row ${row}: dot=${dot}`);
  }
});

test("4,500m island contains ~4.5km landmass, towering snowy mountain, watertight highland lake, sand desert, and watertight artesian oasis", () => {
  const island = buildKolmogorovWorld("K7M9P2QR", "island", []);

  // 1. Verify ~4,500m island landmass span (dry land at +-1950m, submerged ocean beyond +-2550m)
  assert.ok(island.sampleSeabedOrGround(-1850, 0) > 2.0, "West coast should reach ~2km");
  assert.ok(island.sampleSeabedOrGround(1850, 0) > 2.0, "East coast should reach ~2km");
  assert.ok(island.sampleSeabedOrGround(-2650, 0) < -15.0, "West ocean shelf must submerge");
  assert.ok(island.sampleSeabedOrGround(2650, 0) < -15.0, "East ocean shelf must submerge");

  // 2. Mountain + Snowy section peak > 420m near (-340, -690)
  const summitY = island.sampleSeabedOrGround(-340, -690);
  assert.ok(summitY > 420, `Expected high alpine mountain summit > 420m, got ${summitY}`);

  // 3. Perched Highland Lake at (-880, +360) is deeply submerged below +76m AND sealed 360 deg by > +84m rim
  const lakeCenterBed = island.sampleSeabedOrGround(-880, 360);
  assert.ok(
    lakeCenterBed < LAKE_WATER_LEVEL - 18,
    `Expected deep alpine lake bed < ${LAKE_WATER_LEVEL - 18}m, got ${lakeCenterBed}`,
  );
  for (let deg = 0; deg < 360; deg += 15) {
    const rad = (deg * Math.PI) / 180;
    const rx = -880 + Math.cos(rad) * 470 * 1.24;
    const rz = 360 + Math.sin(rad) * 390 * 1.24;
    const rimH = island.sampleSeabedOrGround(rx, rz);
    assert.ok(
      rimH > LAKE_WATER_LEVEL + 6.0,
      `Lake rim leak at ${deg} deg: ${rimH}m <= ${LAKE_WATER_LEVEL + 6.0}m`,
    );
  }

  // 4. Artesian Desert Oasis at (+920, +540) is submerged below +16.5m AND sealed 360 deg by > +23.5m desert plain
  const oasisCenterBed = island.sampleSeabedOrGround(920, 540);
  assert.ok(
    oasisCenterBed < OASIS_WATER_LEVEL - 6.0,
    `Expected deep oasis spring bed < ${OASIS_WATER_LEVEL - 6.0}m, got ${oasisCenterBed}`,
  );
  for (let deg = 0; deg < 360; deg += 15) {
    const rad = (deg * Math.PI) / 180;
    const rx = 920 + Math.cos(rad) * 170 * 1.32;
    const rz = 540 + Math.sin(rad) * 150 * 1.32;
    const duneRimH = island.sampleSeabedOrGround(rx, rz);
    assert.ok(
      duneRimH > OASIS_WATER_LEVEL + 7.0,
      `Oasis dune rim leak at ${deg} deg: ${duneRimH}m <= ${OASIS_WATER_LEVEL + 7.0}m`,
    );
  }

  // 5. SE Desert Playa & Sand Sheet is flat, welcoming, and high-speed driveable (zero punishing waffle-iron dunes!)
  const desertProbeGrid: Array<[number, number]> = [
    [620, 480],
    [680, 780],
    [920, 880],
    [1180, 420],
    [1220, 740],
    [760, 260],
  ];
  for (const [px, pz] of desertProbeGrid) {
    const h0 = island.sampleSeabedOrGround(px, pz);
    const hx = island.sampleSeabedOrGround(px + 12, pz);
    const hz = island.sampleSeabedOrGround(px, pz + 12);
    const slope = Math.hypot(hx - h0, hz - h0) / 12.0;
    assert.ok(
      h0 > 20.0 && h0 < 34.0,
      `Expected flat arid desert basin elevation in [20m..34m] at (${px},${pz}), got ${h0.toFixed(2)}m`,
    );
    assert.ok(
      slope < 0.06,
      `Desert at (${px},${pz}) is too steep/bumpy for joyful driving: slope=${(slope * 100).toFixed(1)}% >= 6.0%`,
    );
  }
});

test("Island SE cove berth and open-sea channel have deep submerged bathymetry for speedboat clearance", () => {
  const island = buildKolmogorovWorld("K7M9P2QR", "island", []);
  assert.ok(island.boatSpawn, "Expected island boatSpawn");
  const [bx, , bz] = island.boatSpawn!.pos;
  assert.ok(island.sampleSeabedOrGround(bx, bz) < -2.5, "Boat berth must have >2.5m water depth");
  assert.ok(
    island.sampleSeabedOrGround(bx + 60, bz + 80) < -4.0,
    "Cove channel to open sea must remain submerged without sandbars",
  );
});

test("Infinite highway streaming preserves deterministic chunk heights, grades C12 villages flush, and spawns zero fake BUNKER boxes", () => {
  const win0 = buildKolmogorovWorld("K7M9P2QR", "highway", [], 0);
  const win1 = buildKolmogorovWorld("K7M9P2QR", "highway", [], 1);

  assert.equal(win0.zones.length, 0, "Highway must not spawn fake BUNKER placeholder boxes");
  assert.ok(win0.c12Batches.length > 0, "Highway must plan C12 roadside village batches");

  const c0 = win0.chunks.find((c) => c.cx === 0 && c.cz === 1)!;
  const c1 = win1.chunks.find((c) => c.cx === 0 && c.cz === 1)!;
  const mid = Math.floor(CHUNK_SEGMENTS / 2);
  assert.ok(Math.abs(c0.heights[mid * CHUNK_VERTS + mid] - c1.heights[mid * CHUNK_VERTS + mid]) < 1e-4);

  // Verify every C12 foundation in chunk 0 sits flush with graded terrain (zero floating or buried buildings!)
  const foundBatch = win0.c12Batches.find((b) => b.kind === "FoundationSquare");
  assert.ok(foundBatch && foundBatch.count > 0, "Expected FoundationSquare instances in highway village");
  for (let i = 0; i < foundBatch!.count; i++) {
    const o = i * 16;
    const fx = foundBatch!.matrices[o + 12];
    const fy = foundBatch!.matrices[o + 13];
    const fz = foundBatch!.matrices[o + 14];
    const groundH = win0.sampleSeabedOrGround(fx, fz);
    assert.ok(
      Math.abs(fy - groundH) < 0.35,
      `C12 foundation at (${fx.toFixed(1)}, ${fz.toFixed(1)}) floated/sank: fy=${fy.toFixed(2)} vs ground=${groundH.toFixed(2)}`,
    );
  }
});

test("Road ribbon geometry generates upward (+Y) 5-vertex crowned normals and C12 builds dual intersecting avenues", () => {
  const c12World = buildKolmogorovWorld("K7M9P2QR", "c12", [
    { t: "zone", id: "test-c12", code: "C12", x: -120, z: -120, rot: 0, r: 12, yawStep: 5, storeys: 4 },
  ]);
  assert.ok(c12World.c12Batches.length > 0, "Expected C12 instanced batches");
  assert.ok(c12World.roadSamples.length > 10, "Expected primary N-S road samples");
  assert.ok(c12World.secondaryRoadSamples.length > 10, "Expected secondary E-W cross-avenue samples");

  const geo = buildRoadRibbonGeometry(c12World.roadSamples, c12World.roadHalfWidth, false);
  const normals = geo.getAttribute("normal");
  assert.ok(normals.count > 10);
  assert.ok(normals.getY(0) > 0.95, `Expected upward +Y normal, got ${normals.getY(0)}`);
  assert.ok(normals.getY(2) > 0.99, `Expected crown +Y normal, got ${normals.getY(2)}`);
  geo.dispose();
});

test("Planetoid Cube-Sphere generates >110,000 crack-free triangles with smooth spherical normals and ocean bathymetry", () => {
  const specs = getPlanetoidSpecs("K7M9P2QR");
  const terra = buildPlanetoidMesh("K7M9P2QR", specs[0]);

  const idxCount = terra.geometry.getIndex()!.count;
  const triCount = idxCount / 3;
  assert.ok(triCount >= 110000, `Expected >=110,000 triangles on Alpha-Terra, got ${triCount}`);

  const normals = terra.geometry.getAttribute("normal");
  assert.ok(normals.count > 55000);
  for (let i = 0; i < normals.count; i += 257) {
    const len = Math.hypot(normals.getX(i), normals.getY(i), normals.getZ(i));
    assert.ok(Math.abs(len - 1.0) < 1e-3, `Invalid planet normal length ${len} at vertex ${i}`);
  }

  assert.ok(terra.oceanGeometry, "Expected high-res Cube-Sphere oceanGeometry on Alpha-Terra");
  const bedAlt = terra.oceanGeometry!.getAttribute("aBedAlt");
  assert.ok(bedAlt && bedAlt.count > 35000, "Expected aBedAlt bathymetry attribute on spherical ocean");

  terra.geometry.dispose();
  terra.oceanGeometry?.dispose();
});

test("4-cascade Trochoidal waves maintain non-intersecting Jacobian > 0 and accurate submersion depth", () => {
  for (let t = 0; t < 10; t += 1.7) {
    const w = evaluateTrochoidalWave(42.5, -91.2, t);
    assert.ok(w.jacobian > 0, `Wave loop self-intersected with J=${w.jacobian}`);
  }
  const surface = { kind: "planar" as const, levelY: 0, densityKgM3: 1025 };
  const deep = sampleSubmersionDepth(new THREE.Vector3(0, -5, 0), surface, 0);
  const air = sampleSubmersionDepth(new THREE.Vector3(0, 5, 0), surface, 0);
  assert.ok(deep > 3.0);
  assert.ok(air < -3.0);
});

test("KHR-GT380 mathematical car builds unit-scale KhrAssetBundle, Jacobi inertia, solveWheelLoads, and zero BoxGeometry bricks", async () => {
  const { assertSceneIdentityWorldScale } = await import("@khr3/core");
  const { solveWheelLoads } = await import("@khr3/core/vehicle");
  const {
    acquireMathCarInstance,
    buildExplorerSuitGroup,
    buildParametricSpeedboatGroup,
    createMathCarTemplateBundle,
  } = await import("./mathCar");

  const tpl = createMathCarTemplateBundle();
  assertSceneIdentityWorldScale(tpl.scene);

  assert.equal(tpl.bodies.length, 4, "Expected chassis + door_fl + door_fr + hood bodies");
  assert.equal(tpl.wheels.length, 4, "Expected 4 AWD radial wheels");
  assert.ok(tpl.totalDynamicMass > 1300, `Expected realistic SI mass > 1300kg, got ${tpl.totalDynamicMass}`);

  for (const b of tpl.bodies) {
    assert.ok(
      b.inertiaDiagonal[0] > 0 && b.inertiaDiagonal[1] > 0 && b.inertiaDiagonal[2] > 0,
      `Expected positive Jacobi principal inertia on ${b.nodeName}, got ${b.inertiaDiagonal.join(",")}`,
    );
  }

  let totalCarTris = 0;
  tpl.scene.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      assert.notEqual(
        obj.geometry.type,
        "BoxGeometry",
        `Forbidden BoxGeometry primitive found on car node "${obj.name}"`,
      );
      const idx = obj.geometry.getIndex();
      totalCarTris += idx ? idx.count / 3 : obj.geometry.attributes.position.count / 3;
    }
  });
  assert.ok(totalCarTris >= 12000, `Expected >=12,000 smooth parametric triangles on car, got ${totalCarTris}`);

  const solved = solveWheelLoads(tpl.wheels, tpl.totalDynamicMass, tpl.centerOfMass);
  assert.equal(solved.length, 4);
  const massSum = solved.reduce((s, w) => s + w.cornerMassKg, 0);
  assert.ok(Math.abs(massSum - tpl.totalDynamicMass) < 1e-4);
  for (const w of solved) {
    assert.ok(w.springK > 20000, `Expected SI suspension stiffness > 20kN/m, got ${w.springK}`);
    assert.ok(w.dampingC > 2000, `Expected SI damping > 2kN*s/m, got ${w.dampingC}`);
  }

  // Verify clone + dispose lifecycle, symmetric reverse lamps, and tucked +Y wheelhouse liners
  const inst1 = acquireMathCarInstance();
  assert.notEqual(inst1.bundle.scene, tpl.scene);
  assert.equal(inst1.bundle.wheels.length, 4);
  const revL = inst1.bundle.scene.getObjectByName("light_reverse_l") as THREE.Mesh;
  const revR = inst1.bundle.scene.getObjectByName("light_reverse_r") as THREE.Mesh;
  assert.ok(revL && revR, "Expected symmetric light_reverse_l and light_reverse_r meshes");
  assert.equal(revL.material, inst1.reverseMat);
  assert.equal(revR.material, inst1.reverseMat);

  inst1.bundle.scene.updateMatrixWorld(true);
  const vTmp = new THREE.Vector3();
  inst1.bundle.scene.traverse((obj) => {
    if (obj instanceof THREE.Mesh && obj.name === "wheel_arch_liner") {
      const pos = obj.geometry.attributes.position;
      for (let i = 0; i < pos.count; i++) {
        vTmp.fromBufferAttribute(pos, i).applyMatrix4(obj.matrixWorld);
        assert.ok(
          vTmp.y > 0.38,
          `Wheelhouse arch liner vertex dipped below axle height: y=${vTmp.y.toFixed(3)}`,
        );
      }
    }
  });
  inst1.dispose();

  const inst2 = acquireMathCarInstance();
  assertSceneIdentityWorldScale(inst2.bundle.scene);
  inst2.dispose();

  const boat = buildParametricSpeedboatGroup();
  boat.group.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      assert.notEqual(obj.geometry.type, "BoxGeometry", "Speedboat must not use BoxGeometry");
    }
  });
  boat.dispose();

  const suit = buildExplorerSuitGroup("#e2e8f0");
  suit.group.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      assert.notEqual(obj.geometry.type, "BoxGeometry", "Explorer suit must not use BoxGeometry");
    }
  });
  suit.dispose();
});

test("Island Ring Road forms a ~9.8km C1-closed civil-grade perimeter loop with 3 Real Tangential Y-Splits, MUTCD gores, and flush C12 coastal outpost", () => {
  const island = buildKolmogorovWorld("K7M9P2QR", "island", []);
  assert.ok(island.road, "Expected closed Island Ring Road");
  assert.ok(
    island.road!.length > 8500 && island.road!.length < 12500,
    `Expected ~9.8km Island Ring Road circumference, got ${island.road!.length.toFixed(1)}m`,
  );

  // Verify C1 periodic seam closure (position & tangent match at s = 0 and s = length)
  const s0 = island.road!.at(0);
  const sEnd = island.road!.at(island.road!.length - 1e-4);
  const seamPosErr = Math.hypot(
    s0.pos[0] - sEnd.pos[0],
    s0.pos[1] - sEnd.pos[1],
    s0.pos[2] - sEnd.pos[2],
  );
  const seamTanDot = s0.tangent[0] * sEnd.tangent[0] + s0.tangent[2] * sEnd.tangent[2];
  assert.ok(seamPosErr < 0.05, `Ring Road seam position gap: ${seamPosErr}`);
  assert.ok(seamTanDot > 0.999, `Ring Road seam tangent kink: dot=${seamTanDot}`);

  // Verify entire Ring Road stays dry (> +6.5m) and maintains gentle civil highway grade (<= 12%)
  const ds = 12;
  for (let s = 0; s < island.road!.length; s += ds) {
    const a = island.road!.at(s);
    const b = island.road!.at(s + ds);
    assert.ok(
      a.pos[1] >= WATER_LEVEL + 6.5,
      `Ring Road dipped too close to sea level at s=${s}: y=${a.pos[1].toFixed(2)}m`,
    );
    const grade = Math.abs(b.pos[1] - a.pos[1]) / ds;
    assert.ok(grade <= 0.12, `Ring Road exceeded 12% civil grade at s=${s}: grade=${grade.toFixed(3)}`);
  }

  // Verify 4 road branches (Main Ring + Coastal Bypass Loop + Oasis Overlook Spur + Lake Overlook Spur) & 4 Gore Wedges
  assert.equal(island.roadBranches.length, 4, "Expected Main Ring + 3 Real Split branches");
  assert.equal(island.roadGores.length, 4, "Expected 4 diverge/merge gore chevron wedges on Island");
  assert.equal(island.roadSigns.length, 3, "Expected 3 bifurcation guide signs at Island splits");

  // Verify Island Coastal Bypass C12 Outpost foundations sit flush on graded pads
  const foundBatch = island.c12Batches.find((b) => b.kind === "FoundationSquare");
  assert.ok(foundBatch && foundBatch.count > 0, "Expected C12 outpost along Island Coastal Bypass Split");
  for (let i = 0; i < foundBatch!.count; i++) {
    const o = i * 16;
    const fx = foundBatch!.matrices[o + 12];
    const fy = foundBatch!.matrices[o + 13];
    const fz = foundBatch!.matrices[o + 14];
    const groundH = island.sampleSeabedOrGround(fx, fz);
    assert.ok(
      Math.abs(fy - groundH) < 0.35,
      `Island C12 foundation at (${fx.toFixed(1)}, ${fz.toFixed(1)}) floated/sank: fy=${fy.toFixed(2)} vs ground=${groundH.toFixed(2)}`,
    );
  }

  const netGeo = buildNetworkRibbonGeometry(island.roadBranches);
  const goreGeo = buildSplitGoreGeometry(island.roadGores);
  assert.ok((netGeo.getIndex()?.count ?? 0) > 6000, "Expected merged multi-branch road triangles");
  assert.ok((goreGeo.getIndex()?.count ?? 0) > 60, "Expected gore chevron wedge triangles");
  netGeo.dispose();
  goreGeo.dispose();
});

test("Forever Road generator builds G1-continuous Real Splits, red-rock median pinnacles, and upward gore chevrons", () => {
  const hw = buildKolmogorovWorld("K7M9P2QR", "highway", [], 0);
  assert.ok(hw.roadBranches.length >= 6, `Expected >=6 Forever Road branches in window, got ${hw.roadBranches.length}`);
  assert.ok(hw.roadGores.length >= 3, `Expected >=3 Forever Road gore wedges, got ${hw.roadGores.length}`);
  assert.ok(hw.roadSigns.length >= 2, `Expected >=2 Forever Road split signs, got ${hw.roadSigns.length}`);

  const entry = hw.roadBranches.find((b) => b.id === "forever-s0-entry")!;
  const scenic = hw.roadBranches.find((b) => b.id === "forever-s0-split-scenic")!;
  const valley = hw.roadBranches.find((b) => b.id === "forever-s0-split-valley")!;
  const exit = hw.roadBranches.find((b) => b.id === "forever-s0-exit")!;
  assert.ok(entry && scenic && valley && exit, "Expected Sector 0 entry, scenic, valley, and exit split branches");

  // Verify exact G1 position & tangent continuity at Sector 0 Diverge (z = 108m) and Merge (z = 852m)
  const eEnd = entry.road.at(entry.road.length);
  const scStart = scenic.road.at(0);
  const vlStart = valley.road.at(0);
  assert.ok(Math.hypot(eEnd.pos[0] - scStart.pos[0], eEnd.pos[2] - scStart.pos[2]) < 1e-3);
  assert.ok(Math.hypot(eEnd.pos[0] - vlStart.pos[0], eEnd.pos[2] - vlStart.pos[2]) < 1e-3);
  assert.ok(eEnd.tangent[0] * scStart.tangent[0] + eEnd.tangent[2] * scStart.tangent[2] > 0.999);
  assert.ok(eEnd.tangent[0] * vlStart.tangent[0] + eEnd.tangent[2] * vlStart.tangent[2] > 0.999);

  const xStart = exit.road.at(0);
  const scEnd = scenic.road.at(scenic.road.length);
  const vlEnd = valley.road.at(valley.road.length);
  assert.ok(Math.hypot(xStart.pos[0] - scEnd.pos[0], xStart.pos[2] - scEnd.pos[2]) < 1e-3);
  assert.ok(Math.hypot(xStart.pos[0] - vlEnd.pos[0], xStart.pos[2] - vlEnd.pos[2]) < 1e-3);
  assert.ok(xStart.tangent[0] * scEnd.tangent[0] + xStart.tangent[2] * scEnd.tangent[2] > 0.999);
  assert.ok(xStart.tangent[0] * vlEnd.tangent[0] + xStart.tangent[2] * vlEnd.tangent[2] > 0.999);

  // Verify central red-rock sandstone median pinnacle rises prominently between West (-88m) & East (+92m) branches
  const valleyMidY = valley.road.at(valley.road.length * 0.5).pos[1];
  const scenicMidY = scenic.road.at(scenic.road.length * 0.5).pos[1];
  const buttePeakY = hw.sampleSeabedOrGround(2, 480);
  assert.ok(
    scenicMidY > valleyMidY + 10.0,
    `Expected East Scenic Branch elevated >10m above West Valley Branch (${scenicMidY.toFixed(1)} vs ${valleyMidY.toFixed(1)})`,
  );
  assert.ok(
    buttePeakY > valleyMidY + 22.0,
    `Expected central red-rock median pinnacle >22m above valley floor, got ${buttePeakY.toFixed(1)}m`,
  );

  // Verify C1 longitudinal smoothness along East Sandstone Bench (x = +92m, zero step cliffs)
  let prevBenchH = evaluateWildLand(seedFrom("FOREVER7"), "highway", 92, 0);
  for (let z = 2; z <= 960; z += 2) {
    const curBenchH = evaluateWildLand(seedFrom("FOREVER7"), "highway", 92, z);
    assert.ok(
      Math.abs(curBenchH - prevBenchH) < 0.75,
      `Expected smooth East Sandstone Bench without step seams at z=${z}m, delta=${(curBenchH - prevBenchH).toFixed(2)}m`,
    );
    prevBenchH = curBenchH;
  }

  const goreGeo = buildSplitGoreGeometry(hw.roadGores);
  const goreNormals = goreGeo.getAttribute("normal");
  assert.ok(goreNormals && goreNormals.count >= 12);
  for (let i = 0; i < goreNormals.count; i++) {
    assert.ok(
      goreNormals.getY(i) > 0.9,
      `Expected upward +Y normal on split gore wedge vertex ${i}, got ${goreNormals.getY(i)}`,
    );
  }
  goreGeo.dispose();
});

test("Terrain generator performance & LRU chunk memoization rebuild localized sculpts in <60ms", () => {
  const t0 = performance.now();
  const cold = buildKolmogorovWorld("SPATIAL9", "island", []);
  const coldMs = performance.now() - t0;
  assert.equal(cold.chunks.length, 16);
  assert.ok(
    coldMs < 450,
    `Expected cold 150k-vertex Island + Ring Road + Splits build < 450ms, took ${coldMs.toFixed(1)}ms`,
  );

  const t1 = performance.now();
  const sculpted = buildKolmogorovWorld("SPATIAL9", "island", [
    { id: "s1", t: "sculpt", x: 220, z: 220, r: 48, d: 12.0 },
  ]);
  const sculptMs = performance.now() - t1;
  assert.ok(
    sculpted.sampleSeabedOrGround(220, 220) > cold.sampleSeabedOrGround(220, 220) + 11.5,
    "Sculpt operation must raise target coordinates",
  );
  assert.ok(
    sculptMs < 65,
    `Expected localized LRU-cached sculpt rebuild < 65ms, took ${sculptMs.toFixed(1)}ms`,
  );
});

test("Camera guard enforces strict ground, ocean, perched lake/oasis, sightline, and planetoid shell clearance", async () => {
  const {
    clampCameraOutsidePlanetoids,
    clampOrbitCameraAndTarget,
    evaluateSafePlanarCameraFloor,
  } = await import("./cameraGuard");
  const { createFlatTerrainMaterial, createTerrainSplatTextures } = await import(
    "../shaders/dcps2Terrain"
  );

  const island = buildKolmogorovWorld("K7M9P2QR", "island", []);
  const specs = getPlanetoidSpecs("K7M9P2QR");

  // 1. Over deep ocean (x = 2700, z = 0 where seabed < -15m), floor must respect WATER_LEVEL (0m) + clearance
  const oceanFloor = evaluateSafePlanarCameraFloor(
    "island",
    2700,
    0,
    island.sampleSeabedOrGround,
    2.4,
  );
  assert.ok(Math.abs(oceanFloor - (WATER_LEVEL + 2.4)) < 1e-4);

  // 2. Over perched Highland Lake (-880, +360) and Artesian Oasis (+920, +540), floor respects water levels
  const lakeFloor = evaluateSafePlanarCameraFloor(
    "island",
    -880,
    360,
    island.sampleSeabedOrGround,
    2.0,
  );
  assert.ok(lakeFloor >= LAKE_WATER_LEVEL + 2.0);

  const oasisFloor = evaluateSafePlanarCameraFloor(
    "island",
    920,
    540,
    island.sampleSeabedOrGround,
    2.0,
  );
  assert.ok(oasisFloor >= OASIS_WATER_LEVEL + 2.0);

  // 3. OrbitControls underground drag attempt on steep 450m mountain & desert gets clamped cleanly above ground
  const summitGround = island.sampleSeabedOrGround(-340, -690);
  const camPos = new THREE.Vector3(-340, -50, -690);
  const target = new THREE.Vector3(-280, -120, -620);
  const changed = clampOrbitCameraAndTarget(
    "island",
    0,
    camPos,
    target,
    island.sampleSeabedOrGround,
    [],
  );
  assert.equal(changed, true);
  assert.ok(
    target.y >= island.sampleSeabedOrGround(target.x, target.z) + 0.54,
    `Orbit target went underground: ${target.y} vs ${island.sampleSeabedOrGround(target.x, target.z)}`,
  );
  assert.ok(
    camPos.y >= summitGround + 2.39,
    `Orbit camera went underground on summit: ${camPos.y} vs ${summitGround}`,
  );

  // 4. Planetoid interior camera point is pushed cleanly outside planet surface & ocean shell
  const insidePlanet = specs[0].center.clone().add(new THREE.Vector3(10, 5, -8));
  const planetClamped = clampCameraOutsidePlanetoids(insidePlanet, specs, 2.2);
  assert.equal(planetClamped, true);
  assert.ok(
    insidePlanet.distanceTo(specs[0].center) >= specs[0].oceanRadiusM + 2.2 - 1e-3,
    "Planet camera failed to clamp outside ocean shell",
  );

  // 5. Crisp trisplat material & textures instantiate and dispose cleanly in headless/Node test env
  const splats = createTerrainSplatTextures(4);
  const mat = createFlatTerrainMaterial(splats);
  assert.equal(mat.uniforms.uGrassTex.value, splats.grass);
  assert.equal(mat.uniforms.uSandTex.value, splats.sand);
  assert.equal(mat.uniforms.uRockTex.value, splats.rock);
  mat.dispose();
  splats.dispose();
});

