import React, { useEffect, useState, useRef } from "react";
import { PIECE_KINDS, type PieceKind, type SettlementTier } from "@khr3/c12";
import type { SiSourceUnit } from "../core/siGate";
import { CITY_PRESET_LABELS, CITY_PRESET_ORDER } from "../core/cityGenerator";
import {
  GARAGE_SETUP_ORDER,
  GARAGE_SETUP_PRESETS,
  type GarageSetupPresetId,
} from "../core/ecctrlPresets";
import { ISLAND_CAMERA_PRESETS, type IslandFocusId } from "../core/kolmogorov";
import {
  CURATED_PUBLIC_GLB_CATALOG,
  fetchPublicWorldGlb,
  finalizeWorldGlbMount,
  inspectWorldGlbBytes,
  type StagedWorldGlb,
} from "../core/siloLoader";
import {
  reticleReadoutSink,
  useEditorStore,
  vehicleTelemetrySink,
  type C12AuthorMode,
  type DriveMode,
  type EditorTool,
} from "../ecs/world";
import type {
  CityPresetId,
  MapTopology,
  RciArchetype,
  RciStyleFilter,
  ValheimBrushMode,
  ZoneCode,
} from "../types/protocol";

const TOPOLOGY_ITEMS: Array<{ id: MapTopology; label: string }> = [
  { id: "island", label: "Island 4.5km" },
  { id: "highway", label: "Forever Road" },
  { id: "racetrack", label: "Track" },
  { id: "c12", label: "C12" },
  { id: "planet", label: "Planet" },
];

const ISLAND_FOCUS_ITEMS: Array<{ id: IslandFocusId; label: string }> = [
  { id: "overview", label: ISLAND_CAMERA_PRESETS.overview.label },
  { id: "ring", label: ISLAND_CAMERA_PRESETS.ring.label },
  { id: "mountain", label: ISLAND_CAMERA_PRESETS.mountain.label },
  { id: "snow", label: ISLAND_CAMERA_PRESETS.snow.label },
  { id: "lake", label: ISLAND_CAMERA_PRESETS.lake.label },
  { id: "desert", label: ISLAND_CAMERA_PRESETS.desert.label },
  { id: "oasis", label: ISLAND_CAMERA_PRESETS.oasis.label },
];

const TOOL_ITEMS: Array<{ id: EditorTool; label: string; shortLabel: string }> = [
  { id: "view", label: "1 Cam", shortLabel: "Cam" },
  { id: "sculpt", label: "2 Sculpt", shortLabel: "Sculpt" },
  { id: "crater", label: "3 Crater", shortLabel: "Crater" },
  { id: "road", label: "4 Spline", shortLabel: "Spline" },
  { id: "c12", label: "5 C12", shortLabel: "C12" },
  { id: "zone", label: "6 Zone", shortLabel: "Zone" },
  { id: "play", label: "7 Play", shortLabel: "Play" },
];

const RCI_ARCHETYPE_ITEMS: Array<{
  id: RciArchetype;
  label: string;
  swatchClass: string;
  activeBorderClass: string;
  activeTextClass: string;
}> = [
  {
    id: "residential",
    label: "Residential",
    swatchClass: "bg-emerald-500",
    activeBorderClass: "border-emerald-400/80",
    activeTextClass: "text-emerald-300",
  },
  {
    id: "commercial",
    label: "Commercial",
    swatchClass: "bg-blue-500",
    activeBorderClass: "border-blue-400/80",
    activeTextClass: "text-blue-300",
  },
  {
    id: "industrial",
    label: "Industrial",
    swatchClass: "bg-amber-400",
    activeBorderClass: "border-amber-400/80",
    activeTextClass: "text-amber-300",
  },
];

const RCI_STYLE_OPTIONS: Record<
  RciArchetype,
  Array<{ id: RciStyleFilter; label: string }>
> = {
  residential: [
    { id: "auto", label: "Auto (District Mix)" },
    { id: "house", label: "Houses & Cottages" },
    { id: "apartment", label: "Apartments" },
  ],
  commercial: [
    { id: "auto", label: "Auto (District Mix)" },
    { id: "bodega", label: "Bodega" },
    { id: "deli", label: "Deli & Diner" },
    { id: "hotel", label: "Hotel & Motel" },
    { id: "jewelry", label: "Jewelry Shop" },
    { id: "computer", label: "Computer Store" },
  ],
  industrial: [
    { id: "auto", label: "Auto (District Mix)" },
    { id: "factory", label: "Factory & Warehouse" },
    { id: "power_plant", label: "Power Plant" },
  ],
};

const VALHEIM_BRUSH_ITEMS: Array<{ id: ValheimBrushMode; label: string }> = [
  { id: "raise", label: "Raise" },
  { id: "lower", label: "Lower" },
  { id: "flatten", label: "Flatten" },
  { id: "smooth", label: "Smooth" },
];

const C12_MODE_ITEMS: Array<{ id: C12AuthorMode; label: string }> = [
  { id: "city", label: "City Gen" },
  { id: "tier", label: "Settlement Tier" },
  { id: "piece", label: "Socket Piece" },
  { id: "zone", label: "Facility" },
];

const C12_TIER_ITEMS: Array<{ id: SettlementTier; label: string }> = [
  { id: "village", label: "Village (1-4 Bldgs)" },
  { id: "town", label: "Town (6-20 Bldgs)" },
  { id: "suburb", label: "Suburb (24-80 Bldgs)" },
  { id: "city_small", label: "City Small" },
];

const FACILITY_ZONE_ITEMS: Array<{ id: ZoneCode; label: string }> = [
  { id: "BUNKER", label: "Garage" },
  { id: "KHR3-C12", label: "Portal" },
  { id: "SHAFT", label: "Shaft" },
];

const GARAGE_CHASSIS_OPTIONS: Array<{ id: string; label: string }> = [
  { id: "gt380", label: "KHR-GT380 Coupe" },
  { id: "veh_coupe_group_b.glb", label: "Group B Rally Coupe" },
  { id: "veh_pickup_4x4.glb", label: "4x4 Utility Pickup" },
  { id: "veh_sedan_cruiser_98.glb", label: "98 Cruiser Interceptor" },
];

