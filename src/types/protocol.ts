import type { PieceKind, PiecePoseJSON, SettlementTier } from "@khr3/c12";

export type { PiecePoseJSON };
export type MapTopology = "island" | "highway" | "racetrack" | "c12" | "planet";
export type ZoneCode = "C12" | "KHR3-C12" | "KHR3" | "SHAFT" | "BUNKER";
export type ValheimBrushMode = "raise" | "lower" | "flatten" | "smooth";
export type RciArchetype = "residential" | "commercial" | "industrial";
export type CityPresetId =
  | "metropolis"
  | "coastal_town"
  | "suburb"
  | "highway_oasis"
  | "industrial_hub";
export type RciStyleFilter =
  | "auto"
  | "house"
  | "apartment"
  | "bodega"
  | "deli"
  | "hotel"
  | "jewelry"
  | "computer"
  | "factory"
  | "power_plant";

export type MapOp =
  | { id: string; t: "sculpt"; x: number; z: number; r: number; d: number }
  | {
      id: string;
      t: "valheim_stroke";
      mode: ValheimBrushMode;
      points: Array<[number, number]>;
      r: number;
      strength: number;
      targetY?: number;
    }
  | { id: string; t: "road"; i: number; x: number; z: number }
  | {
      id: string;
      t: "spline_spur";
      points: Array<[number, number, number]>;
      halfWidth: number;
    }
  | {
      id: string;
      t: "zone";
      code: ZoneCode;
      x: number;
      z: number;
      rot: number;
      r: number;
      yawStep?: number;
      w?: number;
      dCells?: number;
      storeys?: number;
    }
  | {
      id: string;
      t: "rci_zone";
      archetype: RciArchetype;
      style: RciStyleFilter;
      cx: number;
      cz: number;
      yawStep: number;
      widthCells: number;
      depthCells: number;
    }
  | {
      id: string;
      t: "city_fn";
      preset: CityPresetId;
      cx: number;
      cz: number;
      yawStep: number;
    }
  | {
      id: string;
      t: "c12_tier";
      tier: SettlementTier;
      x: number;
      z: number;
      yawStep: number;
    }
  | {
      id: string;
      t: "c12_piece";
      pieceId: string;
      kind: PieceKind;
      pose: PiecePoseJSON;
    }
  | {
      id: string;
      t: "crater";
      x: number;
      z: number;
      r: number;
      depth: number;
    }
  | { id: string; t: "undo"; targetOpId: string }
  | { id: string; t: "reset"; seed: string; mode: MapTopology };

export type NetMessage =
  | {
      type: "snapshot";
      selfId: string;
      seed: string;
      mode: MapTopology;
      ops: MapOp[];
      peers: Array<{ id: string; p: [number, number, number]; ry: number }>;
    }
  | { type: "op"; op: MapOp }
  | { type: "pose"; id: string; p: [number, number, number]; ry: number }
  | { type: "peer-join"; id: string; p: [number, number, number]; ry: number }
  | { type: "peer-leave"; id: string };
