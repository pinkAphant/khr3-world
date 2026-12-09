import * as THREE from "three";
import { WATER_LEVEL, LAKE_WATER_LEVEL, OASIS_WATER_LEVEL } from "../core/kolmogorov";

export const SUN_DIRECTION = new THREE.Vector3(-0.66, 0.56, 0.5).normalize();

/**
 * Deterministic fast hash in [0, 1) for crisp procedural 2D canvas textures.
 */
function texHash(x: number, y: number): number {
  let h = (Math.imul(x, 374761393) ^ Math.imul(y, 668265263)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

const BAYER_4X4 = [
  0, 8, 2, 10,
  12, 4, 14, 6,
  3, 11, 1, 9,
  15, 7, 13, 5,
] as const;

/**
 * Canonical 4x4 Bayer Ordered RGB555 Quantizer (32-level 5-bit per channel dither).
 * Eliminates smooth 8-bit gradient mush while keeping crisp 15-bit Dreamcast++ / PS2 dithered texels.
 */
export function quantizeRgb555BayerBuffer(
  data: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number,
): void {
  for (let y = 0; y < height; y++) {
    const rowOff = (y & 3) * 4;
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      const d = (BAYER_4X4[rowOff + (x & 3)] / 16 - 0.5) * (255 / 31);
      for (let c = 0; c < 3; c++) {
        const v = Math.max(0, Math.min(255, data[idx + c] + d));
        data[idx + c] = Math.round(((v * 31) / 255)) * (255 / 31);
      }
    }
  }
}

function quantizeCanvas2dRgb555(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const img = ctx.getImageData(0, 0, w, h);
  quantizeRgb555BayerBuffer(img.data, w, h);
  ctx.putImageData(img, 0, 0);
}

function configureKolmoCrispTexture<T extends THREE.Texture>(tex: T): T {
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestMipmapLinearFilter;
  tex.anisotropy = 1;
  tex.needsUpdate = true;
  return tex;
}

/**
 * 1024x1024 High-Definition 2-Lane Asphalt Highway + Compacted Gravel Shoulder Bevel Texture.
 * UV X layout matches `buildRoadRibbonGeometry` 5-vertex cross-section:
 * - [0.000 .. 0.115] & [0.885 .. 1.000]: Compacted crushed-stone gravel shoulder skirt
 * - [0.115 .. 0.885]: Crowned asphalt carriageway, reflectorized fog lines, & MUTCD dashed centerline
 */
export function createRoadTexture(maxAnisotropy = 16): THREE.CanvasTexture {
  const S = 1024;
  const c = document.createElement("canvas");
  c.width = S;
  c.height = S;
  const ctx = c.getContext("2d")!;
  const img = ctx.createImageData(S, S);
  const data = img.data;

  const asphaltLeft = Math.floor(S * 0.115);
  const asphaltRight = Math.floor(S * 0.885);

  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const idx = (y * S + x) * 4;
      const g1 = texHash(x, y);
      const g2 = texHash(x >> 1, y >> 1);
      const g4 = texHash(x >> 2, y >> 2);

      if (x < asphaltLeft || x > asphaltRight) {
        // Crushed aggregate gravel shoulder transitioning from asphalt edge to earth
        const edgeT =
          x < asphaltLeft
            ? 1 - x / asphaltLeft
            : (x - asphaltRight) / (S - 1 - asphaltRight);
        const pebble = (g1 * 0.55 + g2 * 0.3 + g4 * 0.15 - 0.5) * 48;
        const baseR = 112 + edgeT * 38 + pebble;
        const baseG = 104 + edgeT * 32 + pebble * 0.95;
        const baseB = 92 + edgeT * 20 + pebble * 0.85;
        data[idx] = Math.max(0, Math.min(255, baseR));
        data[idx + 1] = Math.max(0, Math.min(255, baseG));
        data[idx + 2] = Math.max(0, Math.min(255, baseB));
        data[idx + 3] = 255;
      } else {
        // Hot-mix basaltic asphalt with subtle dual wheel-track polish
        const uRoad = (x - asphaltLeft) / (asphaltRight - asphaltLeft);
        const laneWear =
          Math.exp(-Math.pow((uRoad - 0.27) / 0.09, 2)) +
          Math.exp(-Math.pow((uRoad - 0.73) / 0.09, 2));
        const aggregate = (g1 * 0.62 + g2 * 0.28 + g4 * 0.1 - 0.5) * 28;
        const base = 42 + laneWear * 7 + aggregate;
        const specFlecks = g1 > 0.985 ? 28 : 0;
        data[idx] = Math.max(0, Math.min(255, base + specFlecks));
        data[idx + 1] = Math.max(0, Math.min(255, base + 2 + specFlecks));
        data[idx + 2] = Math.max(0, Math.min(255, base + 6 + specFlecks));
        data[idx + 3] = 255;
      }
    }
  }
  ctx.putImageData(img, 0, 0);

  // Subtle asphalt edge seal line
  ctx.fillStyle = "rgba(20, 23, 28, 0.75)";
  ctx.fillRect(asphaltLeft - 3, 0, 6, S);
  ctx.fillRect(asphaltRight - 3, 0, 6, S);

  // Crisp reflectorized white shoulder fog lines
  ctx.fillStyle = "#e8eef5";
  ctx.fillRect(asphaltLeft + 24, 0, 16, S);
  ctx.fillRect(asphaltRight - 40, 0, 16, S);

  // Crisp highway double/dashed amber-yellow centerline
  ctx.fillStyle = "#f59e0b";
  for (let y = 28; y < S; y += 256) {
    ctx.fillRect(S / 2 - 8, y, 16, 148);
  }

  quantizeCanvas2dRgb555(ctx, S, S);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return configureKolmoCrispTexture(tex);
}

/**
 * 512x512 High-Definition MUTCD Highway Split Gore Chevron Texture (`SRGBColorSpace`).
 * UV X [0..1] spans from left inner carriageway edge across gore centerline (0.5) to right inner edge;
 * UV Y repeats longitudinally so V-chevrons stay crisp across every Y-split & merge!
 */
export function createGoreChevronTexture(maxAnisotropy = 16): THREE.CanvasTexture {
  const S = 512;
  const c = document.createElement("canvas");
  c.width = S;
  c.height = S;
  const ctx = c.getContext("2d")!;
  const img = ctx.createImageData(S, S);
  const data = img.data;

  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const idx = (y * S + x) * 4;
      const g1 = texHash(x, y);
      const g2 = texHash(x >> 1, y >> 1);
      const agg = (g1 * 0.65 + g2 * 0.35 - 0.5) * 26;

      const u = x / (S - 1);
      const v = y / S;
      const distEdge = Math.min(u, 1 - u);

      // Diagonal V-chevron phase symmetric about gore centerline u = 0.5
      const symDist = Math.abs(u - 0.5) * 2.0;
      const chevPhase = (v * 2.0 - symDist * 0.72 + 4.0) % 1.0;
      const onBorder = distEdge < 0.075;
      const onChevron = distEdge >= 0.11 && chevPhase < 0.36;

      if (onBorder) {
        // Crisp reflectorized white channelizing gore border line
        const paint = 236 + agg * 0.35;
        data[idx] = Math.max(0, Math.min(255, paint));
        data[idx + 1] = Math.max(0, Math.min(255, paint + 2));
        data[idx + 2] = Math.max(0, Math.min(255, paint + 5));
      } else if (onChevron) {
        // Reflectorized MUTCD highway amber-gold chevron bars
        data[idx] = Math.max(0, Math.min(255, 242 + agg * 0.3));
        data[idx + 1] = Math.max(0, Math.min(255, 174 + agg * 0.3));
        data[idx + 2] = Math.max(0, Math.min(255, 28 + agg * 0.25));
      } else {
        // Sealed dark basaltic gore asphalt apron
        const base = 38 + agg;
        data[idx] = Math.max(0, Math.min(255, base));
        data[idx + 1] = Math.max(0, Math.min(255, base + 2));
        data[idx + 2] = Math.max(0, Math.min(255, base + 5));
      }
      data[idx + 3] = 255;
    }
  }
  quantizeRgb555BayerBuffer(data, S, S);
  ctx.putImageData(img, 0, 0);

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return configureKolmoCrispTexture(tex);
}

/**
 * 512x256 Reflectorized MUTCD W1-7 Highway Split / Bifurcation Sign Face (`SRGBColorSpace`).
 */
export function createSplitSignTexture(maxAnisotropy = 16): THREE.CanvasTexture {
  const W = 512;
  const H = 256;
  const c = document.createElement("canvas");
  c.width = W;
  c.height = H;
  const ctx = c.getContext("2d")!;

  // Highway retroreflective amber-yellow sheeting
  const bgGrad = ctx.createLinearGradient(0, 0, W, H);
  bgGrad.addColorStop(0, "#fbbf24");
  bgGrad.addColorStop(0.5, "#f59e0b");
  bgGrad.addColorStop(1, "#d97706");
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, W, H);

  // Rounded black MUTCD inset border
  ctx.strokeStyle = "#0f172a";
  ctx.lineWidth = 14;
  ctx.strokeRect(18, 18, W - 36, H - 36);

  // Bold twin diverging Y-split highway arrows
  ctx.strokeStyle = "#0f172a";
  ctx.fillStyle = "#0f172a";
  ctx.lineWidth = 28;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  // Trunk stem + Left diverging branch
  ctx.beginPath();
  ctx.moveTo(W * 0.5, H * 0.84);
  ctx.lineTo(W * 0.5, H * 0.58);
  ctx.quadraticCurveTo(W * 0.5, H * 0.42, W * 0.24, H * 0.28);
  ctx.stroke();

  // Trunk stem + Right diverging branch
  ctx.beginPath();
  ctx.moveTo(W * 0.5, H * 0.84);
  ctx.lineTo(W * 0.5, H * 0.58);
  ctx.quadraticCurveTo(W * 0.5, H * 0.42, W * 0.76, H * 0.28);
  ctx.stroke();

  // Left & Right arrowheads
  const drawHead = (tipX: number, tipY: number, angle: number) => {
    ctx.save();
    ctx.translate(tipX, tipY);
    ctx.rotate(angle);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(-44, -28);
    ctx.lineTo(-34, 0);
    ctx.lineTo(-44, 28);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  };
  drawHead(W * 0.19, H * 0.25, Math.atan2(-0.22, -0.42));
  drawHead(W * 0.81, H * 0.25, Math.atan2(-0.22, 0.42));

  quantizeCanvas2dRgb555(ctx, W, H);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return configureKolmoCrispTexture(tex);
}

