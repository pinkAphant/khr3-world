import assert from "node:assert/strict";
import test from "node:test";
import * as THREE from "three";
import {
  assertSceneIdentityWorldScale,
  ensureHeadlessFileReader,
  exportSceneToRawGlb,
  loadKhrGlb,
  planAssembly,
  validateKhrGlb,
} from "@khr3/core";
import {
  GARAGE_SETUP_ORDER,
  GARAGE_SETUP_PRESETS,
  HYPERCAR_DRY_LAT_CURVE,
  KOLMO_SILO_ORDER,
  MELEE_CYCLE_DURATION_S,
  acquireBuiltInSiloBundle,
  applyGarageSetupToBundle,
  classifyKhrSiloBundle,
  compilePacejkaToCurveData,
  computeKineticSlugImpulse,
  computeSiloHubLayout,
  createBreakableSupplyCrateBundle,
  createMathCarTemplateBundle,
  evaluateMeleeSwingKinematics,
  evaluatePacejkaMagic,
  exportSiloBundleToGlb,
  ingestSiloGlbBytes,
  resolveWorldSurfacePreset,
  solveHydrostaticEquilibrium,
} from "../src/index";

function countMeshes(root: THREE.Object3D): number {
  let count = 0;
  root.traverse((obj) => {
    if ((obj as THREE.Mesh).isMesh) count++;
  });
  return count;
}

test("Pacejka Magic Formula compiler generates normalized monotone-domain 8-knot KhrCurveData", () => {
  const zeroVal = evaluatePacejkaMagic(0, { B: 10.5, C: 1.9, D: 1.32, E: 0.95 });
  assert.equal(zeroVal, 0);

  const peakNear = evaluatePacejkaMagic(0.14, { B: 10.5, C: 1.9, D: 1.32, E: 0.95 });
  assert.ok(peakNear > 1.0 && peakNear <= 1.35, `Expected Pacejka peak near D=1.32, got ${peakNear}`);

  const curve = compilePacejkaToCurveData(
    { B: 9.2, C: 1.85, D: 1.25, E: 0.88 },
    [0, 0.04, 0.09, 0.15, 0.24, 0.4, 0.68, 1.0],
  );
  assert.equal(curve.points.length, 8);
  assert.equal(curve.points[0]!.x, 0);
  assert.equal(curve.points[7]!.x, 1);
  assert.ok(Number.isFinite(curve.points[0]!.r_out), "First knot must define finite outgoing tangent r_out");
  assert.ok(Number.isFinite(curve.points[7]!.r_in), "Last knot must define finite incoming tangent r_in");

  for (let i = 0; i < curve.points.length; i++) {
    const pt = curve.points[i]!;
    assert.ok(Number.isFinite(pt.y) && pt.y >= 0, `Knot ${i} y must be non-negative finite`);
    if (i > 0 && i < curve.points.length - 1) {
      assert.ok(Number.isFinite(pt.r_in) && Number.isFinite(pt.r_out), `Interior knot ${i} slopes must be finite`);
    }
    if (i > 0) {
      assert.ok(pt.x > curve.points[i - 1]!.x, "Knot X coordinates must strictly increase");
    }
  }

  assert.equal(HYPERCAR_DRY_LAT_CURVE.points.length, 8);
  assert.equal(HYPERCAR_DRY_LAT_CURVE.points[3]!.y, 1.0);
});

test("Ecctrl Garage dynamics setups mutate drivetrain, Pacejka slip curves, and world surface presets", () => {
  assert.equal(GARAGE_SETUP_ORDER.length, 5);
  for (const id of GARAGE_SETUP_ORDER) {
    const bundle = createMathCarTemplateBundle();
    const updated = applyGarageSetupToBundle(bundle, id);
    const preset = GARAGE_SETUP_PRESETS[id];
    assert.ok(updated.tune, `Bundle after ${id} must carry KhrCarConfig tune`);
    assert.equal(updated.tune.gearRatios?.length, preset.tunePatch.gearRatios?.length);
    assert.ok(updated.tune.engineTorqueCurveData && updated.tune.steerAngleCurveData);

    for (const w of updated.wheels) {
      assert.ok(w.lngSlipRatioCurveData && w.latSlipRatioCurveData, "Every wheel must receive Pacejka slip curves");
    }

    if (id === "drift_90s") {
      const frontWheels = updated.wheels.filter((w) => w.steer);
      const rearWheels = updated.wheels.filter((w) => !w.steer);
      assert.ok(frontWheels.length >= 2 && rearWheels.length >= 2);
      for (const fw of frontWheels) {
        assert.equal(fw.drive, false, "90s Street Drift preset must disable front-axle drive");
        assert.equal(fw.driveTorqueWeight, 0);
        assert.ok((fw.maxSteeringAngle ?? 0) >= 0.8, "90s Street Drift preset must grant high angle lock");
      }
      for (const rw of rearWheels) {
        assert.equal(rw.drive, true, "90s Street Drift preset must route full torque to rear axle");
        assert.equal(rw.driveTorqueWeight, 2.0);
      }
    }
  }

  assert.equal(
    resolveWorldSurfacePreset({ altitudeY: 24, onRoad: true }),
    "hypercar_dry",
  );
  assert.equal(
    resolveWorldSurfacePreset({ altitudeY: 1.2, onRoad: false, waterLevelY: 0 }),
    "wet_asphalt",
  );
  assert.equal(
    resolveWorldSurfacePreset({ altitudeY: 185, onRoad: false }),
    "snow_ice",
  );
  assert.equal(
    resolveWorldSurfacePreset({ altitudeY: 32, onRoad: false, aridWeight: 0.75 }),
    "gravel_rally",
  );
  assert.equal(
    resolveWorldSurfacePreset({ altitudeY: 45, onRoad: false, aridWeight: 0.1 }),
    "offroad_6x6_at",
  );
});

