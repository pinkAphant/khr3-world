import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import test, { after, before } from "node:test";
import WebSocket from "ws";

const PORT = 43000 + Math.floor(Math.random() * 1000);
const TOKEN = "test-room-secret";
let server: ChildProcess;

async function waitForServer(): Promise<void> {
  for (let i = 0; i < 100; i++) {
    try {
      const response = await fetch(`http://127.0.0.1:${PORT}/api/health`);
      if (response.ok) return;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error("world test server did not start");
}

function joinRoom(room: string, token = TOKEN): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws/map-room/${room}?editToken=${encodeURIComponent(token)}`);
    ws.once("message", () => resolve(ws));
    ws.once("error", reject);
    ws.once("unexpected-response", (_req, response) => reject(new Error(`HTTP ${response.statusCode}`)));
  });
}

before(async () => {
  server = spawn(process.execPath, ["--import", "tsx", "server.ts"], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      NODE_ENV: "production",
      PORT: String(PORT),
      WORLD_EDIT_TOKEN: TOKEN,
      WORLD_MAX_ROOMS: "2",
      WORLD_MAX_OPS: "2",
      WORLD_MAX_SEEN_OP_IDS: "2",
    },
    stdio: "pipe",
  });
  await waitForServer();
});

after(() => {
  server.kill("SIGTERM");
});

test("room mutations reject a missing edit token and accept the configured token", async () => {
  await assert.rejects(joinRoom("unauthorized", ""), /401/);
  const ws = await joinRoom("authorized");
  assert.equal(ws.readyState, WebSocket.OPEN);
  ws.close();
});

test("room count, operation log, and operation-ID history stay within configured bounds", async () => {
  for (const room of ["bound-a", "bound-b", "bound-c"]) {
    await fetch(`http://127.0.0.1:${PORT}/api/rooms/${room}`);
  }
  const health = await (await fetch(`http://127.0.0.1:${PORT}/api/health`)).json();
  assert.ok(health.rooms <= 2, `expected <=2 retained rooms, got ${health.rooms}`);

  const ws = await joinRoom("bound-c");
  for (let i = 0; i < 3; i++) {
    ws.send(JSON.stringify({ type: "op", op: { id: `op-${i}`, t: "road", i, x: i, z: i } }));
  }
  await new Promise((resolve) => setTimeout(resolve, 100));
  const state = await (await fetch(`http://127.0.0.1:${PORT}/api/rooms/bound-c`)).json();
  assert.ok(state.opCount <= 2);
  assert.ok(state.seenOpCount <= 2);
  ws.close();
});