/**
 * 1024x1024 High-Definition FIA Motorsport Racetrack Asphalt + Serrated Kerbs + Runoff Skirt.
 */
export function createRacetrackTexture(maxAnisotropy = 16): THREE.CanvasTexture {
  const S = 1024;
  const c = document.createElement("canvas");
  c.width = S;
  c.height = S;
  const ctx = c.getContext("2d")!;
  const img = ctx.createImageData(S, S);
  const data = img.data;

  const kerbLeft = Math.floor(S * 0.085);
  const kerbRight = Math.floor(S * 0.915);

  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const idx = (y * S + x) * 4;
      const g1 = texHash(x, y);
      const g2 = texHash(x >> 1, y >> 1);
      if (x < kerbLeft || x > kerbRight) {
        // FIA green/gravel runoff verge
        const grain = (g1 * 0.6 + g2 * 0.4 - 0.5) * 32;
        data[idx] = Math.max(0, Math.min(255, 54 + grain));
        data[idx + 1] = Math.max(0, Math.min(255, 88 + grain));
        data[idx + 2] = Math.max(0, Math.min(255, 52 + grain));
        data[idx + 3] = 255;
      } else {
        const u = (x - kerbLeft) / (kerbRight - kerbLeft);
        const rubberGroove = Math.exp(-Math.pow((u - 0.5) / 0.24, 2));
        const agg = (g1 * 0.65 + g2 * 0.35 - 0.5) * 24;
        const base = 44 - rubberGroove * 11 + agg;
        data[idx] = Math.max(0, Math.min(255, base));
        data[idx + 1] = Math.max(0, Math.min(255, base + 2));
        data[idx + 2] = Math.max(0, Math.min(255, base + 6));
        data[idx + 3] = 255;
      }
    }
  }
  ctx.putImageData(img, 0, 0);

  // Serrated Red/White FIA Kerbs with shadow bevels
  const kerbW = 58;
  for (let y = 0; y < S; y += 64) {
    const isRed = ((y / 64) | 0) % 2 === 0;
    ctx.fillStyle = isRed ? "#dc2626" : "#f1f5f9";
    ctx.fillRect(kerbLeft, y, kerbW, 60);
    ctx.fillRect(kerbRight - kerbW, y, kerbW, 60);
    ctx.fillStyle = "rgba(15, 23, 42, 0.35)";
    ctx.fillRect(kerbLeft, y + 60, kerbW, 4);
    ctx.fillRect(kerbRight - kerbW, y + 60, kerbW, 4);
  }

  // Crisp White Track Limit Lines
  ctx.fillStyle = "#f8fafc";
  ctx.fillRect(kerbLeft + kerbW + 8, 0, 12, S);
  ctx.fillRect(kerbRight - kerbW - 20, 0, 12, S);

  quantizeCanvas2dRgb555(ctx, S, S);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return configureKolmoCrispTexture(tex);
}

/**
 * 512x512 High-Definition Architectural C12 Cladding & Mullion Glazing Texture (`SRGBColorSpace`).
 * UV [0..1]x[0..1] maps cleanly across a 3.0m x 3.0m cyclotomic C12 facade bay.
 */
export function createC12FacadeTexture(maxAnisotropy = 16): THREE.CanvasTexture {
  const S = 512;
  const c = document.createElement("canvas");
  c.width = S;
  c.height = S;
  const ctx = c.getContext("2d")!;
  const img = ctx.createImageData(S, S);
  const data = img.data;

  // Fine honed limestone / architectural precast concrete grain
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const idx = (y * S + x) * 4;
      const g1 = texHash(x, y);
      const g2 = texHash(x >> 2, y >> 2);
      const grain = (g1 * 0.55 + g2 * 0.45 - 0.5) * 18;
      // Subtle horizontal formwork / ashlar courses
      const courseJoint = y % 64 < 2 || x % 128 < 2 ? -14 : 0;
      const spandrelBand = y < 44 || y > S - 36 ? -10 : 0;
      const v = 228 + grain + courseJoint + spandrelBand;
      data[idx] = Math.max(0, Math.min(255, v + 2));
      data[idx + 1] = Math.max(0, Math.min(255, v));
      data[idx + 2] = Math.max(0, Math.min(255, v - 4));
      data[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);

  // Subtle cornice shadow at top of storey module
  const topGrad = ctx.createLinearGradient(0, 0, 0, 56);
  topGrad.addColorStop(0, "rgba(15, 23, 42, 0.32)");
  topGrad.addColorStop(1, "rgba(15, 23, 42, 0.0)");
  ctx.fillStyle = topGrad;
  ctx.fillRect(0, 0, S, 56);

  // Twin recessed architectural casement windows with dark bronze-anodized mullions & sky reflection
  const winY = 108;
  const winH = 252;
  const panes = [
    { x: 66, w: 164 },
    { x: 282, w: 164 },
  ];

  for (const p of panes) {
    // Deep recessed stone reveal shadow
    ctx.fillStyle = "#475569";
    ctx.fillRect(p.x - 8, winY - 8, p.w + 16, winH + 16);

    // Anodized architectural frame
    ctx.fillStyle = "#1e293b";
    ctx.fillRect(p.x, winY, p.w, winH);

    // Low-E insulated architectural glass with sky/horizon reflection gradient
    const glassGrad = ctx.createLinearGradient(p.x, winY, p.x + p.w * 0.35, winY + winH);
    glassGrad.addColorStop(0, "#1e3a5f");
    glassGrad.addColorStop(0.42, "#3b6b9c");
    glassGrad.addColorStop(0.78, "#233952");
    glassGrad.addColorStop(1, "#162436");
    ctx.fillStyle = glassGrad;
    ctx.fillRect(p.x + 10, winY + 10, p.w - 20, winH - 20);

    // Crisp transom & vertical mullion bar
    ctx.fillStyle = "#1e293b";
    ctx.fillRect(p.x + p.w * 0.5 - 4, winY + 8, 8, winH - 16);
    ctx.fillRect(p.x + 8, winY + 76, p.w - 16, 7);

    // Projected stone window sill + drop shadow
    ctx.fillStyle = "#cbd5e1";
    ctx.fillRect(p.x - 12, winY + winH + 4, p.w + 24, 12);
    ctx.fillStyle = "rgba(15, 23, 42, 0.28)";
    ctx.fillRect(p.x - 10, winY + winH + 16, p.w + 20, 8);
  }

  quantizeCanvas2dRgb555(ctx, S, S);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return configureKolmoCrispTexture(tex);
}

/**
 * 512x512 High-Definition Architectural Plaza Paver & Sidewalk Texture (`SRGBColorSpace`) for C12 `Street` & `Roof`.
 */
export function createC12PaverTexture(maxAnisotropy = 16): THREE.CanvasTexture {
  const S = 512;
  const c = document.createElement("canvas");
  c.width = S;
  c.height = S;
  const ctx = c.getContext("2d")!;
  const img = ctx.createImageData(S, S);
  const data = img.data;

  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const idx = (y * S + x) * 4;
      const cellX = (x / 64) | 0;
      const cellY = (y / 64) | 0;
      const tileTone = (texHash(cellX, cellY) - 0.5) * 16;
      const grain = (texHash(x, y) - 0.5) * 20;
      const joint = x % 64 < 3 || y % 64 < 3 ? -32 : 0;
      const border = x < 14 || x > S - 15 || y < 14 || y > S - 15 ? 14 : 0;
      const base = 168 + tileTone + grain + joint + border;
      data[idx] = Math.max(0, Math.min(255, base + 3));
      data[idx + 1] = Math.max(0, Math.min(255, base + 1));
      data[idx + 2] = Math.max(0, Math.min(255, base - 3));
      data[idx + 3] = 255;
    }
  }
  quantizeRgb555BayerBuffer(data, S, S);
  ctx.putImageData(img, 0, 0);

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return configureKolmoCrispTexture(tex);
}

export interface TerrainSplatTextures {
  grass: THREE.Texture;
  sand: THREE.Texture;
  rock: THREE.Texture;
  dispose: () => void;
}

