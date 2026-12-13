import { createWorld, trait, type Entity, type World } from "koota";
import type { KhrAssetBundle } from "@khr3/core";
import type { PieceKind, SettlementTier } from "@khr3/c12";
import { create } from "zustand";
import type { GarageSetupPresetId } from "../core/ecctrlPresets";
import { randomSeed, sanitizeSeed, type IslandFocusId } from "../core/kolmogorov";
import type { KolmoSiloClassification, KolmoSiloKind } from "../core/kolmoSilos";
import type { StagedWorldGlb } from "../core/siloLoader";
import type {
  CityPresetId,
  MapOp,
  MapTopology,
  RciArchetype,
  RciStyleFilter,
  ValheimBrushMode,
  ZoneCode,
} from "../types/protocol";

/* ── Standalone @khr3/world Koota ECS World (Zero Circular Engine Imports) ─── */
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

/** Koota ECS trait recording destructive world crater / blast impulses */
export const WorldImpulseTrait = trait({
  id: "",
  x: 0,
  y: 0,
  z: 0,
  radius: 18,
  depth: 6.5,
  createdAt: 0,
});

/** Koota ECS trait tracking detached `@khr3/c12` and `.glb` dynamic structural debris fragments */
export const DebrisFragmentTrait = trait({
  id: "",
  kind: "Wall" as string,
  glbFile: "",
  hx: 0,
  hy: 0,
  hz: 0,
  color: "",
  x: 0,
  y: 0,
  z: 0,
  yawRad: 0,
  vx: 0,
  vy: 0,
  vz: 0,
  wx: 0,
  wy: 0,
  wz: 0,
  spawnedAt: 0,
});

export const ecsWorld = createWorld();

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

export function clearAllDebris(targetWorld: World = ecsWorld) {
  const toDestroy: Entity[] = [];
  targetWorld.query(DebrisFragmentTrait).forEach((entity) => {
    toDestroy.push(entity);
  });
  for (const entity of toDestroy) entity.destroy();
}

export function makeOpId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

/* ── Imperative Zero-Re-Render Vehicle & Reticle Telemetry Sinks ─── */
export const vehicleTelemetrySink: {
  speedEl: HTMLSpanElement | null;
  gearEl: HTMLSpanElement | null;
  rpmEl: HTMLSpanElement | null;
  slipEl: HTMLSpanElement | null;
  surfaceEl: HTMLSpanElement | null;
  promptEl: HTMLSpanElement | null;
  toggleDoors: (() => void) | null;
  toggleHood: (() => void) | null;
  boardOrExitNearest: (() => void) | null;
} = {
  speedEl: null,
  gearEl: null,
  rpmEl: null,
  slipEl: null,
  surfaceEl: null,
  promptEl: null,
  toggleDoors: null,
  toggleHood: null,
  boardOrExitNearest: null,
};

export const reticleReadoutSink: {
  coordsEl: HTMLSpanElement | null;
  statusEl: HTMLSpanElement | null;
  triggerCenterAction: (() => void) | null;
  commitSplineSpur: (() => void) | null;
  clearSplineSpur: (() => void) | null;
} = {
  coordsEl: null,
  statusEl: null,
  triggerCenterAction: null,
  commitSplineSpur: null,
  clearSplineSpur: null,
};

/* ── Zustand Store (Four-Pillar World Builder + Traversal Test Rigs) ─── */
export type EditorTool = "view" | "sculpt" | "road" | "c12" | "zone" | "crater" | "play";
export type DriveMode = "foot" | "car" | "boat";
export type C12AuthorMode = "city" | "tier" | "piece" | "zone";

export interface CustomSiloEntry {
  readonly id: string;
  readonly label: string;
  readonly bundle: KhrAssetBundle;
  readonly classification: KolmoSiloClassification;
  readonly spawnOffset: [number, number, number];
}

function detectCoarsePointer(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  return window.matchMedia("(pointer: coarse)").matches || window.innerWidth < 768;
}

function readInitialToolFromUrl(): EditorTool {
  if (typeof window === "undefined") return "view";
  const params = new URLSearchParams(window.location.search);
  if (params.get("autostart") === "1" || params.get("play") === "1") {
    return "play";
  }
  return "view";
}

