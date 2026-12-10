import assert from "node:assert/strict";
import test from "node:test";
import {
  publishQuantizedPose,
  quantizePoseCm,
  sameQuantizedPose,
  type QuantizedPose,
} from "../src/net/posePublish.ts";

test("centimeter quantization collapses sub-centimeter jitter", () => {
  const a = quantizePoseCm(1.004, 2.001, -3.004, 0.004);
  const b = quantizePoseCm(1.001, 2.004, -3.001, -0.004);
  assert.deepEqual(a, { x: 1, y: 2, z: -3, yaw: 0 });
  assert.equal(sameQuantizedPose(a, b), true);
});

test("unchanged pose does not send, a real move does, and the interval holds the next one", () => {
  const sent: Array<[[number, number, number], number]> = [];
  const lastSentAt = { current: 0 };
  const lastSent: QuantizedPose = { x: Number.NaN, y: Number.NaN, z: Number.NaN, yaw: Number.NaN };
  const send = (p: [number, number, number], ry: number) => {
    sent.push([p, ry]);
  };

  assert.equal(publishQuantizedPose(1000, lastSentAt, lastSent, 50, 10.004, 1, 2, 0.4, send), true);
  assert.equal(publishQuantizedPose(1040, lastSentAt, lastSent, 50, 10.2, 1, 2, 0.4, send), false);
  assert.equal(publishQuantizedPose(1060, lastSentAt, lastSent, 50, 10.2, 1, 2, 0.4, send), true);
  assert.equal(publishQuantizedPose(1120, lastSentAt, lastSent, 50, 10.201, 1, 2, 0.4, send), false);
  assert.deepEqual(sent, [
    [[10, 1, 2], 0.4],
    [[10.2, 1, 2], 0.4],
  ]);
});
