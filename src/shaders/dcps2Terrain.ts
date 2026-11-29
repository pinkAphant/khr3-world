import * as THREE from "three";

/** Procedural crisp 64x64 surface grain texture */
function createDCDetailTexture(): THREE.DataTexture {
  const size = 64;
  const data = new Uint8Array(size * size * 4);
  let seed = 1337;
  for (let i = 0; i < size * size; i++) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    const v = 196 + ((seed >>> 24) & 59);
    data[i * 4] = v;
    data[i * 4 + 1] = v;
    data[i * 4 + 2] = v;
    data[i * 4 + 3] = 255;
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.needsUpdate = true;
  return tex;
}

/** Procedural 128x256 6m C12 / Highway asphalt road texture */
export function createDCRoadTexture(maxAnisotropy = 8): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 128;
  c.height = 256;
  const ctx = c.getContext("2d")!;

  ctx.fillStyle = "#2b2f35";
  ctx.fillRect(0, 0, 128, 256);

  for (let y = 0; y < 256; y += 2) {
    for (let x = 0; x < 128; x += 2) {
      const n = (((x * 37) ^ (y * 17)) & 15) - 8;
      const g = 45 + n;
      ctx.fillStyle = `rgb(${g},${g + 2},${g + 5})`;
      ctx.fillRect(x, y, 2, 2);
    }
  }

  ctx.fillStyle = "#5c584c";
  ctx.fillRect(0, 0, 9, 256);
  ctx.fillRect(119, 0, 9, 256);

  ctx.fillStyle = "#d4dad8";
  ctx.fillRect(13, 0, 4, 256);
  ctx.fillRect(111, 0, 4, 256);

  ctx.fillStyle = "#eab308";
  ctx.fillRect(61, 20, 6, 92);
  ctx.fillRect(61, 148, 6, 84);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.anisotropy = maxAnisotropy;
  tex.needsUpdate = true;
  return tex;
}

/** Procedural 128x256 GP Racetrack texture with alternating red/white FIA kerbs */
export function createRacetrackTexture(maxAnisotropy = 8): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 128;
  c.height = 256;
  const ctx = c.getContext("2d")!;

  ctx.fillStyle = "#24272c";
  ctx.fillRect(0, 0, 128, 256);

  for (let y = 0; y < 256; y += 2) {
    for (let x = 14; x < 114; x += 2) {
      const n = (((x * 29) ^ (y * 23)) & 11) - 5;
      const g = 38 + n;
      ctx.fillStyle = `rgb(${g},${g + 1},${g + 3})`;
      ctx.fillRect(x, y, 2, 2);
    }
  }

  // Subtle rubbered racing groove near centerline
  ctx.fillStyle = "rgba(18, 20, 24, 0.45)";
  ctx.fillRect(46, 0, 36, 256);

  // Red & white FIA kerbs along both edges
  for (let y = 0; y < 256; y += 32) {
    const isRed = ((y / 32) & 1) === 0;
    ctx.fillStyle = isRed ? "#dc2626" : "#f1f5f9";
    ctx.fillRect(0, y, 12, 32);
    ctx.fillRect(116, y, 12, 32);
  }

  // Crisp inner white track-limit lines
  ctx.fillStyle = "#e2e8f0";
  ctx.fillRect(12, 0, 3, 256);
  ctx.fillRect(113, 0, 3, 256);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.anisotropy = maxAnisotropy;
  tex.needsUpdate = true;
  return tex;
}

