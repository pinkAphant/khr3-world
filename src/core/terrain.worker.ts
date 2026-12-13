import { buildKolmogorovWorld, type TerrainChunkBuilt } from "./kolmogorov";
import type { MapOp, MapTopology } from "../types/protocol";

export interface TerrainWorkerRequest {
  reqId: number;
  seed: string;
  mode: MapTopology;
  ops: MapOp[];
  activeChunkX?: number;
  activeChunkZ: number;
  chunkCoords: Array<[number, number]>;
}

export interface TerrainWorkerResponse {
  reqId: number;
  seed: string;
  mode: MapTopology;
  ops: MapOp[];
  chunks: TerrainChunkBuilt[];
}

const workerScope = self as unknown as {
  onmessage: ((ev: MessageEvent<TerrainWorkerRequest>) => void) | null;
  postMessage: (message: TerrainWorkerResponse, transfer: Transferable[]) => void;
};

workerScope.onmessage = (ev: MessageEvent<TerrainWorkerRequest>) => {
  const { reqId, seed, mode, ops, activeChunkX = 0, activeChunkZ, chunkCoords } = ev.data;
  const built = buildKolmogorovWorld(seed, mode, ops, activeChunkZ, undefined, {
    activeChunkX,
    onlyChunks: chunkCoords,
  });

  const transferList: Transferable[] = [];
  const transferableChunks: TerrainChunkBuilt[] = built.chunks.map((c) => {
    const heights = c.heights.slice();
    const rapierHeights = c.rapierHeights.slice();
    const normals = c.normals.slice();
    const roadMask = c.roadMask.slice();
    const biomeData = c.biomeData.slice();
    const scorch = c.scorch.slice();
    transferList.push(
      heights.buffer,
      rapierHeights.buffer,
      normals.buffer,
      roadMask.buffer,
      biomeData.buffer,
      scorch.buffer,
    );
    return {
      ...c,
      heights,
      rapierHeights,
      normals,
      roadMask,
      biomeData,
      scorch,
    };
  });

  workerScope.postMessage(
    {
      reqId,
      seed,
      mode,
      ops,
      chunks: transferableChunks,
    },
    transferList,
  );
};
