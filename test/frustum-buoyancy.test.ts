import assert from "node:assert/strict";
import test from "node:test";
import { Cone } from "@dimforge/rapier3d-compat";
import { buildCells, cellsFromRapierBody, cellSubmerged, Submerged } from "../src/water";

function close(actual: number, expected: number) {
    assert.ok(Math.abs(actual - expected) <= 1e-10 * Math.max(1, Math.abs(expected)), `${actual} vs ${expected}`);
}

for (const [bottom, top] of [[2, 0], [0, 2], [2, 1], [1, 2], [2, 2]] as const) {
    test(`horizontal displacement and first moment for radii ${bottom} to ${top}`, () => {
        const height = 8;
        const slope = (top - bottom) / height;
        for (const slices of [1, 3]) {
            const cells = buildCells([{shape: {type: "cylinder", radiusTop: top, radiusBottom: bottom, height}, slices}]);
            for (const depth of [0, 0.1, 2, 4, 7.9, height]) {
                let volume = 0, moment = 0, area = 0;
                for (const cell of cells) {
                    const originAboveBase = cell.offset[1]! + height / 2;
                    const wet = cellSubmerged(cell, 0, 1, 0, depth - originAboveBase, new Submerged());
                    volume += wet.volume;
                    moment += wet.volume * (originAboveBase + wet.cy);
                    area += wet.capArea;
                }
                // Integrate A(y) = π (bottom + slope*y)² and y A(y) from keel to waterline.
                close(volume, Math.PI * (bottom ** 2 * depth + bottom * slope * depth ** 2 + slope ** 2 * depth ** 3 / 3));
                close(moment, Math.PI * (bottom ** 2 * depth ** 2 / 2 + 2 * bottom * slope * depth ** 3 / 3 + slope ** 2 * depth ** 4 / 4));
                if (depth > 0 && depth < height) close(area, Math.PI * (bottom + slope * depth) ** 2);
            }
        }
    });
}

test("Rapier cone displaces its analytic volume at its offset centroid", () => {
    const [cell] = cellsFromRapierBody({
        numColliders: () => 1,
        collider: () => ({
            shape: new Cone(4, 2), isSensor: () => false,
            translationWrtParent: () => ({x: 3, y: 5, z: 7}),
            rotationWrtParent: () => ({x: 0, y: 0, z: 1, w: 0}),
        }),
    });
    close(cell!.volume, Math.PI * 4 * 8 / 3);
    close(cell!.offset[0]!, 3);
    close(cell!.offset[1]!, 7);
    close(cell!.offset[2]!, 7);
});