function readInitialRigFromUrl(): {
  activeSilo: KolmoSiloKind;
  pilotedCraftId: string;
  driveMode: DriveMode;
} {
  if (typeof window !== "undefined") {
    const params = new URLSearchParams(window.location.search);
    const qRig = (params.get("rig") ?? params.get("silo"))?.toLowerCase();
    if (qRig === "marina" || qRig === "boat") {
      return {
        activeSilo: "marina",
        pilotedCraftId: "marina_boat",
        driveMode: "boat",
      };
    }
    if (qRig === "foot" || qRig === "walk") {
      return {
        activeSilo: "c12",
        pilotedCraftId: "foot",
        driveMode: "foot",
      };
    }
  }
  return {
    activeSilo: "garage",
    pilotedCraftId: "garage_car",
    driveMode: "car",
  };
}

const INITIAL_TOOL = readInitialToolFromUrl();
const INITIAL_RIG = readInitialRigFromUrl();

export interface EditorState {
  seed: string;
  mode: MapTopology;
  tool: EditorTool;
  driveMode: DriveMode;
  activeSilo: KolmoSiloKind;
  pilotedCraftId: string;
  garageSetupId: GarageSetupPresetId;
  /** `"gt380"` for `@khr3/core` KHR-GT380 coupe, or `/assets/glb/veh_*.glb` filename */
  garageChassisId: string;
  customSilos: CustomSiloEntry[];
  stagedGlb: StagedWorldGlb | null;
  lastImportNote: string;
  siloWarpNonce: number;

  islandFocus: IslandFocusId;
  focusNonce: number;
  sculptMode: ValheimBrushMode;
  brushRadius: number;
  brushStrength: number;
  c12BuildMode: C12AuthorMode;
  cityPreset: CityPresetId;
  c12Tier: SettlementTier;
  c12PieceKind: PieceKind;
  zonePreset: ZoneCode;
  rciArchetype: RciArchetype;
  rciStyle: RciStyleFilter;
  rciSnapRoadYaw: boolean;
  c12Yaw: number; // 0..11 (30 deg SO(3) steps)
  spurPointCount: number;
  reticleAimEnabled: boolean;
  ops: MapOp[];
  seenOpIds: Record<string, true>;
  activeChunkX: number;
  activeChunkZ: number;
  /** True `NOFOG` (zero distance fog out to geometry edge) vs optional horizon rim blend. */
  strictNoFog: boolean;
  peerCount: number;
  wsConnected: boolean;
  hudCollapsed: boolean;
  colliderVersion: number;
  exportGlbNonce: number;
  liveDebrisActive: boolean;
  netSendOp: ((op: MapOp) => void) | null;

  setNetSendOp: (fn: ((op: MapOp) => void) | null) => void;
  setPeerCount: (n: number) => void;
  setWsConnected: (connected: boolean) => void;
  toggleHudCollapsed: () => void;
  setStrictNoFog: (strictNoFog: boolean) => void;
  setLiveDebrisActive: (active: boolean) => void;
  setTool: (tool: EditorTool) => void;
  setSculptMode: (mode: ValheimBrushMode) => void;
  setC12BuildMode: (mode: C12AuthorMode) => void;
  setCityPreset: (preset: CityPresetId) => void;
  setC12Tier: (tier: SettlementTier) => void;
  setC12PieceKind: (kind: PieceKind) => void;
  setSpurPointCount: (n: number) => void;
  setReticleAimEnabled: (enabled: boolean) => void;
  setDriveMode: (dm: DriveMode) => void;
  cycleDriveMode: () => void;
  activateSiloStation: (silo: KolmoSiloKind) => void;
  setPilotedCraft: (craftId: string, driveMode: DriveMode, silo?: KolmoSiloKind) => void;
  setGarageSetupId: (setupId: GarageSetupPresetId) => void;
  setGarageChassisId: (chassisId: string) => void;
  setStagedGlb: (staged: StagedWorldGlb | null) => void;
  registerCustomSiloBundle: (
    bundle: KhrAssetBundle,
    classification: KolmoSiloClassification,
    spawnOffset: [number, number, number],
  ) => CustomSiloEntry;
  setLastImportNote: (note: string) => void;
  setIslandFocus: (focus: IslandFocusId) => void;
  setZonePreset: (z: ZoneCode) => void;
  setRciArchetype: (archetype: RciArchetype) => void;
  setRciStyle: (style: RciStyleFilter) => void;
  setRciSnapRoadYaw: (snap: boolean) => void;
  stepC12Yaw: (delta: number) => void;
  stepBrushRadius: (delta: number) => void;
  setSeed: (raw: string, broadcast?: boolean) => void;
  rerollSeed: () => void;
  setMode: (mode: MapTopology, broadcast?: boolean) => void;
  setActiveChunkZ: (cz: number) => void;
  setActiveChunkXZ: (cx: number, cz: number) => void;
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
  driveMode: INITIAL_RIG.driveMode,
  activeSilo: INITIAL_RIG.activeSilo,
  pilotedCraftId: INITIAL_RIG.pilotedCraftId,
  garageSetupId: "gt380_screamer",
  garageChassisId: "gt380",
  customSilos: [],
  stagedGlb: null,
  lastImportNote: "",
  siloWarpNonce: INITIAL_RIG.pilotedCraftId === "foot" ? 1 : 0,

