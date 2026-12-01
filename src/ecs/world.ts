import { createWorld, trait, type Entity } from "koota";
import { create } from "zustand";
import type { MapOp, MapTopology, ZoneCode } from "../types/protocol";
import { randomSeed, sanitizeSeed, type IslandFocusId } from "../core/kolmogorov";

/* ── Koota ECS Traits (High-Frequency Simulation Entities) ──────────────── */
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

export function makeOpId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

/* ── Imperative Zero-Re-Render Vehicle Telemetry & Joint Sink ───────────── */
export const vehicleTelemetrySink: {
  speedEl: HTMLSpanElement | null;
  gearEl: HTMLSpanElement | null;
  rpmEl: HTMLSpanElement | null;
  slipEl: HTMLSpanElement | null;
  toggleDoors: (() => void) | null;
  toggleHood: (() => void) | null;
} = {
  speedEl: null,
  gearEl: null,
  rpmEl: null,
  slipEl: null,
  toggleDoors: null,
  toggleHood: null,
};

/* ── Zustand Store (Coarse Editor Controls + Kolmogorov Op Log) ─────────── */
export type EditorTool = "view" | "raise" | "lower" | "road" | "zone" | "play";
export type DriveMode = "foot" | "car" | "boat";

interface EditorState {
  seed: string;
  mode: MapTopology;
  tool: EditorTool;
  driveMode: DriveMode;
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

export const useEditorStore = create<EditorState>((set, get) => ({
  seed: "K7M9P2QR",
  mode: "island",
  tool: "view",
  driveMode: "car",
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
  setDriveMode: (driveMode) => set({ driveMode }),
  cycleDriveMode: () =>
    set((s) => {
      const hasWater = s.mode === "island" || s.mode === "planet";
      if (s.driveMode === "car") return { driveMode: hasWater ? "boat" : "foot" };
      if (s.driveMode === "boat") return { driveMode: "foot" };
      return { driveMode: "car" };
    }),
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
    set((s) => ({
      seed: cleanSeed,
      mode,
      tool: (mode === "highway" || mode === "planet") && s.tool === "road" ? "view" : s.tool,
      driveMode:
        s.driveMode === "boat" && mode !== "island" && mode !== "planet"
          ? "car"
          : s.driveMode,
      ops: [],
      seenOpIds: { [resetOp.id]: true },
      activeChunkZ: 0,
      colliderVersion: s.colliderVersion + 1,
    }));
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
