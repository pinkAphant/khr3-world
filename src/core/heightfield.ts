import * as THREE from "three";
import { KhrValidationError } from "@khr3/core";
import { transposeHeightfield as khrRoadsTransposeHeightfield } from "@khr3/roads";

/** `RAPIER.HeightFieldFlags.FIX_INTERNAL_EDGES` (1) — eliminates internal grid-edge ghost contact normals. */
export const KHR_HEIGHTFIELD_FLAGS = 1;

export type HeightfieldLayout = "rapier-column-major" | "row-major";

/**
 * Transposes a row-major `(nrows + 1) * (ncols + 1)` height grid (`heights[zRow * (ncols + 1) + xCol]`,
 * as returned by `@khr3/roads` `sampleHeightfield` and Three.js `PlaneGeometry`) into Rapier WASM's
 * column-major layout (`out[xCol * (nrows + 1) + zRow]`).
 *
 * Delegates square `(n + 1) x (n + 1)` grids directly to `@khr3/roads` `transposeHeightfield`.
 */
export function transposeHeightfieldForRapier(
  rowMajor: ArrayLike<number>,
  nrows: number,
  ncols = nrows,
  out?: Float32Array,
): Float32Array {
  if (!Number.isInteger(nrows) || nrows < 1 || !Number.isInteger(ncols) || ncols < 1) {
    throw new KhrValidationError(
      `transposeHeightfieldForRapier: nrows (${nrows}) and ncols (${ncols}) must be integers >= 1`,
    );
  }
  const strideX = ncols + 1;
  const strideZ = nrows + 1;
  const expected = strideZ * strideX;
  if (rowMajor.length !== expected) {
    throw new KhrValidationError(
      `transposeHeightfieldForRapier: expected (${nrows} + 1) * (${ncols} + 1) = ${expected} samples, got ${rowMajor.length}`,
    );
  }
  if (nrows === ncols) {
    return khrRoadsTransposeHeightfield(rowMajor, nrows, out);
  }
  const dst = out && out.length === expected ? out : new Float32Array(expected);
  for (let zRow = 0; zRow <= nrows; zRow++) {
    const rowBase = zRow * strideX;
    for (let xCol = 0; xCol <= ncols; xCol++) {
      dst[xCol * strideZ + zRow] = rowMajor[rowBase + xCol] ?? 0;
    }
  }
  return dst;
}

/**
 * Samples `heightFn(x, z)` directly in Rapier WASM's column-major `(nrows + 1) * (ncols + 1)` layout
 * over `[originX, originX + sizeX] x [originZ, originZ + sizeZ]`.
 */
export function sampleRapierHeightfield(
  heightFn: (x: number, z: number) => number,
  originX: number,
  originZ: number,
  sizeX: number,
  sizeZ: number,
  nrows: number,
  ncols = nrows,
  out?: Float32Array,
): Float32Array {
  if (!Number.isInteger(nrows) || nrows < 1 || !Number.isInteger(ncols) || ncols < 1) {
    throw new KhrValidationError(
      `sampleRapierHeightfield: nrows (${nrows}) and ncols (${ncols}) must be integers >= 1`,
    );
  }
  if (!(sizeX > 0 && sizeZ > 0 && Number.isFinite(sizeX) && Number.isFinite(sizeZ))) {
    throw new KhrValidationError(
      `sampleRapierHeightfield: sizeX (${sizeX}) and sizeZ (${sizeZ}) must be finite > 0`,
    );
  }
  const strideZ = nrows + 1;
  const total = strideZ * (ncols + 1);
  const dst = out && out.length === total ? out : new Float32Array(total);
  for (let xCol = 0; xCol <= ncols; xCol++) {
    const x = originX + (xCol / ncols) * sizeX;
    const colBase = xCol * strideZ;
    for (let zRow = 0; zRow <= nrows; zRow++) {
      const z = originZ + (zRow / nrows) * sizeZ;
      dst[colBase + zRow] = heightFn(x, z);
    }
  }
  return dst;
}

/**
 * Builds an indexed Three.js `BufferGeometry` centered at `(0, 0, 0)` spanning
 * `[-sizeX/2, +sizeX/2] x [-sizeZ/2, +sizeZ/2]`.
 *
 * When `flipDiagonalsByCurvature` is enabled (default `true`), each quad flips its interior
 * diagonal between `(i01, i10)` and `(i00, i11)` to align with minimum fold curvature
 * (`|h00 - h11| < |h10 - h01|`), eliminating uniform `/` waffle-iron sawtooth artifacts on
 * flat-lit diagonal mountain ridges, river gorges, and 45-degree ramps while keeping
 * boundary edges 100% crack-free across adjacent chunks.
 */
