import http from "node:http";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import express from "express";
import { WebSocketServer, WebSocket } from "ws";
import type { MapOp, MapTopology, NetMessage } from "./src/types/protocol";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === "production";
const EDIT_TOKEN = process.env.WORLD_EDIT_TOKEN?.trim() ?? "";
const positiveIntEnv = (name: string, fallback: number): number => {
  const value = Number(process.env[name] ?? fallback);
  return Number.isSafeInteger(value) && value > 0 ? value : fallback;
};
const MAX_PLAYERS = 8;
const MAX_OPS = positiveIntEnv("WORLD_MAX_OPS", 4096);
const MAX_SEEN_OP_IDS = positiveIntEnv("WORLD_MAX_SEEN_OP_IDS", 16384);
const MAX_ROOMS = positiveIntEnv("WORLD_MAX_ROOMS", 256);

function isEditToken(raw: string | null): boolean {
  if (!EDIT_TOKEN) return true;
  if (!raw) return false;
  const expected = crypto.createHash("sha256").update(EDIT_TOKEN).digest();
  const actual = crypto.createHash("sha256").update(raw).digest();
  return crypto.timingSafeEqual(actual, expected);
}

interface PeerSession {
  id: string;
  ws: WebSocket;
  p: [number, number, number];
  ry: number;
}

interface RoomState {
  seed: string;
  mode: MapTopology;
  ops: MapOp[];
  seenOpIds: Set<string>;
  peers: Map<string, PeerSession>;
}

const rooms = new Map<string, RoomState>();

function getOrCreateRoom(roomId: string): RoomState {
  let room = rooms.get(roomId);
  if (!room) {
    while (rooms.size >= MAX_ROOMS) {
      const oldestId = rooms.keys().next().value as string | undefined;
      if (oldestId === undefined) break;
      const oldest = rooms.get(oldestId);
      if (oldest) {
        for (const peer of oldest.peers.values()) peer.ws.close(4000, "ROOM_EVICTED");
      }
      rooms.delete(oldestId);
    }
    room = {
      seed: "K7M9P2QR",
      mode: "island",
      ops: [],
      seenOpIds: new Set(),
      peers: new Map(),
    };
  }
  // Map order is the LRU order used when the configured room cap is reached.
  rooms.delete(roomId);
  rooms.set(roomId, room);
  return room;
}

function broadcastRoom(room: RoomState, msg: NetMessage, excludeId?: string) {
  const payload = JSON.stringify(msg);
  for (const peer of room.peers.values()) {
    if (peer.id !== excludeId && peer.ws.readyState === WebSocket.OPEN) {
      peer.ws.send(payload);
    }
  }
}

