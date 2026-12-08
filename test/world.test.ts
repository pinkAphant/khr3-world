import assert from "node:assert/strict";
import test from "node:test";
import * as THREE from "three";
import { assertSceneIdentityWorldScale } from "@khr3/core";
import {
  ISLAND_DIAMETER,
  MATH_CAR_SPECS,
  acquireMathCarInstance,
  buildExplorerSuitGroup,
  buildForeverRoadNetwork,
  buildIslandRingNetwork,
  buildKolmogorovWorld,
  buildParametricSpeedboatGroup,
  buildPlanetoidMesh,
  createHeightfieldGeometry,
  createMathCarTemplateBundle,
  evaluateMultiPlanetGravity,
  evaluateTrochoidalWave,
  evaluateWildLand,
  generateIslandRingNodes2D,
  getPlanetoidSpecs,
  sampleRapierHeightfield,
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

test("heightfield geometry and Rapier column-major transposition preserve 1:1 grid coordinates", () => {
  const rowMajor = new Float32Array([
    1, 2, 3,
    4, 5, 6,
    7, 8, 9,
  ]);
  const colMajor = transposeHeightfieldForRapier(rowMajor, 2, 2);
  assert.deepEqual(Array.from(colMajor), [1, 4, 7, 2, 5, 8, 3, 6, 9]);

  const geoCol = createHeightfieldGeometry(colMajor, 10, 10, 2, 2, "rapier-column-major");
  const geoRow = createHeightfieldGeometry(rowMajor, 10, 10, 2, 2, "row-major");
  const posCol = geoCol.getAttribute("position");
  const posRow = geoRow.getAttribute("position");
  assert.equal(posCol.count, 9);
  for (let i = 0; i < posCol.count; i++) {
    assert.ok(Math.abs(posCol.getY(i) - posRow.getY(i)) < 1e-6);
  }
  geoCol.dispose();
  geoRow.dispose();

  const sampled = sampleRapierHeightfield((x, z) => x * 2 + z, -5, -5, 10, 10, 2, 2);
  assert.equal(sampled.length, 9);
  assert.equal(sampled[0], -15);
  assert.equal(sampled[8], 15);
});

test("Kolmogorov 4.5 km island, Forever Road network, multi-planet gravity, and trochoidal waves are deterministic", () => {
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
      assert.ok(sp.x >= -640 && sp.x <= 640 && sp.z >= -320 && sp.z <= 1280, `Road sample (${sp.x}, ${sp.z}) exceeded highway terrain bounds`);
    }
  }
  for (const br of highwayWorld.roadBranches) {
    for (const sp of br.samples) {
      assert.ok(sp.x >= -640 && sp.x <= 640 && sp.z >= -320 && sp.z <= 1280, `Road sample (${sp.x}, ${sp.z}) exceeded highway terrain bounds`);
    }
  }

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