function useIsCompactViewport(): boolean {
  const [compact, setCompact] = useState<boolean>(() =>
    typeof window !== "undefined" ? window.innerWidth < 768 : false,
  );

  useEffect(() => {
    const mq = window.matchMedia("(max-width: 767px)");
    const update = () => setCompact(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);

  return compact;
}

/** Creator-Agency SI `.GLB` Gate Inspector Bar (Explicit Unit Conversion & Opt-in Flat RGB555) */
function SiGlbGateInspector({
  staged,
  customCount,
  compact,
}: {
  staged: StagedWorldGlb;
  customCount: number;
  compact: boolean;
}) {
  const registerCustomSiloBundle = useEditorStore((s) => s.registerCustomSiloBundle);
  const setStagedGlb = useEditorStore((s) => s.setStagedGlb);
  const setLastImportNote = useEditorStore((s) => s.setLastImportNote);

  const [explicitUnit, setExplicitUnit] = useState<string>("");
  const [applyFlatRgb555, setApplyFlatRgb555] = useState<boolean>(false);

  useEffect(() => {
    setExplicitUnit("");
    setApplyFlatRgb555(false);
  }, [staged]);

  const handleMount = () => {
    const { bundle, classification } = finalizeWorldGlbMount(staged, {
      explicitUnit: explicitUnit ? (explicitUnit as SiSourceUnit) : null,
      applyFlatRgb555,
    });
    const ringAngle = (customCount % 8) * (Math.PI * 0.25);
    const offset: [number, number, number] = [
      Math.cos(ringAngle) * 5.2,
      0.35,
      4.5 + Math.sin(ringAngle) * 5.2,
    ];
    registerCustomSiloBundle(bundle, classification, offset);
  };

  const btnSize = compact ? "min-h-[44px] min-w-[44px] px-3 py-2" : "px-2.5 py-1";

  return (
    <div
      role="region"
      aria-label="SI GLB Gate Inspector"
      className="flex flex-wrap items-center gap-2 px-3 py-2 bg-[#0b0e12] text-slate-200 border border-sky-400/70 text-xs font-mono tabular-nums rounded-none w-full max-w-[96vw]"
    >
      <span className="text-sky-300 font-semibold whitespace-nowrap shrink-0">
        {staged.cleanStem}
      </span>
      <span className="text-slate-500" aria-hidden="true">
        ·
      </span>
      <span className="text-slate-300 whitespace-nowrap shrink-0">
        {staged.sizeM[0].toFixed(2)} × {staged.sizeM[1].toFixed(2)} × {staged.sizeM[2].toFixed(2)} m
      </span>
      <span className="text-slate-500" aria-hidden="true">
        ·
      </span>
      <span className="text-slate-400 whitespace-nowrap shrink-0">
        {staged.gateReport.valid
          ? "SI Valid"
          : staged.siRangeValid
            ? "SI Meters"
            : staged.hasNonUnitScale
              ? "Non-Unit Scale"
              : "Out of SI Range"}{" "}
        · Bodies {staged.bundle.bodies.length} · Wheels{" "}
        {staged.bundle.wheels.length}
      </span>

      <select
        aria-label="SI source unit conversion"
        value={explicitUnit}
        onChange={(e) => setExplicitUnit(e.target.value)}
        className={`${btnSize} bg-[#12171f] text-amber-300 border border-[#28313d] focus:outline-none focus:border-amber-400 text-xs font-mono rounded-none`}
      >
        <option value="">As Authored (m)</option>
        <option value="cm">Bake cm → m (×0.01)</option>
        <option value="mm">Bake mm → m (×0.001)</option>
        <option value="in">Bake in → m (×0.0254)</option>
        <option value="ft">Bake ft → m (×0.3048)</option>
      </select>

      <label
        className={`flex items-center gap-1.5 ${btnSize} bg-[#12171f] text-slate-300 border border-[#28313d] cursor-pointer whitespace-nowrap shrink-0`}
      >
        <input
          type="checkbox"
          checked={applyFlatRgb555}
          onChange={(e) => setApplyFlatRgb555(e.target.checked)}
          className="accent-sky-400"
        />
        <span>Flat RGB555</span>
      </label>

      <button
        type="button"
        onClick={handleMount}
        className={`${btnSize} bg-[#1e293b] text-sky-200 border border-sky-400 hover:text-white transition-colors rounded-none whitespace-nowrap shrink-0`}
      >
        Mount .GLB
      </button>

      <button
        type="button"
        onClick={() => {
          setStagedGlb(null);
          setLastImportNote("");
        }}
        className={`${btnSize} bg-[#141922] text-slate-400 border border-[#28313d] hover:text-white transition-colors rounded-none whitespace-nowrap shrink-0`}
      >
        Cancel
      </button>
    </div>
  );
}

export function ControlDock() {
  const isCompact = useIsCompactViewport();

  const seed = useEditorStore((s) => s.seed);
  const mode = useEditorStore((s) => s.mode);
  const tool = useEditorStore((s) => s.tool);
  const driveMode = useEditorStore((s) => s.driveMode);
  const pilotedCraftId = useEditorStore((s) => s.pilotedCraftId);
  const garageSetupId = useEditorStore((s) => s.garageSetupId);
  const garageChassisId = useEditorStore((s) => s.garageChassisId);
  const customSilos = useEditorStore((s) => s.customSilos);
  const stagedGlb = useEditorStore((s) => s.stagedGlb);
  const lastImportNote = useEditorStore((s) => s.lastImportNote);
  const islandFocus = useEditorStore((s) => s.islandFocus);
  const sculptMode = useEditorStore((s) => s.sculptMode);
  const brushRadius = useEditorStore((s) => s.brushRadius);
  const c12BuildMode = useEditorStore((s) => s.c12BuildMode);
  const cityPreset = useEditorStore((s) => s.cityPreset);
  const c12Tier = useEditorStore((s) => s.c12Tier);
  const c12PieceKind = useEditorStore((s) => s.c12PieceKind);
  const zonePreset = useEditorStore((s) => s.zonePreset);
  const rciArchetype = useEditorStore((s) => s.rciArchetype);
  const rciStyle = useEditorStore((s) => s.rciStyle);
  const rciSnapRoadYaw = useEditorStore((s) => s.rciSnapRoadYaw);
  const c12Yaw = useEditorStore((s) => s.c12Yaw);
  const spurPointCount = useEditorStore((s) => s.spurPointCount);
  const reticleAimEnabled = useEditorStore((s) => s.reticleAimEnabled);
  const strictNoFog = useEditorStore((s) => s.strictNoFog);
  const opsCount = useEditorStore((s) => s.ops.length);
  const peerCount = useEditorStore((s) => s.peerCount);
  const wsConnected = useEditorStore((s) => s.wsConnected);
  const hudCollapsed = useEditorStore((s) => s.hudCollapsed);

  const setSeed = useEditorStore((s) => s.setSeed);
  const rerollSeed = useEditorStore((s) => s.rerollSeed);
  const setMode = useEditorStore((s) => s.setMode);
  const setTool = useEditorStore((s) => s.setTool);
  const setSculptMode = useEditorStore((s) => s.setSculptMode);
  const setC12BuildMode = useEditorStore((s) => s.setC12BuildMode);
  const setCityPreset = useEditorStore((s) => s.setCityPreset);
  const setC12Tier = useEditorStore((s) => s.setC12Tier);
  const setC12PieceKind = useEditorStore((s) => s.setC12PieceKind);
  const setReticleAimEnabled = useEditorStore((s) => s.setReticleAimEnabled);
  const setStrictNoFog = useEditorStore((s) => s.setStrictNoFog);
  const setDriveMode = useEditorStore((s) => s.setDriveMode);
  const setPilotedCraft = useEditorStore((s) => s.setPilotedCraft);
  const setGarageSetupId = useEditorStore((s) => s.setGarageSetupId);
  const setGarageChassisId = useEditorStore((s) => s.setGarageChassisId);
  const setStagedGlb = useEditorStore((s) => s.setStagedGlb);
  const setLastImportNote = useEditorStore((s) => s.setLastImportNote);
  const setIslandFocus = useEditorStore((s) => s.setIslandFocus);
  const setZonePreset = useEditorStore((s) => s.setZonePreset);
  const setRciArchetype = useEditorStore((s) => s.setRciArchetype);
  const setRciStyle = useEditorStore((s) => s.setRciStyle);
  const setRciSnapRoadYaw = useEditorStore((s) => s.setRciSnapRoadYaw);
  const stepC12Yaw = useEditorStore((s) => s.stepC12Yaw);
  const stepBrushRadius = useEditorStore((s) => s.stepBrushRadius);
  const undoLastOp = useEditorStore((s) => s.undoLastOp);
  const toggleHudCollapsed = useEditorStore((s) => s.toggleHudCollapsed);
  const triggerGlbExport = useEditorStore((s) => s.triggerGlbExport);

  const glbInputRef = useRef<HTMLInputElement>(null);
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);

  // Automatically enable reticle aiming when resizing into mobile viewport
  useEffect(() => {
    if (isCompact && !useEditorStore.getState().reticleAimEnabled) {
      setReticleAimEnabled(true);
    }
  }, [isCompact, setReticleAimEnabled]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        document.activeElement?.tagName === "INPUT" ||
        document.activeElement?.tagName === "SELECT"
      ) {
        return;
      }

      if ((e.metaKey || e.ctrlKey) && e.code === "KeyZ") {
        e.preventDefault();
        undoLastOp();
        return;
      }

      const st = useEditorStore.getState();
      switch (e.code) {
        case "Digit1":
          setTool("view");
          break;
        case "Digit2":
          if (st.mode !== "planet") setTool("sculpt");
          break;
        case "Digit3":
          if (st.mode !== "planet") setTool("crater");
          break;
        case "Digit4":
          if (st.mode !== "planet") setTool("road");
          break;
        case "Digit5":
          if (st.mode !== "planet") setTool("c12");
          break;
        case "Digit6":
          if (st.mode !== "planet") setTool("zone");
          break;
        case "Digit7":
          setTool("play");
          break;
        case "KeyQ":
          if (st.tool === "c12" || st.tool === "zone") {
            if (
              (st.tool === "zone" || (st.tool === "c12" && st.c12BuildMode === "city")) &&
              st.rciSnapRoadYaw
            ) {
              setRciSnapRoadYaw(false);
            }
            stepC12Yaw(-1);
          }
          break;
        case "KeyE":
          if (st.tool === "c12" || st.tool === "zone") {
            if (
              (st.tool === "zone" || (st.tool === "c12" && st.c12BuildMode === "city")) &&
              st.rciSnapRoadYaw
            ) {
              setRciSnapRoadYaw(false);
            }
            stepC12Yaw(1);
          }
          break;
        case "Enter":
          if (st.tool === "road" && st.spurPointCount >= 2) {
            reticleReadoutSink.commitSplineSpur?.();
          }
          break;
        case "Escape":
          if (st.tool === "road" && st.spurPointCount > 0) {
            reticleReadoutSink.clearSplineSpur?.();
          }
          break;
        case "BracketLeft":
          stepBrushRadius(-8);
          break;
        case "BracketRight":
          stepBrushRadius(8);
          break;
        case "KeyH":
          toggleHudCollapsed();
          break;
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [setRciSnapRoadYaw, setTool, stepBrushRadius, stepC12Yaw, toggleHudCollapsed, undoLastOp]);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    void file
      .arrayBuffer()
      .then((buf) => inspectWorldGlbBytes(buf, file.name))
      .then((staged) => {
        setStagedGlb(staged);
        setLastImportNote(`Staged ${staged.cleanStem}`);
      })
      .catch(() => {
        setLastImportNote("GLB inspection failed");
      });
  };

  const handleCatalogPick = (fileName: string) => {
    if (!fileName) return;
    void fetchPublicWorldGlb(fileName)
      .then((staged) => {
        setStagedGlb(staged);
        setLastImportNote(`Staged ${staged.cleanStem}`);
      })
      .catch(() => {
        setLastImportNote("Catalog GLB load failed");
      });
  };

  if (hudCollapsed) {
    return (
      <div className="fixed bottom-3 left-1/2 -translate-x-1/2 z-20 pointer-events-auto">
        <button
          type="button"
          onClick={toggleHudCollapsed}
          className="min-h-[44px] min-w-[44px] md:min-h-0 md:min-w-0 px-3 py-1.5 bg-[#0b0e12] text-slate-300 border border-[#232a34] text-xs font-mono tabular-nums hover:text-white hover:border-slate-500 transition-colors rounded-none whitespace-nowrap"
        >
          Console [H]
        </button>
      </div>
    );
  }

  const isPlanet = mode === "planet";
  const hasWater = mode === "island" || mode === "planet" || mode === "c12" || mode === "racetrack";
  const customBoardable = customSilos.filter(
    (c) =>
      c.classification.silo === "garage" ||
      c.classification.silo === "hangar" ||
      c.classification.silo === "marina",
  );

  /* ── Responsive Mobile Touch Console (< 768px: <= 15% sticky height, >= 44x44px hitboxes) ── */
  if (isCompact) {
    const canReticleApply =
      !isPlanet && tool !== "view" && tool !== "play" && reticleAimEnabled;
    const applyLabel =
      tool === "crater"
        ? "Detonate"
        : tool === "road"
          ? spurPointCount >= 2
            ? `Spur (${spurPointCount})`
            : "+Node"
          : tool === "c12"
            ? "Place"
            : tool === "zone"
              ? "Zone"
              : "Apply";

    return (
      <div className="fixed bottom-0 left-0 right-0 z-20 pointer-events-auto select-none flex flex-col items-stretch">
        <input
          ref={glbInputRef}
          type="file"
          accept=".glb,.gltf"
          onChange={handleFileChange}
          className="hidden"
          aria-label="Import Khronos GLB Asset"
        />

        {stagedGlb && (
          <div className="px-2 pb-1">
            <SiGlbGateInspector
              staged={stagedGlb}
              customCount={customSilos.length}
              compact
            />
          </div>
        )}

        {mobileDrawerOpen && (
          <div
            role="dialog"
            aria-label="World Builder Options"
            className="mx-1.5 mb-1 p-2.5 bg-[#0b0e12] text-slate-200 border border-[#28313d] text-xs font-mono tabular-nums flex flex-col gap-2 max-h-[52vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <label htmlFor="khr3-mobile-seed" className="text-slate-400">
                  Seed
                </label>
                <input
                  id="khr3-mobile-seed"
                  type="text"
                  value={seed}
                  maxLength={8}
                  spellCheck={false}
                  onChange={(e) => setSeed(e.target.value, true)}
                  className="min-h-[44px] w-[96px] px-2 bg-[#12171f] text-amber-300 border border-[#28313d] text-xs font-mono rounded-none"
                />
                <button
                  type="button"
                  onClick={rerollSeed}
                  className="min-h-[44px] min-w-[52px] px-2.5 bg-[#141922] text-slate-200 border border-[#28313d] rounded-none whitespace-nowrap"
                >
                  Rnd
                </button>
              </div>
              <button
                type="button"
                onClick={() => setMobileDrawerOpen(false)}
                className="min-h-[44px] min-w-[56px] px-2.5 bg-[#1e293b] text-sky-200 border border-sky-400/70 rounded-none whitespace-nowrap"
              >
                Done
              </button>
            </div>

            <div className="grid grid-cols-3 gap-1">
              {TOPOLOGY_ITEMS.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setMode(item.id)}
                  className={`min-h-[44px] px-2 border rounded-none whitespace-nowrap truncate ${
                    mode === item.id
                      ? "bg-[#1f2937] text-amber-300 border-amber-500/70"
                      : "bg-[#11161d] text-slate-300 border-[#232a34]"
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>

            {mode === "island" && tool !== "play" && (
              <div className="grid grid-cols-4 gap-1">
                {ISLAND_FOCUS_ITEMS.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setIslandFocus(item.id)}
                    className={`min-h-[44px] px-1.5 border rounded-none whitespace-nowrap truncate ${
                      islandFocus === item.id
                        ? "bg-[#1e293b] text-sky-300 border-sky-400/70"
                        : "bg-[#11161d] text-slate-400 border-[#232a34]"
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            )}

            {tool === "sculpt" && !isPlanet && (
              <div className="flex flex-wrap items-center gap-1">
                {VALHEIM_BRUSH_ITEMS.map((b) => (
                  <button
                    key={b.id}
                    type="button"
                    onClick={() => setSculptMode(b.id)}
                    className={`min-h-[44px] min-w-[68px] px-2.5 border rounded-none whitespace-nowrap ${
                      sculptMode === b.id
                        ? "bg-[#1e293b] text-amber-300 border-amber-500/70"
                        : "bg-[#11161d] text-slate-300 border-[#232a34]"
                    }`}
                  >
                    {b.label}
                  </button>
                ))}
                <button
                  type="button"
                  aria-label="Decrease brush radius"
                  onClick={() => stepBrushRadius(-8)}
                  className="min-h-[44px] min-w-[44px] bg-[#141922] border border-[#28313d] rounded-none"
                >
                  -R
                </button>
                <span className="px-1 text-slate-300">{brushRadius}m</span>
                <button
                  type="button"
                  aria-label="Increase brush radius"
                  onClick={() => stepBrushRadius(8)}
                  className="min-h-[44px] min-w-[44px] bg-[#141922] border border-[#28313d] rounded-none"
                >
                  +R
                </button>
              </div>
            )}

            {tool === "c12" && !isPlanet && (
              <div className="flex flex-wrap items-center gap-1">
                {C12_MODE_ITEMS.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setC12BuildMode(m.id)}
                    className={`min-h-[44px] px-2.5 border rounded-none whitespace-nowrap ${
                      c12BuildMode === m.id
                        ? "bg-[#1e293b] text-amber-300 border-amber-500/70"
                        : "bg-[#11161d] text-slate-300 border-[#232a34]"
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
                {c12BuildMode === "city" && (
                  <>
                    <select
                      aria-label="Split-Grammar city generator preset"
                      value={cityPreset}
                      onChange={(e) => setCityPreset(e.target.value as CityPresetId)}
                      className="min-h-[44px] px-2 bg-[#12171f] text-sky-300 border border-[#28313d] rounded-none"
                    >
                      {CITY_PRESET_ORDER.map((p) => (
                        <option key={p} value={p}>
                          {CITY_PRESET_LABELS[p]}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      aria-pressed={rciSnapRoadYaw}
                      onClick={() => setRciSnapRoadYaw(!rciSnapRoadYaw)}
                      className={`min-h-[44px] px-2.5 border rounded-none whitespace-nowrap ${
                        rciSnapRoadYaw
                          ? "bg-[#1e293b] text-sky-300 border-sky-400/70"
                          : "bg-[#11161d] text-slate-400 border-[#232a34]"
                      }`}
                    >
                      Road Snap
                    </button>
                  </>
                )}
                {c12BuildMode === "tier" && (
                  <select
                    aria-label="C12 settlement tier"
                    value={c12Tier}
                    onChange={(e) => setC12Tier(e.target.value as SettlementTier)}
                    className="min-h-[44px] px-2 bg-[#12171f] text-slate-200 border border-[#28313d] rounded-none"
                  >
                    {C12_TIER_ITEMS.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.label}
                      </option>
                    ))}
                  </select>
                )}
                {c12BuildMode === "piece" && (
                  <select
                    aria-label="C12 modular socket piece"
                    value={c12PieceKind}
                    onChange={(e) => setC12PieceKind(e.target.value as PieceKind)}
                    className="min-h-[44px] px-2 bg-[#12171f] text-slate-200 border border-[#28313d] rounded-none"
                  >
                    {PIECE_KINDS.map((k) => (
                      <option key={k} value={k}>
                        {k}
                      </option>
                    ))}
                  </select>
                )}
                <button
                  type="button"
                  onClick={() => {
                    if (c12BuildMode === "city" && rciSnapRoadYaw) {
                      setRciSnapRoadYaw(false);
                    }
                    stepC12Yaw(1);
                  }}
                  className="min-h-[44px] min-w-[64px] px-2.5 bg-[#141922] text-sky-300 border border-[#28313d] rounded-none whitespace-nowrap"
                >
                  Yaw {c12Yaw * 30}°
                </button>
              </div>
            )}

            {tool === "zone" && !isPlanet && (
              <div className="flex flex-col gap-1.5">
                <div className="grid grid-cols-3 gap-1">
                  {RCI_ARCHETYPE_ITEMS.map((arch) => {
                    const active = rciArchetype === arch.id;
                    return (
                      <button
                        key={arch.id}
                        type="button"
                        onClick={() => setRciArchetype(arch.id)}
                        className={`min-h-[44px] px-2 border rounded-none whitespace-nowrap flex items-center justify-center gap-1.5 ${
                          active
                            ? `bg-[#1e293b] ${arch.activeTextClass} ${arch.activeBorderClass}`
                            : "bg-[#11161d] text-slate-300 border-[#232a34]"
                        }`}
                      >
                        <span
                          className={`inline-block w-2 h-2 ${arch.swatchClass} shrink-0`}
                          aria-hidden="true"
                        />
                        <span className="truncate">{arch.label}</span>
                      </button>
                    );
                  })}
                </div>
                <div className="flex flex-wrap items-center gap-1">
                  <select
                    aria-label="RCI district style"
                    value={rciStyle}
                    onChange={(e) => setRciStyle(e.target.value as RciStyleFilter)}
                    className="min-h-[44px] flex-1 min-w-[140px] px-2 bg-[#12171f] text-slate-200 border border-[#28313d] rounded-none"
                  >
                    {RCI_STYLE_OPTIONS[rciArchetype].map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    aria-pressed={rciSnapRoadYaw}
                    onClick={() => setRciSnapRoadYaw(!rciSnapRoadYaw)}
                    className={`min-h-[44px] px-2.5 border rounded-none whitespace-nowrap ${
                      rciSnapRoadYaw
                        ? "bg-[#1e293b] text-sky-300 border-sky-400/70"
                        : "bg-[#11161d] text-slate-400 border-[#232a34]"
                    }`}
                  >
                    Road Snap
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (rciSnapRoadYaw) setRciSnapRoadYaw(false);
                      stepC12Yaw(1);
                    }}
                    className="min-h-[44px] min-w-[64px] px-2.5 bg-[#141922] text-sky-300 border border-[#28313d] rounded-none whitespace-nowrap"
                  >
                    Yaw {c12Yaw * 30}°
                  </button>
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => glbInputRef.current?.click()}
                className="min-h-[44px] min-w-[84px] px-3 bg-[#141922] text-slate-200 border border-[#28313d] rounded-none whitespace-nowrap"
              >
                Load .GLB
              </button>
              <select
                aria-label="Public GLB asset library"
                value=""
                onChange={(e) => handleCatalogPick(e.target.value)}
                className="min-h-[44px] flex-1 min-w-[140px] px-2 bg-[#12171f] text-sky-300 border border-[#28313d] rounded-none"
              >
                <option value="">GLB Library (/assets/glb/)...</option>
                {CURATED_PUBLIC_GLB_CATALOG.map((item) => (
                  <option key={item.fileName} value={item.fileName}>
                    {item.label}
                  </option>
                ))}
              </select>
            </div>
          </div>
        )}

        {/* Persistent Compact Mobile Bottom Bar (2 rows x 44px + 12px padding/gap = 100px <= 15% of 844px) */}
        <div
          data-testid="mobile-control-dock"
          className="w-full px-1.5 py-1 bg-[#0b0e12] text-slate-200 border-t border-[#232a34] text-xs font-mono tabular-nums flex flex-col gap-1"
        >
          <div className="flex items-center gap-1">
            {tool === "play" ? (
              <>
                {(["car", "boat", "foot"] as DriveMode[]).map((dm) => {
                  const disabled = dm === "boat" && !hasWater;
                  const active = driveMode === dm;
                  const lbl = dm === "car" ? "Car" : dm === "boat" ? "Boat" : "Foot";
                  return (
                    <button
                      key={dm}
                      type="button"
                      disabled={disabled}
                      onClick={() => setDriveMode(dm)}
                      className={`min-h-[44px] min-w-[52px] px-2 border rounded-none whitespace-nowrap shrink-0 ${
                        disabled
                          ? "bg-[#0d1117] text-slate-600 border-[#1a2028]"
                          : active
                            ? "bg-[#1e293b] text-amber-300 border-amber-500/70"
                            : "bg-[#11161d] text-slate-300 border-[#232a34]"
                      }`}
                    >
                      {lbl}
                    </button>
                  );
                })}
                <span
                  ref={(el) => {
                    vehicleTelemetrySink.speedEl = el;
                  }}
                  className="flex-1 text-center text-sky-300 truncate"
                >
                  0 km/h
                </span>
                <button
                  type="button"
                  onClick={() => setMobileDrawerOpen((v) => !v)}
                  aria-expanded={mobileDrawerOpen}
                  className="min-h-[44px] min-w-[56px] px-2 bg-[#141922] text-slate-200 border border-[#28313d] rounded-none whitespace-nowrap shrink-0"
                >
                  Setup
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => setReticleAimEnabled(!reticleAimEnabled)}
                  aria-pressed={reticleAimEnabled}
                  className={`min-h-[44px] min-w-[50px] px-2 border rounded-none whitespace-nowrap shrink-0 ${
                    reticleAimEnabled
                      ? "bg-[#1e293b] text-sky-300 border-sky-400/70"
                      : "bg-[#11161d] text-slate-400 border-[#232a34]"
                  }`}
                >
                  Aim
                </button>

                <div className="flex-1 min-w-0 px-1 flex flex-col justify-center leading-tight">
                  <span
                    ref={(el) => {
                      reticleReadoutSink.coordsEl = el;
                    }}
                    className="text-[11px] text-slate-300 truncate"
                  >
                    Center Aim Ready
                  </span>
                  <span
                    ref={(el) => {
                      reticleReadoutSink.statusEl = el;
                    }}
                    className="text-[10px] text-sky-300 truncate"
                  >
                    1-Finger Orbit · 2-Finger Pan
                  </span>
                </div>

                {canReticleApply && (
                  <button
                    type="button"
                    onClick={() => {
                      if (tool === "road" && spurPointCount >= 2) {
                        reticleReadoutSink.commitSplineSpur?.();
                      } else {
                        reticleReadoutSink.triggerCenterAction?.();
                      }
                    }}
                    className="min-h-[44px] min-w-[68px] px-2.5 bg-[#1e293b] text-amber-300 border border-amber-500/80 rounded-none whitespace-nowrap shrink-0"
                  >
                    {applyLabel}
                  </button>
                )}

                <button
                  type="button"
                  disabled={opsCount === 0}
                  onClick={undoLastOp}
                  className={`min-h-[44px] min-w-[50px] px-2 border rounded-none whitespace-nowrap shrink-0 ${
                    opsCount === 0
                      ? "bg-[#0d1117] text-slate-600 border-[#1a2028]"
                      : "bg-[#141922] text-slate-200 border-[#28313d]"
                  }`}
                >
                  Undo
                </button>

                <button
                  type="button"
                  onClick={() => setMobileDrawerOpen((v) => !v)}
                  aria-expanded={mobileDrawerOpen}
                  className="min-h-[44px] min-w-[54px] px-2 bg-[#141922] text-slate-200 border border-[#28313d] rounded-none whitespace-nowrap shrink-0"
                >
                  Setup
                </button>
              </>
            )}
          </div>

          <div className="grid grid-cols-7 gap-0.5">
            {TOOL_ITEMS.map((item) => {
              const disabled = isPlanet && item.id !== "view" && item.id !== "play";
              const active = tool === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  disabled={disabled}
                  onClick={() => setTool(item.id)}
                  className={`min-h-[44px] min-w-0 px-0.5 text-[11px] tracking-tight border transition-colors rounded-none whitespace-nowrap ${
                    disabled
                      ? "bg-[#0d1117] text-slate-600 border-[#1a2028]"
                      : active
                        ? "bg-[#1e293b] text-white border-sky-400/80"
                        : "bg-[#11161d] text-slate-400 border-[#232a34]"
                  }`}
                >
                  {item.shortLabel}
                </button>
              );
            })}
          </div>
        </div>
      </div>
    );
  }

  /* ── Desktop Full-Viewport World-Builder Operator Console (>= 768px) ─────── */
  return (
    <div className="fixed bottom-3 left-1/2 -translate-x-1/2 z-20 w-max max-w-[96vw] pointer-events-auto select-none flex flex-col items-center gap-1">
      <input
        ref={glbInputRef}
        type="file"
        accept=".glb,.gltf"
        onChange={handleFileChange}
        className="hidden"
        aria-label="Import Khronos GLB Asset"
      />

      {stagedGlb && (
        <SiGlbGateInspector
          staged={stagedGlb}
          customCount={customSilos.length}
          compact={false}
        />
      )}

      {/* Contextual Sub-Bar: Island Landmarks | Terrain Sculpt | Koota Crater | @khr3/roads | @khr3/c12 */}
      {!isPlanet &&
        tool !== "play" &&
        (mode === "island" || tool !== "view" || reticleAimEnabled || Boolean(lastImportNote)) && (
        <div
          aria-label="World builder tool parameters"
          className="flex flex-wrap items-center justify-center gap-1.5 px-2.5 py-1 bg-[#0b0e12] text-slate-200 border border-[#232a34] text-xs font-mono tabular-nums rounded-none"
        >
          {mode === "island" && tool === "view" && (
            <>
              <span className="text-slate-400 whitespace-nowrap">Focus</span>
              {ISLAND_FOCUS_ITEMS.map((item) => {
                const active = islandFocus === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setIslandFocus(item.id)}
                    className={`px-2 py-0.5 border transition-colors whitespace-nowrap shrink-0 ${
                      active
                        ? "bg-[#1e293b] text-sky-300 border-sky-400/70"
                        : "bg-[#11161d] text-slate-400 border-[#232a34] hover:text-slate-100"
                    }`}
                  >
                    {item.label}
                  </button>
                );
              })}
            </>
          )}

          {tool === "sculpt" && (
            <>
              <span className="text-slate-400 whitespace-nowrap">Terrain Brush</span>
              {VALHEIM_BRUSH_ITEMS.map((b) => (
                <button
                  key={b.id}
                  type="button"
                  onClick={() => setSculptMode(b.id)}
                  className={`px-2 py-0.5 border transition-colors whitespace-nowrap shrink-0 ${
                    sculptMode === b.id
                      ? "bg-[#1e293b] text-amber-300 border-amber-500/70"
                      : "bg-[#11161d] text-slate-400 border-[#232a34] hover:text-slate-100"
                  }`}
                >
                  {b.label}
                </button>
              ))}
              <span className="text-[#28313d]" aria-hidden="true">
                |
              </span>
              <span className="text-slate-300 whitespace-nowrap">R:{brushRadius}m</span>
              <button
                type="button"
                aria-label="Decrease terrain brush radius"
                onClick={() => stepBrushRadius(-8)}
                className="px-2 py-0.5 bg-[#141922] border border-[#28313d] hover:text-white rounded-none"
              >
                -
              </button>
              <button
                type="button"
                aria-label="Increase terrain brush radius"
                onClick={() => stepBrushRadius(8)}
                className="px-2 py-0.5 bg-[#141922] border border-[#28313d] hover:text-white rounded-none"
              >
                +
              </button>
            </>
          )}

          {tool === "crater" && (
            <>
              <span className="text-orange-300 whitespace-nowrap">
                Koota Crater &amp; C12 Collapse
              </span>
              <span className="text-slate-300 whitespace-nowrap">R:{brushRadius}m</span>
              <button
                type="button"
                aria-label="Decrease crater blast radius"
                onClick={() => stepBrushRadius(-8)}
                className="px-2 py-0.5 bg-[#141922] border border-[#28313d] hover:text-white rounded-none"
              >
                -
              </button>
              <button
                type="button"
                aria-label="Increase crater blast radius"
                onClick={() => stepBrushRadius(8)}
                className="px-2 py-0.5 bg-[#141922] border border-[#28313d] hover:text-white rounded-none"
              >
                +
              </button>
            </>
          )}

          {tool === "road" && (
            <>
              <span className="text-slate-400 whitespace-nowrap">@khr3/roads</span>
              <span className="text-slate-300 whitespace-nowrap">
                Drag nodes or click waypoints
              </span>
              <button
                type="button"
                disabled={spurPointCount < 2}
                onClick={() => reticleReadoutSink.commitSplineSpur?.()}
                className={`px-2 py-0.5 border rounded-none whitespace-nowrap shrink-0 ${
                  spurPointCount < 2
                    ? "bg-[#0d1117] text-slate-600 border-[#1a2028] cursor-not-allowed"
                    : "bg-[#1e293b] text-amber-300 border-amber-500/70 hover:text-white"
                }`}
              >
                Build Spur ({spurPointCount})
              </button>
              {spurPointCount > 0 && (
                <button
                  type="button"
                  onClick={() => reticleReadoutSink.clearSplineSpur?.()}
                  className="px-2 py-0.5 bg-[#141922] text-slate-300 border border-[#28313d] hover:text-white rounded-none whitespace-nowrap shrink-0"
                >
                  Clear
                </button>
              )}
            </>
          )}

          {tool === "c12" && (
            <>
              <span className="text-slate-400 whitespace-nowrap">@khr3/c12</span>
              {C12_MODE_ITEMS.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setC12BuildMode(m.id)}
                  className={`px-2 py-0.5 border rounded-none whitespace-nowrap shrink-0 ${
                    c12BuildMode === m.id
                      ? "bg-[#1f2937] text-amber-300 border-amber-500/70"
                      : "bg-[#11161d] text-slate-400 border-[#232a34] hover:text-slate-200"
                  }`}
                >
                  {m.label}
                </button>
              ))}

              {c12BuildMode === "city" && (
                <>
                  <div className="flex items-center gap-0.5 shrink-0">
                    {CITY_PRESET_ORDER.map((p) => (
                      <button
                        key={p}
                        type="button"
                        onClick={() => setCityPreset(p)}
                        className={`px-2 py-0.5 border rounded-none whitespace-nowrap shrink-0 ${
                          cityPreset === p
                            ? "bg-[#1e293b] text-sky-300 border-sky-400/70"
                            : "bg-[#11161d] text-slate-400 border-[#232a34] hover:text-slate-200"
                        }`}
                      >
                        {CITY_PRESET_LABELS[p]}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    aria-pressed={rciSnapRoadYaw}
                    onClick={() => setRciSnapRoadYaw(!rciSnapRoadYaw)}
                    className={`px-2 py-0.5 border rounded-none whitespace-nowrap shrink-0 ${
                      rciSnapRoadYaw
                        ? "bg-[#1e293b] text-sky-300 border-sky-400/70"
                        : "bg-[#11161d] text-slate-400 border-[#232a34] hover:text-slate-200"
                    }`}
                  >
                    Road Snap
                  </button>
                </>
              )}

              {c12BuildMode === "tier" && (
                <select
                  aria-label="C12 settlement tier"
                  value={c12Tier}
                  onChange={(e) => setC12Tier(e.target.value as SettlementTier)}
                  className="px-1.5 py-0.5 bg-[#12171f] text-sky-300 border border-[#28313d] focus:outline-none focus:border-sky-400 text-xs font-mono rounded-none"
                >
                  {C12_TIER_ITEMS.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.label}
                    </option>
                  ))}
                </select>
              )}

              {c12BuildMode === "piece" && (
                <select
                  aria-label="C12 modular socket piece"
                  value={c12PieceKind}
                  onChange={(e) => setC12PieceKind(e.target.value as PieceKind)}
                  className="px-1.5 py-0.5 bg-[#12171f] text-sky-300 border border-[#28313d] focus:outline-none focus:border-sky-400 text-xs font-mono rounded-none"
                >
                  {PIECE_KINDS.map((k) => (
                    <option key={k} value={k}>
                      {k}
                    </option>
                  ))}
                </select>
              )}

              {c12BuildMode === "zone" && (
                <div className="flex items-center gap-0.5 shrink-0">
                  {FACILITY_ZONE_ITEMS.map((z) => (
                    <button
                      key={z.id}
                      type="button"
                      onClick={() => setZonePreset(z.id)}
                      className={`px-2 py-0.5 border rounded-none whitespace-nowrap shrink-0 ${
                        zonePreset === z.id
                          ? "bg-[#1e293b] text-sky-300 border-sky-400/70"
                          : "bg-[#11161d] text-slate-400 border-[#232a34] hover:text-slate-200"
                      }`}
                    >
                      {z.label}
                    </button>
                  ))}
                </div>
              )}

              <button
                type="button"
                onClick={() => {
                  if (c12BuildMode === "city" && rciSnapRoadYaw) {
                    setRciSnapRoadYaw(false);
                  }
                  stepC12Yaw(1);
                }}
                className="px-2 py-0.5 bg-[#141922] text-sky-300 border border-[#28313d] hover:text-white rounded-none whitespace-nowrap shrink-0"
              >
                Yaw {c12Yaw * 30}° [Q/E]
              </button>
            </>
          )}

          {tool === "zone" && (
            <>
              <span className="text-slate-400 whitespace-nowrap">C12 RCI Zone</span>
              {RCI_ARCHETYPE_ITEMS.map((arch) => {
                const active = rciArchetype === arch.id;
                return (
                  <button
                    key={arch.id}
                    type="button"
                    onClick={() => setRciArchetype(arch.id)}
                    className={`px-2 py-0.5 border transition-colors rounded-none whitespace-nowrap shrink-0 flex items-center gap-1.5 ${
                      active
                        ? `bg-[#1e293b] ${arch.activeTextClass} ${arch.activeBorderClass}`
                        : "bg-[#11161d] text-slate-400 border-[#232a34] hover:text-slate-200"
                    }`}
                  >
                    <span
                      className={`inline-block w-2 h-2 ${arch.swatchClass} shrink-0`}
                      aria-hidden="true"
                    />
                    <span>{arch.label}</span>
                  </button>
                );
              })}

              <select
                aria-label="RCI district style"
                value={rciStyle}
                onChange={(e) => setRciStyle(e.target.value as RciStyleFilter)}
                className="px-1.5 py-0.5 bg-[#12171f] text-sky-300 border border-[#28313d] focus:outline-none focus:border-sky-400 text-xs font-mono rounded-none"
              >
                {RCI_STYLE_OPTIONS[rciArchetype].map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.label}
                  </option>
                ))}
              </select>

              <button
                type="button"
                aria-pressed={rciSnapRoadYaw}
                onClick={() => setRciSnapRoadYaw(!rciSnapRoadYaw)}
                className={`px-2 py-0.5 border rounded-none whitespace-nowrap shrink-0 ${
                  rciSnapRoadYaw
                    ? "bg-[#1e293b] text-sky-300 border-sky-400/70"
                    : "bg-[#11161d] text-slate-400 border-[#232a34] hover:text-slate-200"
                }`}
              >
                Road Snap
              </button>

              <button
                type="button"
                onClick={() => {
                  if (rciSnapRoadYaw) setRciSnapRoadYaw(false);
                  stepC12Yaw(1);
                }}
                className="px-2 py-0.5 bg-[#141922] text-sky-300 border border-[#28313d] hover:text-white rounded-none whitespace-nowrap shrink-0"
              >
                Yaw {c12Yaw * 30}° [Q/E]
              </button>
            </>
          )}

          {reticleAimEnabled && (
            <>
              <span className="text-[#28313d]" aria-hidden="true">
                |
              </span>
              <span
                ref={(el) => {
                  reticleReadoutSink.coordsEl = el;
                }}
                className="text-slate-300 whitespace-nowrap"
              />
              <span className="text-slate-600" aria-hidden="true">
                ·
              </span>
              <span
                ref={(el) => {
                  reticleReadoutSink.statusEl = el;
                }}
                className="text-sky-300 whitespace-nowrap"
              />
              {tool !== "view" && (
                <button
                  type="button"
                  onClick={() => reticleReadoutSink.triggerCenterAction?.()}
                  className="px-2 py-0.5 bg-[#1e293b] text-amber-300 border border-amber-500/70 hover:text-white rounded-none whitespace-nowrap shrink-0"
                >
                  Apply at Reticle
                </button>
              )}
            </>
          )}

          {lastImportNote && (
            <>
              <span className="text-slate-600" aria-hidden="true">
                ·
              </span>
              <span className="text-emerald-300 whitespace-nowrap">{lastImportNote}</span>
            </>
          )}
        </div>
      )}

      {/* Play Mode Environment Traversal Strip (Road Car · Marina Boat · On Foot · Mounted Custom Craft) */}
      {tool === "play" && (
        <div
          aria-label="Environment traversal rigs"
          className="flex flex-wrap items-center justify-center gap-1.5 px-2.5 py-1 bg-[#0b0e12] text-slate-200 border border-[#232a34] text-xs font-mono tabular-nums rounded-none"
        >
          <span className="text-slate-400 whitespace-nowrap">Traversal</span>
          <button
            type="button"
            onClick={(e) => {
              e.currentTarget.blur();
              setDriveMode("car");
            }}
            className={`px-2 py-0.5 border transition-colors whitespace-nowrap shrink-0 ${
              pilotedCraftId === "garage_car"
                ? "bg-[#1e293b] text-amber-300 border-amber-500/70"
                : "bg-[#11161d] text-slate-300 border-[#232a34] hover:text-white"
            }`}
          >
            Road Car
          </button>

          <button
            type="button"
            disabled={!hasWater}
            onClick={(e) => {
              e.currentTarget.blur();
              setDriveMode("boat");
            }}
            className={`px-2 py-0.5 border transition-colors whitespace-nowrap shrink-0 ${
              !hasWater
                ? "bg-[#0d1117] text-slate-600 border-[#1a2028] cursor-not-allowed"
                : pilotedCraftId === "marina_boat"
                  ? "bg-[#1e293b] text-amber-300 border-amber-500/70"
                  : "bg-[#11161d] text-slate-300 border-[#232a34] hover:text-white"
            }`}
          >
            Marina Boat
          </button>

          <button
            type="button"
            onClick={(e) => {
              e.currentTarget.blur();
              setDriveMode("foot");
            }}
            className={`px-2 py-0.5 border transition-colors whitespace-nowrap shrink-0 ${
              pilotedCraftId === "foot"
                ? "bg-[#1e293b] text-amber-300 border-amber-500/70"
                : "bg-[#11161d] text-slate-300 border-[#232a34] hover:text-white"
            }`}
          >
            On Foot
          </button>

          {customBoardable.map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={(e) => {
                e.currentTarget.blur();
                setPilotedCraft(
                  c.id,
                  c.classification.silo === "marina" ? "boat" : "car",
                  c.classification.silo,
                );
              }}
              className={`px-2 py-0.5 border transition-colors whitespace-nowrap shrink-0 ${
                pilotedCraftId === c.id
                  ? "bg-[#1e293b] text-sky-300 border-sky-400/70"
                  : "bg-[#11161d] text-slate-300 border-[#232a34] hover:text-white"
              }`}
            >
              {c.label}
            </button>
          ))}

          <button
            type="button"
            onClick={(e) => {
              e.currentTarget.blur();
              vehicleTelemetrySink.boardOrExitNearest?.();
            }}
            className="px-2 py-0.5 bg-[#141922] text-sky-300 border border-[#28313d] hover:text-white whitespace-nowrap shrink-0"
          >
            {pilotedCraftId === "foot" ? "Board [E]" : "Exit [E]"}
          </button>

          {driveMode === "car" && (
            <>
              <span className="text-[#28313d]" aria-hidden="true">
                |
              </span>
              <select
                aria-label="Garage vehicle chassis"
                value={garageChassisId}
                onChange={(e) => {
                  setGarageChassisId(e.target.value);
                  e.currentTarget.blur();
                }}
                className="px-1.5 py-0.5 bg-[#12171f] text-slate-200 border border-[#28313d] focus:outline-none focus:border-amber-400 text-xs font-mono rounded-none"
              >
                {GARAGE_CHASSIS_OPTIONS.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label}
                  </option>
                ))}
              </select>
              <select
                aria-label="Ecctrl dynamics curve preset"
                value={garageSetupId}
                onChange={(e) => {
                  setGarageSetupId(e.target.value as GarageSetupPresetId);
                  e.currentTarget.blur();
                }}
                className="px-1.5 py-0.5 bg-[#12171f] text-amber-300 border border-[#28313d] focus:outline-none focus:border-amber-400 text-xs font-mono rounded-none"
              >
                {GARAGE_SETUP_ORDER.map((id) => (
                  <option key={id} value={id}>
                    {GARAGE_SETUP_PRESETS[id].label}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={(e) => {
                  e.currentTarget.blur();
                  vehicleTelemetrySink.toggleDoors?.();
                }}
                className="px-2 py-0.5 bg-[#141922] text-slate-200 border border-[#28313d] hover:text-white whitespace-nowrap shrink-0"
              >
                Doors [O]
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.currentTarget.blur();
                  vehicleTelemetrySink.toggleHood?.();
                }}
                className="px-2 py-0.5 bg-[#141922] text-slate-200 border border-[#28313d] hover:text-white whitespace-nowrap shrink-0"
              >
                Hood [U]
              </button>
            </>
          )}

          {pilotedCraftId === "foot" && (
            <span
              ref={(el) => {
                vehicleTelemetrySink.promptEl = el;
              }}
              className="text-sky-300 whitespace-nowrap"
            />
          )}

          {lastImportNote && (
            <>
              <span className="text-slate-600" aria-hidden="true">
                ·
              </span>
              <span className="text-emerald-300 whitespace-nowrap">{lastImportNote}</span>
            </>
          )}
        </div>
      )}

      {/* Primary Desktop Operator Row */}
      <div className="flex flex-wrap items-center justify-center gap-1 px-1.5 py-1 bg-[#0b0e12] text-slate-200 border border-[#232a34] text-xs font-mono tabular-nums rounded-none">
        <div className="flex items-center gap-1 shrink-0">
          <label htmlFor="khr3-seed-input" className="text-slate-400">
            Seed
          </label>
          <input
            id="khr3-seed-input"
            type="text"
            value={seed}
            maxLength={8}
            spellCheck={false}
            onChange={(e) => setSeed(e.target.value, true)}
            className="w-[78px] px-1 py-0.5 bg-[#12171f] text-amber-300 border border-[#28313d] focus:outline-none focus:border-amber-400 text-xs font-mono tracking-wider rounded-none"
          />
          <button
            type="button"
            onClick={rerollSeed}
            className="px-1.5 py-0.5 bg-[#141922] text-slate-300 border border-[#28313d] hover:text-white hover:border-slate-500 transition-colors rounded-none whitespace-nowrap shrink-0"
          >
            Rnd
          </button>
        </div>

        <span className="text-[#28313d]" aria-hidden="true">
          |
        </span>

        <div className="flex items-center gap-0.5 shrink-0">
          {TOPOLOGY_ITEMS.map((item) => {
            const active = mode === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setMode(item.id);
                  if (item.id === "planet" && tool !== "view" && tool !== "play") {
                    setTool("play");
                  }
                }}
                className={`px-1.5 py-0.5 border transition-colors rounded-none whitespace-nowrap shrink-0 ${
                  active
                    ? "bg-[#1f2937] text-amber-300 border-amber-500/70"
                    : "bg-[#11161d] text-slate-400 border-[#232a34] hover:text-slate-200"
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </div>

        <span className="text-[#28313d]" aria-hidden="true">
          |
        </span>

        <div className="flex items-center gap-0.5 shrink-0">
          {TOOL_ITEMS.map((item) => {
            const disabled = isPlanet && item.id !== "view" && item.id !== "play";
            const active = tool === item.id;
            return (
              <button
                key={item.id}
                type="button"
                disabled={disabled}
                onClick={() => setTool(item.id)}
                className={`px-1.5 py-0.5 border transition-colors rounded-none whitespace-nowrap shrink-0 ${
                  disabled
                    ? "bg-[#0d1117] text-slate-600 border-[#1a2028] cursor-not-allowed"
                    : active
                      ? "bg-[#1e293b] text-white border-sky-400/80"
                      : "bg-[#11161d] text-slate-400 border-[#232a34] hover:text-slate-200"
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </div>

        {tool === "play" && (
          <>
            <span className="text-[#28313d]" aria-hidden="true">
              |
            </span>
            <div className="flex items-center gap-1.5 shrink-0">
              <span
                ref={(el) => {
                  vehicleTelemetrySink.speedEl = el;
                }}
                className="text-sky-300 whitespace-nowrap"
              >
                0 km/h
              </span>

              {driveMode === "car" && (
                <>
                  <span className="text-slate-600" aria-hidden="true">
                    ·
                  </span>
                  <span
                    ref={(el) => {
                      vehicleTelemetrySink.gearEl = el;
                    }}
                    className="text-amber-300 whitespace-nowrap"
                  >
                    GN
                  </span>
                  <span className="text-slate-600" aria-hidden="true">
                    ·
                  </span>
                  <span
                    ref={(el) => {
                      vehicleTelemetrySink.rpmEl = el;
                    }}
                    className="text-slate-300 whitespace-nowrap"
                  >
                    850 RPM
                  </span>
                  <span className="text-slate-600" aria-hidden="true">
                    ·
                  </span>
                  <span
                    ref={(el) => {
                      vehicleTelemetrySink.slipEl = el;
                    }}
                    className="text-slate-400 whitespace-nowrap"
                  >
                    Slip 0%
                  </span>
                  <span className="text-slate-600" aria-hidden="true">
                    ·
                  </span>
                  <span
                    ref={(el) => {
                      vehicleTelemetrySink.surfaceEl = el;
                    }}
                    className="text-slate-400 whitespace-nowrap"
                  >
                    Dry Tarmac Slick
                  </span>
                </>
              )}
            </div>
          </>
        )}

        <span className="text-[#28313d]" aria-hidden="true">
          |
        </span>

        <div className="flex items-center gap-0.5 shrink-0">
          <button
            type="button"
            onClick={() => glbInputRef.current?.click()}
            className="px-1.5 py-0.5 bg-[#141922] text-slate-300 border border-[#28313d] hover:text-white rounded-none whitespace-nowrap shrink-0"
          >
            Import
          </button>

          <select
            aria-label="Public GLB asset library"
            value=""
            onChange={(e) => {
              handleCatalogPick(e.target.value);
              e.currentTarget.blur();
            }}
            className="w-[104px] px-1 py-0.5 bg-[#12171f] text-sky-300 border border-[#28313d] focus:outline-none focus:border-sky-400 text-xs font-mono rounded-none"
          >
            <option value="">GLB Assets</option>
            {CURATED_PUBLIC_GLB_CATALOG.map((item) => (
              <option key={item.fileName} value={item.fileName}>
                {item.label}
              </option>
            ))}
          </select>

          {!isPlanet && tool !== "play" && (
            <button
              type="button"
              onClick={() => setReticleAimEnabled(!reticleAimEnabled)}
              aria-pressed={reticleAimEnabled}
              className={`px-1.5 py-0.5 border rounded-none whitespace-nowrap shrink-0 ${
                reticleAimEnabled
                  ? "bg-[#1e293b] text-sky-300 border-sky-400/70"
                  : "bg-[#141922] text-slate-400 border-[#28313d] hover:text-white"
              }`}
            >
              Aim
            </button>
          )}

          {!isPlanet && (
            <button
              type="button"
              onClick={() => setStrictNoFog(!strictNoFog)}
              aria-pressed={strictNoFog}
              title={strictNoFog ? "Strict NOFOG active (0..420 km zero fog)" : "Horizon Rim Blend active (115..340 km)"}
              className={`px-1.5 py-0.5 border rounded-none whitespace-nowrap shrink-0 ${
                strictNoFog
                  ? "bg-[#1e293b] text-emerald-300 border-emerald-400/70"
                  : "bg-[#141922] text-slate-400 border-[#28313d] hover:text-white"
              }`}
            >
              {strictNoFog ? "NOFOG" : "Rim"}
            </button>
          )}

          {!isPlanet && (
            <button
              type="button"
              onClick={triggerGlbExport}
              className="px-1.5 py-0.5 bg-[#141922] text-slate-300 border border-[#28313d] hover:text-white rounded-none whitespace-nowrap shrink-0"
            >
              Export
            </button>
          )}

          <button
            type="button"
            disabled={opsCount === 0}
            onClick={undoLastOp}
            className={`px-1.5 py-0.5 border rounded-none whitespace-nowrap shrink-0 ${
              opsCount === 0
                ? "bg-[#0d1117] text-slate-600 border-[#1a2028] cursor-not-allowed"
                : "bg-[#141922] text-slate-300 border-[#28313d] hover:text-white"
            }`}
          >
            Undo
          </button>

          <span className="px-0.5 text-slate-400 whitespace-nowrap">
            {wsConnected ? `${peerCount}/8` : "Local"}
          </span>

          <button
            type="button"
            aria-label="Hide Controls [H]"
            onClick={toggleHudCollapsed}
            className="px-1.5 py-0.5 bg-[#141922] text-slate-400 border border-[#28313d] hover:text-white rounded-none whitespace-nowrap shrink-0"
          >
            [H]
          </button>
        </div>
      </div>
    </div>
  );
}