async function startServer() {
  if (IS_PROD && !EDIT_TOKEN) {
    throw new Error("WORLD_EDIT_TOKEN is required in production for room mutations");
  }
  const app = express();
  app.use(express.json());

  app.get("/api/health", (_req, res) => {
    res.json({ status: "ok", rooms: rooms.size });
  });

  app.get("/api/rooms/:room", (req, res) => {
    const room = getOrCreateRoom(req.params.room);
    res.json({
      room: req.params.room,
      seed: room.seed,
      mode: room.mode,
      opCount: room.ops.length,
      seenOpCount: room.seenOpIds.size,
      peerCount: room.peers.size,
      maxPlayers: MAX_PLAYERS,
    });
  });

  const httpServer = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true });

  httpServer.on("upgrade", (request, socket, head) => {
    const url = new URL(request.url ?? "/", `http://${request.headers.host ?? "localhost"}`);
    const match = url.pathname.match(/^\/(?:ws|parties)\/map-room\/([a-zA-Z0-9_-]+)$/);
    if (!match) return;
    const authorization = request.headers.authorization ?? "";
    const suppliedToken = url.searchParams.get("editToken") ?? (authorization.startsWith("Bearer ") ? authorization.slice(7) : null);
    if (!isEditToken(suppliedToken)) {
      socket.write("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return;
    }
    wss.handleUpgrade(request, socket, head, (ws) => {
      wss.emit("connection", ws, match[1]);
    });
  });

  wss.on("connection", (ws: WebSocket, roomId: string) => {
    const room = getOrCreateRoom(roomId);
    if (room.peers.size >= MAX_PLAYERS) {
      ws.close(4008, "ROOM_FULL_MAX_8");
      return;
    }

    const peerId = crypto.randomBytes(4).toString("hex");
    const session: PeerSession = { id: peerId, ws, p: [0, 6, 0], ry: 0 };
    room.peers.set(peerId, session);

    const snapshot: NetMessage = {
      type: "snapshot",
      selfId: peerId,
      seed: room.seed,
      mode: room.mode,
      ops: room.ops,
      peers: Array.from(room.peers.values()).map((p) => ({ id: p.id, p: p.p, ry: p.ry })),
    };
    ws.send(JSON.stringify(snapshot));
    broadcastRoom(room, { type: "peer-join", id: peerId, p: session.p, ry: session.ry }, peerId);

    ws.on("message", (raw) => {
      let msg: NetMessage;
      try {
        msg = JSON.parse(String(raw)) as NetMessage;
      } catch {
        return;
      }

      if (msg.type === "pose") {
        if (
          Array.isArray(msg.p) &&
          msg.p.length === 3 &&
          msg.p.every((n) => Number.isFinite(n)) &&
          Number.isFinite(msg.ry)
        ) {
          session.p = [msg.p[0], msg.p[1], msg.p[2]];
          session.ry = msg.ry;
          broadcastRoom(room, { type: "pose", id: peerId, p: session.p, ry: session.ry }, peerId);
        }
        return;
      }

      if (msg.type === "op" && msg.op && typeof msg.op.id === "string") {
        if (room.seenOpIds.has(msg.op.id)) return;
        room.seenOpIds.add(msg.op.id);
        rooms.delete(roomId);
        rooms.set(roomId, room);

        if (msg.op.t === "reset") {
          room.seed = msg.op.seed;
          room.mode = msg.op.mode;
          room.ops = [];
          room.seenOpIds.clear();
          room.seenOpIds.add(msg.op.id);
        } else if (msg.op.t === "undo") {
          const targetId = msg.op.targetOpId;
          room.ops = room.ops.filter((existing) => existing.id !== targetId);
        } else {
          if (msg.op.t === "road" && room.ops.length > 0) {
            const last = room.ops[room.ops.length - 1];
            if (last.t === "road" && last.i === msg.op.i) {
              room.ops[room.ops.length - 1] = msg.op;
            } else {
              room.ops.push(msg.op);
            }
          } else {
            room.ops.push(msg.op);
          }
          while (room.ops.length > MAX_OPS) room.ops.shift();
        }
        while (room.seenOpIds.size > MAX_SEEN_OP_IDS) {
          const oldest = room.seenOpIds.values().next().value as string | undefined;
          if (oldest === undefined) break;
          room.seenOpIds.delete(oldest);
        }

        broadcastRoom(room, { type: "op", op: msg.op }, peerId);
      }
    });

    ws.on("close", () => {
      room.peers.delete(peerId);
      broadcastRoom(room, { type: "peer-leave", id: peerId });
    });
  });

  if (!IS_PROD) {
    const publicPath = path.join(__dirname, "public");
    app.use(express.static(publicPath));

    const vitePromise = import("vite").then(({ createServer: createViteServer }) =>
      createViteServer({
        publicDir: false,
        server: {
          middlewareMode: true,
          hmr: false,
          watch: {
            ignored: ["**/public/**", "**/dist/**", "**/.playwright-cli/**"],
          },
        },
        appType: "spa",
      }),
    );

    vitePromise.catch((err) => {
      console.error("[khr3-world] Vite middleware init error:", err);
    });

    app.use(async (req, res, next) => {
      try {
        const vite = await vitePromise;
        vite.middlewares(req, res, next);
      } catch (err) {
        next(err);
      }
    });
  } else {
    const distPath = path.join(__dirname, "dist");
    app.use(express.static(distPath));
    app.get("*all", (_req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  httpServer.listen(PORT, "0.0.0.0", () => {
    console.log(`[khr3-world] Server + Co-op MapRoom listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});
