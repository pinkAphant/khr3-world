import { childSeed, mulberry32 } from "@khr3/roads";
import type { CityPresetId, RciArchetype } from "../types/protocol";
import {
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
  "veh_crown_vic_98.glb",
  "veh_coupe_group_b.glb",
  "veh_pickup_4x4.glb",
  "roadtrip_retro_camper_van.glb",
  "roadtrip_lowrider_impala.glb",
  "roadtrip_hatchback_pizza_car.glb",
] as const;

const DRIVEWAY_VEHICLES = [
  "veh_pickup_4x4.glb",
  "veh_coupe_group_b.glb",
  "roadtrip_retro_camper_van.glb",
  "roadtrip_rally_cross_bug_sedan.glb",
  "veh_crown_vic_98.glb",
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
  });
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
): number {
  const halfX = (cellsX * RCI_CELL_METRES) * 0.5;
  const halfZ = (cellsZ * RCI_CELL_METRES) * 0.5;
  let extraHeight = 1.1;

  for (let ix = 0; ix < cellsX; ix++) {
    const cx = -halfX + (ix + 0.5) * RCI_CELL_METRES;
    // Front (+Z) and Back (-Z) parapets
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
    );
  }

  for (let iz = 0; iz < cellsZ; iz++) {
    const cz = -halfZ + (iz + 0.5) * RCI_CELL_METRES;
    // Left (-X) and Right (+X) parapets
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
    );
  }

  // Roof deck tiles + mechanical equipment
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
        );
      }
    }
  }

  return extraHeight;
}

/**
 * Pure CGA Split-Grammar Building Compiler (`Ground Floor -> Middle Storeys -> Roof + Starter Interior Shell`).
 * Every emitted `.glb` stays at exact `[1, 1, 1]` SI metre scale on the `@khr3/c12` 3.0m module,
 * ready for `threejs-khr-house` room furnishing inside ground & middle storeys.
 */
