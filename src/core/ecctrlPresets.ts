import { cloneKhrBundle, type KhrAssetBundle, type KhrCarConfig, type KhrCurveData, type KhrCurvePoint } from "@khr3/core";

/* ═══════════════════════════════════════════════════════════════════════════
 * Ecctrl Vehicle Dynamics Curve Presets & Biome-Coupled Pacejka Tire Compiler
 * Right-Handed SI Units · 8-Knot Monotone Hermite CurveData (64-sample LUTs)
 * ═══════════════════════════════════════════════════════════════════════════ */

export interface PacejkaMagicParams {
  /** Stiffness factor B */
  readonly B: number;
  /** Shape factor C */
  readonly C: number;
  /** Peak normalized factor D (typically 1.0; scaled by wheel tireGripFactor) */
  readonly D: number;
  /** Curvature factor E (<= 1.0 prevents non-physical post-peak inversion) */
  readonly E: number;
}

/**
 * Evaluates Hans B. Pacejka's Magic Formula:
 *   y(x) = D * sin(C * atan(B*x - E*(B*x - atan(B*x))))
 */
export function evaluatePacejkaMagic(x: number, p: PacejkaMagicParams): number {
  const bx = p.B * x;
  const inner = bx - p.E * (bx - Math.atan(bx));
  return p.D * Math.sin(p.C * Math.atan(inner));
}

/**
 * Compiles analytical Pacejka `{ B, C, D, E }` parameters into an 8-knot
 * `@pinkaphant/ecctrl` / `@khr3/core` `KhrCurveData` with exact central-difference
 * tangents (`r_in`, `r_out`) and guaranteed `[0, 1]` knot domain.
 */
export function compilePacejkaToCurveData(
  params: PacejkaMagicParams,
  knots: readonly number[] = [0.0, 0.03, 0.07, 0.12, 0.2, 0.35, 0.6, 1.0],
  samples = 64,
): KhrCurveData {
  const eps = 1e-4;
  const n = knots.length;
  const yVals = knots.map((x) => Math.max(0, evaluatePacejkaMagic(x, params)));
  const dyDx = knots.map((x) => {
    if (x <= eps) {
      return (evaluatePacejkaMagic(eps, params) - evaluatePacejkaMagic(0, params)) / eps;
    }
    const x0 = Math.max(0, x - eps);
    const x1 = Math.min(1, x + eps);
    return (evaluatePacejkaMagic(x1, params) - evaluatePacejkaMagic(x0, params)) / (x1 - x0);
  });

  const points: KhrCurvePoint[] = [];
  for (let i = 0; i < n; i++) {
    const pt: KhrCurvePoint = {
      x: Number(knots[i].toFixed(4)),
      y: Number(yVals[i].toFixed(4)),
    };
    if (i > 0) {
      const dxPrev = knots[i] - knots[i - 1];
      pt.r_in = Number((dyDx[i] * dxPrev).toFixed(4));
    }
    if (i < n - 1) {
      const dxNext = knots[i + 1] - knots[i];
      pt.r_out = Number((dyDx[i] * dxNext).toFixed(4));
    }
    points.push(pt);
  }

  return { samples, points };
}

/* ── 1. Calibrated Surface & Tire Slip Curve Presets ──────────────────────── */

export const HYPERCAR_DRY_LNG_CURVE: KhrCurveData = {
  samples: 64,
  points: [
    { x: 0.0, y: 0.0, r_out: 0.504 },
    { x: 0.03, y: 0.528, r_in: 0.456, r_out: 0.56 },
    { x: 0.08, y: 0.946, r_in: 0.205, r_out: 0.082 },
    { x: 0.11, y: 1.0, r_in: 0.0, r_out: 0.0 },
    { x: 0.18, y: 0.942, r_in: -0.098, r_out: -0.154 },
    { x: 0.32, y: 0.848, r_in: -0.068, r_out: -0.088 },
    { x: 0.58, y: 0.785, r_in: -0.038, r_out: -0.032 },
    { x: 1.0, y: 0.755, r_in: -0.015 },
  ],
};