function periodicValueNoise(x: number, y: number, period: number, seedOff: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const fx = x - xi;
  const fy = y - yi;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const x0 = ((xi % period) + period) % period;
  const y0 = ((yi % period) + period) % period;
  const x1 = (x0 + 1) % period;
  const y1 = (y0 + 1) % period;

  const a = texHash(x0 + seedOff, y0 - seedOff);
  const b = texHash(x1 + seedOff, y0 - seedOff);
  const c = texHash(x0 + seedOff, y1 - seedOff);
  const d = texHash(x1 + seedOff, y1 - seedOff);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

/**
 * Builds 3 crisp, seamless 256x256 RGBA Dreamcast++ / PS2 procedural splat textures (`grass`, `sand`, `rock`).
 * RGB stores crisp stylized-albedo variation; Alpha stores per-texel height `[0..255]` for razor-sharp height-splat cuts!
 */
export function createTerrainSplatTextures(maxAnisotropy = 16): TerrainSplatTextures {
  if (typeof document === "undefined") {
    const mkDummy = (r: number, g: number, b: number) => {
      const dt = new THREE.DataTexture(new Uint8Array([r, g, b, 128]), 1, 1);
      dt.wrapS = THREE.RepeatWrapping;
      dt.wrapT = THREE.RepeatWrapping;
      dt.colorSpace = THREE.NoColorSpace;
      dt.needsUpdate = true;
      return dt;
    };
    const grass = mkDummy(72, 138, 52);
    const sand = mkDummy(222, 176, 108);
    const rock = mkDummy(108, 114, 126);
    return {
      grass,
      sand,
      rock,
      dispose: () => {
        grass.dispose();
        sand.dispose();
        rock.dispose();
      },
    };
  }

  const S = 256;
  const buildTex = (
    fillPixel: (x: number, y: number, out: Uint8ClampedArray, idx: number) => void,
  ): THREE.CanvasTexture => {
    const c = document.createElement("canvas");
    c.width = S;
    c.height = S;
    const ctx = c.getContext("2d")!;
    const img = ctx.createImageData(S, S);
    const data = img.data;
    for (let y = 0; y < S; y++) {
      for (let x = 0; x < S; x++) {
        fillPixel(x, y, data, (y * S + x) * 4);
      }
    }
    quantizeRgb555BayerBuffer(data, S, S);
    ctx.putImageData(img, 0, 0);
    const t = new THREE.CanvasTexture(c);
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.RepeatWrapping;
    t.magFilter = THREE.NearestFilter;
    t.minFilter = THREE.NearestMipmapLinearFilter;
    t.colorSpace = THREE.NoColorSpace;
    t.anisotropy = 1;
    t.needsUpdate = true;
    return t;
  };

  // 1. Crisp Clover & Meadow Turf Texture (RGBA: .a = clump height, lush emerald/olive without neon clipping)
  const grass = buildTex((x, y, out, idx) => {
    const u = x / S;
    const v = y / S;
    const clump = periodicValueNoise(u * 14, v * 14, 14, 11);
    const tuft = periodicValueNoise(u * 42, v * 42, 42, 37);
    const blade = texHash((x >> 1) & 127, (y >> 1) & 127);
    const hVal = Math.max(0, Math.min(1, clump * 0.54 + tuft * 0.34 + blade * 0.12));
    const q = Math.floor(hVal * 4.99) / 4.0;
    const cloverTip = blade > 0.88 && clump > 0.56 ? 12 : 0;
    out[idx] = Math.max(0, Math.min(255, 48 + q * 44 + cloverTip));
    out[idx + 1] = Math.max(0, Math.min(255, 98 + q * 54 + cloverTip * 0.7));
    out[idx + 2] = Math.max(0, Math.min(255, 36 + q * 26));
    out[idx + 3] = Math.round(hVal * 255);
  });

  // 2. Crisp Organic Golden-Ochre Desert Sand Texture (RGBA: .a = drift height, zero parallel moire stripes!)
  const sand = buildTex((x, y, out, idx) => {
    const u = x / S;
    const v = y / S;
    const drift = periodicValueNoise(u * 10, v * 10, 10, 73);
    const pocket = periodicValueNoise(u * 28, v * 20, 28, 131);
    const grain = periodicValueNoise(u * 64, v * 64, 64, 197);
    const speck = texHash(x & 255, y & 255);
    const pebble = speck > 0.982 ? -18 : speck < 0.018 ? 14 : 0;
    const hVal = Math.max(0, Math.min(1, drift * 0.52 + pocket * 0.33 + grain * 0.15));
    const q = Math.floor(hVal * 5.99) / 5.0;
    out[idx] = Math.max(0, Math.min(255, 174 + q * 38 + pebble));
    out[idx + 1] = Math.max(0, Math.min(255, 132 + q * 34 + pebble * 0.85));
    out[idx + 2] = Math.max(0, Math.min(255, 82 + q * 28 + pebble * 0.7));
    out[idx + 3] = Math.round(hVal * 255);
  });

  // 3. Crisp Fractured Polygonal Rock & Chiseled Strata Texture (RGBA: .a = block relief height)
  const rock = buildTex((x, y, out, idx) => {
    const u = x / S;
    const v = y / S;
    const gx = u * 12;
    const gy = v * 12;
    const ix = Math.floor(gx);
    const iy = Math.floor(gy);
    let d1 = 99;
    let d2 = 99;
    let cellTone = 0.5;
    for (let oy = -1; oy <= 1; oy++) {
      for (let ox = -1; ox <= 1; ox++) {
        const cx = (((ix + ox) % 12) + 12) % 12;
        const cy = (((iy + oy) % 12) + 12) % 12;
        const jx = ix + ox + 0.18 + texHash(cx + 101, cy + 211) * 0.64;
        const jy = iy + oy + 0.18 + texHash(cx + 307, cy + 401) * 0.64;
        const dx = gx - jx;
        const dy = (gy - jy) * 1.45;
        const dist = Math.hypot(dx, dy);
        if (dist < d1) {
          d2 = d1;
          d1 = dist;
          cellTone = texHash(cx + 509, cy + 613);
        } else if (dist < d2) {
          d2 = dist;
        }
      }
    }
    const edgeDist = d2 - d1;
    const crack = edgeDist < 0.085 ? 0.35 : 1.0;
    const bevel = Math.min(1, edgeDist / 0.22);
    const strataSeam = (y + Math.floor(periodicValueNoise(u * 8, v * 8, 8, 91) * 9)) % 32 < 2 ? 0.45 : 1.0;
    const grit = (texHash(x & 255, y & 255) - 0.5) * 0.10;
    const hVal = Math.max(0, Math.min(1, bevel * strataSeam * (0.45 + cellTone * 0.45) + grit));
    const q = crack * strataSeam * (0.46 + (Math.floor(cellTone * 4.99) / 4.0) * 0.48) + grit;
    const lum = Math.max(40, Math.min(206, 56 + q * 132));
    out[idx] = lum;
    out[idx + 1] = lum + 2;
    out[idx + 2] = lum + 6;
    out[idx + 3] = Math.round(hVal * 255);
  });

  return {
    grass,
    sand,
    rock,
    dispose: () => {
      grass.dispose();
      sand.dispose();
      rock.dispose();
    },
  };
}

const GLSL_QUINTIC_NOISE_DERIV = /* glsl */ `
  vec2 hash2(vec2 p) {
    p = vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)));
    return -1.0 + 2.0 * fract(sin(p) * 43758.5453123);
  }

  // Quintic C2 2D Gradient Noise returning vec3(value, d/dx, d/dz)
  vec3 noised2(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);

    vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
    vec2 du = 30.0 * f * f * (f * (f - 2.0) + 1.0);

    vec2 ga = hash2(i + vec2(0.0, 0.0));
    vec2 gb = hash2(i + vec2(1.0, 0.0));
    vec2 gc = hash2(i + vec2(0.0, 1.0));
    vec2 gd = hash2(i + vec2(1.0, 1.0));

    float va = dot(ga, f - vec2(0.0, 0.0));
    float vb = dot(gb, f - vec2(1.0, 0.0));
    float vc = dot(gc, f - vec2(0.0, 1.0));
    float vd = dot(gd, f - vec2(1.0, 1.0));

    return vec3(
      va + u.x * (vb - va) + u.y * (vc - va) + u.x * u.y * (va - vb - vc + vd),
      ga + u.x * (gb - ga) + u.y * (gc - ga) + u.x * u.y * (ga - gb - gc + gd) +
        du * (u.yx * (va - vb - vc + vd) + vec2(vb, vc) - va)
    );
  }

  const mat2 OCT_ROT = mat2(0.8, -0.6, 0.6, 0.8);
  const mat2 OCT_ROT_T = mat2(0.8, 0.6, -0.6, 0.8);

  // Fast 2-Octave & 3-Octave Rotated Analytical Derivative fBM (Dreamcast++/PS2 speed & crispness!)
  vec3 fbmd2(vec2 x) {
    float v = 0.0;
    vec2 d = vec2(0.0);
    float a = 0.56;
    mat2 m = mat2(1.0, 0.0, 0.0, 1.0);
    for (int i = 0; i < 2; i++) {
      vec3 n = noised2(x);
      vec2 wd = m * n.yz;
      d += wd * a;
      v += a * n.x;
      a *= 0.44;
      x = OCT_ROT * x * 2.04;
      m = 2.04 * m * OCT_ROT_T;
    }
    return vec3(v, d);
  }

  vec3 fbmd3(vec2 x) {
    float v = 0.0;
    vec2 d = vec2(0.0);
    float a = 0.52;
    mat2 m = mat2(1.0, 0.0, 0.0, 1.0);
    for (int i = 0; i < 3; i++) {
      vec3 n = noised2(x);
      vec2 wd = m * n.yz;
      d += wd * a;
      float er = 1.0 / (1.0 + 0.38 * dot(d, d));
      v += a * n.x * er;
      a *= 0.48;
      x = OCT_ROT * x * 2.03;
      m = 2.03 * m * OCT_ROT_T;
    }
    return vec3(v, d);
  }

  // 4-Octave Rotated Analytical Derivative fBM with IQ Pseudo-Erosion
  vec3 fbmd4(vec2 x) {
    float v = 0.0;
    vec2 d = vec2(0.0);
    float a = 0.5;
    mat2 m = mat2(1.0, 0.0, 0.0, 1.0);
    for (int i = 0; i < 4; i++) {
      vec3 n = noised2(x);
      vec2 wd = m * n.yz;
      d += wd * a;
      float er = 1.0 / (1.0 + 0.42 * dot(d, d));
      v += a * n.x * er;
      a *= 0.5;
      x = OCT_ROT * x * 2.03;
      m = 2.03 * m * OCT_ROT_T;
    }
    return vec3(v, d);
  }

  // Canonical Kolmo Per-Triangle Geometric Face Normal (100% Flat-Lit Mountains, Cliffs, Waves & Planets)
  vec3 kolmoGeometricFaceNormal(vec3 worldPos, vec3 refNormal) {
    vec3 dx = dFdx(worldPos);
    vec3 dy = dFdy(worldPos);
    vec3 fn = cross(dx, dy);
    float lenSq = dot(fn, fn);
    if (lenSq < 1e-12) return normalize(refNormal);
    fn *= inversesqrt(lenSq);
    return dot(fn, refNormal) < 0.0 ? -fn : fn;
  }

  float kolmoBayer4x4(vec2 fragCoord) {
    vec2 p = floor(mod(fragCoord, 4.0));
    int idx = int(p.y) * 4 + int(p.x);
    if (idx == 0) return -0.5;
    if (idx == 1) return 0.0;
    if (idx == 2) return -0.375;
    if (idx == 3) return 0.125;
    if (idx == 4) return 0.25;
    if (idx == 5) return -0.25;
    if (idx == 6) return 0.375;
    if (idx == 7) return -0.125;
    if (idx == 8) return -0.3125;
    if (idx == 9) return 0.1875;
    if (idx == 10) return -0.4375;
    if (idx == 11) return 0.0625;
    if (idx == 12) return 0.4375;
    if (idx == 13) return -0.0625;
    if (idx == 14) return 0.3125;
    return -0.1875;
  }

  vec3 kolmoQuantizeRgb555(vec3 col, vec2 fragCoord) {
    float d = kolmoBayer4x4(fragCoord) / 31.0;
    return clamp(floor(clamp(col, 0.0, 1.0) * 31.0 + 0.5 + d * 0.75) / 31.0, 0.0, 1.0);
  }
`;

/**
 * Facepunch Rust x Dreamcast++ / PS2 Crisp Triplanar Height-Splat (`trisplat`) Terrain Shader:
 * - Zero vertical cliff smearing: steep rock faces sample crisp Triplanar (`ZY` / `XZ` / `XY`) blocks with height-winner axis selection
 * - Zero 500m blurry biome mud: every biome edge (Beach, Turf, Desert Sand, Oasis, Cliff Rock, Alpine Snow) resolves via sharp height-splat cuts
 * - Crisp 3-band ("Tri-Lit") Dreamcast/PS2 sunlit contrast with clear air and readable close-up & aerial texels
 */
export function createFlatTerrainMaterial(splats?: TerrainSplatTextures): THREE.ShaderMaterial {
  const fallbackSplats = splats ?? createTerrainSplatTextures(4);
  return new THREE.ShaderMaterial({
    uniforms: {
      uSunDir: { value: SUN_DIRECTION.clone() },
      uWaterLevel: { value: WATER_LEVEL },
      uLakeLevel: { value: LAKE_WATER_LEVEL },
      uOasisLevel: { value: OASIS_WATER_LEVEL },
      uFogColor: { value: new THREE.Color("#c2def6") },
      uFogNear: { value: 7200.0 },
      uFogFar: { value: 15200.0 },
      uStrictNoFog: { value: 1.0 },
      uBrushPos: { value: new THREE.Vector3(0, -9999, 0) },
      uBrushRadius: { value: 24.0 },
      uBrushActive: { value: 0.0 },
      uC12GridActive: { value: 0.0 },
      uAridBlend: { value: 0.0 },
      uGrassTex: { value: fallbackSplats.grass },
      uSandTex: { value: fallbackSplats.sand },
      uRockTex: { value: fallbackSplats.rock },
    },
    vertexShader: /* glsl */ `
      attribute float aRoad;
      attribute vec4 aBiome;
      attribute float aScorch;

      varying vec3 vWorldPos;
      varying vec3 vNormal;
      varying float vRoad;
      varying vec4 vBiome;
      varying float vScorch;

      void main() {
        vRoad = aRoad;
        vBiome = aBiome;
        vScorch = aScorch;
        vNormal = normalize(mat3(modelMatrix) * normal);
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uSunDir;
      uniform float uWaterLevel;
      uniform float uLakeLevel;
      uniform float uOasisLevel;
      uniform vec3 uFogColor;
      uniform float uFogNear;
      uniform float uFogFar;
      uniform float uStrictNoFog;
      uniform vec3 uBrushPos;
      uniform float uBrushRadius;
      uniform float uBrushActive;
      uniform float uC12GridActive;
      uniform float uAridBlend;
      uniform sampler2D uGrassTex;
      uniform sampler2D uSandTex;
      uniform sampler2D uRockTex;

      varying vec3 vWorldPos;
      varying vec3 vNormal;
      varying float vRoad;
      varying vec4 vBiome;
      varying float vScorch;

      ${GLSL_QUINTIC_NOISE_DERIV}

      // Sharp Height-Winner Triplanar Rock Sampler ("Tri-Slit" / Crisp Triplanar — zero 3-axis ghost blur, zero vertical cliff stretch!)
      vec4 sampleTriplanarRockSharp(vec3 wp, vec3 n) {
        vec3 an = pow(abs(n), vec3(12.0));
        vec4 rx = texture2D(uRockTex, wp.zy * 0.042) * 0.62 + texture2D(uRockTex, wp.zy * 0.19) * 0.38;
        vec4 ry = texture2D(uRockTex, wp.xz * 0.042) * 0.62 + texture2D(uRockTex, wp.xz * 0.19) * 0.38;
        vec4 rz = texture2D(uRockTex, wp.xy * 0.042) * 0.62 + texture2D(uRockTex, wp.xy * 0.19) * 0.38;

        // Modulate axis dominance by per-texel block height (.a) so seams snap cleanly along rock cracks
        vec3 hw = an * (vec3(0.35) + vec3(rx.a, ry.a, rz.a));
        float maxW = max(hw.x, max(hw.y, hw.z));
        vec3 sharpW = max(hw - vec3(maxW * 0.72), vec3(0.0));
        sharpW /= max(sharpW.x + sharpW.y + sharpW.z, 1e-5);
        return rx * sharpW.x + ry * sharpW.y + rz * sharpW.z;
      }

      void main() {
        // 100% Canonical Kolmo Flat-Lit Polygon Face Normal — zero Phong normal smoothing on mountains or cliffs!
        vec3 faceN = kolmoGeometricFaceNormal(vWorldPos, vNormal);
        vec3 N = faceN;
        float camDist = length(cameraPosition - vWorldPos);

        float desertW = clamp(max(vBiome.x, uAridBlend), 0.0, 1.0);
        float oasisW = clamp(vBiome.y, 0.0, 1.0);
        float lakeW = clamp(vBiome.z, 0.0, 1.0);
        float snowW = clamp(vBiome.w, 0.0, 1.0);

        float h = vWorldPos.y;
        float relOcean = h - uWaterLevel;
        float macroSlope = 1.0 - clamp(faceN.y, 0.0, 1.0);
        float slope = macroSlope;

        // Crisp Nearest-filtered RGB555-dithered splat textures
        vec4 grassNear = texture2D(uGrassTex, vWorldPos.xz * 0.135);
        vec4 grassMacro = texture2D(uGrassTex, vWorldPos.xz * 0.0145 + vec2(0.37, 0.61));
        vec4 grassTex = mix(grassNear, grassMacro, 0.34);

        vec4 sandNear = texture2D(uSandTex, vWorldPos.xz * 0.125);
        vec4 sandMacro = texture2D(uSandTex, vWorldPos.xz * 0.013 - vec2(0.23, 0.49));
        vec4 sandTex = mix(sandNear, sandMacro, 0.32);

        vec4 rockTex = sampleTriplanarRockSharp(vWorldPos, faceN);

        // Low-cost 2-octave macro organic curve so biome splat cuts meander naturally without bending face normals
        vec3 nMacro = fbmd2(vWorldPos.xz * 0.0065);

        // ── Crisp Stylized Dreamcast++ / PS2 Material Swatches (Zero Overexposure, Zero Blur!) ──
        vec3 coralShoalCol = sandTex.rgb * vec3(1.02, 0.98, 0.88);
        vec3 beachSandCol = sandTex.rgb * vec3(1.10, 1.06, 0.96);

        // Rich Clover & Emerald Turf (coastal -> highland)
        vec3 turfBase = grassTex.rgb * vec3(0.95, 1.00, 0.92);
        vec3 highlandTurf = grassTex.rgb * vec3(1.06, 0.94, 0.84);
        float highlandCut = smoothstep(0.46, 0.54, smoothstep(55.0, 120.0, relOcean) + (grassTex.a - 0.5) * 0.26);
        vec3 meadowCol = mix(turfBase, highlandTurf, highlandCut);

        // Warm Golden-Ochre Desert Sand & Subtle Sun-Bleached Playa (zero blinding white blobs!)
        vec3 goldenSand = sandTex.rgb * vec3(1.02, 0.96, 0.88);
        vec3 playaSand = sandTex.rgb * vec3(1.12, 1.08, 0.98);
        float playaCut = smoothstep(0.47, 0.53, (0.46 - nMacro.x * 0.72) + (sandTex.a - 0.5) * 0.24) * (1.0 - uAridBlend * 0.5);
        vec3 desertCol = mix(goldenSand, playaSand, playaCut);

        // Crisp Triplanar Cliff Rock: Charcoal-Slate Alpine Granite (Island) vs Rust Terracotta Sandstone (Forever Road)
        float rockLum = dot(rockTex.rgb, vec3(0.3333));
        vec3 slateGranite = mix(vec3(0.22, 0.25, 0.31), vec3(0.52, 0.55, 0.61), clamp(rockLum * 1.45 - 0.22, 0.0, 1.0));
        vec3 rustSandstone = mix(vec3(0.52, 0.23, 0.14), vec3(0.82, 0.48, 0.28), clamp(rockLum * 1.45 - 0.20, 0.0, 1.0));
        vec3 cliffCol = mix(slateGranite, rustSandstone, uAridBlend);

        // Crisp Oasis Turf & Travertine Spring Rim
        vec3 oasisTurfCol = grassTex.rgb * vec3(0.88, 1.08, 0.94);
        vec3 oasisSpringSand = sandTex.rgb * vec3(1.08, 1.03, 0.92);

        // Crisp Glacial Lake Shingle
        vec3 lakeShingleCol = mix(vec3(0.38, 0.41, 0.44), vec3(0.58, 0.57, 0.53), clamp(rockLum * 1.35 - 0.12, 0.0, 1.0));

        // Crisp Alpine Snowpack with Cerulean Shadow Contrast
        float snowTexStep = smoothstep(0.38, 0.62, sandTex.a);
        vec3 snowCol = mix(vec3(0.84, 0.90, 0.97), vec3(0.95, 0.97, 0.99), snowTexStep);

        // ── SHARP HEIGHT-BLENDED SPLAT CUTS (trisplat — Zero Airbrushed Mud!) ──
        vec3 col = meadowCol;

        // 1. Emerald Meadow <-> Golden Desert Sand (crisp scalloped turf-to-sand cut!)
        float desertScore = desertW + (sandTex.a - grassTex.a) * 0.26 + nMacro.x * 0.12;
        float desertCut = smoothstep(0.48, 0.52, desertScore);
        col = mix(col, desertCol, desertCut);

        // 2. Coastal Beach Sand & Coral Shoal (crisp bluff turf edge!)
        if (uAridBlend < 0.5) {
          float beachBand = (1.0 - smoothstep(4.6, 7.6, relOcean + nMacro.x * 2.2)) * (1.0 - smoothstep(0.24, 0.30, macroSlope));
          float beachCut = smoothstep(0.47, 0.53, beachBand + (sandTex.a - grassTex.a) * 0.25);
          col = mix(col, beachSandCol, beachCut);

          float shoalCut = 1.0 - smoothstep(-0.35, 0.15, relOcean + (sandTex.a - 0.5) * 0.35);
          col = mix(col, coralShoalCol, shoalCut);
        }

        // 3. Artesian Oasis: Crisp Botanical Turf Edge & Crisp Sandy Spring Shore
        if (oasisW > 0.02) {
          float oasisTurfCut = smoothstep(0.47, 0.53, oasisW + (grassTex.a - sandTex.a) * 0.26);
          float relOasis = h - uOasisLevel;
          float springBeachCut = 1.0 - smoothstep(1.1, 1.6, relOasis + (sandTex.a - 0.5) * 0.45);
          vec3 oasisCombined = mix(oasisTurfCol, oasisSpringSand, springBeachCut);
          col = mix(col, oasisCombined, oasisTurfCut);
        }

        // 4. Perched Highland Lake: Crisp Glacial Shingle Rim
        if (lakeW > 0.02) {
          float relLake = h - uLakeLevel;
          float shingleBand = 1.0 - smoothstep(2.2, 3.4, relLake + (rockTex.a - 0.5) * 0.8);
          float shingleCut = smoothstep(0.46, 0.54, lakeW * shingleBand + (rockTex.a - grassTex.a) * 0.22);
          col = mix(col, lakeShingleCol, shingleCut);
        }

        // 5. Steep Triplanar Cliff Rock Outcrops (snap cleanly out of grass/sand along rock fractures!)
        float rockScore = smoothstep(0.21, 0.35, slope + (rockTex.a - 0.5) * 0.15);
        float rockCut = smoothstep(0.46, 0.54, rockScore);
        col = mix(col, cliffCol, rockCut);

        // 6. High-Altitude Alpine Snowpack (razor-sharp white snowdrifts vs dark slate granite!)
        if (snowW > 0.01) {
          float snowScore = snowW + (sandTex.a - rockTex.a) * 0.22 + nMacro.x * 0.12 - macroSlope * 1.16;
          float snowCut = smoothstep(0.33, 0.37, snowScore);
          col = mix(col, snowCol, snowCut);
        } else {
          snowW = 0.0;
        }

        // 7. Crisp Wet Shoreline Band right at the water's edge
        float wetOcean = (1.0 - uAridBlend) * (1.0 - smoothstep(0.55, 0.85, abs(relOcean - 0.25)));
        float wetLake = lakeW * (1.0 - smoothstep(0.45, 0.75, abs((h - uLakeLevel) - 0.2)));
        float wetOasis = oasisW * (1.0 - smoothstep(0.40, 0.65, abs((h - uOasisLevel) - 0.2)));
        float wetness = clamp(max(wetOcean, max(wetLake, wetOasis)), 0.0, 1.0);
        col *= mix(1.0, 0.72, wetness);

        // 8. Tight Compacted Gravel Shoulder Strip right beside Road Ribbon
        if (vRoad > 0.45) {
          vec3 vergeGravel = mix(vec3(0.50, 0.47, 0.43), vec3(0.68, 0.56, 0.42), desertCut) * (0.84 + rockLum * 0.32);
          float roadVergeCut = smoothstep(0.64, 0.74, vRoad + (rockTex.a - 0.5) * 0.18);
          col = mix(col, vergeGravel, roadVergeCut * 0.75);
        }

        // 9. Koota Destructive Crater Ejecta Dust & Charred Basaltic Bowl
        if (vScorch > 0.02) {
          float ejectaBand = smoothstep(0.06, 0.34, vScorch) * (1.0 - smoothstep(0.42, 0.72, vScorch));
          vec3 ejectaCol = mix(vec3(0.46, 0.40, 0.32), vec3(0.58, 0.45, 0.31), desertCut) * (0.85 + rockLum * 0.35);
          col = mix(col, ejectaCol, ejectaBand * 0.85);
          float charCut = smoothstep(0.36, 0.76, vScorch + (rockTex.a - 0.5) * 0.18);
          vec3 basaltChar = mix(vec3(0.09, 0.09, 0.10), vec3(0.20, 0.17, 0.15), clamp(rockLum * 1.3, 0.0, 1.0));
          col = mix(col, basaltChar, charCut);
        }

        // ── Calibrated Kolmo x Facepunch Rust Flat-Lit Polygon Facet Lighting (Zero Smooth Blur!) ──
        vec3 V = normalize(cameraPosition - vWorldPos);
        float rawNdl = dot(N, uSunDir);
        float ndl = max(rawNdl, 0.0);

        float bandShadow = step(0.02, rawNdl);
        float bandMid = step(0.38, rawNdl);
        float flatFacetKey = bandShadow * 0.18 + bandMid * 0.12 + ndl * 0.54;

        vec3 sunIrradiance = vec3(0.98, 0.90, 0.77) * flatFacetKey;
        vec3 skyShadowTint = mix(vec3(0.20, 0.28, 0.43), vec3(0.31, 0.41, 0.57), N.y * 0.5 + 0.5);
        skyShadowTint = mix(skyShadowTint, vec3(0.35, 0.49, 0.71), snowW * 0.35);
        vec3 bounceLight = mix(vec3(0.03, 0.04, 0.03), vec3(0.07, 0.05, 0.02), desertCut) * max(-N.y * 0.5 + 0.5, 0.0);

        vec3 H = normalize(uSunDir + V);
        float spec = pow(max(dot(N, H), 0.0), mix(24.0, 72.0, wetness)) * (wetness * 0.38 + snowW * 0.12) * bandShadow;

        vec3 lit = col * (skyShadowTint + sunIrradiance + bounceLight) + vec3(1.0, 0.97, 0.88) * spec;
        lit = lit / (vec3(1.0) + max(vec3(0.0), lit - vec3(0.75)) * 0.55);
        lit = kolmoQuantizeRgb555(lit, gl_FragCoord.xy);

        // Strict NOFOG law: when uStrictNoFog > 0.5 (default), zero distance fog is applied anywhere (0..420 km)
        float farRim = (1.0 - step(0.5, uStrictNoFog)) * smoothstep(uFogNear, uFogFar, camDist);
        lit = mix(lit, uFogColor, farRim);

        // Interactive C12 lattice & sculpt brush overlays
        if (uC12GridActive > 0.5) {
          float distToCursor = length(vWorldPos.xz - uBrushPos.xz);
          if (distToCursor < 54.0) {
            vec2 g = abs(fract(vWorldPos.xz / 3.0 - 0.5) - 0.5) / fwidth(vWorldPos.xz / 3.0);
            float line = 1.0 - min(min(g.x, g.y), 1.0);
            float fade = 1.0 - clamp(distToCursor / 54.0, 0.0, 1.0);
            lit = mix(lit, vec3(0.22, 0.78, 0.98), line * fade * 0.65);
          }
        }

        if (uBrushActive > 0.5) {
          float bd = length(vWorldPos.xz - uBrushPos.xz);
          float ring = 1.0 - smoothstep(0.0, 1.0, abs(bd - uBrushRadius));
          lit = mix(lit, vec3(0.98, 0.68, 0.12), ring * 0.95);
        }

        // NOFOG law: crisp flat-lit polygons + RGB555 Bayer dither all the way to the horizon
        gl_FragColor = vec4(lit, 1.0);
      }
    `,
  });
}

/**
 * Smooth Analytical Trochoidal + Capillary Ripple Ocean Shader with Beer-Lambert Bathymetry.
 */
export function createOceanWaterMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: {
      uTime: { value: 0 },
      uWaterLevel: { value: WATER_LEVEL },
      uSunDir: { value: SUN_DIRECTION.clone() },
      uFogColor: { value: new THREE.Color("#c2def6") },
      uFogNear: { value: 3200.0 },
      uFogFar: { value: 11800.0 },
      uStrictNoFog: { value: 1.0 },
    },
    vertexShader: /* glsl */ `
      attribute float aSeabedY;
      uniform float uTime;
      uniform float uWaterLevel;

      varying vec3 vWorldPos;
      varying vec3 vWaveNormal;
      varying float vSeabedY;
      varying float vJacobian;

      void addTrochoid(
        vec2 x0,
        vec2 dir,
        float amp,
        float wl,
        float steep,
        float shoalScale,
        inout vec3 disp,
        inout vec3 dPdx,
        inout vec3 dPdz,
        inout float jxx,
        inout float jzz,
        inout float jxz
      ) {
        float a = amp * shoalScale;
        float k = 6.28318530718 / wl;
        float omega = sqrt(9.81 * k);
        float phase = k * dot(dir, x0) - omega * uTime;
        float s = sin(phase);
        float c = cos(phase);
        float qa = steep * a;

        disp.x -= qa * dir.x * s;
        disp.y += a * c;
        disp.z -= qa * dir.y * s;

        float qka = qa * k * c;
        float kaS = k * a * s;

        dPdx.x -= qka * dir.x * dir.x;
        dPdx.y -= kaS * dir.x;
        dPdx.z -= qka * dir.x * dir.y;

        dPdz.x -= qka * dir.x * dir.y;
        dPdz.y -= kaS * dir.y;
        dPdz.z -= qka * dir.y * dir.y;

        jxx -= qka * dir.x * dir.x;
        jzz -= qka * dir.y * dir.y;
        jxz -= qka * dir.x * dir.y;
      }

      void main() {
        vSeabedY = aSeabedY;
        vec4 baseWp = modelMatrix * vec4(position, 1.0);
        vec2 x0 = baseWp.xz;

        float restDepth = uWaterLevel - aSeabedY;
        float shoal = clamp((restDepth + 0.5) / 5.5, 0.06, 1.0);
        // Attenuate 6-44m vertex trochoids past 1.8..7.5 km where radial clipmap rings exceed wavelength (eliminates macro bullseye aliasing)
        float waveLod = 1.0 - smoothstep(1800.0, 7500.0, length(cameraPosition - baseWp.xyz));
        float effShoal = shoal * waveLod;

        vec3 disp = vec3(0.0);
        vec3 dPdx = vec3(1.0, 0.0, 0.0);
        vec3 dPdz = vec3(0.0, 0.0, 1.0);
        float jxx = 1.0;
        float jzz = 1.0;
        float jxz = 0.0;

        addTrochoid(x0, vec2(0.881, 0.473), 0.62, 44.0, 0.34, effShoal, disp, dPdx, dPdz, jxx, jzz, jxz);
        addTrochoid(x0, vec2(-0.412, 0.911), 0.38, 25.0, 0.28, effShoal, disp, dPdx, dPdz, jxx, jzz, jxz);
        addTrochoid(x0, vec2(0.615, -0.788), 0.21, 13.5, 0.22, effShoal, disp, dPdx, dPdz, jxx, jzz, jxz);
        addTrochoid(x0, vec2(-0.936, -0.352), 0.11, 6.8, 0.14, effShoal, disp, dPdx, dPdz, jxx, jzz, jxz);

        vec4 displacedWp = vec4(baseWp.xyz + disp, 1.0);
        vWorldPos = displacedWp.xyz;
        vWaveNormal = normalize(cross(dPdz, dPdx));
        vJacobian = jxx * jzz - jxz * jxz;

        gl_Position = projectionMatrix * viewMatrix * displacedWp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uSunDir;
      uniform vec3 uFogColor;
      uniform float uFogNear;
      uniform float uFogFar;
      uniform float uStrictNoFog;

      varying vec3 vWorldPos;
      varying vec3 vWaveNormal;
      varying float vSeabedY;
      varying float vJacobian;

      ${GLSL_QUINTIC_NOISE_DERIV}

      void main() {
        float depth = vWorldPos.y - vSeabedY;
        if (depth < -0.05) discard;
        float d = max(depth, 0.0);

        float camDist = length(cameraPosition - vWorldPos);
        vec3 r1 = noised2(vWorldPos.xz * 0.26 + vec2(uTime * 0.42, -uTime * 0.31));

        // Crisp flat-lit geometric wave facets near shore + macro wind-swell facets at orbital zoom
        vec3 N = kolmoGeometricFaceNormal(vWorldPos, vWaveNormal);
        float macroBlend = smoothstep(1400.0, 8500.0, camDist);
        if (macroBlend > 0.001) {
          vec3 mSwell1 = noised2(vWorldPos.xz * 0.00042 + vec2(uTime * 0.012, -uTime * 0.009));
          vec3 mSwell2 = noised2(vWorldPos.xz * 0.00165 - vec2(uTime * 0.018, uTime * 0.014));
          vec2 swellSlope = (mSwell1.yz * 0.055 + mSwell2.yz * 0.032) * macroBlend;
          N = normalize(vec3(N.x - swellSlope.x, N.y, N.z - swellSlope.y));
        }
        vec3 V = normalize(cameraPosition - vWorldPos);

        vec3 sigma = vec3(0.32, 0.072, 0.028);
        vec3 transmittance = exp(-sigma * d);

        vec3 shallowSand = vec3(0.86, 0.79, 0.60);
        // Bayer-quantized shallow sandbar caustic network (0..6.5m depth)
        float cA = sin(vWorldPos.x * 0.62 + vWorldPos.z * 0.41 + uTime * 1.45 + r1.x * 2.1);
        float cB = cos(vWorldPos.x * 0.47 - vWorldPos.z * 0.68 - uTime * 1.22 + r1.y * 1.9);
        float causticRaw = smoothstep(0.62, 0.88, 1.0 - abs(cA + cB) * 0.5);
        float causticFade = (1.0 - smoothstep(0.2, 6.8, d)) * (1.0 - smoothstep(420.0, 1100.0, camDist));
        shallowSand += vec3(0.20, 0.24, 0.22) * causticRaw * causticFade;

        vec3 deepBed = vec3(0.022, 0.095, 0.22);
        vec3 seabedCol = mix(shallowSand, deepBed, smoothstep(0.0, 22.0, d));

        vec3 scatterShallow = vec3(0.05, 0.65, 0.71);
        vec3 scatterDeep = vec3(0.015, 0.15, 0.37);
        vec3 inScatter = mix(scatterShallow, scatterDeep, smoothstep(0.0, 28.0, d)) * (1.0 - transmittance);

        vec3 refractedBody = seabedCol * transmittance + inScatter;

        float cosTheta = clamp(dot(N, V), 0.0, 1.0);
        float fresnel = 0.02 + 0.98 * pow(1.0 - cosTheta, 5.0);

        vec3 R = reflect(-V, N);
        vec3 skyZenith = vec3(0.16, 0.44, 0.84);
        vec3 skyRefl = mix(uFogColor, skyZenith, clamp(R.y * 1.35, 0.0, 1.0));

        vec3 H = normalize(uSunDir + V);
        float distSpecAtten = 1.0 - smoothstep(2800.0, 14000.0, camDist) * 0.65;
        float spec = (pow(max(dot(N, H), 0.0), 220.0) * 2.2 + pow(max(dot(N, H), 0.0), 36.0) * 0.18) * distSpecAtten;

        vec3 col = mix(refractedBody, skyRefl, clamp(fresnel * 0.78, 0.0, 0.84)) + vec3(1.0, 0.97, 0.88) * spec;

        // Shore-parallel bathymetry-refracted multi-band surf (celerity slows as sqrt(g*d) -> compressed parallel breakers!)
        float shoalPhase = sqrt(max(d, 0.02)) * 9.4 - uTime * 2.95 + r1.x * 1.35;
        float surfTrain = 0.5 + 0.5 * sin(shoalPhase);
        float shoreProx = 1.0 - smoothstep(0.0, 3.6, d);
        float swashLip = 1.0 - smoothstep(0.0, 0.42, d);
        float surfScore = shoreProx * (surfTrain * 0.68 + (1.0 - clamp(d / 3.6, 0.0, 1.0)) * 0.48) + swashLip * 0.45;
        float shoreFoam = smoothstep(0.56, 0.62, surfScore);
        float whitecapGlint = smoothstep(0.76, 0.72, vJacobian) * smoothstep(0.62, 0.68, r1.x * 0.5 + 0.5) * (1.0 - smoothstep(1400.0, 3400.0, camDist));
        float foam = clamp(max(shoreFoam * 0.94, whitecapGlint * 0.55), 0.0, 1.0);

        col = mix(col, vec3(0.97, 0.99, 1.0), foam);

        float alpha = clamp(1.0 - transmittance.g * 0.58 + fresnel * 0.44 + foam * 0.90, 0.38, 0.98);
        alpha *= smoothstep(0.0, 0.16, d + 0.04);

        // Decorrelated screen + world-XZ interleaved gradient dither past 900m eliminates concentric 5-bit Fresnel rings at 90 km orbital zoom
        float macroDitherFade = smoothstep(900.0, 4200.0, camDist);
        if (macroDitherFade > 0.001) {
          float ign = fract(52.9829189 * fract(dot(gl_FragCoord.xy + floor(vWorldPos.xz * 0.013), vec2(0.06711056, 0.00583715))));
          float ign2 = fract(52.9829189 * fract(dot(gl_FragCoord.yx * 1.17 - floor(vWorldPos.zx * 0.007), vec2(0.06711056, 0.00583715))));
          vec3 triDither = vec3((ign + ign2 - 1.0) * (0.92 / 31.0));
          col = clamp(col + triDither * macroDitherFade, 0.0, 1.0);
        }

        col = kolmoQuantizeRgb555(col, gl_FragCoord.xy);
        float farRim = (1.0 - step(0.5, uStrictNoFog)) * smoothstep(uFogNear, uFogFar, camDist);
        col = mix(col, uFogColor, farRim);
        alpha = mix(alpha, 1.0, farRim);
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });
}

/**
 * Flowing Flat-Lit RGB555 Alpine River Ribbon Shader (`createRiverWaterMaterial`).
 * Consumes `buildRiverRibbonGeometry` attributes (`aFlowGrade`, `aRiverDepth`, `uv.x` bank-to-bank, `uv.y` downstream m).
 */
export function createRiverWaterMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
    uniforms: {
      uTime: { value: 0 },
      uSunDir: { value: SUN_DIRECTION.clone() },
      uSkyColor: { value: new THREE.Color("#c2def6") },
    },
    vertexShader: /* glsl */ `
      attribute float aFlowGrade;
      attribute float aRiverDepth;
      uniform float uTime;

      varying vec3 vWorldPos;
      varying vec2 vUv;
      varying float vFlowGrade;
      varying float vRiverDepth;

      void main() {
        vUv = uv;
        vFlowGrade = aFlowGrade;
        vRiverDepth = aRiverDepth;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        float bankCalm = sin(clamp(uv.x, 0.0, 1.0) * 3.14159265);
        float rapidAmp = (0.04 + clamp(aFlowGrade * 2.2, 0.0, 0.18)) * bankCalm;
        wp.y += sin(uv.y * 0.45 - uTime * 5.2 + uv.x * 4.0) * rapidAmp;
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uSunDir;
      uniform vec3 uSkyColor;

      varying vec3 vWorldPos;
      varying vec2 vUv;
      varying float vFlowGrade;
      varying float vRiverDepth;

      ${GLSL_QUINTIC_NOISE_DERIV}

      void main() {
        float bankDist = min(vUv.x, 1.0 - vUv.x) * 2.0;
        float d = max(vRiverDepth * (0.22 + 0.78 * bankDist), 0.05);

        vec3 N = kolmoGeometricFaceNormal(vWorldPos, vec3(0.0, 1.0, 0.0));
        vec3 V = normalize(cameraPosition - vWorldPos);

        float flowSpeed = 2.4 + clamp(vFlowGrade * 16.0, 0.0, 4.8);
        vec2 flowUv = vec2(vUv.x * 3.6, vUv.y * 0.16 - uTime * flowSpeed * 0.28);
        vec3 nFlow = noised2(flowUv * 2.2);
        vec3 nFine = noised2(flowUv * 5.4 + vec2(3.7, -1.9));

        vec3 sigma = vec3(0.38, 0.095, 0.048);
        vec3 trans = exp(-sigma * d);
        vec3 gravelBed = vec3(0.46, 0.44, 0.39);
        vec3 glacialTeal = mix(vec3(0.06, 0.56, 0.64), vec3(0.02, 0.24, 0.38), smoothstep(0.3, 2.8, d));
        vec3 bodyCol = gravelBed * trans + glacialTeal * (1.0 - trans);

        float cosTheta = clamp(dot(N, V), 0.0, 1.0);
        float fresnel = 0.03 + 0.97 * pow(1.0 - cosTheta, 5.0);
        vec3 skyRefl = mix(uSkyColor, vec3(0.18, 0.46, 0.84), 0.55);

        vec3 H = normalize(uSunDir + V);
        float spec = pow(max(dot(N, H), 0.0), 160.0) * 1.85;

        vec3 col = mix(bodyCol, skyRefl, clamp(fresnel * 0.72, 0.0, 0.82)) + vec3(1.0, 0.97, 0.88) * spec;

        // Stepped whitewater rapids over steep river drops + bank swash foam
        float rapidMask = clamp(vFlowGrade * 5.8, 0.0, 1.0);
        float streak = nFlow.x * 0.55 + nFine.x * 0.45 + 0.5;
        float rapidFoam = smoothstep(0.56, 0.64, streak * (0.42 + rapidMask * 0.78));
        float bankFoam = (1.0 - smoothstep(0.0, 0.16, bankDist)) * smoothstep(0.42, 0.52, nFine.x * 0.5 + 0.55);
        float foam = clamp(max(rapidFoam * (0.28 + rapidMask * 0.72), bankFoam * 0.82), 0.0, 1.0);

        col = mix(col, vec3(0.96, 0.99, 1.0), foam);
        col = kolmoQuantizeRgb555(col, gl_FragCoord.xy);

        float alpha = clamp(0.64 + (1.0 - trans.g) * 0.28 + foam * 0.35, 0.55, 0.97) * smoothstep(0.0, 0.06, bankDist);
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });
}

