import { buildKolmogorovWorld, type TerrainChunkBuilt } from "./kolmogorov";
import type { MapOp, MapTopology } from "../types/protocol";

export interface TerrainWorkerRequest {
  reqId: number;
  seed: string;
  mode: MapTopology;
  ops: MapOp[];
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
  const { reqId, seed, mode, ops, activeChunkZ, chunkCoords } = ev.data;
  const built = buildKolmogorovWorld(seed, mode, ops, activeChunkZ, undefined, {
    onlyChunks: chunkCoords,
  });

  const transferList: Transferable[] = [];
  for (const c of built.chunks) {
    transferList.push(
      c.heights.buffer,
      c.rapierHeights.buffer,
      c.normals.buffer,
      c.roadMask.buffer,
      c.biomeData.buffer,
    );
  }

  workerScope.postMessage(
    {
      reqId,
      seed,
      mode,
      ops,
      chunks: built.chunks,
    },
    transferList,
  );
};
