import { childSeed, mulberry32 } from "@khr3/roads";
import type { CityPresetId, RciArchetype } from "../types/protocol";
import {
  emitContinuousAvenueSlabColliders,
  getC12CyclotomicBasis,
  RCI_CELL_METRES,
  RCI_STREET_METRES,
  type C12CyclotomicBasis,
  type PlannedRciNetwork,
  type RciColliderBox,
  type RciGlbPlacement,
  type RciLotOverlayDecal,
} from "./rciZoning";

export const CITY_PRESET_ORDER: readonly CityPresetId[] = [
  "metropolis",
  "coastal_town",
  "suburb",
  "highway_oasis",
  "industrial_hub",
] as const;

export const CITY_PRESET_LABELS: Record<CityPresetId, string> = {
  metropolis: "Metropolis",
  coastal_town: "Town",
  suburb: "Suburb",
  highway_oasis: "Oasis",
  industrial_hub: "Industry",
};

export type SplitGrammarKind =
  | "curtain_tower"
  | "office_highrise"
  | "apartment_midrise"
  | "grand_hotel"
  | "modular_rambler"
  | "retail_row"
  | "skate_plaza"
  | "gas_diner_oasis"
  | "industrial_yard";

export interface SplitGrammarBuildingSpec {
  readonly kind: SplitGrammarKind;
  readonly seedInt: number;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly rotY: number;
  readonly widthCells: number;
  readonly depthCells: number;
  readonly storeys?: number;
  readonly zoneId: string;
  readonly buildingId?: string;
}

export interface CompiledBuildingOutput {
  readonly instances: RciGlbPlacement[];
  readonly colliders: RciColliderBox[];
  readonly lotOverlay: RciLotOverlayDecal;
  readonly totalHeightM: number;
  readonly storeys: number;
}

export interface CityPadSpec {
  readonly cx: number;
  readonly cz: number;
  readonly ux: number;
  readonly uz: number;
  readonly vx: number;
  readonly vz: number;
  readonly halfU: number;
  readonly halfV: number;
  readonly y: number;
  readonly blendM: number;
}

export interface CityFunctionSpec {
  readonly id: string;
  readonly seedInt: number;
  readonly preset: CityPresetId;
  readonly cx: number;
  readonly cz: number;
  readonly yawStep: number;
  readonly groundY: number;
  readonly blocksU?: number;
  readonly blocksV?: number;
  /** Extends the central C12 avenue to the +V terrace boundary for highway / ring-road junctions */
  readonly withEntrySpurV?: boolean;
  /** Active Koota craters so continuous street corridor colliders clip cleanly around excavated bowls */
  readonly craters?: ReadonlyArray<{ x: number; z: number; r: number }>;
}

export interface GeneratedCityResult {
  readonly id: string;
  readonly preset: CityPresetId;
  readonly cx: number;
  readonly cz: number;
  readonly yawStep: number;
  readonly groundY: number;
  readonly widthM: number;
  readonly depthM: number;
  readonly pad: CityPadSpec;
  readonly network: PlannedRciNetwork;
  readonly buildingCount: number;
  readonly streetTileCount: number;
  readonly sidewalkTileCount: number;
  readonly maxSkylineHeightM: number;
}

const STREET_VEHICLES = [
  "roadtrip_checker_city_taxi.glb",
  "veh_sedan_cruiser_98.glb",
  "veh_coupe_group_b.glb",
  "veh_pickup_4x4.glb",
  "roadtrip_retro_camper_van.glb",
  "roadtrip_lowrider_cruiser.glb",
  "roadtrip_hatchback_pizza_car.glb",
] as const;

const DRIVEWAY_VEHICLES = [
  "veh_pickup_4x4.glb",
  "veh_coupe_group_b.glb",
  "roadtrip_retro_camper_van.glb",
  "roadtrip_rally_cross_bug_sedan.glb",
  "veh_sedan_cruiser_98.glb",
] as const;

const RAMBLER_SOLID_WALLS = [
  "c12_rambler_wall_siding_3x3.glb",
  "c12_rambler_wall_boardbatten_3x3.glb",
  "c12_rambler_wall_masonry_base_3x3.glb",
] as const;

const RAMBLER_BAY_WINDOWS = [
  "c12_win_bay_box_garden_3x3.glb",
  "c12_win_bay_canted_3x3.glb",
  "c12_win_bow_five_lite_3x3.glb",
  "c12_win_wall_picture_flank_3x3.glb",
] as const;

const RAMBLER_UPPER_WINDOWS = [
  "c12_win_wall_double_hung_twin_3x3.glb",
  "c12_win_wall_casement_double_3x3.glb",
  "c12_win_wall_double_hung_3x3.glb",
] as const;

const COMMERCIAL_FACADES = [
  "facade_deco_3x3.glb",
  "facade_shopfront_3x3.glb",
  "facade_bodega_3x3.glb",
  "facade_used_books_3x3.glb",
] as const;

const LIVING_SOFAS = [
  "sofa_2seat_fabric.glb",
  "sofa_3seat_leather_chesterfield.glb",
  "sofa_3seat_midcentury.glb",
  "sofa_sleeper_pullout.glb",
] as const;

const LIVING_ARMCHAIRS = [
  "armchair_barrel_tub.glb",
  "armchair_club_leather.glb",
  "armchair_rocking_pine.glb",
  "armchair_wingback_velvet.glb",
] as const;

const LIVING_COFFEE_TABLES = [
  "coffee_table_drawer_farmhouse.glb",
  "coffee_table_glass_steel.glb",
  "coffee_table_lift_top.glb",
  "coffee_table_oak_shelf.glb",
] as const;

const LIVING_RUGS = [
  "rug_hallway_runner.glb",
  "rug_living_large_rect.glb",
  "rug_living_medium_geometric.glb",
  "rug_round_braided.glb",
] as const;

const LIVING_BOOKSHELVES = [
  "bookshelf_corner_5tier_walnut.glb",
  "bookshelf_cube_2x2_birch.glb",
  "bookshelf_cube_3x3_birch.glb",
  "bookshelf_glass_barrister_walnut.glb",
  "bookshelf_low_3tier_pine.glb",
  "bookshelf_tall_5tier_oak.glb",
] as const;

const LIVING_TV_STANDS = [
  "tv_stand_corner_glass_doors.glb",
  "tv_stand_low_oak_doors.glb",
] as const;

const TABLE_LAMPS = [
  "table_lamp_banker_brass.glb",
  "table_lamp_ceramic_drum.glb",
] as const;

const INDOOR_PLANTS = [
  "plant_aloe_vera_ceramic.glb",
  "plant_bonsai_pine_tray.glb",
  "plant_cactus_column_terracotta.glb",
  "plant_fern_boston_pedestal.glb",
  "plant_ficus_tree_woven.glb",
  "plant_fiddle_leaf_fig.glb",
  "plant_monstera_terracotta.glb",
  "plant_palm_parlor_basket.glb",
] as const;

const KITCHEN_ISLANDS = [
  "kitchen_island_butcher_1500.glb",
  "kitchen_island_marble_2100.glb",
  "kitchen_island_rolling_cart.glb",
] as const;

const KITCHEN_BAR_STOOLS = [
  "kitchen_bar_stool_industrial_steel.glb",
  "kitchen_bar_stool_round_oak.glb",
  "kitchen_bar_stool_swivel_chrome.glb",
] as const;

const KITCHEN_CABINETS = [
  "kcab_base_600_3drawer.glb",
  "kcab_base_900_double.glb",
  "kcab_base_900_sink_tilt.glb",
  "kcab_tall_pantry_600.glb",
  "kcab_upper_600_glass_front.glb",
  "kitchen_sink_farmhouse_cabinet.glb",
] as const;

const KITCHEN_FRIDGES = [
  "fridge_french_door_steel.glb",
  "fridge_retro_mint_rounded.glb",
  "fridge_top_freezer_white.glb",
] as const;

const KITCHEN_STOVES = [
  "stove_electric_smooth_home.glb",
  "stove_gas_4burner_home.glb",
  "stove_pro_6burner_900.glb",
] as const;

const DINING_TABLES = [
  "dining_table_bistro_square_2seat.glb",
  "dining_table_rect_farmhouse_6seat.glb",
  "dining_table_rect_walnut_8seat.glb",
  "dining_table_round_oak_4seat.glb",
] as const;

const DINING_CHAIRS = [
  "dining_chair_crossback_pine.glb",
  "dining_chair_upholstered_walnut.glb",
  "dining_chair_windsor_oak.glb",
  "dining_bench_farmhouse_1500.glb",
] as const;

const BEDROOM_BEDS = [
  "bed_bunk_twin_pine.glb",
  "bed_daybed_trundle_oak.glb",
  "bed_full_oak_platform.glb",
  "bed_king_low_platform.glb",
  "bed_queen_four_poster.glb",
  "bed_queen_walnut_midcentury.glb",
] as const;

const BEDROOM_DRESSERS = [
  "dresser_4drawer_tallboy_oak.glb",
  "dresser_5drawer_narrow_walnut.glb",
  "dresser_6drawer_double_wide.glb",
  "wardrobe_double_pine.glb",
  "wardrobe_single_oak.glb",
  "wardrobe_sliding_modern.glb",
] as const;

const GARAGE_EQUIPMENT = [
  "garage_air_compressor_60gal.glb",
  "garage_battery_charger_cart.glb",
  "garage_bench_grinder_stand.glb",
  "garage_car_lift_2post.glb",
  "garage_drill_press.glb",
  "garage_engine_hoist.glb",
  "garage_engine_stand_v8.glb",
  "garage_floor_jack.glb",
  "garage_hydraulic_shop_press.glb",
  "garage_obd_diagnostic_cart.glb",
  "garage_parts_washer_tank.glb",
  "garage_pegboard_tool_wall.glb",
] as const;

const OFFICE_TECH_PROPS = [
  "tech_boombox_retro.glb",
  "tech_camera_slr_vintage.glb",
  "tech_desk_fan_oscillating.glb",
  "tech_desk_lamp_architect.glb",
  "tech_desktop_speakers_pair.glb",
  "tech_headphones_stand.glb",
  "tech_keyboard_mechanical.glb",
  "tech_laptop_clamshell.glb",
  "tech_laptop_retro_thick.glb",
  "desk_binder_row_4.glb",
  "desk_book_stack_horiz_4.glb",
  "desk_globe_mini.glb",
  "desk_letter_tray_double.glb",
] as const;

const BODEGA_INTERIOR_FIXTURES = [
  "bodega_bakery_bin_case.glb",
  "bodega_cash_register.glb",
  "bodega_checkout_conveyor.glb",
  "bodega_coffee_carafe_station.glb",
  "bodega_counter_drink_cooler.glb",
  "bodega_fountain_soda_machine.glb",
  "bodega_frozen_coffin_case.glb",
  "bodega_gondola_aisle_1500.glb",
  "bodega_gondola_aisle_3m.glb",
  "bodega_gondola_drinks_bay.glb",
  "bodega_gondola_endcap_chips.glb",
  "bodega_hotdog_roller_grill.glb",
  "bodega_magazine_tier_rack.glb",
] as const;

const DINER_INTERIOR_FIXTURES = [
  "diner_chrome_stool.glb",
  "diner_coffee_grinder_hopper.glb",
  "diner_cold_sandwich_prep.glb",
  "diner_espresso_machine_2group.glb",
  "diner_flattop_griddle.glb",
  "diner_hostess_podium.glb",
  "diner_ice_maker_bin.glb",
  "diner_milkshake_mixer.glb",
  "diner_pastry_display_case.glb",
  "diner_pizza_deck_oven.glb",
  "diner_range_6burner_oven.glb",
  "prop_diner_booth.glb",
] as const;

const ARCADE_AND_BAR_FIXTURES = [
  "arcade_air_hockey_table.glb",
  "arcade_capsule_vending_tower.glb",
  "arcade_claw_crane.glb",
  "arcade_cocktail_table.glb",
  "arcade_lightgun_shooter_cab.glb",
  "arcade_pinball_cabinet.glb",
  "arcade_racing_sitdown.glb",
  "arcade_retro_photo_booth.glb",
  "arcade_skeeball_lane.glb",
  "arcade_token_kiosk.glb",
  "bar_back_cabinet_full.glb",
  "bar_back_keg_cooler.glb",
  "bar_counter_straight_3m.glb",
  "bar_dartboard_cabinet.glb",
  "bar_hightop_bistro_table.glb",
  "bar_liquor_shelf_rack.glb",
  "bar_pool_table.glb",
  "bar_pub_stool_backrest.glb",
] as const;

const BANK_LOBBY_FIXTURES = [
  "bank_teller_counter_3m.glb",
  "bank_vault_door_3m.glb",
  "bank_safety_deposit_wall.glb",
  "bank_check_writing_kiosk.glb",
  "bank_stanchion_rope_pair.glb",
] as const;

const INDUSTRIAL_MACHINERY_PROPS = [
  "ind_control_console_desk.glb",
  "ind_conveyor_incline_3m.glb",
  "ind_conveyor_roller_3m.glb",
  "ind_conveyor_straight_3m.glb",
  "ind_employee_locker_bank.glb",
  "ind_floor_platform_scale.glb",
  "ind_forklift_charging_dock.glb",
  "ind_gas_cylinder_cage.glb",
  "ind_hazmat_chemical_cabinet.glb",
  "ind_ibc_tote_1000l.glb",
  "ind_overhead_gantry_3m.glb",
  "ind_packing_workbench.glb",
  "ind_pallet_jack_manual.glb",
  "ind_pallet_loaded_boxes.glb",
  "ind_pallet_loaded_drums.glb",
  "ind_pallet_loaded_pipes.glb",
  "ind_pallet_rack_stocked_3m.glb",
] as const;

const PLAZA_MONUMENTS = [
  "statue_brass_armillary_plinth.glb",
  "statue_bronze_atlas_armillary.glb",
  "statue_bronze_rearing_horse.glb",
  "statue_bronze_stag_park.glb",
  "statue_koi_fountain_leap.glb",
  "statue_marble_dolphin_pair.glb",
  "statue_marble_griffin_sentinel.glb",
] as const;