/**
 * Dedicated Perched Inland Water Shader for the Highland Glacial Lake (+76.0m)
 * and Artesian Desert Oasis Lagoon (+16.5m).
 */
export function createInlandWaterMaterial(style: "lake" | "oasis"): THREE.ShaderMaterial {
  const isOasis = style === "oasis";
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: {
      uTime: { value: 0 },
      uSunDir: { value: SUN_DIRECTION.clone() },
      uFogColor: { value: new THREE.Color("#c2def6") },
      uFogNear: { value: 3200.0 },
      uFogFar: { value: 11800.0 },
      uShallowScatter: {
        value: isOasis ? new THREE.Color(0.06, 0.68, 0.62) : new THREE.Color(0.04, 0.48, 0.58),
      },
      uDeepScatter: {
        value: isOasis ? new THREE.Color(0.02, 0.32, 0.36) : new THREE.Color(0.015, 0.14, 0.28),
      },
    },
    vertexShader: /* glsl */ `
      attribute float aSeabedY;
      attribute float aBasinR;
      uniform float uTime;

      varying vec3 vWorldPos;
      varying float vSeabedY;
      varying float vBasinR;

      void main() {
        vSeabedY = aSeabedY;
        vBasinR = aBasinR;
        vec4 wp = modelMatrix * vec4(position, 1.0);

        float depthEst = max(wp.y - aSeabedY, 0.0);
        float calm = clamp(depthEst / 2.5, 0.0, 1.0);
        wp.y += (sin(wp.x * 0.32 + uTime * 1.4) * 0.045 + cos(wp.z * 0.27 - uTime * 1.1) * 0.035) * calm;

        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uSunDir;
      uniform vec3 uFogColor;
      uniform float uFogNear;
      uniform float uFogFar;
      uniform vec3 uShallowScatter;
      uniform vec3 uDeepScatter;

      varying vec3 vWorldPos;
      varying float vSeabedY;
      varying float vBasinR;

      ${GLSL_QUINTIC_NOISE_DERIV}

      void main() {
        float depth = vWorldPos.y - vSeabedY;
        if (depth < -0.02 || vBasinR > 1.16) discard;
        float d = max(depth, 0.0);

        float camDist = length(cameraPosition - vWorldPos);
        vec3 r1 = noised2(vWorldPos.xz * 0.38 + vec2(uTime * 0.34, uTime * 0.26));
        vec3 N = kolmoGeometricFaceNormal(vWorldPos, vec3(0.0, 1.0, 0.0));
        vec3 V = normalize(cameraPosition - vWorldPos);

        vec3 sigma = vec3(0.36, 0.085, 0.042);
        vec3 transmittance = exp(-sigma * d);

        vec3 shallowBed = vec3(0.72, 0.67, 0.52);
        vec3 deepBed = vec3(0.03, 0.10, 0.16);
        vec3 bedCol = mix(shallowBed, deepBed, smoothstep(0.0, 14.0, d));

        vec3 inScatter = mix(uShallowScatter, uDeepScatter, smoothstep(0.0, 18.0, d)) * (1.0 - transmittance);
        vec3 bodyCol = bedCol * transmittance + inScatter;

        float cosTheta = clamp(dot(N, V), 0.0, 1.0);
        float fresnel = 0.02 + 0.98 * pow(1.0 - cosTheta, 5.0);

        vec3 R = reflect(-V, N);
        vec3 skyRefl = mix(uFogColor, vec3(0.25, 0.50, 0.82), clamp(R.y * 1.35, 0.0, 1.0));

        vec3 H = normalize(uSunDir + V);
        float spec = pow(max(dot(N, H), 0.0), 260.0) * 2.0 + pow(max(dot(N, H), 0.0), 42.0) * 0.14;

        vec3 col = mix(bodyCol, skyRefl, clamp(fresnel * 0.85, 0.0, 0.88)) + vec3(1.0, 0.97, 0.88) * spec;

        float shoreWave = 0.5 + 0.5 * sin(d * 8.5 - uTime * 2.2 + r1.x * 1.6);
        float shoreRipple = smoothstep(0.58, 0.64, (1.0 - smoothstep(0.0, 0.95, d)) * (shoreWave * 0.6 + 0.45));
        col = mix(col, vec3(0.96, 0.99, 1.0), shoreRipple * 0.82);

        float alpha = clamp(1.0 - transmittance.g * 0.55 + fresnel * 0.45 + shoreRipple * 0.65, 0.42, 0.98);
        alpha *= smoothstep(0.0, 0.12, d + 0.02);

        col = kolmoQuantizeRgb555(col, gl_FragCoord.xy);
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });
}

/**
 * High-Resolution Triplanar Analytical-Derivative Planetary Surface Shader
 * for Cube-Sphere Worlds (`terra`, `moon`, `cryo`) — Zero Pole Pinching, Zero Vertex-Color Mush!
 */
export function createPlanetSurfaceMaterial(palette: "terra" | "moon" | "cryo"): THREE.ShaderMaterial {
  const paletteId = palette === "terra" ? 0 : palette === "moon" ? 1 : 2;
  const atmoTint =
    palette === "terra"
      ? new THREE.Color("#4ea3ff")
      : palette === "cryo"
        ? new THREE.Color("#7dd3fc")
        : new THREE.Color("#94a3b8");

  return new THREE.ShaderMaterial({
    uniforms: {
      uSunDir: { value: SUN_DIRECTION.clone() },
      uPaletteId: { value: paletteId },
      uAtmoColor: { value: atmoTint },
      uAtmoStrength: { value: palette === "moon" ? 0.08 : 0.42 },
    },
    vertexShader: /* glsl */ `
      attribute float aAlt;

      varying vec3 vLocalPos;
      varying vec3 vWorldPos;
      varying vec3 vNormal;
      varying vec3 vSphereDir;
      varying float vAlt;

      void main() {
        vLocalPos = position;
        vAlt = aAlt;
        vSphereDir = normalize(mat3(modelMatrix) * normalize(position));
        vNormal = normalize(mat3(modelMatrix) * normal);
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uSunDir;
      uniform int uPaletteId;
      uniform vec3 uAtmoColor;
      uniform float uAtmoStrength;

      varying vec3 vLocalPos;
      varying vec3 vWorldPos;
      varying vec3 vNormal;
      varying vec3 vSphereDir;
      varying float vAlt;

      ${GLSL_QUINTIC_NOISE_DERIV}

      // Seamless Triplanar Analytical-Derivative fBM on Curved Worlds
      vec4 triplanarFbmd(vec3 p, vec3 w, float scale) {
        vec3 nx = fbmd4(p.zy * scale);
        vec3 ny = fbmd4(p.xz * scale + 17.3);
        vec3 nz = fbmd4(p.xy * scale - 9.1);
        float val = nx.x * w.x + ny.x * w.y + nz.x * w.z;
        vec3 grad =
          vec3(0.0, nx.z, nx.y) * w.x +
          vec3(ny.y, 0.0, ny.z) * w.y +
          vec3(nz.y, nz.z, 0.0) * w.z;
        return vec4(val, grad);
      }

      void main() {
        vec3 faceN = kolmoGeometricFaceNormal(vWorldPos, vNormal);
        vec3 N = faceN;
        vec3 upDir = normalize(vSphereDir);

        vec3 blend = pow(abs(upDir), vec3(4.0));
        blend /= max(blend.x + blend.y + blend.z, 1e-4);

        float fw = max(length(fwidth(vLocalPos)), 1e-3);
        float wFine = 1.0 / (1.0 + fw * 1.65);

        vec4 tMeso = triplanarFbmd(vLocalPos, blend, 0.16);
        vec4 tFine = triplanarFbmd(vLocalPos, blend, 0.85);

        float slope = 1.0 - clamp(dot(faceN, upDir), 0.0, 1.0);
        float lat = abs(upDir.y);
        float texVar = clamp(tMeso.x * 0.55 + tFine.x * 0.35 * wFine + 0.5, 0.0, 1.0);
        vec3 col = vec3(0.5);
        float specMask = 0.04;

        if (uPaletteId == 0) {
          // Alpha-Terra: Coral shoals -> golden beaches -> emerald continents -> desert belts -> granite cordilleras -> polar & alpine ice caps
          vec3 abyssBed = vec3(0.06, 0.16, 0.24);
          vec3 shoalSand = vec3(0.78, 0.71, 0.53);
          vec3 beachSand = vec3(0.85, 0.78, 0.60);
          vec3 lushBiome = mix(vec3(0.14, 0.38, 0.16), vec3(0.31, 0.50, 0.21), texVar);
          vec3 savannaCol = mix(vec3(0.68, 0.55, 0.33), vec3(0.52, 0.46, 0.25), texVar);
          vec3 rockCliff = mix(vec3(0.24, 0.26, 0.29), vec3(0.45, 0.42, 0.38), texVar);
          vec3 snowCap = vec3(0.94, 0.97, 1.0);

          float aridBelt = (1.0 - smoothstep(0.12, 0.42, abs(lat - 0.22))) * smoothstep(-0.1, 0.35, tMeso.x);
          vec3 landVeg = mix(lushBiome, savannaCol, aridBelt * 0.82);

          col = mix(abyssBed, shoalSand, smoothstep(-3.2, -0.2, vAlt));
          col = mix(col, beachSand, smoothstep(-0.25, 0.35, vAlt));
          col = mix(col, landVeg, smoothstep(0.45, 1.45, vAlt));
          col = mix(col, rockCliff, smoothstep(0.24, 0.48, slope));

          float polarSnow = smoothstep(0.72, 0.88, lat + tMeso.x * 0.12) * smoothstep(0.1, 0.6, vAlt);
          float alpineSnow = smoothstep(4.2, 6.2, vAlt + tMeso.x * 0.9) * (1.0 - smoothstep(0.36, 0.58, slope));
          float snowAmt = clamp(max(polarSnow, alpineSnow), 0.0, 1.0);
          col = mix(col, snowCap, snowAmt);

          // Wet capillary shoreline darkening
          float wetShore = 1.0 - smoothstep(0.0, 0.55, abs(vAlt - 0.12));
          col *= mix(1.0, 0.65, wetShore);
          specMask = wetShore * 0.45 + snowAmt * 0.18;
        } else if (uPaletteId == 1) {
          // Beta-Crag Moon: Basaltic maria basins, anorthositic regolith highlands, & bright crater ejecta rays
          vec3 darkMaria = vec3(0.19, 0.20, 0.23);
          vec3 regolith = mix(vec3(0.42, 0.41, 0.40), vec3(0.58, 0.56, 0.53), texVar);
          vec3 brightEjecta = vec3(0.74, 0.72, 0.68);
          col = mix(darkMaria, regolith, smoothstep(-1.4, 0.8, vAlt + tMeso.x * 0.6));
          col = mix(col, brightEjecta, smoothstep(1.8, 3.6, vAlt) * 0.72);
          col = mix(col, vec3(0.28, 0.27, 0.29), smoothstep(0.32, 0.55, slope) * 0.65);
          specMask = 0.05;
        } else {
          // Gamma-Cryo Europa/Enceladus World: Deep cerulean tectonic tiger-stripe rifts & crystalline nitrogen ice
          vec3 crevasseBlue = vec3(0.08, 0.34, 0.62);
          vec3 glacialCyan = mix(vec3(0.52, 0.78, 0.93), vec3(0.76, 0.90, 0.98), texVar);
          vec3 frostRidge = vec3(0.94, 0.98, 1.0);
          col = mix(crevasseBlue, glacialCyan, smoothstep(-0.72, 0.12, vAlt));
          col = mix(col, frostRidge, smoothstep(0.18, 0.82, vAlt));
          col = mix(col, crevasseBlue, smoothstep(0.28, 0.52, slope) * 0.62);
          specMask = 0.34;
        }

        vec3 V = normalize(cameraPosition - vWorldPos);
        float ndl = max(dot(N, uSunDir), 0.0);
        float sunSphere = dot(upDir, uSunDir);
        float dayTerm = smoothstep(-0.16, 0.18, sunSphere);

        vec3 sunLight = vec3(1.12, 1.02, 0.90) * ndl;
        vec3 atmoScatter = uAtmoColor * (0.06 + 0.22 * max(sunSphere * 0.5 + 0.5, 0.0)) * (0.35 + uAtmoStrength);
        vec3 H = normalize(uSunDir + V);
        float spec = pow(max(dot(N, H), 0.0), 48.0) * specMask * ndl;

        vec3 lit = col * (sunLight + atmoScatter) + vec3(1.0, 0.98, 0.92) * spec;

        // Planetary Rayleigh limb aerial perspective on day side
        float rim = 1.0 - clamp(dot(upDir, V), 0.0, 1.0);
        float limbGlow = pow(rim, 3.2) * uAtmoStrength * (0.25 + 0.75 * dayTerm);
        lit = mix(lit, uAtmoColor * 1.15, clamp(limbGlow, 0.0, 0.72));
        lit = kolmoQuantizeRgb555(lit, gl_FragCoord.xy);

        gl_FragColor = vec4(lit, 1.0);
      }
    `,
  });
}

/**
 * Outer Rayleigh/Mie Planetary Atmosphere Scattering Shell (`BackSide`, Additive).
 */
export function createPlanetAtmosphereMaterial(colorHex = "#4da6ff"): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.BackSide,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uSunDir: { value: SUN_DIRECTION.clone() },
      uColor: { value: new THREE.Color(colorHex) },
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorldPos;
      varying vec3 vSphereNormal;

      void main() {
        vSphereNormal = normalize(mat3(modelMatrix) * normalize(position));
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uSunDir;
      uniform vec3 uColor;

      varying vec3 vWorldPos;
      varying vec3 vSphereNormal;

      void main() {
        vec3 N = normalize(vSphereNormal);
        vec3 V = normalize(cameraPosition - vWorldPos);
        // On BackSide sphere (1.135 R), mu = -dot(N, V) is 0.0 at outer edge and ~0.47 at planet limb (1.0 R)
        float mu = clamp(-dot(N, V), 0.0, 1.0);
        float density = pow(smoothstep(0.02, 0.48, mu), 2.2) * 0.92;

        float sunPhase = dot(N, uSunDir);
        float dayLit = smoothstep(-0.35, 0.35, sunPhase);
        vec3 sunsetTint = mix(vec3(1.0, 0.52, 0.24), uColor, smoothstep(-0.15, 0.30, sunPhase));

        vec3 scatter = sunsetTint * density * (0.08 + 0.92 * dayLit);
        gl_FragColor = vec4(scatter, clamp(density, 0.0, 1.0));
      }
    `,
  });
}