test("Marina naval hydrostatic equilibrium solver reaches positive transverse metacentric height GM_T", () => {
  const eq = solveHydrostaticEquilibrium(1120, -0.12);
  assert.equal(eq.stable, true, "KHR-V28 hull must be hydrostatically and metacentrially stable");
  assert.ok(
    eq.staticWaterlineLocalY > -0.6 && eq.staticWaterlineLocalY < 0.35,
    `Expected realistic planing hull waterline local Y, got ${eq.staticWaterlineLocalY}m`,
  );
  assert.ok(
    Math.abs(eq.displacedMassKg - 1120) < 6,
    `Expected displaced mass within 6 kg of 1120 kg, got ${eq.displacedMassKg}`,
  );
  assert.ok(
    eq.gmTransverseM > 0.15,
    `Transverse metacentric height GM_T must be > 0.15 m for roll stability, got ${eq.gmTransverseM}`,
  );
});

test("All 6 Kolmo Silo archetypes maintain [1, 1, 1] SI scale, multi-part hierarchy, and round-trip classification", () => {
  assert.deepEqual(KOLMO_SILO_ORDER, ["garage", "hangar", "marina", "armory", "melee", "c12"]);

  for (const silo of KOLMO_SILO_ORDER) {
    const bundle = acquireBuiltInSiloBundle(silo);
    bundle.scene.updateMatrixWorld(true);
    assertSceneIdentityWorldScale(bundle.scene);

    const plans = planAssembly(bundle);
    assert.ok(plans.length >= 1, `planAssembly(${silo}) must produce >= 1 valid root assembly plan`);

    const meshCount = countMeshes(bundle.scene);
    assert.ok(meshCount >= 3, `Silo "${silo}" archetype must be a multi-part assembly (>=3 meshes), got ${meshCount}`);

    const cls = classifyKhrSiloBundle(bundle);
    assert.equal(cls.silo, silo, `Expected classifyKhrSiloBundle(${silo}) -> "${silo}", got "${cls.silo}"`);
  }

  const vtol = acquireBuiltInSiloBundle("hangar");
  assert.equal(vtol.propellers.length, 4, "Hangar KHR-VX4 Quad-VTOL must declare 4 lift-fan propellers");
  assert.ok(vtol.socketPoses.driverSeat && vtol.socketPoses.driverExit, "Hangar KHR-VX4 must expose driverSeat + driverExit sockets");

  const boat = acquireBuiltInSiloBundle("marina");
  assert.equal(boat.scene.userData.watercraft, true, "Marina KHR-V28 must mark watercraft metadata");
  assert.ok(boat.socketPoses.driverSeat && boat.socketPoses.driverExit, "Marina KHR-V28 must expose driverSeat + driverExit sockets");

  const carbine = acquireBuiltInSiloBundle("armory");
  assert.ok(carbine.socketPoses.muzzle && carbine.socketPoses.grip_r, "Armory KHR-K9 must expose muzzle + grip_r sockets");

  const blade = acquireBuiltInSiloBundle("melee");
  assert.ok(blade.socketPoses.blade_tip && blade.socketPoses.blade_base, "Melee KHR-B4 must expose blade_base + blade_tip sweep sockets");

  const target = acquireBuiltInSiloBundle("c12");
  const armorPlates = target.bodies.filter((b) => b.breakaway !== undefined);
  assert.equal(armorPlates.length, 2, "Proving Range KHR-TGT1 must carry 2 breakaway reactive armor plates");

  const crate = createBreakableSupplyCrateBundle("#d97706");
  assertSceneIdentityWorldScale(crate.scene);
  assert.ok(planAssembly(crate).length >= 1, "KHR-CRT2 breakaway crate must produce valid assembly plan");
});