export const HYPERCAR_DRY_LAT_CURVE: KhrCurveData = {
  samples: 64,
  points: [
    { x: 0.0, y: 0.0, r_out: 0.545 },
    { x: 0.03, y: 0.562, r_in: 0.48, r_out: 0.52 },
    { x: 0.07, y: 0.935, r_in: 0.19, r_out: 0.095 },
    { x: 0.105, y: 1.0, r_in: 0.0, r_out: 0.0 },
    { x: 0.19, y: 0.958, r_in: -0.072, r_out: -0.11 },
    { x: 0.35, y: 0.882, r_in: -0.058, r_out: -0.065 },
    { x: 0.62, y: 0.828, r_in: -0.032, r_out: -0.025 },
    { x: 1.0, y: 0.8, r_in: -0.012 },
  ],
};

export const STREET_DRIFT_90S_LNG_CURVE: KhrCurveData = {
  samples: 64,
  points: [
    { x: 0.0, y: 0.0, r_out: 0.42 },
    { x: 0.04, y: 0.465, r_in: 0.39, r_out: 0.48 },
    { x: 0.1, y: 0.92, r_in: 0.21, r_out: 0.095 },
    { x: 0.145, y: 1.0, r_in: 0.0, r_out: 0.0 },
    { x: 0.24, y: 0.948, r_in: -0.078, r_out: -0.115 },
    { x: 0.42, y: 0.875, r_in: -0.055, r_out: -0.062 },
    { x: 0.68, y: 0.832, r_in: -0.028, r_out: -0.022 },
    { x: 1.0, y: 0.815, r_in: -0.01 },
  ],
};

export const STREET_DRIFT_90S_LAT_CURVE: KhrCurveData = {
  samples: 64,
  points: [
    { x: 0.0, y: 0.0, r_out: 0.405 },
    { x: 0.04, y: 0.448, r_in: 0.38, r_out: 0.47 },
    { x: 0.105, y: 0.915, r_in: 0.215, r_out: 0.105 },
    { x: 0.16, y: 1.0, r_in: 0.0, r_out: 0.0 },
    { x: 0.28, y: 0.968, r_in: -0.045, r_out: -0.068 },
    { x: 0.48, y: 0.922, r_in: -0.036, r_out: -0.042 },
    { x: 0.72, y: 0.892, r_in: -0.022, r_out: -0.018 },
    { x: 1.0, y: 0.878, r_in: -0.008 },
  ],
};

export const OFFROAD_6X6_AT_LNG_CURVE: KhrCurveData = {
  samples: 64,
  points: [
    { x: 0.0, y: 0.0, r_out: 0.34 },
    { x: 0.05, y: 0.385, r_in: 0.33, r_out: 0.44 },
    { x: 0.13, y: 0.835, r_in: 0.28, r_out: 0.19 },
    { x: 0.24, y: 1.0, r_in: 0.0, r_out: 0.0 },
    { x: 0.38, y: 0.982, r_in: -0.024, r_out: -0.038 },
    { x: 0.58, y: 0.948, r_in: -0.028, r_out: -0.03 },
    { x: 0.8, y: 0.924, r_in: -0.018, r_out: -0.014 },
    { x: 1.0, y: 0.912, r_in: -0.008 },
  ],
};

export const OFFROAD_6X6_AT_LAT_CURVE: KhrCurveData = {
  samples: 64,
  points: [
    { x: 0.0, y: 0.0, r_out: 0.32 },
    { x: 0.05, y: 0.362, r_in: 0.31, r_out: 0.42 },
    { x: 0.14, y: 0.825, r_in: 0.29, r_out: 0.195 },
    { x: 0.26, y: 1.0, r_in: 0.0, r_out: 0.0 },
    { x: 0.42, y: 0.972, r_in: -0.032, r_out: -0.045 },
    { x: 0.64, y: 0.932, r_in: -0.03, r_out: -0.028 },
    { x: 0.84, y: 0.906, r_in: -0.018, r_out: -0.012 },
    { x: 1.0, y: 0.895, r_in: -0.008 },
  ],
};

