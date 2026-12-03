import { useEffect, useRef } from "react";
import type { MapOp, NetMessage } from "../types/protocol";
import { clearAllPeers, removePeer, upsertPeer, useEditorStore } from "../ecs/world";

export interface PartySyncHandle {
  sendPose: (p: [number, number, number], ry: number) => void;
}

export function usePartySync(roomId = "kolmogorov-main") {
  const wsRef = useRef<WebSocket | null>(null);
  const selfIdRef = useRef<string>("");
  const pendingOpsRef = useRef<MapOp[]>([]);

  const setNetSendOp = useEditorStore((s) => s.setNetSendOp);
  const setPeerCount = useEditorStore((s) => s.setPeerCount);
  const setWsConnected = useEditorStore((s) => s.setWsConnected);
  const applySnapshot = useEditorStore((s) => s.applySnapshot);
  const pushOp = useEditorStore((s) => s.pushOp);

  useEffect(() => {
    let disposed = false;
    let reconnectTimer: number | null = null;
    const activePeers = new Set<string>();
    const currentUrl = new URL(window.location.href);
    const editToken = currentUrl.searchParams.get("editToken");
    if (editToken) {
      currentUrl.searchParams.delete("editToken");
      window.history.replaceState(null, "", `${currentUrl.pathname}${currentUrl.search}${currentUrl.hash}`);
    }

    const sendOp = (op: MapOp) => {
      const ws = wsRef.current;
      const msg: NetMessage = { type: "op", op };
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify(msg));
      } else {
        pendingOpsRef.current.push(op);
      }
    };
    setNetSendOp(sendOp);

    const connect = () => {
      if (disposed) return;
      const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
      const authQuery = editToken ? `?editToken=${encodeURIComponent(editToken)}` : "";
      const url = `${protocol}//${window.location.host}/ws/map-room/${encodeURIComponent(roomId)}${authQuery}`;
      const ws = new WebSocket(url);
      wsRef.current = ws;

      ws.addEventListener("open", () => {
        if (disposed) return;
        setWsConnected(true);
        while (pendingOpsRef.current.length > 0 && ws.readyState === WebSocket.OPEN) {
          const op = pendingOpsRef.current.shift()!;
          ws.send(JSON.stringify({ type: "op", op } satisfies NetMessage));
        }
      });

      ws.addEventListener("message", (ev) => {
        if (typeof ev.data !== "string") return;
        let msg: NetMessage;
        try {
          msg = JSON.parse(ev.data) as NetMessage;
        } catch {
          return;
        }

        if (msg.type === "snapshot") {
          selfIdRef.current = msg.selfId;
          applySnapshot(msg.seed, msg.mode, msg.ops);
          clearAllPeers();
          activePeers.clear();
          for (const peer of msg.peers) {
            activePeers.add(peer.id);
            if (peer.id !== msg.selfId) {
              upsertPeer(peer.id, peer.p, peer.ry);
            }
          }
          setPeerCount(Math.max(1, activePeers.size));
        } else if (msg.type === "peer-join") {
          activePeers.add(msg.id);
          if (msg.id !== selfIdRef.current) {
            upsertPeer(msg.id, msg.p, msg.ry);
          }
          setPeerCount(Math.max(1, activePeers.size));
        } else if (msg.type === "peer-leave") {
          activePeers.delete(msg.id);
          removePeer(msg.id);
          setPeerCount(Math.max(1, activePeers.size));
        } else if (msg.type === "pose") {
          if (msg.id !== selfIdRef.current) {
            upsertPeer(msg.id, msg.p, msg.ry);
          }
        } else if (msg.type === "op") {
          pushOp(msg.op, true);
        }
      });

      ws.addEventListener("close", () => {
        if (disposed) return;
        setWsConnected(false);
        reconnectTimer = window.setTimeout(connect, 1800);
      });
    };

    connect();

    return () => {
      disposed = true;
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
      setNetSendOp(null);
      setWsConnected(false);
      clearAllPeers();
      wsRef.current?.close();
      wsRef.current = null;
    };
  }, [roomId, applySnapshot, pushOp, setNetSendOp, setPeerCount, setWsConnected]);

  const handleRef = useRef<PartySyncHandle>({
    sendPose: (p, ry) => {
      const ws = wsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN) {
        const msg: NetMessage = {
          type: "pose",
          id: selfIdRef.current,
          p,
          ry,
        };
        ws.send(JSON.stringify(msg));
      }
    },
  });

  return handleRef;
}