test("Melee 3-phase swing kinematics, kinetic slug impulse, and grounded Silo Hub layout behave deterministically", () => {
  const idle = evaluateMeleeSwingKinematics(-1);
  assert.equal(idle.phase, "idle");
  assert.equal(idle.activeHitWindow, false);

  const windup = evaluateMeleeSwingKinematics(0.04);
  assert.equal(windup.phase, "windup");
  assert.equal(windup.activeHitWindow, false);

  const active = evaluateMeleeSwingKinematics(0.15);
  assert.equal(active.phase, "active");
  assert.equal(active.activeHitWindow, true);
  assert.ok(active.progress > 0.2 && active.progress < 0.7);

  const recovery = evaluateMeleeSwingKinematics(0.32);
  assert.equal(recovery.phase, "recovery");
  assert.equal(recovery.activeHitWindow, false);

  const finished = evaluateMeleeSwingKinematics(MELEE_CYCLE_DURATION_S + 0.05);
  assert.equal(finished.phase, "idle");

  const impulseVec = computeKineticSlugImpulse([0, 0, -2], 340);
  assert.equal(impulseVec[0], 0);
  assert.equal(impulseVec[1], 0);
  assert.equal(impulseVec[2], -340);

  const layout = computeSiloHubLayout(
    [680, 26, 420],
    { pos: [740, 0.25, 480], rotY: 0.4 },
    () => 25.0,
    "island",
  );
  const dxVtol = layout.hangarVtol.pos[0] - layout.garageCar.pos[0];
  const dzVtol = layout.hangarVtol.pos[2] - layout.garageCar.pos[2];
  assert.ok(Math.hypot(dxVtol, dzVtol) > 10, "Hangar helipad and Garage car pad must not overlap");
  assert.equal(layout.rangeTargets.length, 3);
});

test("Khronos .glb binary export and universal Silo loader round-trip rigged and raw non-[1,1,1] assets", async () => {
  ensureHeadlessFileReader();

  // 1. Round-trip Hangar KHR-VX4 Quad-VTOL through binary .glb
  const vtolSrc = acquireBuiltInSiloBundle("hangar");
  const vtolGlb = await exportSiloBundleToGlb(vtolSrc);
  const vtolValid = validateKhrGlb(vtolGlb);
  assert.equal(vtolValid.valid, true, `Expected spec-valid GLB for KHR-VX4: ${vtolValid.issues.join(", ")}`);

  const vtolLoaded = await loadKhrGlb(vtolGlb, { dracoDecoderPath: false });
  assertSceneIdentityWorldScale(vtolLoaded.scene);
  assert.equal(vtolLoaded.propellers.length, 4);
  assert.equal(classifyKhrSiloBundle(vtolLoaded).silo, "hangar");

  // 2. Round-trip Armory KHR-K9 Carbine through ingestSiloGlbBytes
  const carbineSrc = acquireBuiltInSiloBundle("armory");
  const carbineGlb = await exportSiloBundleToGlb(carbineSrc);
  const ingestedCarbine = await ingestSiloGlbBytes(carbineGlb, "khr_k9_carbine.glb");
  assert.equal(ingestedCarbine.gateNormalized, false, "Rigged @khr3/core GLB should mount directly without gate fallback");
  assert.equal(ingestedCarbine.classification.silo, "armory");
  assert.ok(ingestedCarbine.bundle.socketPoses.muzzle, "Muzzle socket must survive GLB round-trip");

  // 3. Raw unnormalized non-[1,1,1] DCC scene falls back to @pinkaphant/kolmo/gate SI normalization
  const rawScene = new THREE.Scene();
  const nonUnitGroup = new THREE.Group();
  nonUnitGroup.name = "raw_katana_export";
  nonUnitGroup.scale.set(0.01, 0.01, 0.01); // Centimeter DCC export violating [1,1,1] SI rule
  const bladeMesh = new THREE.Mesh(
    new THREE.BoxGeometry(8, 6, 95),
    new THREE.MeshStandardMaterial({ color: 0x94a3b8 }),
  );
  bladeMesh.position.set(0, 12, 0);
  nonUnitGroup.add(bladeMesh);
  rawScene.add(nonUnitGroup);
  rawScene.updateMatrixWorld(true);

  const rawBytes = await exportSceneToRawGlb(rawScene);
  const ingestedBlade = await ingestSiloGlbBytes(rawBytes, "cyber_katana_blade.glb");
  assert.equal(ingestedBlade.gateNormalized, true, "Non-[1,1,1] raw GLB must auto-normalize via Kolmo Asset Gate");
  assertSceneIdentityWorldScale(ingestedBlade.bundle.scene);
  assert.equal(ingestedBlade.classification.silo, "melee");
});
