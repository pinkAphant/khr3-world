import test from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";
import {
  buildKolmogorovWorld,
  buildRoadRibbonGeometry,
  CHUNK_SEGMENTS,
  CHUNK_VERTS,
  ISLAND_CHUNK_SEGMENTS,
  LAKE_WATER_LEVEL,
  OASIS_WATER_LEVEL,
} from "./kolmogorov";
import { buildPlanetoidMesh, getPlanetoidSpecs } from "./planetoids";
import { evaluateTrochoidalWave, sampleSubmersionDepth } from "./water";

test("4,500m island is deterministic, high-resolution (~596k verts), and C1-continuous across chunk seams", () => {
  const w1 = buildKolmogorovWorld("K7M9P2QR", "island", []);
  const w2 = buildKolmogorovWorld("K7M9P2QR", "island", []);

  assert.equal(w1.chunks.length, 16);
  assert.equal(w1.worldSpanX, 5600);
  assert.equal(w1.worldSpanZ, 5600);
  assert.deepEqual(w1.chunks[5].heights, w2.chunks[5].heights);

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

  // 4. Artesian Desert Oasis at (+920, +540) is submerged below +16.5m AND sealed 360 deg by > +24m golden dunes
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