  islandFocus: "overview",
  focusNonce: 0,
  sculptMode: "raise",
  brushRadius: 36,
  brushStrength: 8.5,
  c12BuildMode: "city",
  cityPreset: "metropolis",
  c12Tier: "village",
  c12PieceKind: "FoundationSquare",
  zonePreset: "BUNKER",
  rciArchetype: "residential",
  rciStyle: "auto",
  rciSnapRoadYaw: true,
  c12Yaw: 0,
  spurPointCount: 0,
  reticleAimEnabled: detectCoarsePointer(),
  ops: [],
  seenOpIds: {},
  activeChunkX: 0,
  activeChunkZ: 0,
  strictNoFog: true,
  peerCount: 1,
  wsConnected: false,
  hudCollapsed: false,
  colliderVersion: 0,
  exportGlbNonce: 0,
  liveDebrisActive: false,
  netSendOp: null,

  setNetSendOp: (fn) => set({ netSendOp: fn }),
  setPeerCount: (peerCount) => set({ peerCount }),
  setWsConnected: (wsConnected) => set({ wsConnected }),
  toggleHudCollapsed: () => set((s) => ({ hudCollapsed: !s.hudCollapsed })),
  setStrictNoFog: (strictNoFog) => set({ strictNoFog }),
  setLiveDebrisActive: (liveDebrisActive) =>
    set((s) => (s.liveDebrisActive === liveDebrisActive ? s : { liveDebrisActive })),
  setTool: (tool) => set({ tool }),
  setSculptMode: (sculptMode) => set({ sculptMode, tool: "sculpt" }),
  setC12BuildMode: (c12BuildMode) => set({ c12BuildMode, tool: "c12" }),
  setCityPreset: (cityPreset) => set({ cityPreset, c12BuildMode: "city", tool: "c12" }),
  setC12Tier: (c12Tier) => set({ c12Tier }),
  setC12PieceKind: (c12PieceKind) => set({ c12PieceKind }),
  setSpurPointCount: (spurPointCount) => set({ spurPointCount }),
  setReticleAimEnabled: (reticleAimEnabled) => set({ reticleAimEnabled }),
  setStagedGlb: (stagedGlb) => set({ stagedGlb }),

  setDriveMode: (driveMode) =>
    set((s) => {
      if (driveMode === "foot") {
        return {
          tool: "play",
          driveMode: "foot",
          pilotedCraftId: "foot",
          activeSilo: "c12",
          siloWarpNonce: s.siloWarpNonce + 1,
        };
      }
      if (driveMode === "boat" && topologySupportsMarina(s.mode)) {
        return {
          tool: "play",
          driveMode: "boat",
          pilotedCraftId: "marina_boat",
          activeSilo: "marina",
          siloWarpNonce: s.siloWarpNonce + 1,
        };
      }
      return {
        tool: "play",
        driveMode: "car",
        pilotedCraftId: "garage_car",
        activeSilo: "garage",
        siloWarpNonce: s.siloWarpNonce + 1,
      };
    }),