const STREETSCAPE_FURNITURE = [
  "trash_bin_concrete_plaza.glb",
  "trash_bin_park_slatted.glb",
  "trash_bin_recycling_dual.glb",
  "prop_bus_shelter.glb",
  "prop_park_bench_wood.glb",
  "prop_skate_floodlight.glb",
  "mailbox_postal_blue_collection.glb",
] as const;

function pick<T>(arr: readonly T[], rng: () => number): T {
  return arr[Math.floor(rng() * arr.length)]!;
}

function localToWorldXZ(
  cx: number,
  cz: number,
  basis: C12CyclotomicBasis,
  lu: number,
  lv: number,
): [number, number] {
  return [
    cx + lu * basis.ux + lv * basis.vx,
    cz + lu * basis.uz + lv * basis.vz,
  ];
}

function placeLocal(
  out: RciGlbPlacement[],
  bx: number,
  by: number,
  bz: number,
  rotY: number,
  asset: string,
  lx: number,
  ly: number,
  lz: number,
  localYawOffset: number,
  zoneId: string,
  archetype: RciArchetype,
  subStyle: string,
  buildingId?: string,
): void {
  const c = Math.cos(rotY);
  const s = Math.sin(rotY);
  out.push({
    asset,
    x: bx + lx * c + lz * s,
    y: by + ly,
    z: bz - lx * s + lz * c,
    rotY: rotY + localYawOffset,
    zoneId,
    archetype,
    subStyle,
    buildingId,
  });
}

function pushLocalCollider(
  out: RciColliderBox[],
  bx: number,
  by: number,
  bz: number,
  rotY: number,
  lx: number,
  lyCenter: number,
  lz: number,
  hx: number,
  hy: number,
  hz: number,
  zoneId: string,
  buildingId?: string,
): void {
  const c = Math.cos(rotY);
  const s = Math.sin(rotY);
  out.push({
    x: bx + lx * c + lz * s,
    y: by + lyCenter,
    z: bz - lx * s + lz * c,
    rotY,
    hx,
    hy,
    hz,
    zoneId,
    buildingId,
  });
}

/**
 * Emits a hollow, physically walkable 4-wall ground-floor shell (`y ∈ [0, groundH]`) with a front (`+Z`)
 * open doorway (`doorWidthM >= 1.6 m`, `doorHeightM = 2.45 m`) + lintel + upper-floor/roof collider (`y ∈ [groundH, totalH]`).
 * Guarantees the on-foot player in `7 Play` can walk directly through the front door into furnished starter rooms!
 */
function pushHollowWalkableShellColliders(params: {
  out: RciColliderBox[];
  bx: number;
  by: number;
  bz: number;
  rotY: number;
  cxLocal: number;
  czLocal: number;
  hx: number;
  hz: number;
  groundH: number;
  totalH: number;
  doorLocalX: number;
  doorWidthM?: number;
  doorHeightM?: number;
  wallHalfT?: number;
  zoneId: string;
  buildingId: string;
}): void {
  const {
    out,
    bx,
    by,
    bz,
    rotY,
    cxLocal,
    czLocal,
    hx,
    hz,
    groundH,
    totalH,
    doorLocalX,
    doorWidthM = 1.68,
    doorHeightM = 2.45,
    wallHalfT = 0.14,
    zoneId,
    buildingId,
  } = params;

  const ghHalf = groundH * 0.5;
  // 1. Back wall (-Z)
  pushLocalCollider(
    out,
    bx,
    by,
    bz,
    rotY,
    cxLocal,
    ghHalf,
    czLocal - hz + wallHalfT,
    hx,
    ghHalf,
    wallHalfT,
    zoneId,
    buildingId,
  );
  // 2. Left wall (-X)
  pushLocalCollider(
    out,
    bx,
    by,
    bz,
    rotY,
    cxLocal - hx + wallHalfT,
    ghHalf,
    czLocal,
    wallHalfT,
    ghHalf,
    Math.max(0.2, hz - wallHalfT * 2),
    zoneId,
    buildingId,
  );
  // 3. Right wall (+X)
  pushLocalCollider(
    out,
    bx,
    by,
    bz,
    rotY,
    cxLocal + hx - wallHalfT,
    ghHalf,
    czLocal,
    wallHalfT,
    ghHalf,
    Math.max(0.2, hz - wallHalfT * 2),
    zoneId,
    buildingId,
  );

  // 4. Front wall (+Z) split around open doorway `[d0, d1]`
  const minX = cxLocal - hx;
  const maxX = cxLocal + hx;
  const halfGap = doorWidthM * 0.5;
  const d0 = Math.max(minX + 0.16, Math.min(maxX - doorWidthM, doorLocalX - halfGap));
  const d1 = Math.min(maxX - 0.16, Math.max(minX + doorWidthM, doorLocalX + halfGap));
  const frontZ = czLocal + hz - wallHalfT;

  if (d0 - minX > 0.12) {
    pushLocalCollider(
      out,
      bx,
      by,
      bz,
      rotY,
      (minX + d0) * 0.5,
      doorHeightM * 0.5,
      frontZ,
      (d0 - minX) * 0.5,
      doorHeightM * 0.5,
      wallHalfT,
      zoneId,
      buildingId,
    );
  }
  if (maxX - d1 > 0.12) {
    pushLocalCollider(
      out,
      bx,
      by,
      bz,
      rotY,
      (d1 + maxX) * 0.5,
      doorHeightM * 0.5,
      frontZ,
      (maxX - d1) * 0.5,
      doorHeightM * 0.5,
      wallHalfT,
      zoneId,
      buildingId,
    );
  }
  // Doorway lintel / transom bar (`y ∈ [doorHeightM, groundH]`)
  if (groundH - doorHeightM > 0.1) {
    pushLocalCollider(
      out,
      bx,
      by,
      bz,
      rotY,
      cxLocal,
      (doorHeightM + groundH) * 0.5,
      frontZ,
      hx,
      (groundH - doorHeightM) * 0.5,
      wallHalfT,
      zoneId,
      buildingId,
    );
  }

  // 5. Upper-floor & roof slab/mass (`y ∈ [groundH, totalH]`)
  const upperTop = Math.max(groundH + 0.36, totalH);
  pushLocalCollider(
    out,
    bx,
    by,
    bz,
    rotY,
    cxLocal,
    (groundH + upperTop) * 0.5,
    czLocal,
    hx,
    (upperTop - groundH) * 0.5,
    hz,
    zoneId,
    buildingId,
  );
}

/**
 * Emits a tiled urban roof deck (`c12_roof_urban_square_3x3.glb` + skylight + HVAC + parapet + optional penthouse)
 * on top of a flat-roofed multi-storey building of `cellsX × cellsZ` (`3.0m` cells) at `roofY`.
 */
function emitUrbanRoofCrown(
  instances: RciGlbPlacement[],
  bx: number,
  by: number,
  bz: number,
  rotY: number,
  cellsX: number,
  cellsZ: number,
  roofY: number,
  withPenthouse: boolean,
  withWaterTower: boolean,
  rng: () => number,
  zoneId: string,
  archetype: RciArchetype,
  subStyle: string,
  buildingId: string,
): number {
  const halfX = (cellsX * RCI_CELL_METRES) * 0.5;
  const halfZ = (cellsZ * RCI_CELL_METRES) * 0.5;
  let extraHeight = 1.1;

  for (let ix = 0; ix < cellsX; ix++) {
    const cx = -halfX + (ix + 0.5) * RCI_CELL_METRES;
    placeLocal(
      instances,
      bx,
      by,
      bz,
      rotY,
      "c12_roof_urban_parapet_3m.glb",
      cx,
      roofY,
      halfZ - 0.1,
      0,
      zoneId,
      archetype,
      subStyle,
      buildingId,
    );
    placeLocal(
      instances,
      bx,
      by,
      bz,
      rotY,
      "c12_roof_urban_parapet_3m.glb",
      cx,
      roofY,
      -halfZ + 0.1,
      Math.PI,
      zoneId,
      archetype,
      subStyle,
      buildingId,
    );
  }

  for (let iz = 0; iz < cellsZ; iz++) {
    const cz = -halfZ + (iz + 0.5) * RCI_CELL_METRES;
    placeLocal(
      instances,
      bx,
      by,
      bz,
      rotY,
      "c12_roof_urban_parapet_3m.glb",
      -halfX + 0.1,
      roofY,
      cz,
      -Math.PI * 0.5,
      zoneId,
      archetype,
      subStyle,
      buildingId,
    );
    placeLocal(
      instances,
      bx,
      by,
      bz,
      rotY,
      "c12_roof_urban_parapet_3m.glb",
      halfX - 0.1,
      roofY,
      cz,
      Math.PI * 0.5,
      zoneId,
      archetype,
      subStyle,
      buildingId,
    );
  }

  for (let iz = 0; iz < cellsZ; iz++) {
    for (let ix = 0; ix < cellsX; ix++) {
      const cx = -halfX + (ix + 0.5) * RCI_CELL_METRES;
      const cz = -halfZ + (iz + 0.5) * RCI_CELL_METRES;

      if (withPenthouse && ix === 0 && iz === 0) {
        placeLocal(
          instances,
          bx,
          by,
          bz,
          rotY,
          "c12_roof_urban_access_3x3.glb",
          cx,
          roofY,
          cz,
          0,
          zoneId,
          archetype,
          subStyle,
          buildingId,
        );
        extraHeight = Math.max(extraHeight, 6.0);
      } else if (withWaterTower && ix === cellsX - 1 && iz === 0 && cellsX >= 3) {
        placeLocal(
          instances,
          bx,
          by,
          bz,
          rotY,
          "c12_roof_urban_square_3x3.glb",
          cx,
          roofY,
          cz,
          0,
          zoneId,
          archetype,
          subStyle,
          buildingId,
        );
        placeLocal(
          instances,
          bx,
          by,
          bz,
          rotY,
          "prop_water_tower_3x3.glb",
          cx,
          roofY + 0.18,
          cz,
          0,
          zoneId,
          archetype,
          subStyle,
          buildingId,
        );
        extraHeight = Math.max(extraHeight, 6.18);
      } else if (ix === cellsX - 1 && iz === cellsZ - 1) {
        placeLocal(
          instances,
          bx,
          by,
          bz,
          rotY,
          "c12_roof_urban_hvac_curb_3x3.glb",
          cx,
          roofY,
          cz,
          0,
          zoneId,
          archetype,
          subStyle,
          buildingId,
        );
        placeLocal(
          instances,
          bx,
          by,
          bz,
          rotY,
          "c12_roof_urban_hvac_3x3.glb",
          cx,
          roofY + 0.44,
          cz,
          0,
          zoneId,
          archetype,
          subStyle,
          buildingId,
        );
        extraHeight = Math.max(extraHeight, 1.75);
      } else if ((ix + iz) % 3 === 1 && rng() < 0.55) {
        placeLocal(
          instances,
          bx,
          by,
          bz,
          rotY,
          "c12_roof_urban_skylight_3x3.glb",
          cx,
          roofY,
          cz,
          0,
          zoneId,
          archetype,
          subStyle,
          buildingId,
        );
      } else {
        placeLocal(
          instances,
          bx,
          by,
          bz,
          rotY,
          "c12_roof_urban_square_3x3.glb",
          cx,
          roofY,
          cz,
          0,
          zoneId,
          archetype,
          subStyle,
          buildingId,
        );
      }
    }
  }

  return extraHeight;
}

/**
 * Pure CGA Split-Grammar Building Compiler (`Ground Floor -> Middle Storeys -> Roof + Walkable Starter Interior Shell`).
 * Every emitted `.glb` stays at exact `[1, 1, 1]` SI metre scale on the `@khr3/c12` 3.0m module,
 * with hollow 4-wall ground-floor colliders, front doorway clearance (`>= 1.6 m × 2.45 m`), and furnished starter interiors.
 */
