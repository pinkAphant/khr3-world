import { trait, type Entity } from "koota";
import { kolmoWorld } from "@pinkaphant/kolmo/ecs";
import type { KhrAssetBundle } from "@khr3/core";
import { create } from "zustand";
import type { GarageSetupPresetId } from "../core/ecctrlPresets";
import { randomSeed, sanitizeSeed, type IslandFocusId } from "../core/kolmogorov";
import type { KolmoSiloClassification, KolmoSiloKind } from "../core/kolmoSilos";
import type { MapOp, MapTopology, ZoneCode } from "../types/protocol";

/* ── Unified Koota ECS World (Kolmo Vehicles/Actors/Assemblies + Net Peers) ─ */
export const PeerTag = trait();
export const PeerMeta = trait({ id: "", color: "#ff8a3d" });
export const PeerPose = trait({
  x: 0,
  y: 4,
  z: 0,
  tx: 0,
  ty: 4,
  tz: 0,
  ry: 0,
  try: 0,
});

export const ecsWorld = kolmoWorld;

const PEER_COLORS = [
  "#f59e0b",
  "#10b981",
  "#38bdf8",
  "#fb7185",
  "#a78bfa",
  "#facc15",
  "#34d399",
  "#f8fafc",
];

export function upsertPeer(id: string, p?: [number, number, number], ry?: number) {
  let found = false;
  ecsWorld.query(PeerTag, PeerMeta, PeerPose).updateEach(([meta, pose]) => {
    if (meta.id === id) {
      found = true;
      if (p) {
        pose.tx = p[0];
        pose.ty = p[1];
        pose.tz = p[2];
      }
      if (ry !== undefined) pose.try = ry;
    }
  });
  if (!found) {
    let hash = 0;
    for (let i = 0; i < id.length; i++) hash = (hash * 31 + id.charCodeAt(i)) | 0;
    const color = PEER_COLORS[Math.abs(hash) % PEER_COLORS.length];
    ecsWorld.spawn(
      PeerTag,
      PeerMeta({ id, color }),
      PeerPose({
        x: p?.[0] ?? 0,
        y: p?.[1] ?? 5,
        z: p?.[2] ?? 0,
        tx: p?.[0] ?? 0,
        ty: p?.[1] ?? 5,
        tz: p?.[2] ?? 0,
        ry: ry ?? 0,
        try: ry ?? 0,
      }),
    );
  }
}

export function removePeer(id: string) {
  const toDestroy: Entity[] = [];
  ecsWorld.query(PeerTag, PeerMeta).forEach((entity) => {
    if (entity.get(PeerMeta)?.id === id) toDestroy.push(entity);
  });
  for (const entity of toDestroy) entity.destroy();
}

export function clearAllPeers() {
  const toDestroy: Entity[] = [];
  ecsWorld.query(PeerTag).forEach((entity) => {
    toDestroy.push(entity);
  });
  for (const entity of toDestroy) entity.destroy();
}

export function makeOpId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

/* ── Imperative Zero-Re-Render Vehicle, Combat & Replay Telemetry Sinks ─── */
export const vehicleTelemetrySink: {
  speedEl: HTMLSpanElement | null;
  gearEl: HTMLSpanElement | null;
  rpmEl: HTMLSpanElement | null;
  slipEl: HTMLSpanElement | null;
  surfaceEl: HTMLSpanElement | null;
  promptEl: HTMLSpanElement | null;
  replayTimeEl: HTMLSpanElement | null;
  toggleDoors: (() => void) | null;
  toggleHood: (() => void) | null;
  triggerHandheldAction: (() => void) | null;
  boardOrExitNearest: (() => void) | null;
  toggleReplayRecord: (() => void) | null;
  toggleReplayPlay: (() => void) | null;
  exportReplayGlb: (() => void) | null;
} = {
  speedEl: null,
  gearEl: null,
  rpmEl: null,
  slipEl: null,
  surfaceEl: null,
  promptEl: null,
  replayTimeEl: null,
  toggleDoors: null,
  toggleHood: null,
  triggerHandheldAction: null,
  boardOrExitNearest: null,
  toggleReplayRecord: null,
  toggleReplayPlay: null,
  exportReplayGlb: null,
};

/* ── Zustand Store (Editor + Persistent Kolmo Multi-Silo Sandbox State) ─── */
export type EditorTool = "view" | "raise" | "lower" | "road" | "zone" | "play";
export type DriveMode = "foot" | "car" | "boat" | "flight";
export type ReplayRunState = "idle" | "recording" | "playing";