export const GRAVEL_RALLY_LNG_CURVE: KhrCurveData = {
  samples: 64,
  points: [
    { x: 0.0, y: 0.0, r_out: 0.28 },
    { x: 0.06, y: 0.34, r_in: 0.29, r_out: 0.41 },
    { x: 0.16, y: 0.78, r_in: 0.31, r_out: 0.24 },
    { x: 0.3, y: 0.985, r_in: 0.045, r_out: 0.025 },
    { x: 0.42, y: 1.0, r_in: 0.0, r_out: 0.0 },
    { x: 0.62, y: 0.988, r_in: -0.012, r_out: -0.016 },
    { x: 0.82, y: 0.974, r_in: -0.012, r_out: -0.01 },
    { x: 1.0, y: 0.965, r_in: -0.006 },
  ],
};

export const GRAVEL_RALLY_LAT_CURVE: KhrCurveData = {
  samples: 64,
  points: [
    { x: 0.0, y: 0.0, r_out: 0.295 },
    { x: 0.06, y: 0.355, r_in: 0.3, r_out: 0.42 },
    { x: 0.16, y: 0.805, r_in: 0.3, r_out: 0.22 },
    { x: 0.29, y: 1.0, r_in: 0.0, r_out: 0.0 },
    { x: 0.45, y: 0.984, r_in: -0.02, r_out: -0.026 },
    { x: 0.66, y: 0.958, r_in: -0.022, r_out: -0.02 },
    { x: 0.85, y: 0.94, r_in: -0.014, r_out: -0.01 },
    { x: 1.0, y: 0.932, r_in: -0.006 },
  ],
};

export const WET_ASPHALT_LNG_CURVE: KhrCurveData = {
  samples: 64,
  points: [
    { x: 0.0, y: 0.0, r_out: 0.46 },
    { x: 0.03, y: 0.51, r_in: 0.42, r_out: 0.49 },
    { x: 0.075, y: 0.945, r_in: 0.18, r_out: 0.07 },
    { x: 0.1, y: 1.0, r_in: 0.0, r_out: 0.0 },
    { x: 0.17, y: 0.885, r_in: -0.155, r_out: -0.21 },
    { x: 0.32, y: 0.715, r_in: -0.115, r_out: -0.11 },
    { x: 0.6, y: 0.625, r_in: -0.045, r_out: -0.032 },
    { x: 1.0, y: 0.595, r_in: -0.012 },
  ],
};

export const WET_ASPHALT_LAT_CURVE: KhrCurveData = {
  samples: 64,
  points: [
    { x: 0.0, y: 0.0, r_out: 0.45 },
    { x: 0.03, y: 0.495, r_in: 0.41, r_out: 0.48 },
    { x: 0.08, y: 0.94, r_in: 0.185, r_out: 0.075 },
    { x: 0.11, y: 1.0, r_in: 0.0, r_out: 0.0 },
    { x: 0.19, y: 0.892, r_in: -0.14, r_out: -0.185 },
    { x: 0.36, y: 0.738, r_in: -0.105, r_out: -0.095 },
    { x: 0.64, y: 0.652, r_in: -0.042, r_out: -0.028 },
    { x: 1.0, y: 0.625, r_in: -0.01 },
  ],
};

export const SNOW_ICE_LNG_CURVE: KhrCurveData = {
  samples: 64,
  points: [
    { x: 0.0, y: 0.0, r_out: 0.42 },
    { x: 0.025, y: 0.54, r_in: 0.38, r_out: 0.46 },
    { x: 0.055, y: 0.94, r_in: 0.16, r_out: 0.065 },
    { x: 0.075, y: 1.0, r_in: 0.0, r_out: 0.0 },
    { x: 0.14, y: 0.815, r_in: -0.21, r_out: -0.26 },
    { x: 0.28, y: 0.61, r_in: -0.135, r_out: -0.115 },
    { x: 0.56, y: 0.515, r_in: -0.042, r_out: -0.028 },
    { x: 1.0, y: 0.485, r_in: -0.01 },
  ],
};