export function compileSplitGrammarBuilding(
  spec: SplitGrammarBuildingSpec,
): CompiledBuildingOutput {
  const buildingId =
    spec.buildingId ??
    `${spec.zoneId}_b_${spec.kind}_${Math.round(spec.x * 10)}_${Math.round(spec.z * 10)}`;
  const rng = mulberry32(
    childSeed(
      spec.seedInt,
      `split-bldg-${spec.zoneId}-${spec.kind}-${Math.round(spec.x)}-${Math.round(spec.z)}`,
    ),
  );
  const instances: RciGlbPlacement[] = [];
  const colliders: RciColliderBox[] = [];
  const { x: bx, y: by, z: bz, rotY, zoneId } = spec;
  const lotWM = spec.widthCells * RCI_CELL_METRES;
  const lotDM = spec.depthCells * RCI_CELL_METRES;

  if (spec.kind === "curtain_tower") {
    const nCells = spec.widthCells >= 3 && spec.depthCells >= 3 ? 3 : 2;
    const spanM = nCells * RCI_CELL_METRES;
    const half = spanM * 0.5;
    const storeys = Math.max(3, Math.min(8, spec.storeys ?? (3 + Math.floor(rng() * 5))));
    const floorAsset = nCells === 3 ? "c12_tower_floor_9x9.glb" : "c12_tower_floor_6x6.glb";
    const subStyle = "skyscraper";
    const doorCellIdx = Math.floor(nCells * 0.5);
    const doorLocalX = -half + (doorCellIdx + 0.5) * RCI_CELL_METRES;

    for (let s = 0; s < storeys; s++) {
      const ly = s * 3.0;
      placeLocal(instances, bx, by, bz, rotY, floorAsset, 0, ly, 0, 0, zoneId, "commercial", subStyle, buildingId);

      if (s === 0) {
        // Furnished walkable lobby around perimeter (leaving center + doorway clear!)
        const isBankLobby = rng() < 0.38;
        if (isBankLobby) {
          placeLocal(instances, bx, by, bz, rotY, "bank_teller_counter_3m.glb", 0, 0.14, -half + 1.15, 0, zoneId, "commercial", subStyle, buildingId);
          placeLocal(instances, bx, by, bz, rotY, "bank_check_writing_kiosk.glb", -half + 0.95, 0.14, 0.2, Math.PI * 0.5, zoneId, "commercial", subStyle, buildingId);
          placeLocal(instances, bx, by, bz, rotY, pick(BANK_LOBBY_FIXTURES, rng), half - 1.05, 0.14, -0.4, -Math.PI * 0.5, zoneId, "commercial", subStyle, buildingId);
        } else {
          placeLocal(instances, bx, by, bz, rotY, "prop_service_counter.glb", 0, 0.14, -half + 1.1, 0, zoneId, "commercial", subStyle, buildingId);
          placeLocal(instances, bx, by, bz, rotY, pick(LIVING_SOFAS, rng), -half + 1.1, 0.14, -0.2, Math.PI * 0.5, zoneId, "commercial", subStyle, buildingId);
          placeLocal(instances, bx, by, bz, rotY, pick(LIVING_COFFEE_TABLES, rng), -half + 1.95, 0.14, -0.2, 0, zoneId, "commercial", subStyle, buildingId);
          placeLocal(instances, bx, by, bz, rotY, pick(LIVING_BOOKSHELVES, rng), half - 0.75, 0.14, -0.8, -Math.PI * 0.5, zoneId, "commercial", subStyle, buildingId);
        }
        placeLocal(instances, bx, by, bz, rotY, pick(INDOOR_PLANTS, rng), -half + 0.75, 0.14, half - 0.85, 0, zoneId, "commercial", subStyle, buildingId);
        placeLocal(instances, bx, by, bz, rotY, pick(INDOOR_PLANTS, rng), half - 0.75, 0.14, half - 0.85, 0, zoneId, "commercial", subStyle, buildingId);
        placeLocal(instances, bx, by, bz, rotY, pick(OFFICE_TECH_PROPS, rng), 0.35, 1.05, -half + 1.1, 0, zoneId, "commercial", subStyle, buildingId);
      } else if (s <= 2 || s === storeys - 1 || s % 2 === 0) {
        const interiorAsset =
          s % 3 === 1
            ? "c12_tower_interior_open_office_6x6.glb"
            : s % 3 === 2
              ? "c12_tower_interior_cellular_office_6x6.glb"
              : "c12_tower_interior_meeting_6x6.glb";
        placeLocal(
          instances,
          bx,
          by,
          bz,
          rotY,
          interiorAsset,
          0,
          ly + 0.2,
          0,
          0,
          zoneId,
          "commercial",
          subStyle,
          buildingId,
        );
      }

      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          placeLocal(
            instances,
            bx,
            by,
            bz,
            rotY,
            "c12_tower_column_3m.glb",
            sx * (half - 0.28),
            ly,
            sz * (half - 0.28),
            0,
            zoneId,
            "commercial",
            subStyle,
            buildingId,
          );
        }
      }

      for (let i = 0; i < nCells; i++) {
        const offset = -half + (i + 0.5) * RCI_CELL_METRES;
        const isEntryDoor = s === 0 && i === doorCellIdx;
        const frontAsset =
          s === 0
            ? isEntryDoor
              ? "c12_tower_curtain_door_3x3.glb"
              : COMMERCIAL_FACADES[(i + Math.floor(rng() * 4)) % COMMERCIAL_FACADES.length]!
            : "c12_tower_curtain_3x3.glb";
        placeLocal(
          instances,
          bx,
          by,
          bz,
          rotY,
          frontAsset,
          offset,
          ly,
          half - 0.1,
          0,
          zoneId,
          "commercial",
          subStyle,
          buildingId,
        );

        if (s === 0) {
          placeLocal(
            instances,
            bx,
            by,
            bz,
            rotY,
            isEntryDoor
              ? "c12_awning_storefront_slope_3000.glb"
              : "c12_awning_fabric_retract_3000.glb",
            offset,
            2.45,
            half + 0.45,
            0,
            zoneId,
            "commercial",
            subStyle,
            buildingId,
          );
        }

        const backAsset =
          s === 0 && i === 0 ? "c12_tower_service_door_3x3.glb" : "c12_tower_curtain_3x3.glb";
        placeLocal(
          instances,
          bx,
          by,
          bz,
          rotY,
          backAsset,
          offset,
          ly,
          -half + 0.1,
          Math.PI,
          zoneId,
          "commercial",
          subStyle,
          buildingId,
        );

        placeLocal(
          instances,
          bx,
          by,
          bz,
          rotY,
          "c12_tower_curtain_3x3.glb",
          -half + 0.1,
          ly,
          offset,
          -Math.PI * 0.5,
          zoneId,
          "commercial",
          subStyle,
          buildingId,
        );
        placeLocal(
          instances,
          bx,
          by,
          bz,
          rotY,
          "c12_tower_curtain_3x3.glb",
          half - 0.1,
          ly,
          offset,
          Math.PI * 0.5,
          zoneId,
          "commercial",
          subStyle,
          buildingId,
        );
      }

      if (s >= 1) {
        placeLocal(
          instances,
          bx,
          by,
          bz,
          rotY,
          "c12_fire_escape_balcony_3x1500.glb",
          0,
          ly,
          -half - 0.65,
          Math.PI,
          zoneId,
          "commercial",
          subStyle,
          buildingId,
        );
        placeLocal(
          instances,
          bx,
          by,
          bz,
          rotY,
          "c12_fire_escape_flight_3x3.glb",
          0,
          ly - 3.0,
          -half - 0.65,
          Math.PI,
          zoneId,
          "commercial",
          subStyle,
          buildingId,
        );
      }
    }

    let roofY = storeys * 3.0;
    let totalHeightM = roofY;

    if (nCells === 3 && storeys >= 5) {
      placeLocal(instances, bx, by, bz, rotY, floorAsset, 0, roofY, 0, 0, zoneId, "commercial", subStyle, buildingId);
      placeLocal(
        instances,
        bx,
        by,
        bz,
        rotY,
        "c12_tower_setback_6x6.glb",
        0,
        roofY + 0.15,
        0,
        0,
        zoneId,
        "commercial",
        subStyle,
        buildingId,
      );
      const topBase = roofY + 0.8;
      for (const off of [-1.5, 1.5]) {
        placeLocal(instances, bx, by, bz, rotY, "c12_tower_curtain_3x3.glb", off, topBase, 2.9, 0, zoneId, "commercial", subStyle, buildingId);
        placeLocal(instances, bx, by, bz, rotY, "c12_tower_curtain_3x3.glb", off, topBase, -2.9, Math.PI, zoneId, "commercial", subStyle, buildingId);
        placeLocal(instances, bx, by, bz, rotY, "c12_tower_curtain_3x3.glb", -2.9, topBase, off, -Math.PI * 0.5, zoneId, "commercial", subStyle, buildingId);
        placeLocal(instances, bx, by, bz, rotY, "c12_tower_curtain_3x3.glb", 2.9, topBase, off, Math.PI * 0.5, zoneId, "commercial", subStyle, buildingId);
      }
      roofY = topBase + 3.0;
      const crownH = emitUrbanRoofCrown(
        instances,
        bx,
        by,
        bz,
        rotY,
        2,
        2,
        roofY,
        false,
        false,
        rng,
        zoneId,
        "commercial",
        subStyle,
        buildingId,
      );
      placeLocal(
        instances,
        bx,
        by,
        bz,
        rotY,
        "c12_tower_crown_3x3.glb",
        0,
        roofY + 0.2,
        0,
        0,
        zoneId,
        "commercial",
        subStyle,
        buildingId,
      );
      totalHeightM = roofY + Math.max(crownH, 1.7);
    } else {
      const crownH = emitUrbanRoofCrown(
        instances,
        bx,
        by,
        bz,
        rotY,
        nCells,
        nCells,
        roofY,
        storeys >= 4,
        false,
        rng,
        zoneId,
        "commercial",
        subStyle,
        buildingId,
      );
      totalHeightM = roofY + crownH;
    }

    pushHollowWalkableShellColliders({
      out: colliders,
      bx,
      by,
      bz,
      rotY,
      cxLocal: 0,
      czLocal: 0,
      hx: half - 0.1,
      hz: half - 0.1,
      groundH: 3.0,
      totalH: storeys * 3.0,
      doorLocalX,
      zoneId,
      buildingId,
    });

    return {
      instances,
      colliders,
      lotOverlay: {
        x: bx,
        y: by,
        z: bz,
        rotY,
        widthM: lotWM - 0.3,
        depthM: lotDM - 0.3,
        archetype: "commercial",
        subStyle,
        zoneId,
        buildingId,
      },
      totalHeightM,
      storeys,
    };
  }

  if (spec.kind === "office_highrise" || spec.kind === "apartment_midrise") {
    const isOffice = spec.kind === "office_highrise";
    const archetype: RciArchetype = isOffice ? "commercial" : "residential";
    const subStyle = isOffice ? "office_tower" : "apartment";
    const coreAsset = isOffice
      ? "c12_rci_office_floor_12x12.glb"
      : "c12_rci_apartment_core_12x12.glb";
    const tierPitch = isOffice ? 7.36 : 7.26;
    const upperTiers = Math.max(1, Math.min(3, spec.storeys ? Math.max(1, Math.ceil((spec.storeys - 1) / 2)) : (1 + Math.floor(rng() * 2))));

    // Walkable 12x12m (4x4 cell) ground-floor lobby podium (`y = 0..3.0 m`)
    for (const gx of [-3.0, 3.0]) {
      for (const gz of [-3.0, 3.0]) {
        placeLocal(instances, bx, by, bz, rotY, "c12_tower_floor_6x6.glb", gx, 0, gz, 0, zoneId, archetype, subStyle, buildingId);
      }
    }
    for (let i = 0; i < 4; i++) {
      const off = -4.5 + i * 3.0;
      const isDoor = off === -1.5 || off === 1.5 ? off === 1.5 : false;
      const frontAsset = isDoor
        ? "c12_tower_curtain_door_3x3.glb"
        : COMMERCIAL_FACADES[(i + Math.floor(rng() * 4)) % COMMERCIAL_FACADES.length]!;
      placeLocal(instances, bx, by, bz, rotY, frontAsset, off, 0, 5.9, 0, zoneId, archetype, subStyle, buildingId);
      placeLocal(
        instances,
        bx,
        by,
        bz,
        rotY,
        isDoor ? "c12_awning_storefront_slope_3000.glb" : "c12_awning_fabric_retract_3000.glb",
        off,
        2.5,
        6.4,
        0,
        zoneId,
        archetype,
        subStyle,
        buildingId,
      );
      placeLocal(
        instances,
        bx,
        by,
        bz,
        rotY,
        i === 0 ? "c12_tower_service_door_3x3.glb" : "c12_tower_curtain_3x3.glb",
        off,
        0,
        -5.9,
        Math.PI,
        zoneId,
        archetype,
        subStyle,
        buildingId,
      );
      placeLocal(instances, bx, by, bz, rotY, "c12_tower_curtain_3x3.glb", -5.9, 0, off, -Math.PI * 0.5, zoneId, archetype, subStyle, buildingId);
      placeLocal(instances, bx, by, bz, rotY, "c12_tower_curtain_3x3.glb", 5.9, 0, off, Math.PI * 0.5, zoneId, archetype, subStyle, buildingId);
    }

    // Furnished ground-floor lobby / apartment commons (leaving center + doorLocalX = +1.5 clear)
    if (isOffice) {
      placeLocal(instances, bx, by, bz, rotY, "prop_office_desk.glb", -3.2, 0.14, -3.5, 0, zoneId, archetype, subStyle, buildingId);
      placeLocal(instances, bx, by, bz, rotY, "prop_office_chair.glb", -3.2, 0.14, -4.4, 0, zoneId, archetype, subStyle, buildingId);
      placeLocal(instances, bx, by, bz, rotY, "prop_filing_cabinet.glb", -4.8, 0.14, -4.8, 0, zoneId, archetype, subStyle, buildingId);
      placeLocal(instances, bx, by, bz, rotY, pick(OFFICE_TECH_PROPS, rng), -3.2, 0.92, -3.5, 0, zoneId, archetype, subStyle, buildingId);
      placeLocal(instances, bx, by, bz, rotY, pick(LIVING_SOFAS, rng), 3.6, 0.14, -3.8, -Math.PI * 0.5, zoneId, archetype, subStyle, buildingId);
      placeLocal(instances, bx, by, bz, rotY, pick(LIVING_ARMCHAIRS, rng), -4.2, 0.14, 1.8, Math.PI * 0.5, zoneId, archetype, subStyle, buildingId);
      placeLocal(instances, bx, by, bz, rotY, pick(INDOOR_PLANTS, rng), 4.8, 0.14, 4.6, 0, zoneId, archetype, subStyle, buildingId);
    } else {
      placeLocal(instances, bx, by, bz, rotY, pick(LIVING_RUGS, rng), -2.8, 0.13, -1.5, 0, zoneId, archetype, subStyle, buildingId);
      placeLocal(instances, bx, by, bz, rotY, pick(LIVING_SOFAS, rng), -4.4, 0.14, -1.5, Math.PI * 0.5, zoneId, archetype, subStyle, buildingId);
      placeLocal(instances, bx, by, bz, rotY, pick(LIVING_COFFEE_TABLES, rng), -3.1, 0.14, -1.5, 0, zoneId, archetype, subStyle, buildingId);
      placeLocal(instances, bx, by, bz, rotY, pick(LIVING_TV_STANDS, rng), -4.6, 0.14, 2.5, Math.PI * 0.5, zoneId, archetype, subStyle, buildingId);
      placeLocal(instances, bx, by, bz, rotY, pick(KITCHEN_FRIDGES, rng), 4.6, 0.14, -4.7, 0, zoneId, archetype, subStyle, buildingId);
      placeLocal(instances, bx, by, bz, rotY, pick(KITCHEN_ISLANDS, rng), 3.4, 0.14, -3.0, 0, zoneId, archetype, subStyle, buildingId);
      placeLocal(instances, bx, by, bz, rotY, pick(DINING_TABLES, rng), -2.4, 0.14, -4.3, 0, zoneId, archetype, subStyle, buildingId);
      placeLocal(instances, bx, by, bz, rotY, pick(INDOOR_PLANTS, rng), 4.7, 0.14, 4.6, 0, zoneId, archetype, subStyle, buildingId);
    }

    // Stacked upper-floor core tiers starting at `y = 3.0 m`
    for (let t = 0; t < upperTiers; t++) {
      const ly = 3.0 + t * tierPitch;
      placeLocal(instances, bx, by, bz, rotY, coreAsset, 0, ly, 0, 0, zoneId, archetype, subStyle, buildingId);
      placeLocal(
        instances,
        bx,
        by,
        bz,
        rotY,
        "c12_fire_escape_balcony_3x1500.glb",
        3.0,
        ly,
        -6.6,
        Math.PI,
        zoneId,
        archetype,
        subStyle,
        buildingId,
      );
      placeLocal(
        instances,
        bx,
        by,
        bz,
        rotY,
        "c12_fire_escape_flight_3x3.glb",
        3.0,
        ly - 3.0,
        -6.6,
        Math.PI,
        zoneId,
        archetype,
        subStyle,
        buildingId,
      );
    }

    const roofY = 3.0 + upperTiers * tierPitch;
    const crownH = emitUrbanRoofCrown(
      instances,
      bx,
      by,
      bz,
      rotY,
      4,
      4,
      roofY,
      true,
      !isOffice,
      rng,
      zoneId,
      archetype,
      subStyle,
      buildingId,
    );

    pushHollowWalkableShellColliders({
      out: colliders,
      bx,
      by,
      bz,
      rotY,
      cxLocal: 0,
      czLocal: 0,
      hx: 5.9,
      hz: 5.9,
      groundH: 3.0,
      totalH: roofY,
      doorLocalX: 1.5,
      zoneId,
      buildingId,
    });

    return {
      instances,
      colliders,
      lotOverlay: {
        x: bx,
        y: by,
        z: bz,
        rotY,
        widthM: lotWM - 0.3,
        depthM: lotDM - 0.3,
        archetype,
        subStyle,
        zoneId,
        buildingId,
      },
      totalHeightM: roofY + crownH,
      storeys: 1 + upperTiers * 2,
    };
  }

  if (spec.kind === "grand_hotel") {
    const twinWing = spec.widthCells >= 4;
    const storeys = Math.max(2, Math.min(5, spec.storeys ?? (3 + Math.floor(rng() * 2))));
    const wingOffsets = twinWing ? [-3.0, 3.0] : [0.0];
    const halfX = twinWing ? 5.9 : 2.95;

    for (let wIdx = 0; wIdx < wingOffsets.length; wIdx++) {
      const wxOff = wingOffsets[wIdx]!;
      placeLocal(instances, bx, by, bz, rotY, "c12_hotel_floor_6x9.glb", wxOff, 0, -0.2, 0, zoneId, "commercial", "hotel", buildingId);
      placeLocal(instances, bx, by, bz, rotY, "c12_hotel_entrance_auto_6x3.glb", wxOff, 0, 4.25, 0, zoneId, "commercial", "hotel", buildingId);
      placeLocal(
        instances,
        bx,
        by,
        bz,
        rotY,
        wIdx === 0 ? "c12_hotel_reception_6x3.glb" : "c12_hotel_lounge_6x6.glb",
        wxOff,
        0.16,
        -2.2,
        0,
        zoneId,
        "commercial",
        "hotel",
        buildingId,
      );

      // Enclose ground-floor back wall of wing
      for (const bxOff of [-1.5, 1.5]) {
        placeLocal(
          instances,
          bx,
          by,
          bz,
          rotY,
          "c12_tower_curtain_3x3.glb",
          wxOff + bxOff,
          0,
          -4.55,
          Math.PI,
          zoneId,
          "commercial",
          "hotel",
          buildingId,
        );
      }

      for (let s = 1; s < storeys; s++) {
        const roomAsset =
          (s + wIdx) % 2 === 0
            ? "c12_hotel_room_standard_6x9.glb"
            : "c12_hotel_room_adjoining_6x9.glb";
        placeLocal(
          instances,
          bx,
          by,
          bz,
          rotY,
          roomAsset,
          wxOff,
          s * 3.0,
          -0.2,
          0,
          zoneId,
          "commercial",
          "hotel",
          buildingId,
        );
      }
    }

    // Outer side curtain walls on ground-floor hotel lobby
    for (const lzOff of [-3.2, -0.2, 2.8]) {
      placeLocal(instances, bx, by, bz, rotY, "c12_tower_curtain_3x3.glb", -halfX + 0.05, 0, lzOff, -Math.PI * 0.5, zoneId, "commercial", "hotel", buildingId);
      placeLocal(instances, bx, by, bz, rotY, "c12_tower_curtain_3x3.glb", halfX - 0.05, 0, lzOff, Math.PI * 0.5, zoneId, "commercial", "hotel", buildingId);
    }

    // Walkable lobby furnishings along side walls
    placeLocal(instances, bx, by, bz, rotY, pick(LIVING_ARMCHAIRS, rng), -halfX + 1.05, 0.14, 1.2, Math.PI * 0.5, zoneId, "commercial", "hotel", buildingId);
    placeLocal(instances, bx, by, bz, rotY, pick(TABLE_LAMPS, rng), -halfX + 0.85, 0.78, 2.2, 0, zoneId, "commercial", "hotel", buildingId);
    placeLocal(instances, bx, by, bz, rotY, pick(INDOOR_PLANTS, rng), halfX - 0.85, 0.14, 2.8, 0, zoneId, "commercial", "hotel", buildingId);
    if (twinWing) {
      placeLocal(instances, bx, by, bz, rotY, pick(BEDROOM_BEDS, rng), 3.2, 3.15, -1.6, 0, zoneId, "commercial", "hotel", buildingId);
      placeLocal(instances, bx, by, bz, rotY, pick(BEDROOM_DRESSERS, rng), 4.8, 3.15, 1.4, -Math.PI * 0.5, zoneId, "commercial", "hotel", buildingId);
    }

    const roofY = storeys * 3.0;
    const fasciaAsset =
      rng() < 0.5 ? "c12_hotel_fascia_identity_a_9m.glb" : "c12_hotel_fascia_identity_b_9m.glb";
    placeLocal(instances, bx, by, bz, rotY, fasciaAsset, 0, roofY, 4.28, 0, zoneId, "commercial", "hotel", buildingId);
    placeLocal(
      instances,
      bx,
      by,
      bz,
      rotY,
      "c12_hotel_luggage_cart.glb",
      twinWing ? -1.4 : -1.8,
      0,
      4.8,
      0.25,
      zoneId,
      "commercial",
      "hotel",
      buildingId,
    );
    placeLocal(
      instances,
      bx,
      by,
      bz,
      rotY,
      "roadside_motel_vacancy_pylon.glb",
      twinWing ? 5.2 : 2.55,
      0,
      4.65,
      0,
      zoneId,
      "commercial",
      "hotel",
      buildingId,
    );

    const crownH = emitUrbanRoofCrown(
      instances,
      bx,
      by,
      bz,
      rotY,
      twinWing ? 4 : 2,
      3,
      roofY,
      storeys >= 4,
      false,
      rng,
      zoneId,
      "commercial",
      "hotel",
      buildingId,
    );

    pushHollowWalkableShellColliders({
      out: colliders,
      bx,
      by,
      bz,
      rotY,
      cxLocal: 0,
      czLocal: -0.2,
      hx: halfX,
      hz: 4.45,
      groundH: 3.0,
      totalH: roofY,
      doorLocalX: wingOffsets[0]!,
      doorWidthM: 2.0,
      zoneId,
      buildingId,
    });

    return {
      instances,
      colliders,
      lotOverlay: {
        x: bx,
        y: by,
        z: bz,
        rotY,
        widthM: lotWM - 0.3,
        depthM: lotDM - 0.3,
        archetype: "commercial",
        subStyle: "hotel",
        zoneId,
        buildingId,
      },
      totalHeightM: roofY + crownH,
      storeys,
    };
  }

  if (spec.kind === "modular_rambler") {
    const hasGarage = spec.widthCells >= 3 && spec.depthCells >= 3;
    const storeys =
      spec.storeys ?? (spec.widthCells >= 2 && spec.depthCells >= 3 && rng() < 0.48 ? 2 : 1);
    const houseCenterX = hasGarage ? -1.5 : 0.0;
    const houseCenterZ = spec.depthCells >= 4 ? -0.6 : -0.3;
    const wallAsset = RAMBLER_SOLID_WALLS[Math.floor(rng() * RAMBLER_SOLID_WALLS.length)]!;
    const frontWindow = RAMBLER_BAY_WINDOWS[Math.floor(rng() * RAMBLER_BAY_WINDOWS.length)]!;
    const subStyle = storeys >= 2 ? "two_storey_home" : "rambler_home";

    for (let s = 0; s < storeys; s++) {
      const ly = s * 3.0;
      for (const ix of [-0.5, 0.5]) {
        for (const iz of [-0.5, 0.5]) {
          placeLocal(
            instances,
            bx,
            by,
            bz,
            rotY,
            "c12_rambler_floor_main_3x3.glb",
            houseCenterX + ix * 3.0,
            ly,
            houseCenterZ + iz * 3.0,
            0,
            zoneId,
            "residential",
            subStyle,
            buildingId,
          );
        }
      }

      if (s === 0) {
        // Furnished walkable Living Room (west/front-right) + Kitchen & Dining (rear)
        placeLocal(
          instances,
          bx,
          by,
          bz,
          rotY,
          pick(LIVING_RUGS, rng),
          houseCenterX + 1.1,
          0.14,
          houseCenterZ + 1.1,
          0,
          zoneId,
          "residential",
          subStyle,
          buildingId,
        );
        placeLocal(
          instances,
          bx,
          by,
          bz,
          rotY,
          pick(LIVING_SOFAS, rng),
          houseCenterX - 2.15,
          0.15,
          houseCenterZ - 0.6,
          Math.PI * 0.5,
          zoneId,
          "residential",
          subStyle,
          buildingId,
        );
        placeLocal(
          instances,
          bx,
          by,
          bz,
          rotY,
          pick(LIVING_COFFEE_TABLES, rng),
          houseCenterX - 1.15,
          0.15,
          houseCenterZ - 0.6,
          0,
          zoneId,
          "residential",
          subStyle,
          buildingId,
        );
        placeLocal(
          instances,
          bx,
          by,
          bz,
          rotY,
          pick(LIVING_TV_STANDS, rng),
          houseCenterX + 1.4,
          0.15,
          houseCenterZ + 2.25,
          Math.PI,
          zoneId,
          "residential",
          subStyle,
          buildingId,
        );
        placeLocal(
          instances,
          bx,
          by,
          bz,
          rotY,
          pick(LIVING_BOOKSHELVES, rng),
          houseCenterX - 2.35,
          0.15,
          houseCenterZ - 2.25,
          0,
          zoneId,
          "residential",
          subStyle,
          buildingId,
        );
        // Rear Kitchen Run (-Z wall)
        placeLocal(
          instances,
          bx,
          by,
          bz,
          rotY,
          pick(KITCHEN_FRIDGES, rng),
          houseCenterX + 0.4,
          0.15,
          houseCenterZ - 2.35,
          0,
          zoneId,
          "residential",
          subStyle,
          buildingId,
        );
        placeLocal(
          instances,
          bx,
          by,
          bz,
          rotY,
          pick(KITCHEN_STOVES, rng),
          houseCenterX + 1.35,
          0.15,
          houseCenterZ - 2.35,
          0,
          zoneId,
          "residential",
          subStyle,
          buildingId,
        );
        placeLocal(
          instances,
          bx,
          by,
          bz,
          rotY,
          pick(KITCHEN_CABINETS, rng),
          houseCenterX + 2.2,
          0.15,
          houseCenterZ - 2.35,
          0,
          zoneId,
          "residential",
          subStyle,
          buildingId,
        );
        placeLocal(
          instances,
          bx,
          by,
          bz,
          rotY,
          "c12_rambler_part_kitchen_pass_3x3.glb",
          houseCenterX + 1.45,
          0.14,
          houseCenterZ - 0.95,
          0,
          zoneId,
          "residential",
          subStyle,
          buildingId,
        );
        placeLocal(
          instances,
          bx,
          by,
          bz,
          rotY,
          pick(KITCHEN_ISLANDS, rng),
          houseCenterX + 1.45,
          0.15,
          houseCenterZ - 0.9,
          0,
          zoneId,
          "residential",
          subStyle,
          buildingId,
        );
        placeLocal(
          instances,
          bx,
          by,
          bz,
          rotY,
          pick(KITCHEN_BAR_STOOLS, rng),
          houseCenterX + 1.45,
          0.15,
          houseCenterZ - 0.25,
          0,
          zoneId,
          "residential",
          subStyle,
          buildingId,
        );
        placeLocal(
          instances,
          bx,
          by,
          bz,
          rotY,
          pick(DINING_TABLES, rng),
          houseCenterX - 0.9,
          0.15,
          houseCenterZ - 2.05,
          0,
          zoneId,
          "residential",
          subStyle,
          buildingId,
        );
        placeLocal(
          instances,
          bx,
          by,
          bz,
          rotY,
          pick(DINING_CHAIRS, rng),
          houseCenterX - 0.9,
          0.15,
          houseCenterZ - 1.45,
          0,
          zoneId,
          "residential",
          subStyle,
          buildingId,
        );
        placeLocal(
          instances,
          bx,
          by,
          bz,
          rotY,
          pick(INDOOR_PLANTS, rng),
          houseCenterX + 2.25,
          0.15,
          houseCenterZ + 2.15,
          0,
          zoneId,
          "residential",
          subStyle,
          buildingId,
        );
      } else {
        placeLocal(
          instances,
          bx,
          by,
          bz,
          rotY,
          "c12_rambler_hallway_straight_3x3.glb",
          houseCenterX - 1.5,
          ly + 0.22,
          houseCenterZ,
          0,
          zoneId,
          "residential",
          subStyle,
          buildingId,
        );
        // Furnished Upper-Storey Bedroom
        placeLocal(
          instances,
          bx,
          by,
          bz,
          rotY,
          pick(BEDROOM_BEDS, rng),
          houseCenterX + 1.2,
          ly + 0.16,
          houseCenterZ - 1.1,
          0,
          zoneId,
          "residential",
          subStyle,
          buildingId,
        );
        placeLocal(
          instances,
          bx,
          by,
          bz,
          rotY,
          pick(BEDROOM_DRESSERS, rng),
          houseCenterX + 2.2,
          ly + 0.16,
          houseCenterZ + 1.5,
          -Math.PI * 0.5,
          zoneId,
          "residential",
          subStyle,
          buildingId,
        );
        placeLocal(
          instances,
          bx,
          by,
          bz,
          rotY,
          pick(TABLE_LAMPS, rng),
          houseCenterX + 2.2,
          ly + 1.05,
          houseCenterZ - 2.1,
          0,
          zoneId,
          "residential",
          subStyle,
          buildingId,
        );
      }

      const leftFront =
        s === 0
          ? "c12_rambler_wall_front_door_3x3.glb"
          : RAMBLER_UPPER_WINDOWS[Math.floor(rng() * RAMBLER_UPPER_WINDOWS.length)]!;
      const rightFront =
        s === 0
          ? frontWindow
          : RAMBLER_UPPER_WINDOWS[Math.floor(rng() * RAMBLER_UPPER_WINDOWS.length)]!;
      placeLocal(
        instances,
        bx,
        by,
        bz,
        rotY,
        leftFront,
        houseCenterX - 1.5,
        ly,
        houseCenterZ + 2.9,
        0,
        zoneId,
        "residential",
        subStyle,
        buildingId,
      );
      placeLocal(
        instances,
        bx,
        by,
        bz,
        rotY,
        rightFront,
        houseCenterX + 1.5,
        ly,
        houseCenterZ + 2.9,
        0,
        zoneId,
        "residential",
        subStyle,
        buildingId,
      );

      const leftBack =
        s === 0
          ? "c12_rambler_wall_french_patio_3x3.glb"
          : RAMBLER_UPPER_WINDOWS[Math.floor(rng() * RAMBLER_UPPER_WINDOWS.length)]!;
      placeLocal(
        instances,
        bx,
        by,
        bz,
        rotY,
        leftBack,
        houseCenterX - 1.5,
        ly,
        houseCenterZ - 2.9,
        Math.PI,
        zoneId,
        "residential",
        subStyle,
        buildingId,
      );
      placeLocal(
        instances,
        bx,
        by,
        bz,
        rotY,
        wallAsset,
        houseCenterX + 1.5,
        ly,
        houseCenterZ - 2.9,
        Math.PI,
        zoneId,
        "residential",
        subStyle,
        buildingId,
      );

      for (const iz of [-0.5, 0.5]) {
        const sideAssetL =
          iz > 0 ? "c12_win_wall_casement_double_3x3.glb" : wallAsset;
        placeLocal(
          instances,
          bx,
          by,
          bz,
          rotY,
          sideAssetL,
          houseCenterX - 2.9,
          ly,
          houseCenterZ + iz * 3.0,
          -Math.PI * 0.5,
          zoneId,
          "residential",
          subStyle,
          buildingId,
        );
        if (!(s === 0 && hasGarage)) {
          const sideAssetR =
            iz > 0 ? "c12_win_wall_double_hung_3x3.glb" : wallAsset;
          placeLocal(
            instances,
            bx,
            by,
            bz,
            rotY,
            sideAssetR,
            houseCenterX + 2.9,
            ly,
            houseCenterZ + iz * 3.0,
            Math.PI * 0.5,
            zoneId,
            "residential",
            subStyle,
            buildingId,
          );
        }
      }
    }

    if (spec.depthCells >= 3) {
      const porchRoof =
        rng() < 0.6 ? "c12_porch_roof_gable_entry_3x3.glb" : "c12_porch_roof_shed_3x3.glb";
      placeLocal(
        instances,
        bx,
        by,
        bz,
        rotY,
        "c12_porch_deck_3x3.glb",
        houseCenterX - 1.5,
        0,
        houseCenterZ + 4.35,
        0,
        zoneId,
        "residential",
        subStyle,
        buildingId,
      );
      placeLocal(
        instances,
        bx,
        by,
        bz,
        rotY,
        porchRoof,
        houseCenterX - 1.5,
        0,
        houseCenterZ + 4.35,
        0,
        zoneId,
        "residential",
        subStyle,
        buildingId,
      );
    }

    const roofY = storeys * 3.0;
    const useHip = rng() < 0.55;
    const roofTile = useHip
      ? "c12_rambler_roof_hip_outer_3x3.glb"
      : "c12_rambler_roof_gable_end_3x3.glb";
    placeLocal(instances, bx, by, bz, rotY, roofTile, houseCenterX - 1.5, roofY, houseCenterZ + 1.5, 0, zoneId, "residential", subStyle, buildingId);
    placeLocal(instances, bx, by, bz, rotY, roofTile, houseCenterX + 1.5, roofY, houseCenterZ + 1.5, Math.PI * 0.5, zoneId, "residential", subStyle, buildingId);
    placeLocal(instances, bx, by, bz, rotY, roofTile, houseCenterX + 1.5, roofY, houseCenterZ - 1.5, Math.PI, zoneId, "residential", subStyle, buildingId);
    placeLocal(instances, bx, by, bz, rotY, roofTile, houseCenterX - 1.5, roofY, houseCenterZ - 1.5, -Math.PI * 0.5, zoneId, "residential", subStyle, buildingId);

    if (rng() < 0.68) {
      placeLocal(
        instances,
        bx,
        by,
        bz,
        rotY,
        "c12_dormer_shed_double_3000.glb",
        houseCenterX + 1.5,
        roofY + 0.12,
        houseCenterZ + 1.65,
        0,
        zoneId,
        "residential",
        subStyle,
        buildingId,
      );
    }

    if (hasGarage) {
      const gx = houseCenterX + 4.5;
      placeLocal(
        instances,
        bx,
        by,
        bz,
        rotY,
        "c12_rambler_garage_slab_3x6.glb",
        gx,
        0,
        houseCenterZ,
        0,
        zoneId,
        "residential",
        subStyle,
        buildingId,
      );
      placeLocal(
        instances,
        bx,
        by,
        bz,
        rotY,
        "c12_rambler_garage_door_single_3x3.glb",
        gx,
        0,
        houseCenterZ + 2.9,
        0,
        zoneId,
        "residential",
        subStyle,
        buildingId,
      );
      placeLocal(
        instances,
        bx,
        by,
        bz,
        rotY,
        wallAsset,
        gx,
        0,
        houseCenterZ - 2.9,
        Math.PI,
        zoneId,
        "residential",
        subStyle,
        buildingId,
      );
      placeLocal(
        instances,
        bx,
        by,
        bz,
        rotY,
        wallAsset,
        gx + 1.42,
        0,
        houseCenterZ - 1.5,
        Math.PI * 0.5,
        zoneId,
        "residential",
        subStyle,
        buildingId,
      );
      placeLocal(
        instances,
        bx,
        by,
        bz,
        rotY,
        "c12_win_wall_awning_kitchen_3x3.glb",
        gx + 1.42,
        0,
        houseCenterZ + 1.5,
        Math.PI * 0.5,
        zoneId,
        "residential",
        subStyle,
        buildingId,
      );
      // Furnished home garage workshop bay
      placeLocal(
        instances,
        bx,
        by,
        bz,
        rotY,
        pick(GARAGE_EQUIPMENT, rng),
        gx + 0.75,
        0.1,
        houseCenterZ - 2.1,
        0,
        zoneId,
        "residential",
        subStyle,
        buildingId,
      );
      placeLocal(
        instances,
        bx,
        by,
        bz,
        rotY,
        pick(GARAGE_EQUIPMENT, rng),
        gx - 0.65,
        0.1,
        houseCenterZ - 2.1,
        0,
        zoneId,
        "residential",
        subStyle,
        buildingId,
      );
      placeLocal(
        instances,
        bx,
        by,
        bz,
        rotY,
        "c12_rambler_roof_slope_3x3.glb",
        gx,
        3.0,
        houseCenterZ - 1.5,
        Math.PI * 0.5,
        zoneId,
        "residential",
        subStyle,
        buildingId,
      );
      placeLocal(
        instances,
        bx,
        by,
        bz,
        rotY,
        "c12_rambler_roof_slope_3x3.glb",
        gx,
        3.0,
        houseCenterZ + 1.5,
        Math.PI * 0.5,
        zoneId,
        "residential",
        subStyle,
        buildingId,
      );

      if (spec.depthCells >= 4 && rng() < 0.72) {
        const car = DRIVEWAY_VEHICLES[Math.floor(rng() * DRIVEWAY_VEHICLES.length)]!;
        placeLocal(
          instances,
          bx,
          by,
          bz,
          rotY,
          car,
          gx,
          0,
          houseCenterZ + 5.1,
          0,
          zoneId,
          "residential",
          subStyle,
          buildingId,
        );
      }
    }

    const fenceAsset =
      rng() < 0.72 ? "fence_picket_white_3m.glb" : "fence_timber_privacy_3m.glb";
    const halfW = lotWM * 0.5;
    const halfD = lotDM * 0.5;
    for (let i = 0; i < spec.widthCells; i++) {
      const fx = -halfW + (i + 0.5) * RCI_CELL_METRES;
      placeLocal(
        instances,
        bx,
        by,
        bz,
        rotY,
        fenceAsset,
        fx,
        0,
        -halfD + 0.1,
        0,
        zoneId,
        "residential",
        subStyle,
        buildingId,
      );
    }
    for (let j = 0; j < Math.max(1, spec.depthCells - 1); j++) {
      const fz = -halfD + (j + 0.5) * RCI_CELL_METRES;
      placeLocal(
        instances,
        bx,
        by,
        bz,
        rotY,
        fenceAsset,
        -halfW + 0.1,
        0,
        fz,
        Math.PI * 0.5,
        zoneId,
        "residential",
        subStyle,
        buildingId,
      );
      placeLocal(
        instances,
        bx,
        by,
        bz,
        rotY,
        fenceAsset,
        halfW - 0.1,
        0,
        fz,
        Math.PI * 0.5,
        zoneId,
        "residential",
        subStyle,
        buildingId,
      );
    }

    if (spec.widthCells >= 3 && rng() < 0.8) {
      placeLocal(
        instances,
        bx,
        by,
        bz,
        rotY,
        "tree_pine_umbrella_3x3.glb",
        -halfW + 1.55,
        0,
        -halfD + 1.55,
        rng() * Math.PI * 2,
        zoneId,
        "residential",
        subStyle,
        buildingId,
      );
    }

    const totalH = roofY + 1.75;
    // Hollow walkable shell covering the entire ground-floor home + attached garage bay so there's zero wall blocking `(0, 1.0, 0)` OR `(houseCenterX, 1.0, houseCenterZ)`!
    pushHollowWalkableShellColliders({
      out: colliders,
      bx,
      by,
      bz,
      rotY,
      cxLocal: hasGarage ? 0.0 : houseCenterX,
      czLocal: houseCenterZ,
      hx: hasGarage ? 4.42 : 2.95,
      hz: 2.95,
      groundH: 3.0,
      totalH,
      doorLocalX: houseCenterX - 1.5,
      doorWidthM: 1.65,
      zoneId,
      buildingId,
    });

    return {
      instances,
      colliders,
      lotOverlay: {
        x: bx,
        y: by,
        z: bz,
        rotY,
        widthM: lotWM - 0.3,
        depthM: lotDM - 0.3,
        archetype: "residential",
        subStyle,
        zoneId,
        buildingId,
      },
      totalHeightM: totalH,
      storeys,
    };
  }

  if (spec.kind === "gas_diner_oasis") {
    const subStyle = "highway_oasis";
    const wide = spec.widthCells >= 5;
    const dinerX = wide ? -3.0 : 0.0;

    // Walkable Roadside Diner Shell (9m × 12m = 3×4 cells) with open front doorway + furnished booths/griddle/jukebox!
    for (const ix of [-3.0, 0.0, 3.0]) {
      for (const iz of [-4.5, -1.5, 1.5, 4.5]) {
        placeLocal(instances, bx, by, bz, rotY, "c12_rambler_floor_main_3x3.glb", dinerX + ix, 0, iz - 0.3, 0, zoneId, "commercial", subStyle, buildingId);
        placeLocal(instances, bx, by, bz, rotY, "c12_roof_urban_square_3x3.glb", dinerX + ix, 3.0, iz - 0.3, 0, zoneId, "commercial", subStyle, buildingId);
      }
      const frontMod = ix === 0.0 ? "c12_tower_curtain_door_3x3.glb" : "facade_bodega_3x3.glb";
      placeLocal(instances, bx, by, bz, rotY, frontMod, dinerX + ix, 0, 5.6, 0, zoneId, "commercial", subStyle, buildingId);
      placeLocal(instances, bx, by, bz, rotY, "c12_rambler_wall_masonry_base_3x3.glb", dinerX + ix, 0, -6.2, Math.PI, zoneId, "commercial", subStyle, buildingId);
    }
    for (const iz of [-4.5, -1.5, 1.5, 4.5]) {
      placeLocal(instances, bx, by, bz, rotY, "c12_tower_curtain_3x3.glb", dinerX - 4.4, 0, iz - 0.3, -Math.PI * 0.5, zoneId, "commercial", subStyle, buildingId);
      placeLocal(instances, bx, by, bz, rotY, "c12_tower_curtain_3x3.glb", dinerX + 4.4, 0, iz - 0.3, Math.PI * 0.5, zoneId, "commercial", subStyle, buildingId);
    }

    // Diner interior equipment & booths
    placeLocal(instances, bx, by, bz, rotY, "prop_diner_booth.glb", dinerX - 3.1, 0.14, 2.2, 0, zoneId, "commercial", subStyle, buildingId);
    placeLocal(instances, bx, by, bz, rotY, "prop_diner_booth.glb", dinerX - 3.1, 0.14, -1.0, 0, zoneId, "commercial", subStyle, buildingId);
    placeLocal(instances, bx, by, bz, rotY, "diner_pastry_display_case.glb", dinerX + 2.5, 0.14, -2.5, 0, zoneId, "commercial", subStyle, buildingId);
    placeLocal(instances, bx, by, bz, rotY, "diner_flattop_griddle.glb", dinerX + 2.4, 0.14, -4.8, 0, zoneId, "commercial", subStyle, buildingId);
    placeLocal(instances, bx, by, bz, rotY, "diner_espresso_machine_2group.glb", dinerX + 0.5, 0.98, -4.8, 0, zoneId, "commercial", subStyle, buildingId);
    placeLocal(instances, bx, by, bz, rotY, pick(DINER_INTERIOR_FIXTURES, rng), dinerX - 2.6, 0.14, -4.6, 0, zoneId, "commercial", subStyle, buildingId);
    placeLocal(instances, bx, by, bz, rotY, pick(DINER_INTERIOR_FIXTURES, rng), dinerX + 3.2, 0.14, 1.5, -Math.PI * 0.5, zoneId, "commercial", subStyle, buildingId);

    placeLocal(
      instances,
      bx,
      by,
      bz,
      rotY,
      "roadside_diner_giant_donut_sign.glb",
      dinerX,
      3.18,
      2.6,
      0,
      zoneId,
      "commercial",
      subStyle,
      buildingId,
    );
    placeLocal(
      instances,
      bx,
      by,
      bz,
      rotY,
      "bodega_neon_open_sign.glb",
      dinerX - 1.6,
      1.95,
      5.85,
      0,
      zoneId,
      "commercial",
      subStyle,
      buildingId,
    );
    placeLocal(
      instances,
      bx,
      by,
      bz,
      rotY,
      "diner_chalkboard_aframe.glb",
      dinerX + 2.2,
      0,
      5.85,
      0.2,
      zoneId,
      "commercial",
      subStyle,
      buildingId,
    );

    pushHollowWalkableShellColliders({
      out: colliders,
      bx,
      by,
      bz,
      rotY,
      cxLocal: dinerX,
      czLocal: -0.3,
      hx: 4.4,
      hz: 5.9,
      groundH: 3.0,
      totalH: 3.6,
      doorLocalX: dinerX,
      zoneId,
      buildingId,
    });

    const canopyX = wide ? 4.8 : 0.0;
    const canopyZ = wide ? 1.5 : 4.2;
    if (wide) {
      placeLocal(
        instances,
        bx,
        by,
        bz,
        rotY,
        "gas-canopy-roof.glb",
        canopyX,
        0,
        canopyZ,
        0,
        zoneId,
        "commercial",
        subStyle,
        buildingId,
      );
      placeLocal(
        instances,
        bx,
        by,
        bz,
        rotY,
        "gas-pump-twin.glb",
        canopyX - 1.4,
        0,
        canopyZ,
        0,
        zoneId,
        "commercial",
        subStyle,
        buildingId,
      );
      placeLocal(
        instances,
        bx,
        by,
        bz,
        rotY,
        "gas-pump-twin.glb",
        canopyX + 1.4,
        0,
        canopyZ,
        0,
        zoneId,
        "commercial",
        subStyle,
        buildingId,
      );
      placeLocal(
        instances,
        bx,
        by,
        bz,
        rotY,
        "roadtrip_lowrider_cruiser.glb",
        canopyX,
        0,
        canopyZ + 2.1,
        Math.PI * 0.5,
        zoneId,
        "commercial",
        subStyle,
        buildingId,
      );
      placeLocal(
        instances,
        bx,
        by,
        bz,
        rotY,
        "roadside_rest_stop_picnic_shelter.glb",
        canopyX + 1.2,
        0,
        -3.6,
        0,
        zoneId,
        "commercial",
        subStyle,
        buildingId,
      );
      pushLocalCollider(colliders, bx, by, bz, rotY, canopyX, 1.0, canopyZ, 1.8, 1.0, 0.55, zoneId, buildingId);
    }

    return {
      instances,
      colliders,
      lotOverlay: {
        x: bx,
        y: by,
        z: bz,
        rotY,
        widthM: lotWM - 0.3,
        depthM: lotDM - 0.3,
        archetype: "commercial",
        subStyle,
        zoneId,
        buildingId,
      },
      totalHeightM: 7.3,
      storeys: 1,
    };
  }

  if (spec.kind === "skate_plaza") {
    const subStyle = "skate_plaza";
    placeLocal(
      instances,
      bx,
      by,
      bz,
      rotY,
      "c12_skate_bowl_cradle_oververt_6x6.glb",
      spec.widthCells >= 4 ? -2.6 : 0,
      0,
      -1.2,
      0,
      zoneId,
      "commercial",
      subStyle,
      buildingId,
    );
    if (spec.widthCells >= 4) {
      placeLocal(
        instances,
        bx,
        by,
        bz,
        rotY,
        "c12_skate_eurogap_rail_3x6.glb",
        3.2,
        0,
        -1.2,
        0,
        zoneId,
        "commercial",
        subStyle,
        buildingId,
      );
      placeLocal(
        instances,
        bx,
        by,
        bz,
        rotY,
        "c12_cobble_alley_arch_entry_3x3.glb",
        0,
        0,
        4.2,
        0,
        zoneId,
        "commercial",
        subStyle,
        buildingId,
      );
      placeLocal(
        instances,
        bx,
        by,
        bz,
        rotY,
        pick(PLAZA_MONUMENTS, rng),
        2.8,
        0,
        3.2,
        0,
        zoneId,
        "commercial",
        subStyle,
        buildingId,
      );
      placeLocal(
        instances,
        bx,
        by,
        bz,
        rotY,
        "prop_skate_floodlight.glb",
        -4.6,
        0,
        -4.2,
        0.4,
        zoneId,
        "commercial",
        subStyle,
        buildingId,
      );
      placeLocal(
        instances,
        bx,
        by,
        bz,
        rotY,
        "prop_park_bench_wood.glb",
        -2.2,
        0,
        4.3,
        0,
        zoneId,
        "commercial",
        subStyle,
        buildingId,
      );
      placeLocal(
        instances,
        bx,
        by,
        bz,
        rotY,
        "trash_bin_concrete_plaza.glb",
        1.4,
        0,
        4.3,
        0,
        zoneId,
        "commercial",
        subStyle,
        buildingId,
      );
      placeLocal(
        instances,
        bx,
        by,
        bz,
        rotY,
        "tree_pine_umbrella_3x3.glb",
        -4.2,
        0,
        4.0,
        0.5,
        zoneId,
        "commercial",
        subStyle,
        buildingId,
      );
      placeLocal(
        instances,
        bx,
        by,
        bz,
        rotY,
        "tree_pine_umbrella_3x3.glb",
        4.2,
        0,
        4.0,
        2.1,
        zoneId,
        "commercial",
        subStyle,
        buildingId,
      );
    }

    return {
      instances,
      colliders,
      lotOverlay: {
        x: bx,
        y: by,
        z: bz,
        rotY,
        widthM: lotWM - 0.3,
        depthM: lotDM - 0.3,
        archetype: "commercial",
        subStyle,
        zoneId,
        buildingId,
      },
      totalHeightM: 6.0,
      storeys: 1,
    };
  }

  if (spec.kind === "industrial_yard") {
    const isPower = rng() < 0.45;
    const subStyle = isPower ? "power_plant" : "factory";
    if (isPower) {
      placeLocal(instances, bx, by, bz, rotY, "c12_rci_utility_pad_6x6.glb", -2.8, 0, -0.8, 0, zoneId, "industrial", subStyle, buildingId);
      placeLocal(instances, bx, by, bz, rotY, "ind_diesel_generator.glb", 2.8, 0, -1.6, 0, zoneId, "industrial", subStyle, buildingId);
      placeLocal(instances, bx, by, bz, rotY, "ind_industrial_boiler.glb", 2.8, 0, 1.8, 0, zoneId, "industrial", subStyle, buildingId);
      placeLocal(instances, bx, by, bz, rotY, "airlock_exhaust_scrubber_stack.glb", 4.6, 0, 1.8, 0, zoneId, "industrial", subStyle, buildingId);
      placeLocal(instances, bx, by, bz, rotY, "wind_solar_darrieus_eggbeater.glb", -4.2, 0, 3.2, 0, zoneId, "industrial", subStyle, buildingId);
      placeLocal(instances, bx, by, bz, rotY, pick(INDUSTRIAL_MACHINERY_PROPS, rng), 0.4, 0, -3.5, 0, zoneId, "industrial", subStyle, buildingId);
      placeLocal(instances, bx, by, bz, rotY, pick(INDUSTRIAL_MACHINERY_PROPS, rng), 4.2, 0, -3.5, 0, zoneId, "industrial", subStyle, buildingId);
      pushLocalCollider(colliders, bx, by, bz, rotY, 0, 2.2, 0, 4.5, 2.2, 3.8, zoneId, buildingId);
    } else {
      placeLocal(
        instances,
        bx,
        by,
        bz,
        rotY,
        spec.depthCells >= 5 ? "c12_rci_warehouse_12x18.glb" : "c12_rci_workshop_9x12.glb",
        -1.2,
        0,
        0,
        0,
        zoneId,
        "industrial",
        subStyle,
        buildingId,
      );
      placeLocal(instances, bx, by, bz, rotY, "c12_rci_silo_service_corner_6x6.glb", 4.2, 0, -2.0, 0, zoneId, "industrial", subStyle, buildingId);
      placeLocal(instances, bx, by, bz, rotY, "prop_water_tower_3x3.glb", 4.4, 0, 2.8, 0, zoneId, "industrial", subStyle, buildingId);
      placeLocal(instances, bx, by, bz, rotY, pick(INDUSTRIAL_MACHINERY_PROPS, rng), 4.2, 0, 0.6, 0, zoneId, "industrial", subStyle, buildingId);
      placeLocal(instances, bx, by, bz, rotY, pick(GARAGE_EQUIPMENT, rng), -4.2, 0, 4.2, 0, zoneId, "industrial", subStyle, buildingId);
      pushLocalCollider(colliders, bx, by, bz, rotY, 0, 3.5, 0, 4.8, 3.5, 4.8, zoneId, buildingId);
    }

    const halfW = lotWM * 0.5;
    const halfD = lotDM * 0.5;
    for (let i = 0; i < spec.widthCells; i++) {
      const fx = -halfW + (i + 0.5) * RCI_CELL_METRES;
      placeLocal(instances, bx, by, bz, rotY, "fence_chainlink_straight_3m.glb", fx, 0, -halfD + 0.1, 0, zoneId, "industrial", subStyle, buildingId);
      if (Math.abs(fx) > 2.2) {
        placeLocal(instances, bx, by, bz, rotY, "fence_chainlink_straight_3m.glb", fx, 0, halfD - 0.1, 0, zoneId, "industrial", subStyle, buildingId);
      }
    }
    placeLocal(instances, bx, by, bz, rotY, "fence_chainlink_double_gate_6m.glb", 0, 0, halfD - 0.1, 0, zoneId, "industrial", subStyle, buildingId);

    return {
      instances,
      colliders,
      lotOverlay: {
        x: bx,
        y: by,
        z: bz,
        rotY,
        widthM: lotWM - 0.35,
        depthM: lotDM - 0.35,
        archetype: "industrial",
        subStyle,
        zoneId,
        buildingId,
      },
      totalHeightM: 7.5,
      storeys: 2,
    };
  }

  // Default: `"retail_row"` — Walkable Mixed-Use Main Street Storefront (6m × 9m modular shell + open front door + furnished Bodega/Arcade/Bar/Computer Shop + Upper Loft)
  const facade = COMMERCIAL_FACADES[Math.floor(rng() * COMMERCIAL_FACADES.length)]!;
  const subStyle =
    facade.includes("bodega")
      ? "bodega"
      : facade.includes("books")
        ? "bookshop"
        : facade.includes("deco")
          ? "arcade_bar"
          : "computer";
  const storeys = spec.storeys ?? (rng() < 0.72 ? 2 : 1);

  // Modular walkable 6m × 9m ground-floor shell (`x ∈ [-3, +3]`, `z ∈ [-4.5, +4.5]`)
  for (const ix of [-1.5, 1.5]) {
    for (const iz of [-3.0, 0.0, 3.0]) {
      placeLocal(instances, bx, by, bz, rotY, "c12_rambler_floor_main_3x3.glb", ix, 0, iz, 0, zoneId, "commercial", subStyle, buildingId);
    }
    placeLocal(instances, bx, by, bz, rotY, "c12_rambler_wall_masonry_base_3x3.glb", ix, 0, -4.4, Math.PI, zoneId, "commercial", subStyle, buildingId);
  }
  for (const iz of [-3.0, 0.0, 3.0]) {
    placeLocal(instances, bx, by, bz, rotY, "c12_rambler_wall_masonry_base_3x3.glb", -2.9, 0, iz, -Math.PI * 0.5, zoneId, "commercial", subStyle, buildingId);
    placeLocal(instances, bx, by, bz, rotY, "c12_rambler_wall_masonry_base_3x3.glb", 2.9, 0, iz, Math.PI * 0.5, zoneId, "commercial", subStyle, buildingId);
  }
  // Open front doorway at `doorLocalX = -1.5, z = +4.4` + display shopfront at `x = +1.5`
  placeLocal(instances, bx, by, bz, rotY, "c12_tower_curtain_door_3x3.glb", -1.5, 0, 4.4, 0, zoneId, "commercial", subStyle, buildingId);
  placeLocal(instances, bx, by, bz, rotY, facade, 1.5, 0, 4.4, 0, zoneId, "commercial", subStyle, buildingId);
  placeLocal(instances, bx, by, bz, rotY, "c12_awning_storefront_slope_3000.glb", -1.5, 2.48, 4.82, 0, zoneId, "commercial", subStyle, buildingId);
  placeLocal(instances, bx, by, bz, rotY, "c12_awning_fabric_retract_3000.glb", 1.5, 2.48, 4.88, 0, zoneId, "commercial", subStyle, buildingId);
  placeLocal(instances, bx, by, bz, rotY, "bodega_neon_open_sign.glb", 1.5, 1.9, 4.62, 0, zoneId, "commercial", subStyle, buildingId);

  // Furnished Ground-Floor Retail Interior (leaving center `(0, 1.0, 0)` and doorway `(-1.5, *, 1.5..4.4)` clear!)
  if (subStyle === "bodega") {
    placeLocal(instances, bx, by, bz, rotY, "bodega_checkout_conveyor.glb", 1.65, 0.14, 2.2, -Math.PI * 0.5, zoneId, "commercial", subStyle, buildingId);
    placeLocal(instances, bx, by, bz, rotY, "bodega_cash_register.glb", 1.65, 1.02, 2.2, -Math.PI * 0.5, zoneId, "commercial", subStyle, buildingId);
    placeLocal(instances, bx, by, bz, rotY, "bodega_gondola_drinks_bay.glb", 2.15, 0.14, -1.6, -Math.PI * 0.5, zoneId, "commercial", subStyle, buildingId);
    placeLocal(instances, bx, by, bz, rotY, "bodega_deli_counter.glb", 0.2, 0.14, -3.55, 0, zoneId, "commercial", subStyle, buildingId);
    placeLocal(instances, bx, by, bz, rotY, pick(BODEGA_INTERIOR_FIXTURES, rng), -2.15, 0.14, -1.8, Math.PI * 0.5, zoneId, "commercial", subStyle, buildingId);
    placeLocal(instances, bx, by, bz, rotY, "bodega_atm_machine.glb", 2.15, 0, 4.72, 0, zoneId, "commercial", subStyle, buildingId);
  } else if (subStyle === "arcade_bar") {
    placeLocal(instances, bx, by, bz, rotY, "bar_counter_straight_3m.glb", 0.4, 0.14, -3.4, 0, zoneId, "commercial", subStyle, buildingId);
    placeLocal(instances, bx, by, bz, rotY, "bar_back_cabinet_full.glb", 0.4, 0.14, -4.1, 0, zoneId, "commercial", subStyle, buildingId);
    placeLocal(instances, bx, by, bz, rotY, pick(ARCADE_AND_BAR_FIXTURES, rng), 2.05, 0.14, 0.4, -Math.PI * 0.5, zoneId, "commercial", subStyle, buildingId);
    placeLocal(instances, bx, by, bz, rotY, pick(ARCADE_AND_BAR_FIXTURES, rng), -2.05, 0.14, -1.6, Math.PI * 0.5, zoneId, "commercial", subStyle, buildingId);
  } else if (subStyle === "bookshop") {
    placeLocal(instances, bx, by, bz, rotY, "bookshelf_tall_5tier_oak.glb", 2.25, 0.14, -0.5, -Math.PI * 0.5, zoneId, "commercial", subStyle, buildingId);
    placeLocal(instances, bx, by, bz, rotY, "bookshelf_glass_barrister_walnut.glb", -2.25, 0.14, -1.8, Math.PI * 0.5, zoneId, "commercial", subStyle, buildingId);
    placeLocal(instances, bx, by, bz, rotY, "prop_service_counter.glb", 0.6, 0.14, -3.5, 0, zoneId, "commercial", subStyle, buildingId);
    placeLocal(instances, bx, by, bz, rotY, pick(LIVING_ARMCHAIRS, rng), 1.75, 0.14, 2.3, -Math.PI * 0.5, zoneId, "commercial", subStyle, buildingId);
  } else {
    placeLocal(instances, bx, by, bz, rotY, "prop_office_desk.glb", 1.7, 0.14, -2.8, 0, zoneId, "commercial", subStyle, buildingId);
    placeLocal(instances, bx, by, bz, rotY, "tech_pc_tower_glass.glb", 1.2, 0.92, -2.8, 0, zoneId, "commercial", subStyle, buildingId);
    placeLocal(instances, bx, by, bz, rotY, "tech_monitor_ultrawide.glb", 2.0, 0.92, -2.8, 0, zoneId, "commercial", subStyle, buildingId);
    placeLocal(instances, bx, by, bz, rotY, pick(OFFICE_TECH_PROPS, rng), -2.1, 0.14, -2.2, Math.PI * 0.5, zoneId, "commercial", subStyle, buildingId);
    placeLocal(instances, bx, by, bz, rotY, "arcade_pinball_cabinet.glb", 2.05, 0.14, 1.8, -Math.PI * 0.5, zoneId, "commercial", subStyle, buildingId);
  }

  let totalHeightM = 3.9;
  if (storeys >= 2) {
    const upperY = 3.0;
    for (const iz of [-1.5, 1.5]) {
      placeLocal(instances, bx, by, bz, rotY, "c12_tower_floor_6x6.glb", 0, upperY, iz * 1.0, 0, zoneId, "commercial", subStyle, buildingId);
    }
    placeLocal(instances, bx, by, bz, rotY, "c12_tower_interior_open_office_6x6.glb", 0, upperY + 0.2, 0, 0, zoneId, "commercial", subStyle, buildingId);
    for (const ox of [-1.5, 1.5]) {
      placeLocal(instances, bx, by, bz, rotY, "c12_win_wall_double_hung_twin_3x3.glb", ox, upperY, 4.4, 0, zoneId, "commercial", subStyle, buildingId);
      placeLocal(instances, bx, by, bz, rotY, "c12_rambler_wall_masonry_base_3x3.glb", ox, upperY, -4.4, Math.PI, zoneId, "commercial", subStyle, buildingId);
    }
    for (const iz of [-3.0, 0.0, 3.0]) {
      placeLocal(instances, bx, by, bz, rotY, "c12_win_wall_casement_double_3x3.glb", -2.9, upperY, iz, -Math.PI * 0.5, zoneId, "commercial", subStyle, buildingId);
      placeLocal(instances, bx, by, bz, rotY, "c12_win_wall_casement_double_3x3.glb", 2.9, upperY, iz, Math.PI * 0.5, zoneId, "commercial", subStyle, buildingId);
    }
    const roofY = upperY + 3.0;
    const crownH = emitUrbanRoofCrown(
      instances,
      bx,
      by,
      bz,
      rotY,
      2,
      3,
      roofY,
      false,
      false,
      rng,
      zoneId,
      "commercial",
      subStyle,
      buildingId,
    );
    totalHeightM = roofY + crownH;
  } else {
    const crownH = emitUrbanRoofCrown(
      instances,
      bx,
      by,
      bz,
      rotY,
      2,
      3,
      3.0,
      false,
      false,
      rng,
      zoneId,
      "commercial",
      subStyle,
      buildingId,
    );
    totalHeightM = 3.0 + crownH;
  }

  pushHollowWalkableShellColliders({
    out: colliders,
    bx,
    by,
    bz,
    rotY,
    cxLocal: 0,
    czLocal: 0,
    hx: 2.95,
    hz: 4.45,
    groundH: 3.0,
    totalH: storeys * 3.0,
    doorLocalX: -1.5,
    zoneId,
    buildingId,
  });

  return {
    instances,
    colliders,
    lotOverlay: {
      x: bx,
      y: by,
      z: bz,
      rotY,
      widthM: lotWM - 0.3,
      depthM: lotDM - 0.3,
      archetype: "commercial",
      subStyle,
      zoneId,
      buildingId,
    },
    totalHeightM,
    storeys,
  };
}