export interface CustomSiloEntry {
  readonly id: string;
  readonly label: string;
  readonly bundle: KhrAssetBundle;
  readonly classification: KolmoSiloClassification;
  readonly spawnOffset: [number, number, number];
}

function readInitialToolFromUrl(): EditorTool {
  if (typeof window === "undefined") return "view";
  const params = new URLSearchParams(window.location.search);
  if (params.get("autostart") === "1" || params.get("play") === "1") {
    return "play";
  }
  return "view";
}

function readInitialSiloFromUrl(): {
  activeSilo: KolmoSiloKind;
  pilotedCraftId: string;
  driveMode: DriveMode;
  equippedHandheldId: string;
} {
  if (typeof window !== "undefined") {
    const params = new URLSearchParams(window.location.search);
    const qSilo = params.get("silo")?.toLowerCase();
    if (qSilo === "hangar" || qSilo === "flight") {
      return {
        activeSilo: "hangar",
        pilotedCraftId: "hangar_vtol",
        driveMode: "flight",
        equippedHandheldId: "armory_carbine",
      };
    }
    if (qSilo === "marina" || qSilo === "boat") {
      return {
        activeSilo: "marina",
        pilotedCraftId: "marina_boat",
        driveMode: "boat",
        equippedHandheldId: "armory_carbine",
      };
    }
    if (qSilo === "armory") {
      return {
        activeSilo: "armory",
        pilotedCraftId: "foot",
        driveMode: "foot",
        equippedHandheldId: "armory_carbine",
      };
    }
    if (qSilo === "melee") {
      return {
        activeSilo: "melee",
        pilotedCraftId: "foot",
        driveMode: "foot",
        equippedHandheldId: "melee_blade",
      };
    }
  }
  return {
    activeSilo: "garage",
    pilotedCraftId: "garage_car",
    driveMode: "car",
    equippedHandheldId: "armory_carbine",
  };
}

const INITIAL_TOOL = readInitialToolFromUrl();
const INITIAL_SILO = readInitialSiloFromUrl();

interface EditorState {
  seed: string;
  mode: MapTopology;
  tool: EditorTool;
  driveMode: DriveMode;
  activeSilo: KolmoSiloKind;
  /** `"foot"` when walking on `<Ecctrl>`, or craft entity ID (`"garage_car"`, `"hangar_vtol"`, `"marina_boat"`, or custom `.glb` id) */
  pilotedCraftId: string;
  /** `"armory_carbine"` | `"melee_blade"` | custom handheld `.glb` id */
  equippedHandheldId: string;
  garageSetupId: GarageSetupPresetId;
  /** `"gt380"` for `@khr3/core` KHR-GT380 coupe, or a `@pinkaphant/kolmo/cars` recipe slug */
  garageChassisId: string;
  customSilos: CustomSiloEntry[];
  lastImportNote: string;
  siloWarpNonce: number;
  replayState: ReplayRunState;
  replayHasFrames: boolean;

  islandFocus: IslandFocusId;
  focusNonce: number;
  brushRadius: number;
  brushStrength: number;
  zonePreset: ZoneCode;
  c12Yaw: number; // 0..11 (30 deg SO(3) steps)
  ops: MapOp[];
  seenOpIds: Record<string, true>;
  activeChunkZ: number;
  peerCount: number;
  wsConnected: boolean;
  hudCollapsed: boolean;
  colliderVersion: number;
  exportGlbNonce: number;
  netSendOp: ((op: MapOp) => void) | null;

  setNetSendOp: (fn: ((op: MapOp) => void) | null) => void;
  setPeerCount: (n: number) => void;
  setWsConnected: (connected: boolean) => void;
  toggleHudCollapsed: () => void;
  setTool: (tool: EditorTool) => void;
  setDriveMode: (dm: DriveMode) => void;
  cycleDriveMode: () => void;
  activateSiloStation: (silo: KolmoSiloKind) => void;
  setPilotedCraft: (craftId: string, driveMode: DriveMode, silo?: KolmoSiloKind) => void;
  setEquippedHandheld: (handheldId: string, silo?: "armory" | "melee") => void;
  setGarageSetupId: (setupId: GarageSetupPresetId) => void;
  setGarageChassisId: (chassisId: string) => void;
  registerCustomSiloBundle: (
    bundle: KhrAssetBundle,
    classification: KolmoSiloClassification,
    spawnOffset: [number, number, number],
  ) => CustomSiloEntry;
  setLastImportNote: (note: string) => void;
  setReplayStatus: (state: ReplayRunState, hasFrames: boolean) => void;
  setIslandFocus: (focus: IslandFocusId) => void;
  setZonePreset: (z: ZoneCode) => void;
  stepC12Yaw: (delta: number) => void;
  stepBrushRadius: (delta: number) => void;
  setSeed: (raw: string, broadcast?: boolean) => void;
  rerollSeed: () => void;
  setMode: (mode: MapTopology, broadcast?: boolean) => void;
  setActiveChunkZ: (cz: number) => void;
  pushOp: (op: MapOp, fromNetwork?: boolean) => void;
  undoLastOp: () => void;
  applySnapshot: (seed: string, mode: MapTopology, ops: MapOp[]) => void;
  bumpCollider: () => void;
  triggerGlbExport: () => void;
}