/** 100% Flat-Shaded Kolmogorov Terrain Material (dFdx/dFdy screen-space geometric facet normals) */
export function createDCPS2TerrainMaterial(): THREE.ShaderMaterial {
  const detailTex = createDCDetailTexture();

  return new THREE.ShaderMaterial({
    uniforms: {
      uSunDir: { value: new THREE.Vector3(0.58, 0.72, 0.38).normalize() },
      uFogColor: { value: new THREE.Color("#88a8bd") },
      uFogNear: { value: 105.0 },
      uFogFar: { value: 310.0 },
      uWaterLevel: { value: 1.6 },
      uDetailTex: { value: detailTex },
      uBrushPos: { value: new THREE.Vector3(9999, 0, 9999) },
      uBrushRadius: { value: 14.0 },
      uBrushActive: { value: 0.0 },
      uRetroMode: { value: 1.0 },
      uAridBlend: { value: 0.0 },
    },
    vertexShader: /* glsl */ `
      attribute float aRoad;
      attribute float aZone;

      varying vec3 vWorldPos;
      varying vec3 vNormal;
      varying float vRoad;
      varying float vZone;
      varying float vFogDepth;

      void main() {
        vRoad = aRoad;
        vZone = aZone;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vNormal = normalize(mat3(modelMatrix) * normal);
        vec4 mvPos = viewMatrix * wp;
        vFogDepth = -mvPos.z;
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uSunDir;
      uniform vec3 uFogColor;
      uniform float uFogNear;
      uniform float uFogFar;
      uniform float uWaterLevel;
      uniform sampler2D uDetailTex;
      uniform vec3 uBrushPos;
      uniform float uBrushRadius;
      uniform float uBrushActive;
      uniform float uRetroMode;
      uniform float uAridBlend;

      varying vec3 vWorldPos;
      varying vec3 vNormal;
      varying float vRoad;
      varying float vZone;
      varying float vFogDepth;

      float bayer4(vec2 p) {
        int x = int(mod(p.x, 4.0));
        int y = int(mod(p.y, 4.0));
        int idx = y * 4 + x;
        if (idx == 0) return 0.0/16.0;
        if (idx == 1) return 8.0/16.0;
        if (idx == 2) return 2.0/16.0;
        if (idx == 3) return 10.0/16.0;
        if (idx == 4) return 12.0/16.0;
        if (idx == 5) return 4.0/16.0;
        if (idx == 6) return 14.0/16.0;
        if (idx == 7) return 6.0/16.0;
        if (idx == 8) return 3.0/16.0;
        if (idx == 9) return 11.0/16.0;
        if (idx == 10) return 1.0/16.0;
        if (idx == 11) return 9.0/16.0;
        if (idx == 12) return 15.0/16.0;
        if (idx == 13) return 7.0/16.0;
        if (idx == 14) return 13.0/16.0;
        return 5.0/16.0;
      }

      void main() {
        // True flat-shaded triangle facet normal
        vec3 n = normalize(cross(dFdx(vWorldPos), dFdy(vWorldPos)));
        if (dot(n, vNormal) < 0.0) n = -n;

        float h = vWorldPos.y;
        float slope = 1.0 - clamp(n.y, 0.0, 1.0);

        vec3 cWetSand  = mix(vec3(0.46, 0.42, 0.30), vec3(0.62, 0.46, 0.32), uAridBlend);
        vec3 cSand     = mix(vec3(0.76, 0.69, 0.51), vec3(0.78, 0.58, 0.40), uAridBlend);
        vec3 cGrass    = mix(vec3(0.30, 0.44, 0.24), vec3(0.66, 0.50, 0.34), uAridBlend);
        vec3 cPine     = mix(vec3(0.20, 0.32, 0.20), vec3(0.56, 0.35, 0.24), uAridBlend);
        vec3 cCliff    = mix(vec3(0.41, 0.39, 0.36), vec3(0.60, 0.34, 0.24), uAridBlend);
        vec3 cSnow     = mix(vec3(0.86, 0.89, 0.92), vec3(0.82, 0.68, 0.54), uAridBlend);
        vec3 cGravel   = vec3(0.45, 0.43, 0.38);
        vec3 cConcrete = vec3(0.48, 0.50, 0.52);

        vec3 col = mix(cWetSand, cSand, smoothstep(uWaterLevel - 0.3, uWaterLevel + 1.4, h));
        col = mix(col, cGrass, smoothstep(uWaterLevel + 1.6, uWaterLevel + 5.0, h));
        col = mix(col, cPine,  smoothstep(10.0, 18.0, h));
        col = mix(col, cSnow,  smoothstep(22.5, 28.5, h));

        float strata = 0.88 + 0.12 * sin(h * 2.1);
        float cliffMask = smoothstep(0.16, 0.38, slope);
        col = mix(col, cCliff * strata, cliffMask);

        float wetShore = (1.0 - uAridBlend) * (1.0 - smoothstep(uWaterLevel, uWaterLevel + 0.65, h));
        col *= (1.0 - wetShore * 0.24);

        col = mix(col, cGravel, smoothstep(0.15, 0.85, vRoad));
        col = mix(col, cConcrete, smoothstep(0.2, 0.8, vZone));

        float grain = texture2D(uDetailTex, vWorldPos.xz * (uRetroMode > 0.5 ? 0.24 : 0.45)).r;
        col *= mix(0.95 + grain * 0.08, 0.88 + grain * 0.20, uRetroMode);

        float ndl = max(dot(n, uSunDir), 0.0);
        vec3 skyAmb = mix(vec3(0.23, 0.27, 0.33), vec3(0.44, 0.52, 0.60), n.y * 0.5 + 0.5);
        vec3 lit = col * (skyAmb + vec3(0.98, 0.92, 0.82) * ndl * 0.92);

        if (uBrushActive > 0.5) {
          float d = length(vWorldPos.xz - uBrushPos.xz);
          float outerRing = smoothstep(0.65, 0.0, abs(d - uBrushRadius));
          float centerDot = smoothstep(0.9, 0.0, d);
          lit = mix(lit, vec3(1.0, 0.84, 0.26), max(outerRing * 0.9, centerDot * 0.65));
        }

        float fogFactor = smoothstep(uFogNear, uFogFar, vFogDepth);
        lit = mix(lit, uFogColor, fogFactor);

        if (uRetroMode > 0.5) {
          float dither = (bayer4(gl_FragCoord.xy) - 0.5) / 42.0;
          lit = floor((lit + dither) * 48.0 + 0.5) / 48.0;
        }

        gl_FragColor = vec4(lit, 1.0);
      }
    `,
  });
}