/**
 * Computes default `(blocksU, blocksV)` block counts for a `CityPresetId`.
 */
export function getCityPresetGridDimensions(preset: CityPresetId): {
  blocksU: number;
  blocksV: number;
  blockInteriorCellsU: number;
  blockInteriorCellsV: number;
} {
  switch (preset) {
    case "metropolis":
      return { blocksU: 3, blocksV: 3, blockInteriorCellsU: 8, blockInteriorCellsV: 8 };
    case "coastal_town":
      return { blocksU: 2, blocksV: 2, blockInteriorCellsU: 8, blockInteriorCellsV: 8 };
    case "suburb":
      return { blocksU: 2, blocksV: 2, blockInteriorCellsU: 8, blockInteriorCellsV: 8 };
    case "highway_oasis":
      return { blocksU: 2, blocksV: 1, blockInteriorCellsU: 8, blockInteriorCellsV: 6 };
    case "industrial_hub":
      return { blocksU: 2, blocksV: 2, blockInteriorCellsU: 8, blockInteriorCellsV: 8 };
  }
}

function chooseParcelGrammar(
  preset: CityPresetId,
  radialNorm: number,
  blockU: number,
  blockV: number,
  parcelIdx: number,
  wCells: number,
  dCells: number,
  rng: () => number,
): { kind: SplitGrammarKind; storeys?: number } {
  if (preset === "highway_oasis") {
    if (blockU === 0 && parcelIdx === 0) return { kind: "gas_diner_oasis", storeys: 1 };
    if (blockU === 1 && parcelIdx === 0) return { kind: "grand_hotel", storeys: 2 + Math.floor(rng() * 2) };
    return { kind: "retail_row", storeys: 2 };
  }

  if (preset === "industrial_hub") {
    if (blockU === 0 && blockV === 0 && parcelIdx === 1) {
      return { kind: "retail_row", storeys: 1 };
    }
    return { kind: "industrial_yard", storeys: 2 };
  }

  if (preset === "suburb") {
    if (blockU === 0 && blockV === 0 && parcelIdx === 0 && wCells >= 4) {
      return { kind: "skate_plaza", storeys: 1 };
    }
    if (blockU === 1 && blockV === 0 && parcelIdx === 0 && rng() < 0.5) {
      return { kind: "retail_row", storeys: 2 };
    }
    return {
      kind: "modular_rambler",
      storeys: rng() < 0.45 ? 2 : 1,
    };
  }

  if (preset === "coastal_town") {
    if (radialNorm < 0.38) {
      if (parcelIdx === 0 && wCells >= 4) {
        return rng() < 0.5
          ? { kind: "grand_hotel", storeys: 3 + Math.floor(rng() * 2) }
          : { kind: "curtain_tower", storeys: 3 + Math.floor(rng() * 2) };
      }
      return { kind: "retail_row", storeys: 2 };
    }
    if (blockU === 1 && blockV === 1 && parcelIdx === 0 && wCells >= 4) {
      return { kind: "skate_plaza", storeys: 1 };
    }
    return rng() < 0.35 && wCells >= 4
      ? { kind: "apartment_midrise", storeys: 4 }
      : { kind: "modular_rambler", storeys: rng() < 0.5 ? 2 : 1 };
  }

  // `"metropolis"` — Radial CBD skyline -> commercial/mixed-use -> residential neighborhood
  if (radialNorm < 0.32) {
    if (wCells >= 4 && dCells >= 4) {
      const roll = rng();
      if (roll < 0.48) return { kind: "curtain_tower", storeys: 5 + Math.floor(rng() * 4) };
      if (roll < 0.78) return { kind: "office_highrise", storeys: 6 + Math.floor(rng() * 3) };
      return { kind: "grand_hotel", storeys: 4 + Math.floor(rng() * 2) };
    }
    return { kind: "curtain_tower", storeys: 4 + Math.floor(rng() * 3) };
  }

  if (radialNorm < 0.72) {
    if (blockU === 1 && blockV === 0 && parcelIdx === 0 && wCells >= 4) {
      return { kind: "skate_plaza", storeys: 1 };
    }
    const roll = rng();
    if (wCells >= 4 && roll < 0.38) {
      return { kind: "apartment_midrise", storeys: 4 + Math.floor(rng() * 3) };
    }
    if (roll < 0.68) {
      return { kind: "curtain_tower", storeys: 3 + Math.floor(rng() * 3) };
    }
    return { kind: "retail_row", storeys: 2 };
  }

  if (parcelIdx === 0 && rng() < 0.28) {
    return { kind: "retail_row", storeys: 2 };
  }
  return {
    kind: "modular_rambler",
    storeys: rng() < 0.62 ? 2 : 1,
  };
}

