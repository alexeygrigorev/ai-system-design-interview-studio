import assert from "node:assert/strict";
import test from "node:test";
import {
  canDragSelectedShape,
  cloneSelectedShapes,
  deleteSelectedShapes,
  extractClipboardShapes,
  isMultiSelectEvent,
  isTextInputTarget,
  mergeMarqueeSelection,
  normalizeMarqueeRect,
  pasteClipboardShapes,
  resolveMovedShapeIds,
  selectShapesInMarquee,
  shouldPanOnEmptyCanvas,
  shouldStartMarqueeOnEmptyCanvas,
  toggleSelection
} from "./diagramSelection";
import type { DiagramShape } from "./types";

const nodeA: DiagramShape = { id: "a", type: "rect", primitive: "service", x: 100, y: 100, width: 176, height: 72, color: "c", label: "API" };
const nodeB: DiagramShape = { id: "b", type: "rect", primitive: "datastore", x: 400, y: 100, width: 106, height: 122, color: "c", label: "DB" };
const nodeC: DiagramShape = { id: "c", type: "rect", primitive: "queue", x: 700, y: 400, width: 184, height: 64, color: "c", label: "Queue" };
const edgeAB: DiagramShape = {
  id: "e1",
  type: "arrow",
  x: 276,
  y: 136,
  width: 124,
  height: 0,
  color: "c",
  sourceId: "a",
  targetId: "b"
};
const edgeBC: DiagramShape = {
  id: "e2",
  type: "arrow",
  x: 506,
  y: 161,
  width: 194,
  height: 239,
  color: "c",
  sourceId: "b",
  targetId: "c"
};

const getBounds = (shape: DiagramShape) => ({ x: shape.x, y: shape.y, width: shape.width, height: shape.height });
const getEndpoints = (shape: DiagramShape) => ({
  start: { x: shape.x, y: shape.y },
  end: { x: shape.x + shape.width, y: shape.y + shape.height }
});

test("single select replaces selection and multi-select modifiers toggle elements", () => {
  assert.equal(isMultiSelectEvent({ shiftKey: true }), true);
  assert.equal(isMultiSelectEvent({ ctrlKey: true }), true);
  assert.equal(isMultiSelectEvent({ metaKey: true }), true);
  assert.equal(isMultiSelectEvent({}), false);

  let selected = toggleSelection([], "a", false);
  assert.deepEqual(selected, ["a"]);

  // Plain click on another element replaces selection.
  selected = toggleSelection(selected, "b", false);
  assert.deepEqual(selected, ["b"]);

  // Shift/Ctrl/Cmd+click adds element, then removes it on second click.
  selected = toggleSelection(selected, "a", true);
  assert.deepEqual(selected, ["b", "a"]);

  selected = toggleSelection(selected, "b", true);
  assert.deepEqual(selected, ["a"]);
});

test("marquee rectangle selects all nodes and edges inside it regardless of drag direction", () => {
  const shapes = [nodeA, nodeB, nodeC, edgeAB, edgeBC];
  // Dragging bottom-right to top-left around nodeA, nodeB, and edgeAB.
  const rect = normalizeMarqueeRect({ x: 520, y: 240 }, { x: 80, y: 80 });
  assert.deepEqual(rect, { x: 80, y: 80, width: 440, height: 160 });

  const hits = selectShapesInMarquee(shapes, rect, getBounds, getEndpoints);
  assert.deepEqual(hits, ["a", "b", "e1"]);

  // Additive marquee preserves existing selection.
  const merged = mergeMarqueeSelection(["c"], hits, true);
  assert.deepEqual(merged, ["c", "a", "b", "e1"]);

  // Non-additive marquee replaces selection.
  assert.deepEqual(mergeMarqueeSelection(["c"], hits, false), ["a", "b", "e1"]);
});

test("deleteSelectedShapes removes all selected elements and their connected edges", () => {
  const shapes = [nodeA, nodeB, nodeC, edgeAB, edgeBC];

  // Deleting nodeA removes nodeA and edgeAB, keeping nodeB, nodeC, and edgeBC.
  const afterSingle = deleteSelectedShapes(shapes, ["a"]);
  assert.deepEqual(afterSingle.map((s) => s.id), ["b", "c", "e2"]);

  // Deleting nodeA and nodeC removes both nodes and both connected edges, leaving only nodeB.
  const afterMulti = deleteSelectedShapes(shapes, ["a", "c"]);
  assert.deepEqual(afterMulti.map((s) => s.id), ["b"]);

  // Deleting only an edge removes just that edge.
  const afterEdge = deleteSelectedShapes(shapes, ["e1"]);
  assert.deepEqual(afterEdge.map((s) => s.id), ["a", "b", "c", "e2"]);
});