/** Flat-shaded planar ocean water material synced 1:1 with CPU `evaluateWaveDisplacement` */
export function createOceanWaterMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      uTime: { value: 0 },
      uFogColor: { value: new THREE.Color("#88a8bd") },
      uFogNear: { value: 105.0 },
      uFogFar: { value: 310.0 },
      uSunDir: { value: new THREE.Vector3(0.58, 0.72, 0.38).normalize() },
      uRetroMode: { value: 1.0 },
    },
    vertexShader: /* glsl */ `
      uniform float uTime;
      varying vec3 vWorldPos;
      varying float vFogDepth;

      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        float wave =
          sin(wp.x * 0.14 + uTime * 1.4) * 0.11 +
          cos(wp.z * 0.11 - uTime * 1.1) * 0.09 +
          sin((wp.x + wp.y + wp.z) * 0.23 + uTime * 1.9) * 0.04;
        wp.y += wave;
        vWorldPos = wp.xyz;
        vec4 mvPos = viewMatrix * wp;
        vFogDepth = -mvPos.z;
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uFogColor;
      uniform float uFogNear;
      uniform float uFogFar;
      uniform vec3 uSunDir;
      uniform float uRetroMode;

      varying vec3 vWorldPos;
      varying float vFogDepth;

      void main() {
        vec3 n = normalize(cross(dFdx(vWorldPos), dFdy(vWorldPos)));
        if (n.y < 0.0) n = -n;

        vec3 deepWater = vec3(0.09, 0.29, 0.42);
        vec3 midWater  = vec3(0.17, 0.46, 0.59);
        vec3 glint     = vec3(0.84, 0.94, 0.98);

        vec3 viewDir = normalize(cameraPosition - vWorldPos);
        vec3 halfVec = normalize(uSunDir + viewDir);
        float spec = pow(max(dot(n, halfVec), 0.0), 28.0);
        float ndl = max(dot(n, uSunDir), 0.0);

        vec3 col = mix(deepWater, midWater, clamp(ndl * 1.15, 0.0, 1.0));
        col += glint * spec * 0.65;

        float fresnel = pow(1.0 - clamp(dot(viewDir, n), 0.0, 1.0), 3.0);
        col = mix(col, uFogColor, fresnel * 0.36);

        float fogFactor = smoothstep(uFogNear, uFogFar, vFogDepth);
        col = mix(col, uFogColor, fogFactor);

        gl_FragColor = vec4(col, 0.85);
      }
    `,
  });
}

/** Flat-shaded spherical planetoid ocean shell material synced with CPU `evaluateWaveDisplacement` */
export function createSphericalWaterMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      uTime: { value: 0 },
      uSunDir: { value: new THREE.Vector3(0.58, 0.72, 0.38).normalize() },
    },
    vertexShader: /* glsl */ `
      uniform float uTime;
      varying vec3 vWorldPos;
      varying vec3 vRadial;

      void main() {
        vec3 radial = normalize(position);
        vec4 wpBase = modelMatrix * vec4(position, 1.0);
        float wave =
          sin(wpBase.x * 0.14 + uTime * 1.4) * 0.11 +
          cos(wpBase.z * 0.11 - uTime * 1.1) * 0.09 +
          sin((wpBase.x + wpBase.y + wpBase.z) * 0.23 + uTime * 1.9) * 0.04;
        vec3 displaced = position + radial * wave;
        vec4 wp = modelMatrix * vec4(displaced, 1.0);
        vWorldPos = wp.xyz;
        vRadial = normalize(mat3(modelMatrix) * radial);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uSunDir;
      varying vec3 vWorldPos;
      varying vec3 vRadial;

      void main() {
        vec3 n = normalize(cross(dFdx(vWorldPos), dFdy(vWorldPos)));
        if (dot(n, vRadial) < 0.0) n = -n;

        vec3 deepWater = vec3(0.08, 0.28, 0.44);
        vec3 midWater  = vec3(0.18, 0.49, 0.64);
        vec3 viewDir = normalize(cameraPosition - vWorldPos);
        vec3 halfVec = normalize(uSunDir + viewDir);
        float ndl = max(dot(n, uSunDir), 0.12);
        float spec = pow(max(dot(n, halfVec), 0.0), 24.0);

        vec3 col = mix(deepWater, midWater, clamp(ndl, 0.0, 1.0)) + vec3(0.85, 0.95, 1.0) * spec * 0.55;
        gl_FragColor = vec4(col, 0.82);
      }
    `,
  });
}