export const SNOW_ICE_LAT_CURVE: KhrCurveData = {
  samples: 64,
  points: [
    { x: 0.0, y: 0.0, r_out: 0.41 },
    { x: 0.025, y: 0.525, r_in: 0.37, r_out: 0.45 },
    { x: 0.06, y: 0.935, r_in: 0.165, r_out: 0.07 },
    { x: 0.085, y: 1.0, r_in: 0.0, r_out: 0.0 },
    { x: 0.16, y: 0.825, r_in: -0.195, r_out: -0.24 },
    { x: 0.32, y: 0.63, r_in: -0.125, r_out: -0.105 },
    { x: 0.6, y: 0.535, r_in: -0.038, r_out: -0.025 },
    { x: 1.0, y: 0.505, r_in: -0.01 },
  ],
};

/* ── 2. Powertrain Engine Torque Curve Presets ────────────────────────────── */

export const W16_QUAD_TURBO_TORQUE_CURVE: KhrCurveData = {
  samples: 64,
  points: [
    { x: 0.0, y: 0.58, r_out: 0.18 },
    { x: 0.12, y: 0.74, r_in: 0.2, r_out: 0.32 },
    { x: 0.25, y: 0.985, r_in: 0.08, r_out: 0.015 },
    { x: 0.34, y: 1.0, r_in: 0.0, r_out: 0.0 },
    { x: 0.68, y: 1.0, r_in: 0.0, r_out: 0.0 },
    { x: 0.82, y: 0.96, r_in: -0.065, r_out: -0.095 },
    { x: 0.93, y: 0.865, r_in: -0.11, r_out: -0.14 },
    { x: 1.0, y: 0.72, r_in: -0.16 },
  ],
};

export const NA_SCREAMER_TORQUE_CURVE: KhrCurveData = {
  samples: 64,
  points: [
    { x: 0.0, y: 0.52, r_out: 0.12 },
    { x: 0.18, y: 0.64, r_in: 0.13, r_out: 0.15 },
    { x: 0.38, y: 0.78, r_in: 0.14, r_out: 0.08 },
    { x: 0.52, y: 0.815, r_in: 0.02, r_out: 0.16 },
    { x: 0.68, y: 0.955, r_in: 0.11, r_out: 0.055 },
    { x: 0.8, y: 1.0, r_in: 0.0, r_out: 0.0 },
    { x: 0.92, y: 0.962, r_in: -0.065, r_out: -0.09 },
    { x: 1.0, y: 0.875, r_in: -0.11 },
  ],
};

export const HEAVY_TURBO_DIESEL_TORQUE_CURVE: KhrCurveData = {
  samples: 64,
  points: [
    { x: 0.0, y: 0.72, r_out: 0.26 },
    { x: 0.14, y: 0.95, r_in: 0.14, r_out: 0.055 },
    { x: 0.24, y: 1.0, r_in: 0.0, r_out: 0.0 },
    { x: 0.46, y: 1.0, r_in: 0.0, r_out: 0.0 },
    { x: 0.62, y: 0.92, r_in: -0.11, r_out: -0.16 },
    { x: 0.78, y: 0.755, r_in: -0.185, r_out: -0.22 },
    { x: 0.91, y: 0.54, r_in: -0.2, r_out: -0.18 },
    { x: 1.0, y: 0.36, r_in: -0.18 },
  ],
};

export const EV_DIRECT_DRIVE_TORQUE_CURVE: KhrCurveData = {
  samples: 64,
  points: [
    { x: 0.0, y: 1.0, r_out: 0.0 },
    { x: 0.2, y: 1.0, r_in: 0.0, r_out: 0.0 },
    { x: 0.36, y: 1.0, r_in: 0.0, r_out: 0.0 },
    { x: 0.48, y: 0.82, r_in: -0.18, r_out: -0.16 },
    { x: 0.62, y: 0.64, r_in: -0.14, r_out: -0.12 },
    { x: 0.76, y: 0.51, r_in: -0.1, r_out: -0.085 },
    { x: 0.9, y: 0.42, r_in: -0.075, r_out: -0.045 },
    { x: 1.0, y: 0.37, r_in: -0.045 },
  ],
};

/* ── 3. Speed-Sensitive Steering Authority Presets ────────────────────────── */

