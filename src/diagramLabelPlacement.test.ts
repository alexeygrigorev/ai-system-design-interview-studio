import assert from "node:assert/strict";
import test from "node:test";
import { connectorEndpoints, labelPosition, nodeLabelSide, visualShapeBounds } from "./DiagramBoard";
import type { DiagramShape, PrimitiveKind } from "./types";

const kinds: PrimitiveKind[] = ["generic", "user", "service", "datastore", "queue", "vector-index", "model", "tool", "human-review"];
const sides = ["bottom", "top", "right", "left"] as const;
type Side = typeof sides[number];
function node(primitive: PrimitiveKind): DiagramShape {
  return { id: "node", type: primitive === "user" || primitive === "human-review" ? "ellipse" : "rect", primitive,
    x: 400, y: 400, width: 176, height: 90, color: "c", label: primitive };
}
function peer(side: Side): DiagramShape {
  return { ...node("generic"), id: side, x: side === "left" ? 0 : side === "right" ? 800 : 400,
    y: side === "top" ? 0 : side === "bottom" ? 800 : 400 };
}
function edge(side: Side, outgoing = false): DiagramShape {
  const opposite = { bottom: "top", top: "bottom", left: "right", right: "left" };
  return { id: `edge-${side}`, type: "arrow", x: 0, y: 0, width: 0, height: 0, color: "c",
    sourceId: outgoing ? "node" : side, targetId: outgoing ? side : "node",
    sourceHandleId: outgoing ? side : opposite[side], targetHandleId: outgoing ? opposite[side] : side };
}
function scene(shape: DiagramShape, occupied: readonly Side[], outgoing = false) {
  return [shape, ...occupied.flatMap((side) => [peer(side), edge(side, outgoing)])];
}

function assertClear(shape: DiagramShape, shapes: DiagramShape[]) {
  const position = labelPosition(shape, shapes);
  const width = Math.max(36, Math.min(shape.label!.length, 24) * 16 * 0.58);
  const left = position.x - (position.anchor === "middle" ? width / 2 + 8 : position.anchor === "end" ? width + 6 : 6);
  const right = left + width + (position.anchor === "middle" ? 16 : 12);
  for (const edge of shapes.filter((item) => item.type === "arrow")) {
    const { start, end } = connectorEndpoints(edge, shapes);
    for (let i = 0; i <= 2000; i++) {
      const x = start.x + (end.x - start.x) * i / 2000;
      const y = start.y + (end.y - start.y) * i / 2000;
      assert.ok(!(x >= left && x <= right && y >= position.y - 20 && y <= position.y + 6),
        `${shape.primitive}: ${edge.id} crosses label at ${x},${y}`);
    }
  }
}

for (const kind of kinds) {
  for (const side of sides) {
    for (const outgoing of [false, true]) {
      test(`${kind}: ${outgoing ? "outgoing" : "incoming"} ${side} attachment leaves label clear`, () => {
        const shape = node(kind);
        const shapes = scene(shape, [side], outgoing);
        assert.notEqual(nodeLabelSide(shape, shapes), side);
        const position = labelPosition(shape, shapes);
        assertClear(shape, shapes);
        if (side === "bottom") assert.ok(position.y < visualShapeBounds(shape).y + 1, `bottom edge must move ${kind} label above node`);
        if (side === "top") assert.ok(position.y > shape.y + shape.height / 2);
        if (side === "left" || side === "right") assert.equal(position.anchor, "middle");
      });
    }
  }
  test(`${kind}: chooses remaining free side, then a corner when all four are occupied`, () => {
    const shape = node(kind);
    for (const occupied of [["bottom", "top"], ["bottom", "top", "right"]] as Side[][]) {
      const shapes = scene(shape, occupied);
      assertClear(shape, shapes);
      assert.equal(nodeLabelSide(shape, shapes), occupied.length === 2 ? "right" : "left");
      assert.equal(labelPosition(shape, shapes).anchor, occupied.length === 2 ? "start" : "end");
    }
    const position = labelPosition(shape, scene(shape, sides));
    assertClear(shape, scene(shape, sides));
    assert.ok(position.x < visualShapeBounds(shape).x || position.x > visualShapeBounds(shape).x + visualShapeBounds(shape).width, "all occupied: label clears the bottom connector at a corner");
  });
  test(`${kind}: recomputes on add, remove, reattach and peer movement`, () => {
    const shape = node(kind);
    const initial = labelPosition(shape, [shape]);
    const attached = scene(shape, ["bottom"]);
    assert.notDeepEqual(labelPosition(shape, attached), initial);
    assert.deepEqual(labelPosition(shape, attached.filter((item) => item.type !== "arrow")), initial);
    const reattached = attached.map((item) => item.type === "arrow" ? { ...item, targetHandleId: "top" } : item);
    assertClear(shape, reattached);
    // The edge still runs from below to top: geometry must prevent a bottom-label collision.
    assert.notDeepEqual(labelPosition(shape, reattached), initial);
    const inferred = attached.map((item) => item.type === "arrow" ? { ...item, sourceHandleId: undefined, targetHandleId: undefined } : item);
    assert.notDeepEqual(labelPosition(shape, inferred), initial);
    const moved = inferred.map((item) => item.id === "bottom" ? { ...item, y: 0 } : item);
    assert.deepEqual(labelPosition(shape, moved), initial);
  });
}
