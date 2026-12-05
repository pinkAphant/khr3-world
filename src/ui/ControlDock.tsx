import React, { useEffect } from "react";
import { ISLAND_CAMERA_PRESETS, type IslandFocusId } from "../core/kolmogorov";
import { useEditorStore, vehicleTelemetrySink, type EditorTool } from "../ecs/world";
import type { MapTopology, ZoneCode } from "../types/protocol";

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

const TOOL_ITEMS: Array<{ id: EditorTool; label: string }> = [
  { id: "view", label: "1 Cam" },
  { id: "raise", label: "2 +H" },
  { id: "lower", label: "3 -H" },
  { id: "road", label: "4 Spline" },
  { id: "zone", label: "5 C12" },
  { id: "play", label: "6 Play" },
];

const ZONE_ITEMS: Array<{ id: ZoneCode; label: string }> = [
  { id: "C12", label: "C12 Lot" },
  { id: "BUNKER", label: "Garage" },
  { id: "KHR3-C12", label: "Portal" },
  { id: "SHAFT", label: "Shaft" },
];

export function ControlDock() {
  const seed = useEditorStore((s) => s.seed);
  const mode = useEditorStore((s) => s.mode);
  const tool = useEditorStore((s) => s.tool);
  const driveMode = useEditorStore((s) => s.driveMode);
  const islandFocus = useEditorStore((s) => s.islandFocus);
  const brushRadius = useEditorStore((s) => s.brushRadius);
  const zonePreset = useEditorStore((s) => s.zonePreset);
  const c12Yaw = useEditorStore((s) => s.c12Yaw);
  const opsCount = useEditorStore((s) => s.ops.length);
  const peerCount = useEditorStore((s) => s.peerCount);
  const wsConnected = useEditorStore((s) => s.wsConnected);
  const hudCollapsed = useEditorStore((s) => s.hudCollapsed);

  const setSeed = useEditorStore((s) => s.setSeed);
  const rerollSeed = useEditorStore((s) => s.rerollSeed);
  const setMode = useEditorStore((s) => s.setMode);
  const setTool = useEditorStore((s) => s.setTool);
  const cycleDriveMode = useEditorStore((s) => s.cycleDriveMode);
  const setIslandFocus = useEditorStore((s) => s.setIslandFocus);
  const setZonePreset = useEditorStore((s) => s.setZonePreset);
  const stepC12Yaw = useEditorStore((s) => s.stepC12Yaw);
  const stepBrushRadius = useEditorStore((s) => s.stepBrushRadius);
  const undoLastOp = useEditorStore((s) => s.undoLastOp);
  const toggleHudCollapsed = useEditorStore((s) => s.toggleHudCollapsed);
  const triggerGlbExport = useEditorStore((s) => s.triggerGlbExport);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (document.activeElement?.tagName === "INPUT") return;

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
          if (st.mode !== "planet") setTool("raise");
          break;
        case "Digit3":
          if (st.mode !== "planet") setTool("lower");
          break;
        case "Digit4":
          if (st.mode !== "planet" && st.mode !== "highway") {
            setTool("road");
          }
          break;
        case "Digit5":
          if (st.mode !== "planet") setTool("zone");
          break;
        case "Digit6":
          setTool("play");
          break;
        case "KeyQ":
          if (st.tool === "zone") stepC12Yaw(-1);
          break;
        case "KeyE":
          if (st.tool === "zone") stepC12Yaw(1);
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
  }, [setTool, stepBrushRadius, stepC12Yaw, toggleHudCollapsed, undoLastOp]);

  if (hudCollapsed) {
    return (
      <div className="fixed bottom-3 left-1/2 -translate-x-1/2 z-20 pointer-events-auto">
        <button
          type="button"
          onClick={toggleHudCollapsed}
          className="px-3 py-1.5 bg-[#0b0e12] text-slate-300 border border-[#232a34] text-xs font-mono tabular-nums hover:text-white hover:border-slate-500 transition-colors rounded-none whitespace-nowrap"
        >
          Console [H]
        </button>
      </div>
    );
  }

  const isPlanet = mode === "planet";

  return (
    <div className="fixed bottom-3 left-1/2 -translate-x-1/2 z-20 w-max max-w-[96vw] pointer-events-auto select-none flex flex-col items-center gap-1">
      {mode === "island" && tool !== "play" && (
        <div
          aria-label="Island biome camera views"
          className="flex items-center gap-1 px-2 py-1 bg-[#0b0e12] text-slate-200 border border-[#232a34] text-xs font-mono tabular-nums"
        >
          <span className="text-slate-400 px-1 whitespace-nowrap">Focus</span>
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
        </div>
      )}

      <div className="flex flex-wrap items-center gap-1.5 px-2.5 py-1.5 bg-[#0b0e12] text-slate-200 border border-[#232a34] text-xs font-mono tabular-nums rounded-none">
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
            className="w-[82px] px-1.5 py-1 bg-[#12171f] text-amber-300 border border-[#28313d] focus:outline-none focus:border-amber-400 text-xs font-mono tracking-wider rounded-none"
          />
          <button
            type="button"
            onClick={rerollSeed}
            className="px-2 py-1 bg-[#141922] text-slate-300 border border-[#28313d] hover:text-white hover:border-slate-500 transition-colors rounded-none whitespace-nowrap shrink-0"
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
                className={`px-2 py-1 border transition-colors rounded-none whitespace-nowrap shrink-0 ${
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
            const disabled =
              (isPlanet && item.id !== "view" && item.id !== "play") ||
              (mode === "highway" && item.id === "road");
            const active = tool === item.id;
            return (
              <button
                key={item.id}
                type="button"
                disabled={disabled}
                onClick={() => setTool(item.id)}
                className={`px-2 py-1 border transition-colors rounded-none whitespace-nowrap shrink-0 ${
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

        {(tool === "raise" || tool === "lower") && !isPlanet && (
          <>
            <span className="text-[#28313d]" aria-hidden="true">
              |
            </span>
            <div className="flex items-center gap-1 shrink-0 text-slate-300">
              <span>R:{brushRadius}m</span>
              <button
                type="button"
                onClick={() => stepBrushRadius(-8)}
                className="px-1.5 py-0.5 bg-[#141922] border border-[#28313d] hover:text-white rounded-none"
              >
                -
              </button>
              <button
                type="button"
                onClick={() => stepBrushRadius(8)}
                className="px-1.5 py-0.5 bg-[#141922] border border-[#28313d] hover:text-white rounded-none"
              >
                +
              </button>
            </div>
          </>
        )}

        {tool === "zone" && !isPlanet && (
          <>
            <span className="text-[#28313d]" aria-hidden="true">
              |
            </span>
            <div className="flex items-center gap-0.5 shrink-0">
              {ZONE_ITEMS.map((z) => (
                <button
                  key={z.id}
                  type="button"
                  onClick={() => setZonePreset(z.id)}
                  className={`px-2 py-1 border rounded-none whitespace-nowrap shrink-0 ${
                    zonePreset === z.id
                      ? "bg-[#1f2937] text-amber-300 border-amber-500/70"
                      : "bg-[#11161d] text-slate-400 border-[#232a34] hover:text-slate-200"
                  }`}
                >
                  {z.label}
                </button>
              ))}
              {zonePreset === "C12" && (
                <button
                  type="button"
                  onClick={() => stepC12Yaw(1)}
                  className="px-2 py-1 bg-[#141922] text-sky-300 border border-[#28313d] hover:text-white rounded-none whitespace-nowrap shrink-0"
                >
                  Yaw {c12Yaw * 30}° [Q/E]
                </button>
              )}
            </div>
          </>
        )}

        {tool === "play" && (
          <>
            <span className="text-[#28313d]" aria-hidden="true">
              |
            </span>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={cycleDriveMode}
                className="px-2 py-1 bg-[#1e293b] text-amber-300 border border-amber-500/60 hover:text-white rounded-none whitespace-nowrap shrink-0"
              >
                {driveMode === "car"
                  ? "GT-380 [E]"
                  : driveMode === "boat"
                    ? "Boat [E]"
                    : "Foot [E]"}
              </button>

              {driveMode === "car" && (
                <>
                  <button
                    type="button"
                    onClick={() => vehicleTelemetrySink.toggleDoors?.()}
                    className="px-2 py-1 bg-[#141922] text-slate-200 border border-[#28313d] hover:text-white hover:border-slate-500 rounded-none whitespace-nowrap shrink-0"
                  >
                    Doors [O]
                  </button>
                  <button
                    type="button"
                    onClick={() => vehicleTelemetrySink.toggleHood?.()}
                    className="px-2 py-1 bg-[#141922] text-slate-200 border border-[#28313d] hover:text-white hover:border-slate-500 rounded-none whitespace-nowrap shrink-0"
                  >
                    Hood [U]
                  </button>
                  <span
                    ref={(el) => {
                      vehicleTelemetrySink.speedEl = el;
                    }}
                    className="text-sky-300 whitespace-nowrap"
                  >
                    0 km/h
                  </span>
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
                </>
              )}

              {driveMode === "boat" && (
                <span
                  ref={(el) => {
                    vehicleTelemetrySink.speedEl = el;
                  }}
                  className="text-sky-300 whitespace-nowrap"
                >
                  0 km/h
                </span>
              )}

              <span className="text-slate-400 whitespace-nowrap">
                · WASD · Space · R
              </span>
            </div>
          </>
        )}

        <span className="text-[#28313d]" aria-hidden="true">
          |
        </span>

        <div className="flex items-center gap-1 shrink-0">
          {!isPlanet && (
            <button
              type="button"
              onClick={triggerGlbExport}
              className="px-2 py-1 bg-[#141922] text-slate-300 border border-[#28313d] hover:text-white rounded-none whitespace-nowrap shrink-0"
            >
              GLB
            </button>
          )}

          <button
            type="button"
            disabled={opsCount === 0}
            onClick={undoLastOp}
            className={`px-2 py-1 border rounded-none whitespace-nowrap shrink-0 ${
              opsCount === 0
                ? "bg-[#0d1117] text-slate-600 border-[#1a2028] cursor-not-allowed"
                : "bg-[#141922] text-slate-300 border-[#28313d] hover:text-white"
            }`}
          >
            Undo
          </button>

          <span className="px-1 text-slate-400 whitespace-nowrap">
            {wsConnected ? `${peerCount}/8` : "Local"}
          </span>

          <button
            type="button"
            onClick={toggleHudCollapsed}
            className="px-2 py-1 bg-[#141922] text-slate-400 border border-[#28313d] hover:text-white rounded-none whitespace-nowrap shrink-0"
          >
            [H]
          </button>
        </div>
      </div>
    </div>
  );
}