export const HYPERCAR_GT_STEER_CURVE: KhrCurveData = {
  samples: 64,
  points: [
    { x: 0.0, y: 1.0, r_out: 0.0 },
    { x: 0.1, y: 0.97, r_in: -0.06, r_out: -0.18 },
    { x: 0.25, y: 0.74, r_in: -0.24, r_out: -0.26 },
    { x: 0.45, y: 0.46, r_in: -0.22, r_out: -0.16 },
    { x: 0.65, y: 0.31, r_in: -0.11, r_out: -0.08 },
    { x: 0.85, y: 0.23, r_in: -0.05, r_out: -0.025 },
    { x: 1.0, y: 0.2, r_in: -0.02 },
  ],
};

export const HEAVY_6X6_ANTI_ROLLOVER_STEER_CURVE: KhrCurveData = {
  samples: 64,
  points: [
    { x: 0.0, y: 1.0, r_out: -0.04 },
    { x: 0.08, y: 0.94, r_in: -0.1, r_out: -0.28 },
    { x: 0.2, y: 0.62, r_in: -0.32, r_out: -0.26 },
    { x: 0.38, y: 0.36, r_in: -0.18, r_out: -0.12 },
    { x: 0.6, y: 0.24, r_in: -0.08, r_out: -0.05 },
    { x: 0.82, y: 0.19, r_in: -0.03, r_out: -0.015 },
    { x: 1.0, y: 0.17, r_in: -0.01 },
  ],
};

export const STREET_DRIFT_COUNTERSTEER_CURVE: KhrCurveData = {
  samples: 64,
  points: [
    { x: 0.0, y: 1.0, r_out: 0.0 },
    { x: 0.15, y: 0.98, r_in: -0.03, r_out: -0.1 },
    { x: 0.35, y: 0.84, r_in: -0.16, r_out: -0.18 },
    { x: 0.58, y: 0.64, r_in: -0.17, r_out: -0.14 },
    { x: 0.8, y: 0.5, r_in: -0.1, r_out: -0.06 },
    { x: 1.0, y: 0.44, r_in: -0.04 },
  ],
};

/* ── 4. Named Garage Tuning Profiles & Biome Surface Coupler ──────────────── */

export type EcctrlSurfacePresetId =
  | "hypercar_dry"
  | "street_drift_90s"
  | "gravel_rally"
  | "offroad_6x6_at"
  | "wet_asphalt"
  | "snow_ice";

export interface EcctrlSurfacePreset {
  readonly id: EcctrlSurfacePresetId;
  readonly label: string;
  readonly gripScale: number;
  readonly latEllipseScale: number;
  readonly rollingResistanceCoef: number;
  readonly lngCurve: KhrCurveData;
  readonly latCurve: KhrCurveData;
}

export const ECCTRL_SURFACE_PRESETS: Readonly<Record<EcctrlSurfacePresetId, EcctrlSurfacePreset>> = {
  hypercar_dry: {
    id: "hypercar_dry",
    label: "Dry Tarmac Slick",
    gripScale: 1.06,
    latEllipseScale: 1.1,
    rollingResistanceCoef: 0.005,
    lngCurve: HYPERCAR_DRY_LNG_CURVE,
    latCurve: HYPERCAR_DRY_LAT_CURVE,
  },
  street_drift_90s: {
    id: "street_drift_90s",
    label: "90s Drift Radial",
    gripScale: 0.86,
    latEllipseScale: 0.92,
    rollingResistanceCoef: 0.006,
    lngCurve: STREET_DRIFT_90S_LNG_CURVE,
    latCurve: STREET_DRIFT_90S_LAT_CURVE,
  },
  gravel_rally: {
    id: "gravel_rally",
    label: "Gravel & Desert Rally",
    gripScale: 0.84,
    latEllipseScale: 0.98,
    rollingResistanceCoef: 0.011,
    lngCurve: GRAVEL_RALLY_LNG_CURVE,
    latCurve: GRAVEL_RALLY_LAT_CURVE,
  },
  offroad_6x6_at: {
    id: "offroad_6x6_at",
    label: "All-Terrain Knobby",
    gripScale: 0.92,
    latEllipseScale: 1.02,
    rollingResistanceCoef: 0.013,
    lngCurve: OFFROAD_6X6_AT_LNG_CURVE,
    latCurve: OFFROAD_6X6_AT_LAT_CURVE,
  },
  wet_asphalt: {
    id: "wet_asphalt",
    label: "Wet Coastal Tarmac",
    gripScale: 0.75,
    latEllipseScale: 0.95,
    rollingResistanceCoef: 0.0075,
    lngCurve: WET_ASPHALT_LNG_CURVE,
    latCurve: WET_ASPHALT_LAT_CURVE,
  },
  snow_ice: {
    id: "snow_ice",
    label: "Alpine Snow & Ice",
    gripScale: 0.52,
    latEllipseScale: 0.88,
    rollingResistanceCoef: 0.016,
    lngCurve: SNOW_ICE_LNG_CURVE,
    latCurve: SNOW_ICE_LAT_CURVE,
  },
};

