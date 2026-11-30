import assert from "node:assert/strict";
import test from "node:test";
import {
  applyLabelEdit,
  CONNECTOR_LABEL_PLACEHOLDER,
  connectorLabelText,
  interviewerCanvasSummary,
  newConnectorShape,
  withoutPlaceholderConnectorLabels
} from "./diagramLabels";
import type { DiagramShape } from "./types";

const api: DiagramShape = { id: "api", type: "rect", primitive: "generic", x: 0, y: 0, width: 176, height: 64, color: "c", label: "API" };
const db: DiagramShape = { id: "db", type: "rect", primitive: "datastore", x: 400, y: 0, width: 106, height: 122, color: "c", label: "Docs DB" };

function connect() {
  return newConnectorShape(
    "e1",
    { shapeId: "api", handle: { id: "right", x: 176, y: 32 } },
    { shapeId: "db", handle: { id: "left", x: 420, y: 60 } },
    "c"
  );
}

test("a new connector starts with an empty label (no default 'Connection')", () => {
  const edge = connect();
  assert.equal(edge.type, "arrow");
  assert.equal(edge.label, undefined);
  assert.equal(edge.sourceId, "api");
  assert.equal(edge.targetId, "db");
  assert.equal(connectorLabelText(edge.label), undefined);
});

test("the editor placeholder is a hint and is never saved as the label", () => {
  const shapes = [api, db, connect()];
  // Committing the untouched (empty) editor keeps the edge unlabeled.
  const committed = applyLabelEdit(shapes, "e1", "");
  assert.equal(committed.find((shape) => shape.id === "e1")?.label, undefined);
  assert.notEqual(CONNECTOR_LABEL_PLACEHOLDER.toLowerCase(), "connection");
});

test("inline edit sets, changes and clears a connector label", () => {
  let shapes = [api, db, connect()];
  shapes = applyLabelEdit(shapes, "e1", "  reads chunks  ");
  assert.equal(shapes.find((shape) => shape.id === "e1")?.label, "reads chunks");
  shapes = applyLabelEdit(shapes, "e1", "streams tokens");
  assert.equal(shapes.find((shape) => shape.id === "e1")?.label, "streams tokens");
  shapes = applyLabelEdit(shapes, "e1", "   ");
  assert.equal(shapes.find((shape) => shape.id === "e1")?.label, undefined);
  // Other shapes are untouched.
  assert.equal(shapes.find((shape) => shape.id === "api")?.label, "API");
});

test("empty and legacy 'Connection' labels are not sent to the interviewer", () => {
  const legacy: DiagramShape = { ...connect(), id: "e2", label: "Connection" };
  const blank: DiagramShape = { ...connect(), id: "e3", label: "  " };
  const typed: DiagramShape = { ...connect(), id: "e4", label: "reads chunks" };
  const payload = interviewerCanvasSummary([api, db, connect(), legacy, blank, typed]);
  const serialized = JSON.stringify(payload);
  assert.doesNotMatch(serialized, /connection/i);
  assert.equal(payload.find((shape) => shape.id === "e4")?.label, "reads chunks");
  for (const id of ["e1", "e2", "e3"]) {
    assert.equal("label" in (payload.find((shape) => shape.id === id) ?? {}), false, id);
  }
  // Component labels are never stripped.
  assert.equal(payload.find((shape) => shape.id === "api")?.label, "API");
});

test("legacy diagrams load without the auto 'Connection' label", () => {
  const loaded = withoutPlaceholderConnectorLabels([api, { ...connect(), label: "Connection" }]);
  assert.equal(loaded[1].label, undefined);
});