function topologySupportsMarina(mode: MapTopology): boolean {
  return mode === "island" || mode === "planet" || mode === "c12" || mode === "racetrack";
}

export const useEditorStore = create<EditorState>((set, get) => ({
  seed: "K7M9P2QR",
  mode: "island",
  tool: INITIAL_TOOL,
  driveMode: INITIAL_SILO.driveMode,
  activeSilo: INITIAL_SILO.activeSilo,
  pilotedCraftId: INITIAL_SILO.pilotedCraftId,
  equippedHandheldId: INITIAL_SILO.equippedHandheldId,
  garageSetupId: "gt380_screamer",
  garageChassisId: "gt380",
  customSilos: [],
  lastImportNote: "",
  siloWarpNonce: INITIAL_SILO.pilotedCraftId === "foot" ? 1 : 0,
  replayState: "idle",
  replayHasFrames: false,

  islandFocus: "overview",
  focusNonce: 0,
  brushRadius: 48,
  brushStrength: 8.5,
  zonePreset: "C12",
  c12Yaw: 0,
  ops: [],
  seenOpIds: {},
  activeChunkZ: 0,
  peerCount: 1,
  wsConnected: false,
  hudCollapsed: false,
  colliderVersion: 0,
  exportGlbNonce: 0,
  netSendOp: null,

  setNetSendOp: (fn) => set({ netSendOp: fn }),
  setPeerCount: (peerCount) => set({ peerCount }),
  setWsConnected: (wsConnected) => set({ wsConnected }),
  toggleHudCollapsed: () => set((s) => ({ hudCollapsed: !s.hudCollapsed })),
  setTool: (tool) => set({ tool }),
  setDriveMode: (driveMode) =>
    set((s) => {
      if (driveMode === "foot") {
        return {
          driveMode: "foot",
          pilotedCraftId: "foot",
          activeSilo: s.equippedHandheldId.startsWith("melee") ? "melee" : "armory",
        };
      }
      if (driveMode === "flight") {
        return { driveMode: "flight", pilotedCraftId: "hangar_vtol", activeSilo: "hangar" };
      }
      if (driveMode === "boat") {
        return { driveMode: "boat", pilotedCraftId: "marina_boat", activeSilo: "marina" };
      }
      return { driveMode: "car", pilotedCraftId: "garage_car", activeSilo: "garage" };
    }),

  cycleDriveMode: () =>
    set((s) => {
      const hasWater = topologySupportsMarina(s.mode);
      if (s.driveMode === "car") {
        return {
          driveMode: "flight",
          pilotedCraftId: "hangar_vtol",
          activeSilo: "hangar",
          siloWarpNonce: s.siloWarpNonce + 1,
        };
      }
      if (s.driveMode === "flight") {
        if (hasWater) {
          return {
            driveMode: "boat",
            pilotedCraftId: "marina_boat",
            activeSilo: "marina",
            siloWarpNonce: s.siloWarpNonce + 1,
          };
        }
        return {
          driveMode: "foot",
          pilotedCraftId: "foot",
          activeSilo: "armory",
          equippedHandheldId: "armory_carbine",
          siloWarpNonce: s.siloWarpNonce + 1,
        };
      }
      if (s.driveMode === "boat") {
        return {
          driveMode: "foot",
          pilotedCraftId: "foot",
          activeSilo: "armory",
          equippedHandheldId: "armory_carbine",
          siloWarpNonce: s.siloWarpNonce + 1,
        };
      }
      return {
        driveMode: "car",
        pilotedCraftId: "garage_car",
        activeSilo: "garage",
        siloWarpNonce: s.siloWarpNonce + 1,
      };
    }),

  activateSiloStation: (silo) =>
    set((s) => {
      if (silo === "garage") {
        return {
          tool: "play",
          activeSilo: "garage",
          pilotedCraftId: "garage_car",
          driveMode: "car",
          siloWarpNonce: s.siloWarpNonce + 1,
        };
      }
      if (silo === "hangar") {
        return {
          tool: "play",
          activeSilo: "hangar",
          pilotedCraftId: "hangar_vtol",
          driveMode: "flight",
          siloWarpNonce: s.siloWarpNonce + 1,
        };
      }
      if (silo === "marina") {
        if (!topologySupportsMarina(s.mode)) {
          return {
            tool: "play",
            activeSilo: "garage",
            pilotedCraftId: "garage_car",
            driveMode: "car",
            siloWarpNonce: s.siloWarpNonce + 1,
          };
        }
        return {
          tool: "play",
          activeSilo: "marina",
          pilotedCraftId: "marina_boat",
          driveMode: "boat",
          siloWarpNonce: s.siloWarpNonce + 1,
        };
      }
      if (silo === "armory") {
        return {
          tool: "play",
          activeSilo: "armory",
          pilotedCraftId: "foot",
          driveMode: "foot",
          equippedHandheldId: "armory_carbine",
          siloWarpNonce: s.siloWarpNonce + 1,
        };
      }
      if (silo === "melee") {
        return {
          tool: "play",
          activeSilo: "melee",
          pilotedCraftId: "foot",
          driveMode: "foot",
          equippedHandheldId: "melee_blade",
          siloWarpNonce: s.siloWarpNonce + 1,
        };
      }
      // "c12" proving-ground inspection on foot
      return {
        tool: "play",
        activeSilo: "c12",
        pilotedCraftId: "foot",
        driveMode: "foot",
        siloWarpNonce: s.siloWarpNonce + 1,
      };
    }),

  setPilotedCraft: (pilotedCraftId, driveMode, silo) =>
    set((s) => ({
      pilotedCraftId,
      driveMode,
      activeSilo:
        silo ??
        (driveMode === "car"
          ? "garage"
          : driveMode === "flight"
            ? "hangar"
            : driveMode === "boat"
              ? "marina"
              : s.equippedHandheldId.startsWith("melee")
                ? "melee"
                : "armory"),
    })),

  setEquippedHandheld: (equippedHandheldId, silo) =>
    set((s) => ({
      equippedHandheldId,
      activeSilo:
        s.pilotedCraftId === "foot"
          ? (silo ?? (equippedHandheldId.startsWith("melee") ? "melee" : "armory"))
          : s.activeSilo,
    })),

  setGarageSetupId: (garageSetupId) => set({ garageSetupId }),
  setGarageChassisId: (garageChassisId) => set({ garageChassisId }),

  registerCustomSiloBundle: (bundle, classification, spawnOffset) => {
    const id = `custom_${classification.silo}_${makeOpId()}`;
    const entry: CustomSiloEntry = {
      id,
      label: classification.label,
      bundle,
      classification,
      spawnOffset,
    };
    set((s) => {
      const nextCustom = [...s.customSilos, entry];
      const note = `Mounted ${classification.label} -> ${classification.silo.toUpperCase()}`;
      if (classification.handheld) {
        return {
          tool: "play",
          customSilos: nextCustom,
          lastImportNote: note,
          pilotedCraftId: "foot",
          driveMode: "foot",
          equippedHandheldId: id,
          activeSilo: classification.silo,
        };
      }
      if (classification.boardable) {
        const dm: DriveMode =
          classification.silo === "hangar"
            ? "flight"
            : classification.silo === "marina"
              ? "boat"
              : "car";
        return {
          tool: "play",
          customSilos: nextCustom,
          lastImportNote: note,
          pilotedCraftId: id,
          driveMode: dm,
          activeSilo: classification.silo,
        };
      }
      return {
        tool: "play",
        customSilos: nextCustom,
        lastImportNote: note,
        activeSilo: "c12",
      };
    });
    return entry;
  },

  setLastImportNote: (lastImportNote) => set({ lastImportNote }),
  setReplayStatus: (replayState, replayHasFrames) => set({ replayState, replayHasFrames }),

  setIslandFocus: (islandFocus) =>
    set((s) => ({
      islandFocus,
      focusNonce: s.focusNonce + 1,
      tool: s.tool === "play" ? "view" : s.tool,
    })),
  setZonePreset: (zonePreset) => set({ zonePreset }),
  stepC12Yaw: (delta) => set((s) => ({ c12Yaw: (((s.c12Yaw + delta) % 12) + 12) % 12 })),
  stepBrushRadius: (delta) =>
    set((s) => ({ brushRadius: Math.max(12, Math.min(240, s.brushRadius + delta)) })),

  setSeed: (raw, broadcast = true) => {
    const clean = sanitizeSeed(raw);
    const resetOp: MapOp = {
      id: makeOpId(),
      t: "reset",
      seed: clean || "K7M9P2QR",
      mode: get().mode,
    };
    set((s) => ({
      seed: clean,
      ops: [],
      seenOpIds: { [resetOp.id]: true },
      activeChunkZ: 0,
      colliderVersion: s.colliderVersion + 1,
    }));
    if (broadcast && clean.length === 8) get().netSendOp?.(resetOp);
  },

  rerollSeed: () => {
    get().setSeed(randomSeed(), true);
  },

  setMode: (mode, broadcast = true) => {
    const cleanSeed = sanitizeSeed(get().seed) || "K7M9P2QR";
    const resetOp: MapOp = {
      id: makeOpId(),
      t: "reset",
      seed: cleanSeed,
      mode,
    };
    set((s) => {
      const dropBoat = s.driveMode === "boat" && !topologySupportsMarina(mode);
      return {
        seed: cleanSeed,
        mode,
        tool: (mode === "highway" || mode === "planet") && s.tool === "road" ? "view" : s.tool,
        driveMode: dropBoat ? "car" : s.driveMode,
        pilotedCraftId: dropBoat ? "garage_car" : s.pilotedCraftId,
        activeSilo: dropBoat ? "garage" : s.activeSilo,
        ops: [],
        seenOpIds: { [resetOp.id]: true },
        activeChunkZ: 0,
        colliderVersion: s.colliderVersion + 1,
      };
    });
    if (broadcast) get().netSendOp?.(resetOp);
  },

  setActiveChunkZ: (cz) =>
    set((s) => (s.activeChunkZ === cz ? s : { activeChunkZ: cz })),

  pushOp: (op, fromNetwork = false) => {
    if (get().seenOpIds[op.id]) return;

    if (op.t === "reset") {
      set((s) => ({
        seed: sanitizeSeed(op.seed) || s.seed,
        mode: op.mode,
        ops: [],
        seenOpIds: { [op.id]: true },
        activeChunkZ: 0,
        colliderVersion: s.colliderVersion + 1,
      }));
      if (!fromNetwork) get().netSendOp?.(op);
      return;
    }

    if (op.t === "undo") {
      set((s) => ({
        ops: s.ops.filter((item) => item.id !== op.targetOpId),
        seenOpIds: { ...s.seenOpIds, [op.id]: true },
        colliderVersion: s.colliderVersion + 1,
      }));
      if (!fromNetwork) get().netSendOp?.(op);
      return;
    }

    set((s) => {
      const nextOps = s.ops.slice();
      if (op.t === "road" && nextOps.length > 0) {
        const last = nextOps[nextOps.length - 1];
        if (last.t === "road" && last.i === op.i) {
          nextOps[nextOps.length - 1] = op;
        } else {
          nextOps.push(op);
        }
      } else {
        nextOps.push(op);
      }
      return {
        ops: nextOps,
        seenOpIds: { ...s.seenOpIds, [op.id]: true },
        colliderVersion: op.t === "zone" ? s.colliderVersion + 1 : s.colliderVersion,
      };
    });

    if (!fromNetwork) get().netSendOp?.(op);
  },

  undoLastOp: () => {
    const currentOps = get().ops;
    if (currentOps.length === 0) return;
    const target = currentOps[currentOps.length - 1];
    get().pushOp({ id: makeOpId(), t: "undo", targetOpId: target.id }, false);
  },

  applySnapshot: (seed, mode, ops) => {
    const seen: Record<string, true> = {};
    for (const op of ops) seen[op.id] = true;
    set((s) => ({
      seed: sanitizeSeed(seed) || s.seed,
      mode,
      ops,
      seenOpIds: seen,
      activeChunkZ: 0,
      colliderVersion: s.colliderVersion + 1,
    }));
  },

  bumpCollider: () => set((s) => ({ colliderVersion: s.colliderVersion + 1 })),
  triggerGlbExport: () => set((s) => ({ exportGlbNonce: s.exportGlbNonce + 1 })),
}));
