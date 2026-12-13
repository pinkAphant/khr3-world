export interface QuantizedPose {
  x: number;
  y: number;
  z: number;
  yaw: number;
}

export function quantizePoseCm(x: number, y: number, z: number, yaw: number): QuantizedPose {
  return {
    x: Math.round(x * 100) / 100,
    y: Math.round(y * 100) / 100,
    z: Math.round(z * 100) / 100,
    yaw: Math.round(yaw * 100) / 100,
  };
}

export function sameQuantizedPose(a: QuantizedPose, b: QuantizedPose): boolean {
  return a.x === b.x && a.y === b.y && a.z === b.z && a.yaw === b.yaw;
}

/**
 * Sends one pose per interval, and only when the centimeter quantization changed.
 * Returns true when a packet was handed to `send`.
 */
export function publishQuantizedPose(
  nowMs: number,
  lastSentAt: { current: number },
  lastSent: QuantizedPose,
  minIntervalMs: number,
  x: number,
  y: number,
  z: number,
  yaw: number,
  send: (p: [number, number, number], ry: number) => void,
): boolean {
  if (nowMs - lastSentAt.current < minIntervalMs) return false;
  const next = quantizePoseCm(x, y, z, yaw);
  if (sameQuantizedPose(lastSent, next)) return false;
  lastSent.x = next.x;
  lastSent.y = next.y;
  lastSent.z = next.z;
  lastSent.yaw = next.yaw;
  lastSentAt.current = nowMs;
  send([next.x, next.y, next.z], next.yaw);
  return true;
}