test("isTextInputTarget ignores Delete/Backspace while typing in inputs, textareas, or contentEditable", () => {
  assert.equal(isTextInputTarget({ tagName: "INPUT" } as unknown as EventTarget), true);
  assert.equal(isTextInputTarget({ tagName: "TEXTAREA" } as unknown as EventTarget), true);
  assert.equal(isTextInputTarget({ tagName: "SELECT" } as unknown as EventTarget), true);
  assert.equal(isTextInputTarget({ tagName: "DIV", isContentEditable: true } as unknown as EventTarget), true);
  assert.equal(isTextInputTarget({ tagName: "svg" } as unknown as EventTarget), false);
  assert.equal(isTextInputTarget(null), false);
});

test("tool mode helpers enforce Hand pan vs Cursor marquee while allowing element drag in both", () => {
  assert.equal(shouldPanOnEmptyCanvas("hand"), true);
  assert.equal(shouldPanOnEmptyCanvas("select"), false);
  assert.equal(shouldPanOnEmptyCanvas("component"), false);

  assert.equal(shouldStartMarqueeOnEmptyCanvas("hand"), false);
  assert.equal(shouldStartMarqueeOnEmptyCanvas("select"), true);
  assert.equal(shouldStartMarqueeOnEmptyCanvas("component"), false);

  assert.equal(canDragSelectedShape("hand"), true);
  assert.equal(canDragSelectedShape("select"), true);
  assert.equal(canDragSelectedShape("component"), false);
});

test("cloneSelectedShapes duplicates selected nodes with offset, preserves labels/type, and clones internal edges only", () => {
  const labeledEdgeAB: DiagramShape = { ...edgeAB, label: "reads" };
  const shapes = [nodeA, nodeB, nodeC, labeledEdgeAB, edgeBC];

  let nextId = 0;
  const createId = () => `clone-${++nextId}`;
  const { clonedShapes, clonedIds } = cloneSelectedShapes(shapes, ["a", "b", "e1", "e2"], { x: 28, y: 28 }, createId);

  assert.deepEqual(clonedIds, ["clone-1", "clone-2"]);
  assert.equal(clonedShapes.length, 3);

  const [clonedA, clonedB, clonedEdge] = clonedShapes;
  assert.equal(clonedA.type, nodeA.type);
  assert.equal(clonedA.primitive, nodeA.primitive);
  assert.equal(clonedA.label, "API");
  assert.equal(clonedA.x, nodeA.x + 28);
  assert.equal(clonedA.y, nodeA.y + 28);

  assert.equal(clonedB.type, nodeB.type);
  assert.equal(clonedB.primitive, nodeB.primitive);
  assert.equal(clonedB.label, "DB");
  assert.equal(clonedB.x, nodeB.x + 28);
  assert.equal(clonedB.y, nodeB.y + 28);

  // Only edgeAB has both endpoints in the cloned set; edgeBC is not cloned.
  assert.equal(clonedEdge.type, "arrow");
  assert.equal(clonedEdge.sourceId, "clone-1");
  assert.equal(clonedEdge.targetId, "clone-2");
  assert.equal(clonedEdge.label, "reads");
});

test("copy and paste workflow preserves clipboard snapshot across multiple pastes with distinct IDs", () => {
  const shapes = [nodeA, nodeB, edgeAB];
  const clipboard = extractClipboardShapes(shapes, ["a", "b"]);
  assert.equal(clipboard.length, 3);

  let nextId = 0;
  const createId = () => `paste-${++nextId}`;
  const paste1 = pasteClipboardShapes(clipboard, { x: 28, y: 28 }, createId);
  const paste2 = pasteClipboardShapes(clipboard, { x: 56, y: 56 }, createId);

  assert.deepEqual(paste1.clonedIds, ["paste-1", "paste-2"]);
  assert.deepEqual(paste2.clonedIds, ["paste-4", "paste-5"]);
  assert.equal(paste2.clonedShapes[0].x, nodeA.x + 56);
  assert.equal(paste2.clonedShapes[2].sourceId, "paste-4");
  assert.equal(paste2.clonedShapes[2].targetId, "paste-5");

  // Selecting only edges produces no clipboard entries.
  assert.deepEqual(extractClipboardShapes(shapes, ["e1"]), []);
});

test("resolveMovedShapeIds translates connected nodes for selected edges and detached edges directly", () => {
  const detachedEdge: DiagramShape = {
    id: "e-detached",
    type: "arrow",
    x: 10,
    y: 20,
    width: 100,
    height: 40,
    color: "c"
  };
  const shapes = [nodeA, nodeB, edgeAB, detachedEdge];

  // Dragging a connected edge moves its source and target nodes so its endpoints move.
  assert.deepEqual([...resolveMovedShapeIds(shapes, ["e1"])].sort(), ["a", "b"]);

  // Dragging both a node and its connected edge deduplicates node IDs.
  assert.deepEqual([...resolveMovedShapeIds(shapes, ["a", "e1"])].sort(), ["a", "b"]);

  // Dragging a detached edge moves the edge itself.
  assert.deepEqual([...resolveMovedShapeIds(shapes, ["e-detached"])], ["e-detached"]);
});
