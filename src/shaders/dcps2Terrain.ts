import * as THREE from "three";
import { WATER_LEVEL, LAKE_WATER_LEVEL, OASIS_WATER_LEVEL } from "../core/kolmogorov";

export const SUN_DIRECTION = new THREE.Vector3(-0.66, 0.56, 0.5).normalize();

/**
 * Crisp procedural 2-lane asphalt highway texture (`SRGBColorSpace`, full anisotropy).
 */
export function createRoadTexture(maxAnisotropy = 8): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext("2d")!;

  ctx.fillStyle = "#262a30";
  ctx.fillRect(0, 0, 256, 256);

  for (let i = 0; i < 1600; i++) {
    const x = (i * 73) % 256;
    const y = (i * 137) % 256;
    ctx.fillStyle = i % 2 === 0 ? "#2f343c" : "#1f2328";
    ctx.fillRect(x, y, 2, 2);
  }

  ctx.fillStyle = "#525862";
  ctx.fillRect(0, 0, 14, 256);
  ctx.fillRect(242, 0, 14, 256);

  ctx.fillStyle = "#e2e8f0";
  ctx.fillRect(18, 0, 6, 256);
  ctx.fillRect(232, 0, 6, 256);

  ctx.fillStyle = "#f59e0b";
  ctx.fillRect(124, 16, 8, 96);
  ctx.fillRect(124, 144, 8, 96);

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAnisotropy;
  return tex;
}

/**
 * Crisp FIA Motorsport Racetrack Asphalt + Red/White Apex Kerbs (`SRGBColorSpace`).
 */
export function createRacetrackTexture(maxAnisotropy = 8): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext("2d")!;

  ctx.fillStyle = "#1f2329";
  ctx.fillRect(0, 0, 256, 256);

  ctx.fillStyle = "#181b20";
  ctx.fillRect(68, 0, 120, 256);

  for (let i = 0; i < 1600; i++) {
    const x = (i * 97) % 256;
    const y = (i * 53) % 256;
    ctx.fillStyle = i % 2 === 0 ? "#292e36" : "#171a1f";
    ctx.fillRect(x, y, 2, 2);
  }

  for (let y = 0; y < 256; y += 32) {
    const isRed = (y / 32) % 2 === 0;
    ctx.fillStyle = isRed ? "#dc2626" : "#f8fafc";
    ctx.fillRect(0, y, 22, 32);
    ctx.fillRect(234, y, 22, 32);
  }

  ctx.fillStyle = "#cbd5e1";
  ctx.fillRect(24, 0, 4, 256);
  ctx.fillRect(228, 0, 4, 256);

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAnisotropy;
  return tex;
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
      float er = 1.0 / (1.0 + 0.45 * dot(d, d));
      v += a * n.x * er;
      a *= 0.5;
      x = OCT_ROT * x * 2.03;
      m = 2.03 * m * OCT_ROT_T;
    }
    return vec3(v, d);
  }