  cycleDriveMode: () =>
    set((s) => {
      const hasWater = topologySupportsMarina(s.mode);
      if (s.driveMode === "car") {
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
          activeSilo: "c12",
          siloWarpNonce: s.siloWarpNonce + 1,
        };
      }
      if (s.driveMode === "boat") {
        return {
          driveMode: "foot",
          pilotedCraftId: "foot",
          activeSilo: "c12",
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
      if (silo === "marina" && topologySupportsMarina(s.mode)) {
        return {
          tool: "play",
          activeSilo: "marina",
          pilotedCraftId: "marina_boat",
          driveMode: "boat",
          siloWarpNonce: s.siloWarpNonce + 1,
        };
      }
      return {
        tool: "play",
        activeSilo: "c12",
        pilotedCraftId: "foot",
        driveMode: "foot",
        siloWarpNonce: s.siloWarpNonce + 1,
      };
    }),

  setPilotedCraft: (pilotedCraftId, driveMode, silo) =>
    set({
      pilotedCraftId,
      driveMode,
      activeSilo:
        silo ?? (driveMode === "car" ? "garage" : driveMode === "boat" ? "marina" : "c12"),
    }),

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
      const note = `Mounted ${classification.label}`;
      if (classification.boardable && classification.silo !== "hangar") {
        const dm: DriveMode = classification.silo === "marina" ? "boat" : "car";
        return {
          tool: "play",
          customSilos: nextCustom,
          stagedGlb: null,
          lastImportNote: note,
          pilotedCraftId: id,
          driveMode: dm,
          activeSilo: classification.silo,
        };
      }
      return {
        tool: "play",
        customSilos: nextCustom,
        stagedGlb: null,
        lastImportNote: note,
        pilotedCraftId: "foot",
        driveMode: "foot",
        activeSilo: "c12",
      };
    });
    return entry;
  },

  setLastImportNote: (lastImportNote) => set({ lastImportNote }),

  setIslandFocus: (islandFocus) =>
    set((s) => ({
      islandFocus,
      focusNonce: s.focusNonce + 1,
      tool: s.tool === "play" ? "view" : s.tool,
    })),
  setZonePreset: (zonePreset) => set({ zonePreset }),
  setRciArchetype: (rciArchetype) =>
    set({ rciArchetype, rciStyle: "auto", tool: "zone" }),
  setRciStyle: (rciStyle) => set({ rciStyle, tool: "zone" }),
  setRciSnapRoadYaw: (rciSnapRoadYaw) => set({ rciSnapRoadYaw }),
  stepC12Yaw: (delta) => set((s) => ({ c12Yaw: (((s.c12Yaw + delta) % 12) + 12) % 12 })),
  stepBrushRadius: (delta) =>
    set((s) => ({ brushRadius: Math.max(8, Math.min(240, s.brushRadius + delta)) })),

  setSeed: (raw, broadcast = true) => {
    const clean = sanitizeSeed(raw);
    clearAllDebris();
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
      activeChunkX: 0,
      activeChunkZ: 0,
      spurPointCount: 0,
      liveDebrisActive: false,
      colliderVersion: s.colliderVersion + 1,
    }));
    if (broadcast && clean.length === 8) get().netSendOp?.(resetOp);
  },

  rerollSeed: () => {
    get().setSeed(randomSeed(), true);
  },

  setMode: (mode, broadcast = true) => {
    const cleanSeed = sanitizeSeed(get().seed) || "K7M9P2QR";
    clearAllDebris();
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
        tool: mode === "planet" && s.tool !== "view" && s.tool !== "play" ? "view" : s.tool,
        driveMode: dropBoat ? "car" : s.driveMode,
        pilotedCraftId: dropBoat ? "garage_car" : s.pilotedCraftId,
        activeSilo: dropBoat ? "garage" : s.activeSilo,
        ops: [],
        seenOpIds: { [resetOp.id]: true },
        activeChunkX: 0,
        activeChunkZ: 0,
        spurPointCount: 0,
        liveDebrisActive: false,
        colliderVersion: s.colliderVersion + 1,
      };
    });
    if (broadcast) get().netSendOp?.(resetOp);
  },

  setActiveChunkZ: (cz) =>
    set((s) => (s.activeChunkZ === cz ? s : { activeChunkZ: cz })),

  setActiveChunkXZ: (cx, cz) =>
    set((s) =>
      s.activeChunkX === cx && s.activeChunkZ === cz
        ? s
        : { activeChunkX: cx, activeChunkZ: cz },
    ),

  pushOp: (op, fromNetwork = false) => {
    if (get().seenOpIds[op.id]) return;

    if (op.t === "reset") {
      clearAllDebris();
      set((s) => ({
        seed: sanitizeSeed(op.seed) || s.seed,
        mode: op.mode,
        ops: [],
        seenOpIds: { [op.id]: true },
        activeChunkX: 0,
        activeChunkZ: 0,
        spurPointCount: 0,
        liveDebrisActive: false,
        colliderVersion: s.colliderVersion + 1,
      }));
      if (!fromNetwork) get().netSendOp?.(op);
      return;
    }

    if (op.t === "undo") {
      clearAllDebris();
      set((s) => ({
        ops: s.ops.filter((item) => item.id !== op.targetOpId),
        seenOpIds: { ...s.seenOpIds, [op.id]: true },
        liveDebrisActive: false,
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
      const needsColliderBump =
        op.t === "zone" ||
        op.t === "rci_zone" ||
        op.t === "city_fn" ||
        op.t === "c12_tier" ||
        op.t === "c12_piece" ||
        op.t === "spline_spur" ||
        op.t === "valheim_stroke" ||
        op.t === "crater";
      return {
        ops: nextOps,
        seenOpIds: { ...s.seenOpIds, [op.id]: true },
        colliderVersion: needsColliderBump ? s.colliderVersion + 1 : s.colliderVersion,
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
    clearAllDebris();
    const seen: Record<string, true> = {};
    for (const op of ops) seen[op.id] = true;
    set((s) => ({
      seed: sanitizeSeed(seed) || s.seed,
      mode,
      ops,
      seenOpIds: seen,
      activeChunkX: 0,
      activeChunkZ: 0,
      liveDebrisActive: false,
      colliderVersion: s.colliderVersion + 1,
    }));
  },

  bumpCollider: () => set((s) => ({ colliderVersion: s.colliderVersion + 1 })),
  triggerGlbExport: () => set((s) => ({ exportGlbNonce: s.exportGlbNonce + 1 })),
}));

/**
 * External & internal Koota ECS world-destruction entry point (`applyWorldImpulse`).
 * Spawns a `WorldImpulseTrait` entity in Koota AND commits a deterministic `crater` `MapOp`
 * so terrain heightfields, scorch weights, Rapier colliders, and severed `@khr3/c12` pieces update together.
 */
export function applyWorldImpulse(
  spec: {
    x: number;
    y?: number;
    z: number;
    radius: number;
    depth?: number;
  },
  targetWorld: World = ecsWorld,
  commitMapOp = true,
): Entity {
  const r = Math.max(4, Math.min(180, spec.radius));
  const depth = spec.depth ?? Number(Math.max(1.8, r * 0.34).toFixed(2));
  const id = makeOpId();
  const ent = targetWorld.spawn(
    WorldImpulseTrait({
      id,
      x: Number(spec.x.toFixed(2)),
      y: Number((spec.y ?? 0).toFixed(2)),
      z: Number(spec.z.toFixed(2)),
      radius: Number(r.toFixed(2)),
      depth: Number(depth.toFixed(2)),
      createdAt: Date.now(),
    }),
  );
  if (commitMapOp) {
    useEditorStore.getState().pushOp({
      id,
      t: "crater",
      x: Number(spec.x.toFixed(2)),
      z: Number(spec.z.toFixed(2)),
      r: Number(r.toFixed(2)),
      depth: Number(depth.toFixed(2)),
    });
  }
  return ent;
}