/**
 * High-Resolution Cube-Sphere Beer-Lambert Equipotential Ocean Shell (`aBedAlt` exact shoreline!).
 */
export function createSphericalWaterMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      uTime: { value: 0 },
      uSunDir: { value: SUN_DIRECTION.clone() },
    },
    vertexShader: /* glsl */ `
      attribute float aBedAlt;
      uniform float uTime;

      varying vec3 vLocalPos;
      varying vec3 vWorldPos;
      varying vec3 vSphereDir;
      varying float vDepth;
      varying float vCrest;

      void main() {
        vec3 radial = normalize(position);
        float restDepth = -aBedAlt;
        float shoal = clamp((restDepth + 0.2) / 2.2, 0.04, 1.0);

        float w1 = sin(position.x * 0.34 + position.z * 0.27 - uTime * 2.1) * 0.16;
        float w2 = cos(position.y * 0.41 - position.x * 0.29 + uTime * 1.7) * 0.11;
        float disp = (w1 + w2) * shoal;

        vCrest = disp;
        vDepth = restDepth + disp;
        vec3 p = position + radial * disp;
        vLocalPos = p;
        vSphereDir = normalize(mat3(modelMatrix) * radial);
        vec4 wp = modelMatrix * vec4(p, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uSunDir;

      varying vec3 vLocalPos;
      varying vec3 vWorldPos;
      varying vec3 vSphereDir;
      varying float vDepth;
      varying float vCrest;

      ${GLSL_QUINTIC_NOISE_DERIV}

      void main() {
        if (vDepth < -0.02) discard;
        float d = max(vDepth, 0.0);

        vec3 up = normalize(vSphereDir);
        vec3 rY = noised2(vLocalPos.xz * 0.85 + vec2(-uTime * 0.38, uTime * 0.42));
        vec3 N = kolmoGeometricFaceNormal(vWorldPos, up);

        vec3 V = normalize(cameraPosition - vWorldPos);
        float cosTheta = clamp(dot(N, V), 0.0, 1.0);
        float fresnel = 0.03 + 0.97 * pow(1.0 - cosTheta, 5.0);

        // Beer-Lambert turquoise coral reefs -> deep orbital sapphire ocean
        vec3 sigma = vec3(0.55, 0.14, 0.055);
        vec3 trans = exp(-sigma * d);
        vec3 shallowCol = vec3(0.08, 0.62, 0.70);
        vec3 deepCol = vec3(0.015, 0.10, 0.26);
        vec3 body = mix(vec3(0.76, 0.70, 0.52) * trans, vec3(0.0), smoothstep(0.0, 4.5, d)) +
                    mix(shallowCol, deepCol, smoothstep(0.0, 5.5, d)) * (1.0 - trans);

        float dayLit = smoothstep(-0.22, 0.25, dot(up, uSunDir));
        vec3 skyRefl = vec3(0.38, 0.68, 0.96) * (0.18 + 0.82 * dayLit);
        vec3 H = normalize(uSunDir + V);
        float spec = pow(max(dot(N, H), 0.0), 180.0) * 2.1 * dayLit;

        float surfWave = 0.5 + 0.5 * sin(d * 9.0 - uTime * 2.5 + rY.x * 2.2);
        float shoreFoam = (1.0 - smoothstep(0.0, 0.55, d)) * smoothstep(0.42, 0.85, surfWave + (1.0 - d) * 0.4);

        vec3 col = mix(body * (0.16 + 0.92 * dayLit), skyRefl, clamp(fresnel * 0.82, 0.0, 0.88)) + vec3(1.0, 0.97, 0.88) * spec;
        col = mix(col, vec3(0.94, 0.98, 1.0) * (0.25 + 0.75 * dayLit), shoreFoam * 0.75);

        col = kolmoQuantizeRgb555(col, gl_FragCoord.xy);
        float alpha = clamp(1.0 - trans.g * 0.55 + fresnel * 0.45 + shoreFoam * 0.6, 0.42, 0.98);
        alpha *= smoothstep(0.0, 0.08, d + 0.02);

        gl_FragColor = vec4(col, alpha);
      }
    `,
  });
}