`;

/**
 * High-Resolution Smooth Analytical Geological Terrain Shader:
 * - Seamless C1 vertex normals + per-pixel Quintic C2 analytical derivative fBM normals
 * - Multi-biome splatting: Coastal Beach, Lush Meadow, Perched Highland Lake, Sand Dune Desert,
 *   Artesian Emerald Oasis, Stratified Granite Mountain Cliffs, and Alpine Glacier Snowpack
 */
export function createFlatTerrainMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uSunDir: { value: SUN_DIRECTION.clone() },
      uWaterLevel: { value: WATER_LEVEL },
      uLakeLevel: { value: LAKE_WATER_LEVEL },
      uOasisLevel: { value: OASIS_WATER_LEVEL },
      uFogColor: { value: new THREE.Color("#b9d3ea") },
      uFogNear: { value: 3200.0 },
      uFogFar: { value: 11800.0 },
      uBrushPos: { value: new THREE.Vector3(0, -9999, 0) },
      uBrushRadius: { value: 24.0 },
      uBrushActive: { value: 0.0 },
      uC12GridActive: { value: 0.0 },
      uAridBlend: { value: 0.0 },
    },
    vertexShader: /* glsl */ `
      attribute float aRoad;
      attribute vec4 aBiome;

      varying vec3 vWorldPos;
      varying vec3 vNormal;
      varying float vRoad;
      varying vec4 vBiome;

      void main() {
        vRoad = aRoad;
        vBiome = aBiome;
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
      uniform vec3 uBrushPos;
      uniform float uBrushRadius;
      uniform float uBrushActive;
      uniform float uC12GridActive;
      uniform float uAridBlend;

      varying vec3 vWorldPos;
      varying vec3 vNormal;
      varying float vRoad;
      varying vec4 vBiome;

      ${GLSL_QUINTIC_NOISE_DERIV}

      void main() {
        vec3 macroN = normalize(vNormal);
        float camDist = length(cameraPosition - vWorldPos);

        float desertW = clamp(max(vBiome.x, uAridBlend), 0.0, 1.0);
        float oasisW = clamp(vBiome.y, 0.0, 1.0);
        float lakeW = clamp(vBiome.z, 0.0, 1.0);
        float snowW = clamp(vBiome.w, 0.0, 1.0);

        // Distance-attenuated multi-scale analytical derivative detail (zero aliasing at horizon, razor sharp close up)
        float mesoFade = 1.0 - smoothstep(450.0, 3400.0, camDist);
        float microFade = 1.0 - smoothstep(65.0, 520.0, camDist);

        vec3 nMacro = fbmd4(vWorldPos.xz * 0.011);
        vec3 nMeso = fbmd4(vWorldPos.xz * 0.075 + 13.7);
        vec3 nMicro = noised2(vWorldPos.xz * 0.58 - 7.3);

        float macroSlope = 1.0 - clamp(macroN.y, 0.0, 1.0);

        // Natural fractured granite crags & domain-warped rock foliation (zero regular zebra stripes!)
        vec3 nCrag = fbmd4(vec2(vWorldPos.x * 0.022 + vWorldPos.z * 0.017 + nMacro.x * 1.6, vWorldPos.y * 0.045 + nMeso.x * 0.85));
        float rockFoliation = clamp(nCrag.x * 0.9 + nMeso.x * 0.45 + 0.5, 0.0, 1.0);

        // Aeolian wind-blown sand ripples in the desert erg
        float windCoord = vWorldPos.x * 0.81 + vWorldPos.z * 0.59;
        float ripplePhase = windCoord * 3.4 + nMeso.x * 3.6;
        float sandRippleGrad = cos(ripplePhase) * 3.4 * desertW * (1.0 - oasisW) * microFade * 0.028;

        // Analytical surface height gradient perturbation
        float cliffAmp = smoothstep(0.18, 0.52, macroSlope);
        vec2 detailGrad =
          nMacro.yz * (0.14 + cliffAmp * 0.28) +
          nMeso.yz * (0.12 + cliffAmp * 0.26) * mesoFade +
          nCrag.yz * cliffAmp * 0.20 * mesoFade +
          nMicro.yz * 0.06 * microFade +
          vec2(0.81, 0.59) * sandRippleGrad;

        vec3 N = normalize(vec3(
          macroN.x - detailGrad.x,
          macroN.y,
          macroN.z - detailGrad.y
        ));

        float h = vWorldPos.y;
        float relOcean = h - uWaterLevel;
        float slope = 1.0 - clamp(N.y, 0.0, 1.0);

        // ── Rich Natural Geological & Botanical Palettes ──
        vec3 coralShoalSand = vec3(0.76, 0.69, 0.52);
        vec3 coastalBeachSand = mix(vec3(0.84, 0.77, 0.60), vec3(0.77, 0.69, 0.52), nMeso.x * 0.5 + 0.5);

        // Multi-tone botanical island meadows, dry sun-kissed ridge grass, & sub-alpine heath
        float lushVar = clamp(nMacro.x * 0.58 + nMeso.x * 0.36 + 0.5, 0.0, 1.0);
        float ridgeDry = smoothstep(0.08, 0.26, macroSlope) * clamp(nMacro.x + 0.35, 0.0, 1.0);
        vec3 coastalMeadow = mix(vec3(0.17, 0.37, 0.16), vec3(0.32, 0.49, 0.21), lushVar);
        coastalMeadow = mix(coastalMeadow, vec3(0.42, 0.48, 0.24), ridgeDry * 0.55);
        vec3 highlandMeadow = mix(vec3(0.23, 0.39, 0.18), vec3(0.41, 0.46, 0.24), lushVar);
        vec3 alpineTundra = mix(vec3(0.33, 0.36, 0.25), vec3(0.46, 0.43, 0.32), lushVar);

        // Rain-shadow golden & warm apricot-ochre Sahara/Namib erg sand
        vec3 duneGold = vec3(0.88, 0.72, 0.47);
        vec3 duneAmber = vec3(0.77, 0.55, 0.33);
        float slipShade = smoothstep(-0.22, 0.45, dot(N.xz, vec2(0.81, 0.59)));
        vec3 desertSandCol = mix(duneGold, duneAmber, clamp(slipShade * 0.62 + nMeso.x * 0.24, 0.0, 1.0));
        vec3 desertSandstone = mix(vec3(0.60, 0.38, 0.25), vec3(0.76, 0.52, 0.34), rockFoliation);

        // Fractured alpine granite cliffs & talus scree
        vec3 darkGranite = vec3(0.24, 0.26, 0.29);
        vec3 warmGranite = vec3(0.43, 0.42, 0.40);
        vec3 graniteCol = mix(darkGranite, warmGranite, rockFoliation);
        vec3 cliffCol = mix(graniteCol, desertSandstone, desertW * 0.85);
        vec3 screeCol = mix(vec3(0.38, 0.40, 0.40), vec3(0.68, 0.48, 0.33), desertW * 0.82);

        // Artesian Oasis botanical meadow (strictly on gentle walkable banks) & travertine sand shore
        vec3 oasisLush = mix(vec3(0.13, 0.40, 0.19), vec3(0.25, 0.50, 0.23), lushVar);
        vec3 oasisShoreSand = vec3(0.79, 0.70, 0.50);

        // Highland Lake glacial shingle & mossy alpine shore
        vec3 lakeShingle = mix(vec3(0.47, 0.48, 0.45), vec3(0.59, 0.56, 0.50), nMeso.x * 0.5 + 0.5);

        // Alpine Snowpack & Glacial Cerulean Crevasse Ice
        vec3 pureSnow = vec3(0.93, 0.96, 0.99);
        vec3 glacierIce = vec3(0.60, 0.77, 0.91);

        // 1. Base Elevation Progression (Seabed -> Beach -> Meadow -> Highland -> Tundra)
        vec3 col = coastalMeadow;
        col = mix(col, highlandMeadow, smoothstep(32.0, 115.0, relOcean));
        col = mix(col, alpineTundra, smoothstep(125.0, 230.0, relOcean));

        float beachBand = 1.0 - smoothstep(1.8, 9.5 + nMacro.x * 3.5, relOcean);
        float beachFlat = 1.0 - smoothstep(0.18, 0.34, macroSlope);
        col = mix(col, coastalBeachSand, beachBand * beachFlat * (1.0 - uAridBlend));
        col = mix(col, coralShoalSand, (1.0 - smoothstep(-3.5, 0.4, relOcean)) * (1.0 - uAridBlend));

        // 2. Desert Sand Erg Blend
        col = mix(col, desertSandCol, smoothstep(0.05, 0.75, desertW));

        // 3. Artesian Oasis Fertile Sanctuary & Sandy Spring Beach (gentle slopes only!)
        if (oasisW > 0.01) {
          float relOasis = h - uOasisLevel;
          float springBedBlend = 1.0 - smoothstep(-0.3, 2.4, relOasis);
          float gentleBank = 1.0 - smoothstep(0.18, 0.34, macroSlope);
          vec3 oasisBankCol = mix(desertSandCol, oasisLush, gentleBank);
          vec3 oasisSurface = mix(oasisBankCol, oasisShoreSand, springBedBlend);
          col = mix(col, oasisSurface, smoothstep(0.05, 0.62, oasisW));
        }

        // 4. Perched Highland Lake Shingle & Sub-Alpine Meadow Blend
        if (lakeW > 0.01) {
          float relLake = h - uLakeLevel;
          float shingleBand = 1.0 - smoothstep(-1.0, 5.2, relLake);
          vec3 lakeSurface = mix(mix(coastalMeadow, highlandMeadow, 0.4), lakeShingle, shingleBand);
          col = mix(col, lakeSurface, smoothstep(0.08, 0.65, lakeW));
        }

        // 5. Talus Scree & Sheer Fractured Cliffs (Slope-Driven)
        float screeBlend = smoothstep(0.21, 0.35, slope) * (1.0 - desertW * 0.55);
        float cliffBlend = smoothstep(0.34, 0.53, slope);
        col = mix(col, screeCol, screeBlend * 0.75);
        col = mix(col, cliffCol, cliffBlend);

        // 6. High-Altitude Snowy Section (clings to cirques & ridges; sheer dark granite horns pierce through!)
        if (snowW > 0.005) {
          float snowRetention = snowW + nMacro.x * 0.16 + nMeso.x * 0.09 - macroSlope * 1.24;
          float snowCover = smoothstep(0.16, 0.52, snowRetention);
          float iceTint = smoothstep(0.20, 0.44, macroSlope) * (0.5 - 0.5 * nMeso.x);
          vec3 snowSurface = mix(pureSnow, glacierIce, clamp(iceTint * 0.58, 0.0, 0.58));
          col = mix(col, snowSurface, snowCover);
        } else {
          snowW = 0.0;
        }

        // 7. Capillary Wet Shoreline Darkening & Gloss along Ocean, Lake, and Oasis Waterlines
        float wetOcean = (1.0 - uAridBlend) * (1.0 - smoothstep(-0.3, 2.1, abs(relOcean - 0.35)));
        float wetLake = lakeW * (1.0 - smoothstep(-0.2, 1.8, abs((h - uLakeLevel) - 0.3)));
        float wetOasis = oasisW * (1.0 - smoothstep(-0.2, 1.4, abs((h - uOasisLevel) - 0.25)));
        float wetness = clamp(max(wetOcean, max(wetLake, wetOasis)), 0.0, 1.0);
        col *= mix(1.0, 0.62, wetness);

        // Roadbed grading blend (for Highway / Track / C12 modes)
        if (vRoad > 0.08) {
          col = mix(col, vec3(0.21, 0.23, 0.26), smoothstep(0.15, 0.65, vRoad));
        }

        // ── Physically Grounded Sunlight + Sky Hemisphere + Bounce + Microfacet Specular ──
        vec3 V = normalize(cameraPosition - vWorldPos);
        float ndl = max(dot(N, uSunDir), 0.0);

        // Soft wrap diffuse for snow & sand subsurface scattering
        float wrapScatter = max(dot(N, uSunDir) * 0.75 + 0.25, 0.0) * (snowW * 0.18 + desertW * 0.09);

        // Cavity micro-AO from meso erosion valleys
        float cavityAo = clamp(0.86 + 0.14 * (nMeso.x * 0.6 + nMacro.x * 0.4 + 0.5), 0.72, 1.04);

        vec3 sunIrradiance = vec3(1.06, 0.97, 0.86) * (ndl + wrapScatter);
        vec3 skyIrradiance = mix(vec3(0.16, 0.20, 0.27), vec3(0.32, 0.43, 0.56), N.y * 0.5 + 0.5) * cavityAo;
        vec3 bounceLight = mix(vec3(0.04, 0.05, 0.04), vec3(0.11, 0.08, 0.04), desertW) * max(-N.y * 0.5 + 0.5, 0.0);

        // Specular sheen on wet shorelines, snow crystals, and silica sand
        vec3 H = normalize(uSunDir + V);
        float specPow = mix(24.0, 96.0, wetness);
        float specStrength = wetness * 0.42 + snowW * 0.16 + desertW * 0.06;
        float spec = pow(max(dot(N, H), 0.0), specPow) * specStrength * ndl;

        vec3 lit = col * (skyIrradiance + sunIrradiance + bounceLight) + vec3(1.0, 0.97, 0.90) * spec;

        // Interactive C12 lattice & sculpt brush overlays
        if (uC12GridActive > 0.5) {
          float distToCursor = length(vWorldPos.xz - uBrushPos.xz);
          if (distToCursor < 54.0) {
            vec2 g = abs(fract(vWorldPos.xz / 3.0 - 0.5) - 0.5) / fwidth(vWorldPos.xz / 3.0);
            float line = 1.0 - min(min(g.x, g.y), 1.0);
            float fade = 1.0 - clamp(distToCursor / 54.0, 0.0, 1.0);
            lit = mix(lit, vec3(0.22, 0.78, 0.98), line * fade * 0.55);
          }
        }

        if (uBrushActive > 0.5) {
          float bd = length(vWorldPos.xz - uBrushPos.xz);
          float ring = 1.0 - smoothstep(0.0, 1.2, abs(bd - uBrushRadius));
          lit = mix(lit, vec3(0.98, 0.68, 0.12), ring * 0.92);
        }

        // Long-horizon atmospheric perspective
        float fogF = clamp((camDist - uFogNear) / (uFogFar - uFogNear), 0.0, 1.0);
        lit = mix(lit, uFogColor, fogF * fogF);

        gl_FragColor = vec4(lit, 1.0);
      }
    `,
  });
}

/**
 * Smooth Analytical Trochoidal + Capillary Ripple Ocean Shader with Beer-Lambert Bathymetry.
 * Zero flat-shaded facets!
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
      uFogColor: { value: new THREE.Color("#b9d3ea") },
      uFogNear: { value: 3600.0 },
      uFogFar: { value: 13500.0 },
    },
    vertexShader: /* glsl */ `
      attribute float aSeabedY;
      uniform float uTime;
      uniform float uWaterLevel;

      varying vec3 vWorldPos;
      varying vec3 vWaveNormal;
      varying float vSeabedY;
      varying float vJacobian;
      varying float vCrestPhase;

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
        inout float jxz,
        inout float crestAcc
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

        // Exact partial derivatives of displaced surface P(x, z)
        dPdx.x -= qka * dir.x * dir.x;
        dPdx.y -= kaS * dir.x;
        dPdx.z -= qka * dir.x * dir.y;

        dPdz.x -= qka * dir.x * dir.y;
        dPdz.y -= kaS * dir.y;
        dPdz.z -= qka * dir.y * dir.y;

        jxx -= qka * dir.x * dir.x;
        jzz -= qka * dir.y * dir.y;
        jxz -= qka * dir.x * dir.y;
        crestAcc += c * 0.25;
      }

      void main() {
        vSeabedY = aSeabedY;
        vec4 baseWp = modelMatrix * vec4(position, 1.0);
        vec2 x0 = baseWp.xz;

        float restDepth = uWaterLevel - aSeabedY;
        float shoal = clamp((restDepth + 0.5) / 5.5, 0.06, 1.0);

        vec3 disp = vec3(0.0);
        vec3 dPdx = vec3(1.0, 0.0, 0.0);
        vec3 dPdz = vec3(0.0, 0.0, 1.0);
        float jxx = 1.0;
        float jzz = 1.0;
        float jxz = 0.0;
        float crestAcc = 0.0;

        addTrochoid(x0, vec2(0.881, 0.473), 0.62, 44.0, 0.34, shoal, disp, dPdx, dPdz, jxx, jzz, jxz, crestAcc);
        addTrochoid(x0, vec2(-0.412, 0.911), 0.38, 25.0, 0.28, shoal, disp, dPdx, dPdz, jxx, jzz, jxz, crestAcc);
        addTrochoid(x0, vec2(0.615, -0.788), 0.21, 13.5, 0.22, shoal, disp, dPdx, dPdz, jxx, jzz, jxz, crestAcc);
        addTrochoid(x0, vec2(-0.936, -0.352), 0.11, 6.8, 0.14, shoal, disp, dPdx, dPdz, jxx, jzz, jxz, crestAcc);

        vec4 displacedWp = vec4(baseWp.xyz + disp, 1.0);
        vWorldPos = displacedWp.xyz;
        vWaveNormal = normalize(cross(dPdz, dPdx));
        vJacobian = jxx * jzz - jxz * jxz;
        vCrestPhase = crestAcc;

        gl_Position = projectionMatrix * viewMatrix * displacedWp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uSunDir;
      uniform vec3 uFogColor;
      uniform float uFogNear;
      uniform float uFogFar;

      varying vec3 vWorldPos;
      varying vec3 vWaveNormal;
      varying float vSeabedY;
      varying float vJacobian;
      varying float vCrestPhase;

      ${GLSL_QUINTIC_NOISE_DERIV}

      void main() {
        float depth = vWorldPos.y - vSeabedY;
        if (depth < -0.05) discard;
        float d = max(depth, 0.0);

        float camDist = length(cameraPosition - vWorldPos);
        float rippleFade = 1.0 - smoothstep(180.0, 2600.0, camDist);

        // Smooth analytical capillary wind-ripples on top of analytical Gerstner wave normal
        vec3 r1 = noised2(vWorldPos.xz * 0.26 + vec2(uTime * 0.42, -uTime * 0.31));
        vec3 r2 = noised2(vWorldPos.xz * 0.78 - vec2(uTime * 0.55, uTime * 0.48));
        vec2 capGrad = (r1.yz * 0.045 + r2.yz * 0.028) * rippleFade;

        vec3 baseN = normalize(vWaveNormal);
        vec3 N = normalize(vec3(baseN.x - capGrad.x, baseN.y, baseN.z - capGrad.y));
        vec3 V = normalize(cameraPosition - vWorldPos);

        // Beer-Lambert Spectral Attenuation: luminous turquoise shallows -> deep sapphire ocean
        vec3 sigma = vec3(0.32, 0.072, 0.028);
        vec3 transmittance = exp(-sigma * d);

        vec3 shallowSand = vec3(0.80, 0.74, 0.56);
        vec3 deepBed = vec3(0.03, 0.08, 0.16);
        vec3 seabedCol = mix(shallowSand, deepBed, smoothstep(0.0, 22.0, d));

        vec3 scatterShallow = vec3(0.05, 0.54, 0.62);
        vec3 scatterDeep = vec3(0.014, 0.11, 0.26);
        vec3 inScatter = mix(scatterShallow, scatterDeep, smoothstep(0.0, 28.0, d)) * (1.0 - transmittance);

        vec3 refractedBody = seabedCol * transmittance + inScatter;

        float cosTheta = clamp(dot(N, V), 0.0, 1.0);
        float fresnel = 0.02 + 0.98 * pow(1.0 - cosTheta, 5.0);

        vec3 R = reflect(-V, N);
        vec3 skyZenith = vec3(0.26, 0.50, 0.80);
        vec3 skyRefl = mix(uFogColor, skyZenith, clamp(R.y * 1.35, 0.0, 1.0));

        vec3 H = normalize(uSunDir + V);
        float spec = pow(max(dot(N, H), 0.0), 220.0) * 2.2 + pow(max(dot(N, H), 0.0), 36.0) * 0.18;

        vec3 col = mix(refractedBody, skyRefl, clamp(fresnel * 0.86, 0.0, 0.90)) + vec3(1.0, 0.96, 0.86) * spec;

        // Smooth organic shoreline surf & whitecap lace (zero jagged step() facets)
        float foamNoise = r1.x * 0.5 + 0.5;
        float surfWave = 0.5 + 0.5 * sin(d * 4.2 - uTime * 2.6 + r1.x * 2.2);
        float shoreBand = (1.0 - smoothstep(0.0, 2.2, d)) * smoothstep(0.42, 0.88, surfWave + (1.0 - d * 0.45) * 0.55);
        float crestFoam = smoothstep(0.82, 0.64, vJacobian) * smoothstep(0.3, 0.75, foamNoise);
        float foam = clamp(max(shoreBand * 0.78, crestFoam * 0.85), 0.0, 1.0);

        col = mix(col, vec3(0.95, 0.98, 1.0), foam);

        float alpha = clamp(1.0 - transmittance.g * 0.62 + fresnel * 0.45 + foam * 0.85, 0.34, 0.98);
        alpha *= smoothstep(0.0, 0.22, d + 0.05);

        float fogF = clamp((camDist - uFogNear) / (uFogFar - uFogNear), 0.0, 1.0);
        float horizonMelt = smoothstep(9500.0, 14000.0, length(vWorldPos.xz));
        col = mix(col, uFogColor, clamp(max(fogF * fogF, horizonMelt), 0.0, 1.0));
        alpha = mix(alpha, 1.0, horizonMelt);

        gl_FragColor = vec4(col, alpha);
      }
    `,
  });
}

/**
 * Dedicated Perched Inland Water Shader for the Highland Glacial Lake (+76.0m)
 * and Artesian Desert Oasis Lagoon (+16.5m).
 * Hermetically sealed within its hydrological basin (`aBasinR <= 1.16`).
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
      uFogColor: { value: new THREE.Color("#b9d3ea") },
      uFogNear: { value: 3600.0 },
      uFogFar: { value: 13500.0 },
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

        // Gentle sheltered inland lake ripples attenuated to zero at shoreline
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
        // Strict hydrological containment inside the rim
        float depth = vWorldPos.y - vSeabedY;
        if (depth < -0.02 || vBasinR > 1.16) discard;
        float d = max(depth, 0.0);

        float camDist = length(cameraPosition - vWorldPos);
        float rippleFade = 1.0 - smoothstep(120.0, 2200.0, camDist);

        vec3 r1 = noised2(vWorldPos.xz * 0.38 + vec2(uTime * 0.34, uTime * 0.26));
        vec3 r2 = noised2(vWorldPos.xz * 1.05 - vec2(uTime * 0.45, -uTime * 0.38));
        vec2 capGrad = (r1.yz * 0.038 + r2.yz * 0.022) * rippleFade;
        vec3 N = normalize(vec3(-capGrad.x, 1.0, -capGrad.y));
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

        // Subtle delicate water's-edge meniscus shimmer
        float shoreRipple = (1.0 - smoothstep(0.0, 0.85, d)) * smoothstep(0.35, 0.85, 0.5 + 0.5 * sin(d * 8.0 - uTime * 2.1 + r1.x * 2.0));
        col = mix(col, vec3(0.92, 0.97, 0.99), shoreRipple * 0.48);

        float alpha = clamp(1.0 - transmittance.g * 0.58 + fresnel * 0.48 + shoreRipple * 0.4, 0.36, 0.97);
        alpha *= smoothstep(0.0, 0.18, d + 0.02);

        float fogF = clamp((camDist - uFogNear) / (uFogFar - uFogNear), 0.0, 1.0);
        col = mix(col, uFogColor, fogF * fogF);

        gl_FragColor = vec4(col, alpha);
      }
    `,
  });
}