export function createHeightfieldGeometry(
  heights: ArrayLike<number>,
  sizeX: number,
  sizeZ: number,
  nrows: number,
  ncols = nrows,
  layout: HeightfieldLayout = "rapier-column-major",
  flipDiagonalsByCurvature = true,
): THREE.BufferGeometry {
  const strideZ = nrows + 1;
  const strideX = ncols + 1;
  const expected = strideZ * strideX;
  if (heights.length !== expected) {
    throw new KhrValidationError(
      `createHeightfieldGeometry: expected ${expected} height samples for ${nrows}x${ncols} cells, got ${heights.length}`,
    );
  }
  const readH =
    layout === "rapier-column-major"
      ? (zRow: number, xCol: number): number => heights[xCol * strideZ + zRow] ?? 0
      : (zRow: number, xCol: number): number => heights[zRow * strideX + xCol] ?? 0;

  const positions = new Float32Array(expected * 3);
  const normals = new Float32Array(expected * 3);
  const uvs = new Float32Array(expected * 2);
  const scorch = new Float32Array(expected);
  const dx = sizeX / ncols;
  const dz = sizeZ / nrows;
  const halfX = sizeX * 0.5;
  const halfZ = sizeZ * 0.5;

  let vIdx = 0;
  for (let zRow = 0; zRow <= nrows; zRow++) {
    const z = -halfZ + zRow * dz;
    const v = zRow / nrows;
    for (let xCol = 0; xCol <= ncols; xCol++) {
      const x = -halfX + xCol * dx;
      const y = readH(zRow, xCol);
      positions[vIdx * 3] = x;
      positions[vIdx * 3 + 1] = y;
      positions[vIdx * 3 + 2] = z;

      const hL = readH(zRow, Math.max(0, xCol - 1));
      const hR = readH(zRow, Math.min(ncols, xCol + 1));
      const hD = readH(Math.max(0, zRow - 1), xCol);
      const hU = readH(Math.min(nrows, zRow + 1), xCol);
      const spanX = (Math.min(ncols, xCol + 1) - Math.max(0, xCol - 1)) * dx;
      const spanZ = (Math.min(nrows, zRow + 1) - Math.max(0, zRow - 1)) * dz;
      const dhdx = spanX > 0 ? (hR - hL) / spanX : 0;
      const dhdz = spanZ > 0 ? (hU - hD) / spanZ : 0;
      const invLen = 1 / Math.hypot(dhdx, 1, dhdz);
      normals[vIdx * 3] = -dhdx * invLen;
      normals[vIdx * 3 + 1] = invLen;
      normals[vIdx * 3 + 2] = -dhdz * invLen;

      uvs[vIdx * 2] = xCol / ncols;
      uvs[vIdx * 2 + 1] = v;
      vIdx++;
    }
  }

  const triIndices = new Uint32Array(nrows * ncols * 6);
  let iPtr = 0;
  for (let zRow = 0; zRow < nrows; zRow++) {
    for (let xCol = 0; xCol < ncols; xCol++) {
      const i00 = zRow * strideX + xCol;
      const i10 = i00 + 1;
      const i01 = i00 + strideX;
      const i11 = i01 + 1;

      if (flipDiagonalsByCurvature) {
        const y00 = positions[i00 * 3 + 1]!;
        const y10 = positions[i10 * 3 + 1]!;
        const y01 = positions[i01 * 3 + 1]!;
        const y11 = positions[i11 * 3 + 1]!;
        if (Math.abs(y00 - y11) + 0.015 < Math.abs(y10 - y01)) {
          triIndices[iPtr++] = i00;
          triIndices[iPtr++] = i01;
          triIndices[iPtr++] = i11;
          triIndices[iPtr++] = i00;
          triIndices[iPtr++] = i11;
          triIndices[iPtr++] = i10;
          continue;
        }
      }

      triIndices[iPtr++] = i00;
      triIndices[iPtr++] = i01;
      triIndices[iPtr++] = i10;
      triIndices[iPtr++] = i10;
      triIndices[iPtr++] = i01;
      triIndices[iPtr++] = i11;
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geo.setAttribute("normal", new THREE.BufferAttribute(normals, 3));
  geo.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
  geo.setAttribute("aScorch", new THREE.BufferAttribute(scorch, 1));
  geo.setIndex(new THREE.BufferAttribute(triIndices, 1));
  geo.computeBoundingSphere();
  return geo;
}

export interface DirtyGridRegion {
  minCol: number;
  maxCol: number;
  minRow: number;
  maxRow: number;
}

/**
 * Patches an existing row-major chunk `BufferGeometry` in-place across a localized vertex rectangle
 * (`< 0.5 ms` per brush frame or Koota crater blast) without allocating a new geometry or rebuilding
 * untouched vertices, and re-aligns quad diagonals inside the dirty region.
 */
export function patchHeightfieldGeometryRegion(
  geometry: THREE.BufferGeometry,
  baseRowHeights: Float32Array,
  deltaRowHeights: Float32Array | null,
  scorchWeights: Float32Array | null,
  sizeX: number,
  sizeZ: number,
  segments: number,
  region: DirtyGridRegion,
): void {
  const stride = segments + 1;
  const posAttr = geometry.getAttribute("position") as THREE.BufferAttribute | undefined;
  const normAttr = geometry.getAttribute("normal") as THREE.BufferAttribute | undefined;
  const scorchAttr = geometry.getAttribute("aScorch") as THREE.BufferAttribute | undefined;
  const idxAttr = geometry.getIndex();
  if (!posAttr || !normAttr) return;

  const posArr = posAttr.array as Float32Array;
  const normArr = normAttr.array as Float32Array;
  const scorchArr = scorchAttr ? (scorchAttr.array as Float32Array) : null;

  const minR = Math.max(0, region.minRow);
  const maxR = Math.min(segments, region.maxRow);
  const minC = Math.max(0, region.minCol);
  const maxC = Math.min(segments, region.maxCol);

  const readTotalH = (r: number, c: number): number => {
    const i = r * stride + c;
    return (baseRowHeights[i] ?? 0) + (deltaRowHeights ? (deltaRowHeights[i] ?? 0) : 0);
  };

  for (let r = minR; r <= maxR; r++) {
    const rowOff = r * stride;
    for (let c = minC; c <= maxC; c++) {
      const idx = rowOff + c;
      posArr[idx * 3 + 1] = readTotalH(r, c);
      if (scorchArr && scorchWeights) {
        scorchArr[idx] = scorchWeights[idx] ?? 0;
      }
    }
  }

  // Expand by 1 vertex ring to refresh central-difference normals cleanly around the brush perimeter
  const nMinR = Math.max(0, minR - 1);
  const nMaxR = Math.min(segments, maxR + 1);
  const nMinC = Math.max(0, minC - 1);
  const nMaxC = Math.min(segments, maxC + 1);
  const dx = sizeX / segments;
  const dz = sizeZ / segments;

  for (let r = nMinR; r <= nMaxR; r++) {
    const rowOff = r * stride;
    const rD = Math.max(0, r - 1);
    const rU = Math.min(segments, r + 1);
    const spanZ = (rU - rD) * dz;
    for (let c = nMinC; c <= nMaxC; c++) {
      const cL = Math.max(0, c - 1);
      const cR = Math.min(segments, c + 1);
      const spanX = (cR - cL) * dx;
      const dhdx = spanX > 0 ? (readTotalH(r, cR) - readTotalH(r, cL)) / spanX : 0;
      const dhdz = spanZ > 0 ? (readTotalH(rU, c) - readTotalH(rD, c)) / spanZ : 0;
      const invLen = 1 / Math.hypot(dhdx, 1, dhdz);
      const nOff = (rowOff + c) * 3;
      normArr[nOff] = -dhdx * invLen;
      normArr[nOff + 1] = invLen;
      normArr[nOff + 2] = -dhdz * invLen;
    }
  }

  if (idxAttr) {
    const triIndices = idxAttr.array as Uint32Array | Uint16Array;
    const qMinR = Math.max(0, minR - 1);
    const qMaxR = Math.min(segments - 1, maxR);
    const qMinC = Math.max(0, minC - 1);
    const qMaxC = Math.min(segments - 1, maxC);
    for (let r = qMinR; r <= qMaxR; r++) {
      for (let c = qMinC; c <= qMaxC; c++) {
        const i00 = r * stride + c;
        const i10 = i00 + 1;
        const i01 = i00 + stride;
        const i11 = i01 + 1;
        const y00 = posArr[i00 * 3 + 1]!;
        const y10 = posArr[i10 * 3 + 1]!;
        const y01 = posArr[i01 * 3 + 1]!;
        const y11 = posArr[i11 * 3 + 1]!;
        let p = (r * segments + c) * 6;
        if (Math.abs(y00 - y11) + 0.015 < Math.abs(y10 - y01)) {
          triIndices[p++] = i00;
          triIndices[p++] = i01;
          triIndices[p++] = i11;
          triIndices[p++] = i00;
          triIndices[p++] = i11;
          triIndices[p] = i10;
        } else {
          triIndices[p++] = i00;
          triIndices[p++] = i01;
          triIndices[p++] = i10;
          triIndices[p++] = i10;
          triIndices[p++] = i01;
          triIndices[p] = i11;
        }
      }
    }
    idxAttr.needsUpdate = true;
  }

  posAttr.needsUpdate = true;
  normAttr.needsUpdate = true;
  if (scorchAttr && scorchWeights) scorchAttr.needsUpdate = true;
}