export type GarageSetupPresetId =
  | "gt380_screamer"
  | "drift_90s"
  | "baja_gravel"
  | "hyper_w16"
  | "ev_direct";

export interface GarageSetupPreset {
  readonly id: GarageSetupPresetId;
  readonly label: string;
  readonly surfaceId: EcctrlSurfacePresetId;
  readonly steerCurve: KhrCurveData;
  readonly tunePatch: Partial<KhrCarConfig>;
  /** Front share in `[0..1]`; `0` = pure RWD, `0.5` = 50/50 4WD */
  readonly frontTorqueShare: number;
}

export const GARAGE_SETUP_PRESETS: Readonly<Record<GarageSetupPresetId, GarageSetupPreset>> = {
  gt380_screamer: {
    id: "gt380_screamer",
    label: "GT-380 Screamer",
    surfaceId: "hypercar_dry",
    steerCurve: HYPERCAR_GT_STEER_CURVE,
    frontTorqueShare: 0.32,
    tunePatch: {
      engineHorsepower: 610,
      engineMaxRPM: 8800,
      gearRatios: [3.68, 2.54, 1.89, 1.47, 1.18, 0.96],
      finalDriveRatio: 3.55,
      shiftUpRPM: 8250,
      shiftDownRPM: 3600,
      maxSteerAngle: Math.PI / 5.0,
      engineTorqueCurveData: NA_SCREAMER_TORQUE_CURVE,
      steerAngleCurveData: HYPERCAR_GT_STEER_CURVE,
    },
  },
  drift_90s: {
    id: "drift_90s",
    label: "90s Touge Drift",
    surfaceId: "street_drift_90s",
    steerCurve: STREET_DRIFT_COUNTERSTEER_CURVE,
    frontTorqueShare: 0.0, // Pure RWD oversteer authority
    tunePatch: {
      engineHorsepower: 460,
      engineMaxRPM: 7800,
      gearRatios: [3.52, 2.38, 1.72, 1.31, 1.03],
      finalDriveRatio: 3.92,
      shiftUpRPM: 7200,
      shiftDownRPM: 3200,
      maxSteerAngle: Math.PI / 3.7, // Wide drift lock
      steerRate: Math.PI * 3.1,
      engineTorqueCurveData: NA_SCREAMER_TORQUE_CURVE,
      steerAngleCurveData: STREET_DRIFT_COUNTERSTEER_CURVE,
    },
  },
  baja_gravel: {
    id: "baja_gravel",
    label: "Desert Raid AWD",
    surfaceId: "gravel_rally",
    steerCurve: STREET_DRIFT_COUNTERSTEER_CURVE,
    frontTorqueShare: 0.45,
    tunePatch: {
      engineHorsepower: 540,
      engineMaxRPM: 6800,
      gearRatios: [3.95, 2.66, 1.92, 1.46, 1.14, 0.91],
      finalDriveRatio: 3.7,
      shiftUpRPM: 6200,
      shiftDownRPM: 2700,
      maxSteerAngle: Math.PI / 4.4,
      engineTorqueCurveData: HEAVY_TURBO_DIESEL_TORQUE_CURVE,
      steerAngleCurveData: STREET_DRIFT_COUNTERSTEER_CURVE,
    },
  },
  hyper_w16: {
    id: "hyper_w16",
    label: "W16 Quad-Turbo",
    surfaceId: "hypercar_dry",
    steerCurve: HYPERCAR_GT_STEER_CURVE,
    frontTorqueShare: 0.36,
    tunePatch: {
      engineHorsepower: 1180,
      engineMaxRPM: 7200,
      gearRatios: [3.35, 2.28, 1.68, 1.3, 1.04, 0.85, 0.71],
      finalDriveRatio: 3.18,
      shiftUpRPM: 6750,
      shiftDownRPM: 2800,
      maxSteerAngle: Math.PI / 5.2,
      engineTorqueCurveData: W16_QUAD_TURBO_TORQUE_CURVE,
      steerAngleCurveData: HYPERCAR_GT_STEER_CURVE,
    },
  },
  ev_direct: {
    id: "ev_direct",
    label: "EV Direct Drive",
    surfaceId: "hypercar_dry",
    steerCurve: HYPERCAR_GT_STEER_CURVE,
    frontTorqueShare: 0.44,
    tunePatch: {
      engineHorsepower: 820,
      engineMaxRPM: 14000,
      gearRatios: [1.0],
      finalDriveRatio: 8.15,
      shiftUpRPM: 13500,
      shiftDownRPM: 1500,
      maxSteerAngle: Math.PI / 4.8,
      engineTorqueCurveData: EV_DIRECT_DRIVE_TORQUE_CURVE,
      steerAngleCurveData: HYPERCAR_GT_STEER_CURVE,
    },
  },
};