/**
 * Pure, Deterministic **City-as-a-Function** Generator (`generateProceduralCity`).
 * Grades a smooth `CityPadSpec` terrace, emits continuous C∞ avenue ground-slab colliders across
 * `@khr3/c12` 6.0m streets & 3.0m sidewalks, and populates radially zoned urban blocks with
 * multi-storey CGA Split-Grammar `.glb` buildings and walkable furnished starter interiors.
 */
export function generateProceduralCity(
  spec: CityFunctionSpec,
): GeneratedCityResult {
  const basis = getC12CyclotomicBasis(spec.yawStep);
  const presetDims = getCityPresetGridDimensions(spec.preset);
  const blocksU = Math.max(1, spec.blocksU ?? presetDims.blocksU);
  const blocksV = Math.max(1, spec.blocksV ?? presetDims.blocksV);
  const intU = presetDims.blockInteriorCellsU;
  const intV = presetDims.blockInteriorCellsV;

  const blockTotalU = intU + 2;
  const blockTotalV = intV + 2;
  const strideU = blockTotalU + 2;
  const strideV = blockTotalV + 2;

  const totalCellsU = blocksU * strideU + 2;
  const totalCellsV = blocksV * strideV + 2;
  const widthM = totalCellsU * RCI_CELL_METRES;
  const depthM = totalCellsV * RCI_CELL_METRES;
  const halfW = widthM * 0.5;
  const halfD = depthM * 0.5;

  const rng = mulberry32(childSeed(spec.seedInt, `city-fn-${spec.id}-${spec.preset}`));
  const instances: RciGlbPlacement[] = [];
  const colliders: RciColliderBox[] = [];
  const lotOverlays: RciLotOverlayDecal[] = [];

  const w6 = totalCellsU >> 1;
  const d6 = totalCellsV >> 1;
  const uStreetSet = new Set<number>();
  const vStreetSet = new Set<number>();

  for (let bu = 0; bu <= blocksU; bu++) {
    uStreetSet.add(bu * (strideU >> 1));
  }
  for (let bv = 0; bv <= blocksV; bv++) {
    vStreetSet.add(bv * (strideV >> 1));
  }

  // Emit continuous C∞ planar avenue colliders along every vertical & horizontal street (subtracting craters!)
  uStreetSet.forEach((ti) => {
    const lu = -halfW + (ti + 0.5) * RCI_STREET_METRES;
    emitContinuousAvenueSlabColliders({
      colliders,
      cx: spec.cx,
      cz: spec.cz,
      groundY: spec.groundY,
      basis,
      alongU: false,
      fixedCoordM: lu,
      sStartM: -halfD,
      sEndM: halfD,
      halfWidthM: 4.5,
      zoneId: spec.id,
      craters: spec.craters,
    });
  });
  vStreetSet.forEach((tj) => {
    const lv = -halfD + (tj + 0.5) * RCI_STREET_METRES;
    emitContinuousAvenueSlabColliders({
      colliders,
      cx: spec.cx,
      cz: spec.cz,
      groundY: spec.groundY,
      basis,
      alongU: true,
      fixedCoordM: lv,
      sStartM: -halfW,
      sEndM: halfW,
      halfWidthM: 4.5,
      zoneId: spec.id,
      craters: spec.craters,
    });
  });

  const streetY = spec.groundY + 0.02;
  const swY = spec.groundY + 0.025;
  const lotY = spec.groundY + 0.03;

  for (let tj = 0; tj < d6; tj++) {
    for (let ti = 0; ti < w6; ti++) {
      const onU = uStreetSet.has(ti);
      const onV = vStreetSet.has(tj);
      if (!onU && !onV) continue;

      const lu = -halfW + (ti + 0.5) * RCI_STREET_METRES;
      const lv = -halfD + (tj + 0.5) * RCI_STREET_METRES;
      const [wx, wz] = localToWorldXZ(spec.cx, spec.cz, basis, lu, lv);

      let asset = "R_Straight_6x6.glb";
      let rotY = basis.yawRad;

      if (onU && onV) {
        asset = "R_Intersection_6x6.glb";
        rotY = basis.yawRad;
      } else if (onV) {
        rotY = basis.yawRad + Math.PI * 0.5;
        if (uStreetSet.has(ti - 1) || uStreetSet.has(ti + 1)) {
          asset = "R_Crosswalk_6x6.glb";
        } else if ((ti & 3) === 2) {
          asset = "R_Manhole_6x6.glb";
        }
      } else {
        rotY = basis.yawRad;
        if (vStreetSet.has(tj - 1) || vStreetSet.has(tj + 1)) {
          asset = "R_Crosswalk_6x6.glb";
        } else if ((tj & 3) === 2) {
          asset = "R_Manhole_6x6.glb";
        }
      }

      instances.push({
        asset,
        x: wx,
        y: streetY,
        z: wz,
        rotY,
        zoneId: spec.id,
        archetype: "commercial",
        subStyle: "street",
      });

      // Curb-parked roadtrip vehicles tucked cleanly into curb apron (`±2.2 m`) so center lanes stay wide open for 60+ km/h driving
      if (!(onU && onV) && asset === "R_Straight_6x6.glb" && rng() < 0.16) {
        const car = STREET_VEHICLES[Math.floor(rng() * STREET_VEHICLES.length)]!;
        const side = rng() < 0.5 ? -2.2 : 2.2;
        const carLu = onV ? lu : lu + side;
        const carLv = onV ? lv + side : lv;
        const [cxW, czW] = localToWorldXZ(spec.cx, spec.cz, basis, carLu, carLv);
        instances.push({
          asset: car,
          x: cxW,
          y: streetY + 0.06,
          z: czW,
          rotY: rotY + (side > 0 ? 0 : Math.PI),
          zoneId: spec.id,
          archetype: "commercial",
          subStyle: "traffic",
        });
      }
    }
  }

  let spurExtraV = 0;
  if (spec.withEntrySpurV) {
    const midTi = uStreetSet.has(Math.floor(w6 * 0.5))
      ? Math.floor(w6 * 0.5)
      : Array.from(uStreetSet)[Math.floor(uStreetSet.size * 0.5)] ?? 0;
    const spurLu = -halfW + (midTi + 0.5) * RCI_STREET_METRES;
    for (let s = 0; s < 2; s++) {
      const spurLv = halfD + (s + 0.5) * RCI_STREET_METRES;
      const [sxW, szW] = localToWorldXZ(spec.cx, spec.cz, basis, spurLu, spurLv);
      instances.push({
        asset: s === 0 ? "R_Crosswalk_6x6.glb" : "R_Straight_6x6.glb",
        x: sxW,
        y: streetY,
        z: szW,
        rotY: basis.yawRad,
        zoneId: spec.id,
        archetype: "commercial",
        subStyle: "street",
      });
    }
    spurExtraV = 2 * RCI_STREET_METRES;
    emitContinuousAvenueSlabColliders({
      colliders,
      cx: spec.cx,
      cz: spec.cz,
      groundY: spec.groundY,
      basis,
      alongU: false,
      fixedCoordM: spurLu,
      sStartM: halfD,
      sEndM: halfD + spurExtraV,
      halfWidthM: 4.5,
      zoneId: spec.id,
      craters: spec.craters,
    });
  }

  let buildingCount = 0;
  let maxSkylineHeightM = 0;

  const centerBu = (blocksU - 1) * 0.5;
  const centerBv = (blocksV - 1) * 0.5;
  const maxRad = Math.max(0.001, Math.hypot(centerBu + 0.5, centerBv + 0.5));

  for (let bv = 0; bv < blocksV; bv++) {
    for (let bu = 0; bu < blocksU; bu++) {
      const blockCellU0 = 2 + bu * strideU;
      const blockCellV0 = 2 + bv * strideV;
      const bMinU = -halfW + blockCellU0 * RCI_CELL_METRES;
      const bMaxU = bMinU + blockTotalU * RCI_CELL_METRES;
      const bMinV = -halfD + blockCellV0 * RCI_CELL_METRES;
      const bMaxV = bMinV + blockTotalV * RCI_CELL_METRES;

      const corners: Array<[number, number, number]> = [
        [bMinU + 1.5, bMinV + 1.5, Math.PI],
        [bMaxU - 1.5, bMinV + 1.5, -Math.PI * 0.5],
        [bMaxU - 1.5, bMaxV - 1.5, 0],
        [bMinU + 1.5, bMaxV - 1.5, Math.PI * 0.5],
      ];
      for (let ci = 0; ci < corners.length; ci++) {
        const [clu, clv, cYaw] = corners[ci]!;
        const [cwx, cwz] = localToWorldXZ(spec.cx, spec.cz, basis, clu, clv);
        instances.push({
          asset: "S_Corner_12gon_R3.glb",
          x: cwx,
          y: swY,
          z: cwz,
          rotY: basis.yawRad + cYaw,
          zoneId: spec.id,
          archetype: "commercial",
          subStyle: "sidewalk",
        });

        if ((ci + bu + bv) % 2 === 0) {
          instances.push({
            asset: "L_LightPole_12gon.glb",
            x: cwx,
            y: swY + 0.12,
            z: cwz,
            rotY: basis.yawRad + cYaw,
            zoneId: spec.id,
            archetype: "commercial",
            subStyle: "streetlamp",
          });
        } else if ((ci + bu * 3 + bv) % 4 === 1) {
          instances.push({
            asset: STREETSCAPE_FURNITURE[(ci + bu + bv) % STREETSCAPE_FURNITURE.length]!,
            x: cwx,
            y: swY + 0.08,
            z: cwz,
            rotY: basis.yawRad + cYaw,
            zoneId: spec.id,
            archetype: "commercial",
            subStyle: "street_furniture",
          });
        }
      }

      for (let i = 0; i < intU >> 1; i++) {
        const slabU = bMinU + 3.0 + (i + 0.5) * 6.0;
        const [topX, topZ] = localToWorldXZ(spec.cx, spec.cz, basis, slabU, bMaxV - 1.5);
        const [botX, botZ] = localToWorldXZ(spec.cx, spec.cz, basis, slabU, bMinV + 1.5);
        const isDrive = (i % 2) === 1;
        instances.push({
          asset: isDrive ? "S_Driveway_3x6.glb" : "S_Straight_3x6.glb",
          x: topX,
          y: swY,
          z: topZ,
          rotY: basis.yawRad + Math.PI * 0.5,
          zoneId: spec.id,
          archetype: "commercial",
          subStyle: "sidewalk",
        });
        instances.push({
          asset: isDrive ? "S_Driveway_3x6.glb" : "S_StormDrain_3x6.glb",
          x: botX,
          y: swY,
          z: botZ,
          rotY: basis.yawRad - Math.PI * 0.5,
          zoneId: spec.id,
          archetype: "commercial",
          subStyle: "sidewalk",
        });
      }

      for (let j = 0; j < intV >> 1; j++) {
        const slabV = bMinV + 3.0 + (j + 0.5) * 6.0;
        const [leftX, leftZ] = localToWorldXZ(spec.cx, spec.cz, basis, bMinU + 1.5, slabV);
        const [rightX, rightZ] = localToWorldXZ(spec.cx, spec.cz, basis, bMaxU - 1.5, slabV);
        instances.push({
          asset: "S_Straight_3x6.glb",
          x: leftX,
          y: swY,
          z: leftZ,
          rotY: basis.yawRad + Math.PI,
          zoneId: spec.id,
          archetype: "commercial",
          subStyle: "sidewalk",
        });
        instances.push({
          asset: "S_Straight_3x6.glb",
          x: rightX,
          y: swY,
          z: rightZ,
          rotY: basis.yawRad,
          zoneId: spec.id,
          archetype: "commercial",
          subStyle: "sidewalk",
        });
      }

      const intMinU = bMinU + 3.0;
      const intMinV = bMinV + 3.0;
      const radialNorm = Math.hypot(bu - centerBu, bv - centerBv) / maxRad;

      if (spec.preset === "highway_oasis" || intV <= 6) {
        const splits =
          spec.preset === "highway_oasis" && bu === 0 ? [5, 3] : [4, 4];
        let curC = 0;
        for (let pIdx = 0; pIdx < splits.length; pIdx++) {
          const wCells = Math.min(splits[pIdx]!, intU - curC);
          if (wCells <= 0) break;
          const dCells = intV;
          const pLu = intMinU + (curC + wCells * 0.5) * RCI_CELL_METRES;
          const pLv = intMinV + (dCells * 0.5) * RCI_CELL_METRES;
          const [px, pz] = localToWorldXZ(spec.cx, spec.cz, basis, pLu, pLv);
          const choice = chooseParcelGrammar(
            spec.preset,
            radialNorm,
            bu,
            bv,
            pIdx,
            wCells,
            dCells,
            rng,
          );
          const builtBldg = compileSplitGrammarBuilding({
            kind: choice.kind,
            seedInt: childSeed(spec.seedInt, `p-${bu}-${bv}-${pIdx}`),
            x: px,
            y: lotY,
            z: pz,
            rotY: basis.yawRad,
            widthCells: wCells,
            depthCells: dCells,
            storeys: choice.storeys,
            zoneId: spec.id,
            buildingId: `${spec.id}_b_${bu}_${bv}_${pIdx}`,
          });
          instances.push(...builtBldg.instances);
          colliders.push(...builtBldg.colliders);
          lotOverlays.push(builtBldg.lotOverlay);
          buildingCount++;
          if (builtBldg.totalHeightM > maxSkylineHeightM) {
            maxSkylineHeightM = builtBldg.totalHeightM;
          }
          curC += wCells;
        }
      } else {
        const halfVCells = intV >> 1;
        const rowSpecs: Array<{ rStart: number; rotOffset: number }> = [
          { rStart: 0, rotOffset: Math.PI },
          { rStart: halfVCells, rotOffset: 0 },
        ];

        let pIdx = 0;
        for (const row of rowSpecs) {
          const parcelWidths =
            spec.preset === "suburb" || (radialNorm > 0.72 && rng() < 0.65)
              ? [3, 3, 2]
              : [4, 4];
          let curC = 0;
          for (const rawW of parcelWidths) {
            const wCells = Math.min(rawW, intU - curC);
            if (wCells < 2) break;
            const dCells = halfVCells;
            const pLu = intMinU + (curC + wCells * 0.5) * RCI_CELL_METRES;
            const pLv = intMinV + (row.rStart + dCells * 0.5) * RCI_CELL_METRES;
            const [px, pz] = localToWorldXZ(spec.cx, spec.cz, basis, pLu, pLv);
            const choice = chooseParcelGrammar(
              spec.preset,
              radialNorm,
              bu,
              bv,
              pIdx,
              wCells,
              dCells,
              rng,
            );
            const builtBldg = compileSplitGrammarBuilding({
              kind: choice.kind,
              seedInt: childSeed(spec.seedInt, `p-${bu}-${bv}-${pIdx}`),
              x: px,
              y: lotY,
              z: pz,
              rotY: basis.yawRad + row.rotOffset,
              widthCells: wCells,
              depthCells: dCells,
              storeys: choice.storeys,
              zoneId: spec.id,
              buildingId: `${spec.id}_b_${bu}_${bv}_${pIdx}`,
            });
            instances.push(...builtBldg.instances);
            colliders.push(...builtBldg.colliders);
            lotOverlays.push(builtBldg.lotOverlay);
            buildingCount++;
            if (builtBldg.totalHeightM > maxSkylineHeightM) {
              maxSkylineHeightM = builtBldg.totalHeightM;
            }
            curC += wCells;
            pIdx++;
          }
        }
      }
    }
  }

  const padShiftV = spurExtraV * 0.5;
  const [padCx, padCz] = localToWorldXZ(spec.cx, spec.cz, basis, 0, padShiftV);
  const pad: CityPadSpec = {
    cx: padCx,
    cz: padCz,
    ux: basis.ux,
    uz: basis.uz,
    vx: basis.vx,
    vz: basis.vz,
    halfU: halfW + 3.5,
    halfV: halfD + padShiftV + 3.5,
    y: spec.groundY,
    blendM: 28.0,
  };

  let streetTileCount = 0;
  let sidewalkTileCount = 0;
  for (let i = 0; i < instances.length; i++) {
    const st = instances[i]!.subStyle;
    if (st === "street") streetTileCount++;
    else if (st === "sidewalk") sidewalkTileCount++;
  }

  return {
    id: spec.id,
    preset: spec.preset,
    cx: spec.cx,
    cz: spec.cz,
    yawStep: basis.yawStep,
    groundY: spec.groundY,
    widthM,
    depthM: depthM + spurExtraV,
    pad,
    network: {
      instances,
      colliders,
      lotOverlays,
    },
    buildingCount,
    streetTileCount,
    sidewalkTileCount,
    maxSkylineHeightM,
  };
}