/**
 * Smooth Equipotential Spherical Ocean Shell for Multi-Planetary Custom-Gravity Worlds.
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
      uniform float uTime;
      varying vec3 vWorldPos;
      varying vec3 vSphereNormal;
      varying float vCrest;

      void main() {
        vec3 radial = normalize(position);
        float w1 = cos(position.x * 0.24 + position.z * 0.19 - uTime * 2.1) * 0.34;
        float w2 = cos(position.y * 0.31 - position.x * 0.22 + uTime * 1.65) * 0.22;
        float w3 = sin(position.z * 0.44 + position.y * 0.29 - uTime * 2.8) * 0.12;
        float disp = w1 + w2 + w3;
        vCrest = disp;
        vec3 p = position + radial * disp;
        vSphereNormal = normalize(mat3(modelMatrix) * normalize(p));
        vec4 wp = modelMatrix * vec4(p, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uSunDir;
      varying vec3 vWorldPos;
      varying vec3 vSphereNormal;
      varying float vCrest;

      void main() {
        vec3 N = normalize(vSphereNormal);
        vec3 V = normalize(cameraPosition - vWorldPos);
        if (dot(N, V) < 0.0) N = -N;

        float fresnel = 0.03 + 0.97 * pow(clamp(1.0 - dot(N, V), 0.0, 1.0), 4.5);
        vec3 deepCol = vec3(0.02, 0.16, 0.34);
        vec3 turquoise = vec3(0.07, 0.48, 0.62);
        vec3 skyRefl = vec3(0.45, 0.72, 0.94);

        vec3 H = normalize(uSunDir + V);
        float spec = pow(max(dot(N, H), 0.0), 120.0) * 1.6;
        float foam = smoothstep(0.32, 0.56, vCrest);

        vec3 col = mix(mix(deepCol, turquoise, clamp(vCrest + 0.5, 0.0, 1.0)), skyRefl, fresnel * 0.72);
        col += vec3(1.0, 0.97, 0.9) * spec;
        col = mix(col, vec3(0.95, 0.98, 1.0), foam * 0.75);

        gl_FragColor = vec4(col, clamp(0.76 + fresnel * 0.2 + foam * 0.2, 0.76, 0.97));
      }
    `,
  });
}