export function compileSplitGrammarBuilding(
  spec: SplitGrammarBuildingSpec,
): CompiledBuildingOutput {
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

    for (let s = 0; s < storeys; s++) {
      const ly = s * 3.0;
      // Floor slab
      placeLocal(instances, bx, by, bz, rotY, floorAsset, 0, ly, 0, 0, zoneId, "commercial", subStyle);

      // Starter `threejs-khr-house` compatible interior shell (ground lobby + alternating office floors)
      if (s === 0) {
        placeLocal(
          instances,
          bx,
          by,
          bz,
          rotY,
          "c12_tower_interior_lobby_6x6.glb",
          0,
          0.2,
          0,
          0,
          zoneId,
          "commercial",
          subStyle,
        );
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
        );
      }

      // Corner structural columns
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
          );
        }
      }

      // 4-sided Curtain Wall & Ground Retail Podium Grammar
      for (let i = 0; i < nCells; i++) {
        const offset = -half + (i + 0.5) * RCI_CELL_METRES;
        // Front (+Z)
        const isEntryDoor = s === 0 && i === Math.floor(nCells * 0.5);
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
          );
        }

        // Back (-Z)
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
        );

        // Left (-X) & Right (+X)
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
        );
      }

      // Rear steel fire escape on upper storeys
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
        );
      }
    }

    let roofY = storeys * 3.0;
    let totalHeightM = roofY;

    // Setback penthouse tier on tall 9x9m skyscrapers
    if (nCells === 3 && storeys >= 5) {
      placeLocal(instances, bx, by, bz, rotY, floorAsset, 0, roofY, 0, 0, zoneId, "commercial", subStyle);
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
      );
      const topBase = roofY + 0.8;
      for (const off of [-1.5, 1.5]) {
        placeLocal(instances, bx, by, bz, rotY, "c12_tower_curtain_3x3.glb", off, topBase, 2.9, 0, zoneId, "commercial", subStyle);
        placeLocal(instances, bx, by, bz, rotY, "c12_tower_curtain_3x3.glb", off, topBase, -2.9, Math.PI, zoneId, "commercial", subStyle);
        placeLocal(instances, bx, by, bz, rotY, "c12_tower_curtain_3x3.glb", -2.9, topBase, off, -Math.PI * 0.5, zoneId, "commercial", subStyle);
        placeLocal(instances, bx, by, bz, rotY, "c12_tower_curtain_3x3.glb", 2.9, topBase, off, Math.PI * 0.5, zoneId, "commercial", subStyle);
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
      );
      totalHeightM = roofY + crownH;
    }

    pushLocalCollider(
      colliders,
      bx,
      by,
      bz,
      rotY,
      0,
      (storeys * 3.0) * 0.5,
      0,
      half - 0.1,
      (storeys * 3.0) * 0.5,
      half - 0.1,
      zoneId,
    );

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
    const tiers = Math.max(2, Math.min(4, spec.storeys ? Math.ceil(spec.storeys / 2) : (2 + Math.floor(rng() * 2))));

    for (let t = 0; t < tiers; t++) {
      const ly = t * tierPitch;
      placeLocal(instances, bx, by, bz, rotY, coreAsset, 0, ly, 0, 0, zoneId, archetype, subStyle);
      if (t >= 1) {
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
        );
      }
    }

    // Ground streetfront retail / lobby facades along +Z (`z = +6.0`)
    for (const fx of [-3.0, 0.0, 3.0]) {
      const facade =
        fx === 0
          ? "c12_tower_curtain_door_3x3.glb"
          : COMMERCIAL_FACADES[Math.floor(rng() * COMMERCIAL_FACADES.length)]!;
      placeLocal(instances, bx, by, bz, rotY, facade, fx, 0, 6.02, 0, zoneId, archetype, subStyle);
      placeLocal(
        instances,
        bx,
        by,
        bz,
        rotY,
        fx === 0 ? "c12_awning_storefront_slope_3000.glb" : "c12_awning_fabric_retract_3000.glb",
        fx,
        2.55,
        6.52,
        0,
        zoneId,
        archetype,
        subStyle,
      );
    }

    const roofY = tiers * tierPitch;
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
    );

    pushLocalCollider(
      colliders,
      bx,
      by,
      bz,
      rotY,
      0,
      roofY * 0.5,
      0,
      5.9,
      roofY * 0.5,
      5.9,
      zoneId,
    );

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
      },
      totalHeightM: roofY + crownH,
      storeys: tiers * 2,
    };
  }

  if (spec.kind === "grand_hotel") {
    const twinWing = spec.widthCells >= 4;
    const storeys = Math.max(2, Math.min(5, spec.storeys ?? (3 + Math.floor(rng() * 2))));
    const wingOffsets = twinWing ? [-3.0, 3.0] : [0.0];

    for (let wIdx = 0; wIdx < wingOffsets.length; wIdx++) {
      const wxOff = wingOffsets[wIdx]!;
      // Ground floor lobby & starter interior reception/lounge
      placeLocal(instances, bx, by, bz, rotY, "c12_hotel_floor_6x9.glb", wxOff, 0, -0.2, 0, zoneId, "commercial", "hotel");
      placeLocal(instances, bx, by, bz, rotY, "c12_hotel_entrance_auto_6x3.glb", wxOff, 0, 4.25, 0, zoneId, "commercial", "hotel");
      placeLocal(
        instances,
        bx,
        by,
        bz,
        rotY,
        wIdx === 0 ? "c12_hotel_reception_6x3.glb" : "c12_hotel_lounge_6x6.glb",
        wxOff,
        0.2,
        -0.5,
        0,
        zoneId,
        "commercial",
        "hotel",
      );
      placeLocal(instances, bx, by, bz, rotY, "c12_hotel_room_standard_6x9.glb", wxOff, 0, -0.2, 0, zoneId, "commercial", "hotel");

      // Stacked guest-room middle storeys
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
        );
      }
    }

    const roofY = storeys * 3.0;
    const fasciaAsset =
      rng() < 0.5 ? "c12_hotel_fascia_identity_a_9m.glb" : "c12_hotel_fascia_identity_b_9m.glb";
    placeLocal(instances, bx, by, bz, rotY, fasciaAsset, 0, roofY, 4.28, 0, zoneId, "commercial", "hotel");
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
    );

    pushLocalCollider(
      colliders,
      bx,
      by,
      bz,
      rotY,
      0,
      roofY * 0.5,
      -0.2,
      twinWing ? 5.9 : 2.95,
      roofY * 0.5,
      4.45,
      zoneId,
    );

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
      },
      totalHeightM: roofY + crownH,
      storeys,
    };
  }

  if (spec.kind === "modular_rambler") {
    // CGA Split-Grammar Custom Home: Ground Floor + Starter Rooms + Porch + Optional Garage -> Optional 2nd Storey -> Pitched Roof + Dormer
    const hasGarage = spec.widthCells >= 3 && spec.depthCells >= 3;
    const storeys =
      spec.storeys ?? (spec.widthCells >= 2 && spec.depthCells >= 3 && rng() < 0.48 ? 2 : 1);
    const houseCenterX = hasGarage ? -1.5 : 0.0;
    const houseCenterZ = spec.depthCells >= 4 ? -0.6 : -0.3;
    const wallAsset = RAMBLER_SOLID_WALLS[Math.floor(rng() * RAMBLER_SOLID_WALLS.length)]!;
    const frontWindow = RAMBLER_BAY_WINDOWS[Math.floor(rng() * RAMBLER_BAY_WINDOWS.length)]!;
    const subStyle = storeys >= 2 ? "two_storey_home" : "rambler_home";

    // Ground & Optional Second Storey over 2x2 cell (6x6m) main home core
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
          );
        }
      }

      // Starter `threejs-khr-house` interior room partitions!
      if (s === 0) {
        placeLocal(
          instances,
          bx,
          by,
          bz,
          rotY,
          "c12_rambler_split_vestibule_3x3.glb",
          houseCenterX - 1.5,
          0.22,
          houseCenterZ + 1.5,
          0,
          zoneId,
          "residential",
          subStyle,
        );
        placeLocal(
          instances,
          bx,
          by,
          bz,
          rotY,
          "c12_rambler_part_kitchen_pass_3x3.glb",
          houseCenterX + 1.5,
          0.22,
          houseCenterZ - 1.5,
          0,
          zoneId,
          "residential",
          subStyle,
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
        );
      }

      // Front (+Z) exterior walls (`z = houseCenterZ + 3.0`)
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
      );

      // Back (-Z) exterior walls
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
      );

      // Left (-X) & Right (+X) exterior walls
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
        );
        // On ground floor right side, skip wall if attached garage shares the interior doorway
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
          );
        }
      }
    }

    // Covered Front Entry Porch (`z = houseCenterZ + 4.4`) when lot has 3+ depth cells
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
      );
    }

    // Pitched Hip / Gable Roof Grammar + Street-Facing Shed Dormer (`roofY = storeys * 3.0`)
    const roofY = storeys * 3.0;
    const useHip = rng() < 0.55;
    const roofTile = useHip
      ? "c12_rambler_roof_hip_outer_3x3.glb"
      : "c12_rambler_roof_gable_end_3x3.glb";
    placeLocal(instances, bx, by, bz, rotY, roofTile, houseCenterX - 1.5, roofY, houseCenterZ + 1.5, 0, zoneId, "residential", subStyle);
    placeLocal(instances, bx, by, bz, rotY, roofTile, houseCenterX + 1.5, roofY, houseCenterZ + 1.5, Math.PI * 0.5, zoneId, "residential", subStyle);
    placeLocal(instances, bx, by, bz, rotY, roofTile, houseCenterX + 1.5, roofY, houseCenterZ - 1.5, Math.PI, zoneId, "residential", subStyle);
    placeLocal(instances, bx, by, bz, rotY, roofTile, houseCenterX - 1.5, roofY, houseCenterZ - 1.5, -Math.PI * 0.5, zoneId, "residential", subStyle);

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
      );
    }

    // Attached 1-Car Garage Wing + Driveway Vehicle when `widthCells >= 3`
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
        );
      }
    }

    // Fenced Garden Perimeter + Umbrella Pine Tree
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
      );
    }

    const totalH = roofY + 1.75;
    pushLocalCollider(
      colliders,
      bx,
      by,
      bz,
      rotY,
      hasGarage ? 0 : houseCenterX,
      totalH * 0.5,
      houseCenterZ,
      hasGarage ? 4.35 : 2.95,
      totalH * 0.5,
      2.95,
      zoneId,
    );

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
      },
      totalHeightM: totalH,
      storeys,
    };
  }

  if (spec.kind === "gas_diner_oasis") {
    const subStyle = "highway_oasis";
    const wide = spec.widthCells >= 5;
    const dinerX = wide ? -3.0 : 0.0;

    // Roadside Diner + Giant Rooftop Donut Sign + Picnic Rest Shelter
    placeLocal(
      instances,
      bx,
      by,
      bz,
      rotY,
      "c12_rci_diner_9x12.glb",
      dinerX,
      0,
      -0.3,
      0,
      zoneId,
      "commercial",
      subStyle,
    );
    placeLocal(
      instances,
      bx,
      by,
      bz,
      rotY,
      "roadside_diner_giant_donut_sign.glb",
      dinerX,
      4.33,
      2.6,
      0,
      zoneId,
      "commercial",
      subStyle,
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
      5.95,
      0,
      zoneId,
      "commercial",
      subStyle,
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
    );
    pushLocalCollider(colliders, bx, by, bz, rotY, dinerX, 2.2, -0.2, 4.4, 2.2, 5.9, zoneId);

    // Fuel Canopy Forecourt + Twin Gas Pumps + Refueling Roadtrip Cruiser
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
      );
      placeLocal(
        instances,
        bx,
        by,
        bz,
        rotY,
        "roadtrip_lowrider_impala.glb",
        canopyX,
        0,
        canopyZ + 2.1,
        Math.PI * 0.5,
        zoneId,
        "commercial",
        subStyle,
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
      );
      pushLocalCollider(colliders, bx, by, bz, rotY, canopyX, 2.1, canopyZ, 2.9, 2.1, 1.45, zoneId);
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
      },
      totalHeightM: 6.0,
      storeys: 1,
    };
  }

  if (spec.kind === "industrial_yard") {
    const isPower = rng() < 0.45;
    const subStyle = isPower ? "power_plant" : "factory";
    if (isPower) {
      placeLocal(instances, bx, by, bz, rotY, "c12_rci_utility_pad_6x6.glb", -2.8, 0, -0.8, 0, zoneId, "industrial", subStyle);
      placeLocal(instances, bx, by, bz, rotY, "ind_diesel_generator.glb", 2.8, 0, -1.6, 0, zoneId, "industrial", subStyle);
      placeLocal(instances, bx, by, bz, rotY, "ind_industrial_boiler.glb", 2.8, 0, 1.8, 0, zoneId, "industrial", subStyle);
      placeLocal(instances, bx, by, bz, rotY, "airlock_exhaust_scrubber_stack.glb", 4.6, 0, 1.8, 0, zoneId, "industrial", subStyle);
      placeLocal(instances, bx, by, bz, rotY, "wind_solar_darrieus_eggbeater.glb", -4.2, 0, 3.2, 0, zoneId, "industrial", subStyle);
      pushLocalCollider(colliders, bx, by, bz, rotY, 0, 2.2, 0, 4.5, 2.2, 3.8, zoneId);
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
      );
      placeLocal(instances, bx, by, bz, rotY, "c12_rci_silo_service_corner_6x6.glb", 4.2, 0, -2.0, 0, zoneId, "industrial", subStyle);
      placeLocal(instances, bx, by, bz, rotY, "prop_water_tower_3x3.glb", 4.4, 0, 2.8, 0, zoneId, "industrial", subStyle);
      pushLocalCollider(colliders, bx, by, bz, rotY, 0, 3.5, 0, 4.8, 3.5, 4.8, zoneId);
    }

    const halfW = lotWM * 0.5;
    const halfD = lotDM * 0.5;
    for (let i = 0; i < spec.widthCells; i++) {
      const fx = -halfW + (i + 0.5) * RCI_CELL_METRES;
      placeLocal(instances, bx, by, bz, rotY, "fence_chainlink_straight_3m.glb", fx, 0, -halfD + 0.1, 0, zoneId, "industrial", subStyle);
      if (Math.abs(fx) > 2.2) {
        placeLocal(instances, bx, by, bz, rotY, "fence_chainlink_straight_3m.glb", fx, 0, halfD - 0.1, 0, zoneId, "industrial", subStyle);
      }
    }
    placeLocal(instances, bx, by, bz, rotY, "fence_chainlink_double_gate_6m.glb", 0, 0, halfD - 0.1, 0, zoneId, "industrial", subStyle);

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
      },
      totalHeightM: 7.5,
      storeys: 2,
    };
  }

  // Default: `"retail_row"` — Multi-Storey Mixed-Use Main Street Storefront (Ground Bodega/Deli/Books/Tech + Upper Loft + Parapet Roof)
  const facade = COMMERCIAL_FACADES[Math.floor(rng() * COMMERCIAL_FACADES.length)]!;
  const subStyle =
    facade.includes("bodega")
      ? "bodega"
      : facade.includes("books")
        ? "bookshop"
        : facade.includes("deco")
          ? "jewelry"
          : "computer";
  const storeys = spec.storeys ?? (rng() < 0.72 ? 2 : 1);

  placeLocal(instances, bx, by, bz, rotY, "c12_rci_shop_6x9.glb", 0, 0, -0.35, 0, zoneId, "commercial", subStyle);
  placeLocal(instances, bx, by, bz, rotY, facade, -1.5, 0, 4.22, 0, zoneId, "commercial", subStyle);
  placeLocal(instances, bx, by, bz, rotY, "facade_shopfront_3x3.glb", 1.5, 0, 4.22, 0, zoneId, "commercial", subStyle);
  placeLocal(instances, bx, by, bz, rotY, "c12_awning_fabric_retract_3000.glb", -1.5, 2.48, 4.72, 0, zoneId, "commercial", subStyle);
  placeLocal(instances, bx, by, bz, rotY, "c12_awning_storefront_slope_3000.glb", 1.5, 2.48, 4.65, 0, zoneId, "commercial", subStyle);
  placeLocal(instances, bx, by, bz, rotY, "bodega_neon_open_sign.glb", -1.5, 1.9, 4.48, 0, zoneId, "commercial", subStyle);

  if (subStyle === "bodega") {
    placeLocal(instances, bx, by, bz, rotY, "bodega_ice_chest_merchandiser.glb", -1.8, 0, 4.62, 0, zoneId, "commercial", subStyle);
    placeLocal(instances, bx, by, bz, rotY, "bodega_atm_machine.glb", 2.05, 0, 4.55, 0, zoneId, "commercial", subStyle);
  } else if (subStyle === "computer") {
    placeLocal(instances, bx, by, bz, rotY, "tech_pc_tower_glass.glb", 1.1, 0.92, 4.5, 0, zoneId, "commercial", subStyle);
    placeLocal(instances, bx, by, bz, rotY, "arcade_pinball_cabinet.glb", 2.1, 0, 4.55, 0, zoneId, "commercial", subStyle);
  }

  let totalHeightM = 3.9;
  if (storeys >= 2) {
    const upperY = 3.68;
    placeLocal(instances, bx, by, bz, rotY, "c12_tower_floor_6x6.glb", 0, upperY, 0.8, 0, zoneId, "commercial", subStyle);
    placeLocal(instances, bx, by, bz, rotY, "c12_tower_interior_open_office_6x6.glb", 0, upperY + 0.2, 0.8, 0, zoneId, "commercial", subStyle);
    for (const ox of [-1.5, 1.5]) {
      placeLocal(instances, bx, by, bz, rotY, "c12_win_wall_double_hung_twin_3x3.glb", ox, upperY, 3.7, 0, zoneId, "commercial", subStyle);
      placeLocal(instances, bx, by, bz, rotY, "c12_rambler_wall_masonry_base_3x3.glb", ox, upperY, -2.1, Math.PI, zoneId, "commercial", subStyle);
      placeLocal(instances, bx, by, bz, rotY, "c12_win_wall_casement_double_3x3.glb", -2.9, upperY, 0.8 + ox, -Math.PI * 0.5, zoneId, "commercial", subStyle);
      placeLocal(instances, bx, by, bz, rotY, "c12_win_wall_casement_double_3x3.glb", 2.9, upperY, 0.8 + ox, Math.PI * 0.5, zoneId, "commercial", subStyle);
    }
    const roofY = upperY + 3.0;
    for (const ox of [-1.5, 1.5]) {
      placeLocal(instances, bx, by, bz, rotY, "c12_roof_urban_parapet_3m.glb", ox, roofY, 3.7, 0, zoneId, "commercial", subStyle);
      placeLocal(instances, bx, by, bz, rotY, "c12_roof_urban_parapet_3m.glb", ox, roofY, -2.1, Math.PI, zoneId, "commercial", subStyle);
      placeLocal(instances, bx, by, bz, rotY, "c12_roof_urban_square_3x3.glb", ox, roofY, 2.3, 0, zoneId, "commercial", subStyle);
      placeLocal(instances, bx, by, bz, rotY, "c12_roof_urban_square_3x3.glb", ox, roofY, -0.7, 0, zoneId, "commercial", subStyle);
    }
    placeLocal(instances, bx, by, bz, rotY, "c12_roof_urban_hvac_3x3.glb", 1.5, roofY + 0.2, -0.7, 0, zoneId, "commercial", subStyle);
    totalHeightM = roofY + 1.5;
  }

  pushLocalCollider(
    colliders,
    bx,
    by,
    bz,
    rotY,
    0,
    totalHeightM * 0.5,
    -0.1,
    2.95,
    totalHeightM * 0.5,
    4.4,
    zoneId,
  );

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
      // 3x3 urban blocks: each block has 10x10 buildable 3m cells + 1-cell sidewalk ring = 12x12 cells (36m), separated by 2-cell (6m) streets!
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

  // `"metropolis"` — True radial CBD skyline -> commercial/mixed-use -> residential neighborhood!
  if (radialNorm < 0.32) {
    // Downtown Core: tall curtain-wall skyscrapers, high-rise office blocks, grand hotel!
    if (wCells >= 4 && dCells >= 4) {
      const roll = rng();
      if (roll < 0.48) return { kind: "curtain_tower", storeys: 5 + Math.floor(rng() * 4) };
      if (roll < 0.78) return { kind: "office_highrise", storeys: 6 + Math.floor(rng() * 3) };
      return { kind: "grand_hotel", storeys: 4 + Math.floor(rng() * 2) };
    }
    return { kind: "curtain_tower", storeys: 4 + Math.floor(rng() * 3) };
  }

  if (radialNorm < 0.72) {
    // Mid-city Mixed-Use & Civic Ring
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

  // Outer Urban Neighborhood: two-storey modular rambler houses & corner shops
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
 * Grades a dead-flat `CityPadSpec` terrace, click-clack snaps an inner `@khr3/c12` 6.0m street & 3.0m sidewalk grid,
 * and populates radially zoned urban blocks with multi-storey CGA Split-Grammar `.glb` buildings,
 * furnished starter interior shells, street trees, 12-gon streetlamps, and curb-parked vehicles.
 */
export function generateProceduralCity(
  spec: CityFunctionSpec,
): GeneratedCityResult {
  const basis = getC12CyclotomicBasis(spec.yawStep);
  const presetDims = getCityPresetGridDimensions(spec.preset);
  const blocksU = Math.max(1, spec.blocksU ?? presetDims.blocksU);
  const blocksV = Math.max(1, spec.blocksV ?? presetDims.blocksV);
  const intU = presetDims.blockInteriorCellsU; // even (e.g., 8 cells = 24m buildable interior)
  const intV = presetDims.blockInteriorCellsV; // even (e.g., 8 cells = 24m buildable interior)

  // Each block is wrapped by a 1-cell (3m) sidewalk on each side -> `(intU + 2) × (intV + 2)` cells,
  // and bordered on all sides + between blocks by 2-cell (6m) C12 streets!
  const blockTotalU = intU + 2; // 10 cells = 30m
  const blockTotalV = intV + 2; // 10 cells = 30m (or 8 cells = 24m for oasis)
  const strideU = blockTotalU + 2; // 12 cells = 36m
  const strideV = blockTotalV + 2; // 12 cells = 36m

  const totalCellsU = blocksU * strideU + 2; // includes outer perimeter 6m street ring!
  const totalCellsV = blocksV * strideV + 2;
  const widthM = totalCellsU * RCI_CELL_METRES;
  const depthM = totalCellsV * RCI_CELL_METRES;
  const halfW = widthM * 0.5;
  const halfD = depthM * 0.5;

  const rng = mulberry32(childSeed(spec.seedInt, `city-fn-${spec.id}-${spec.preset}`));
  const instances: RciGlbPlacement[] = [];
  const colliders: RciColliderBox[] = [];
  const lotOverlays: RciLotOverlayDecal[] = [];

  // 1. Click-Clack Inner & Perimeter 6.0m C12 Street Lattice (`R_Intersection_6x6`, `R_Crosswalk_6x6`, `R_Manhole_6x6`, `R_Straight_6x6`)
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
        // Street runs horizontally along local +U -> rotate 90° so R_Straight local Z aligns with +U
        rotY = basis.yawRad + Math.PI * 0.5;
        if (uStreetSet.has(ti - 1) || uStreetSet.has(ti + 1)) {
          asset = "R_Crosswalk_6x6.glb";
        } else if ((ti & 3) === 2) {
          asset = "R_Manhole_6x6.glb";
        }
      } else {
        // Street runs along local +V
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

      // Curb-parked roadtrip vehicles on straight mid-block street segments
      if (!(onU && onV) && asset === "R_Straight_6x6.glb" && rng() < 0.24) {
        const car = STREET_VEHICLES[Math.floor(rng() * STREET_VEHICLES.length)]!;
        const side = rng() < 0.5 ? -1.85 : 1.85;
        const carLu = onV ? lu : lu + side;
        const carLv = onV ? lv + side : lv;
        const [cxW, czW] = localToWorldXZ(spec.cx, spec.cz, basis, carLu, carLv);
        instances.push({
          asset: car,
          x: cxW,
          y: streetY + 0.08,
          z: czW,
          rotY: rotY + (side > 0 ? 0 : Math.PI),
          zoneId: spec.id,
          archetype: "commercial",
          subStyle: "traffic",
        });
      }
    }
  }

  // Optional `+V` Entry Spur Avenue connecting roadside cities cleanly toward the highway / ring road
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
  }

  // 2. Emit 3.0m Sidewalk Rings (`S_Corner_12gon_R3`, `S_Straight_3x6`, `S_Driveway_3x6`, `L_LightPole_12gon`) + Subdivide Blocks into Split-Grammar Buildings!
  let buildingCount = 0;
  let maxSkylineHeightM = 0;

  const centerBu = (blocksU - 1) * 0.5;
  const centerBv = (blocksV - 1) * 0.5;
  const maxRad = Math.max(0.001, Math.hypot(centerBu + 0.5, centerBv + 0.5));

  for (let bv = 0; bv < blocksV; bv++) {
    for (let bu = 0; bu < blocksU; bu++) {
      const blockCellU0 = 2 + bu * strideU; // inclusive start of 10-cell block (including 1-cell sidewalk ring)
      const blockCellV0 = 2 + bv * strideV;
      const bMinU = -halfW + blockCellU0 * RCI_CELL_METRES;
      const bMaxU = bMinU + blockTotalU * RCI_CELL_METRES;
      const bMinV = -halfD + blockCellV0 * RCI_CELL_METRES;
      const bMaxV = bMinV + blockTotalV * RCI_CELL_METRES;

      // 4 Rounded 12-gon Cyclotomic Sidewalk Corners (`S_Corner_12gon_R3.glb`)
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

        // 12-gon Streetlamps on alternating block corners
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
        }
      }

      // Straight 3x6m Sidewalks & Driveways along Top (+V) & Bottom (-V) block edges (`intU / 2` slabs)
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

      // Straight 3x6m Sidewalks along Left (-U) & Right (+U) block edges (`intV / 2` slabs)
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

      // 3. Subdivide Block Interior (`intU × intV` 3m cells, e.g. `8 × 8` = `24m × 24m` or `8 × 6` = `24m × 18m`) into Street-Facing Parcels!
      const intMinU = bMinU + 3.0;
      const intMinV = bMinV + 3.0;
      const radialNorm = Math.hypot(bu - centerBu, bv - centerBv) / maxRad;

      if (spec.preset === "highway_oasis" || intV <= 6) {
        // Single deep row facing `+V` frontage street (`2` parcels of `4×6` cells = `12m × 18m` or `1` wide `6×6` + `2×6`)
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
        // Back-to-back 2-row urban block (`8 × 8` cells -> South row `r = 0..4` facing `-V`, North row `r = 4..8` facing `+V`)
        const halfVCells = intV >> 1; // 4 cells = 12m depth
        const rowSpecs: Array<{ rStart: number; rotOffset: number }> = [
          { rStart: 0, rotOffset: Math.PI }, // faces -V street
          { rStart: halfVCells, rotOffset: 0 }, // faces +V street
        ];

        let pIdx = 0;
        for (const row of rowSpecs) {
          // Subdivide `8` cells along U into either `[4, 4]` (two 12x12m flagship parcels) or `[3, 3, 2]` (rambler homes & corner shop)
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

  // Flat-graded terrace pad (shifted slightly forward if `withEntrySpurV` adds a +V spur street)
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
    blendM: 22.0,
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