export const GARAGE_SETUP_ORDER: readonly GarageSetupPresetId[] = [
  "gt380_screamer",
  "drift_90s",
  "baja_gravel",
  "hyper_w16",
  "ev_direct",
];

/**
 * Clones a wheeled `KhrAssetBundle` and stamps the selected Garage powertrain,
 * torque-vectoring split, and Pacejka tire slip `KhrCurveData` onto `bundle.tune` and `bundle.wheels`.
 */
export function applyGarageSetupToBundle(
  sourceBundle: KhrAssetBundle,
  setupId: GarageSetupPresetId,
  surfaceOverrideId?: EcctrlSurfacePresetId,
): KhrAssetBundle {
  const cloned = cloneKhrBundle(sourceBundle);
  const setup = GARAGE_SETUP_PRESETS[setupId];
  const surface = ECCTRL_SURFACE_PRESETS[surfaceOverrideId ?? setup.surfaceId];

  cloned.tune = {
    ...(cloned.tune ?? {}),
    ...setup.tunePatch,
  };

  const frontWeight = setup.frontTorqueShare * 2;
  const rearWeight = (1 - setup.frontTorqueShare) * 2;

  cloned.wheels = cloned.wheels.map((w) => {
    const isFront = w.steer || w.position[2] > 0;
    const baseGrip = w.tireGripFactor ?? 2.0;
    const driveActive = isFront ? frontWeight > 0.01 : rearWeight > 0.01;
    return {
      ...w,
      drive: driveActive,
      driveTorqueWeight: isFront ? frontWeight : rearWeight,
      maxSteeringAngle: isFront
        ? (setup.tunePatch.maxSteerAngle ?? w.maxSteeringAngle)
        : w.maxSteeringAngle,
      tireGripFactor: Number((baseGrip * surface.gripScale).toFixed(3)),
      latFrictionEllipseScale: surface.latEllipseScale,
      rollingResistanceCoef: surface.rollingResistanceCoef,
      lngSlipRatioCurveData: surface.lngCurve,
      latSlipRatioCurveData: surface.latCurve,
    };
  });

  return cloned;
}

/**
 * O(1) deterministic biome-to-Pacejka surface resolver for `@khr3/world` terrain coordinates.
 * Maps asphalt road corridors, coastal wet sand, desert flats, alpine snowcaps, and turf
 * to their physical `EcctrlSurfacePresetId`.
 */
export function resolveWorldSurfacePreset(opts: {
  readonly altitudeY: number;
  readonly onRoad: boolean;
  readonly aridWeight?: number;
  readonly waterLevelY?: number;
}): EcctrlSurfacePresetId {
  if (opts.onRoad) return "hypercar_dry";
  const waterY = opts.waterLevelY ?? 0;
  if (opts.altitudeY <= waterY + 2.4) return "wet_asphalt";
  if (opts.altitudeY >= 158) return "snow_ice";
  if ((opts.aridWeight ?? 0) >= 0.45) return "gravel_rally";
  return "offroad_6x6_at";
}
