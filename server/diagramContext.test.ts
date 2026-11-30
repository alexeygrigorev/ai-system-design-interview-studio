import assert from "node:assert/strict";
import test from "node:test";
import { buildDiagramPromptContext } from "./diagramContext.js";

function diagram(edgeLabel?: string) {
  return [
    { id: "api", type: "rect", primitive: "generic", x: 0, y: 0, width: 176, height: 64, label: "API" },
    { id: "db", type: "rect", primitive: "datastore", x: 400, y: 0, width: 106, height: 122, label: "Docs DB" },
    { id: "e1", type: "arrow", x: 176, y: 32, width: 224, height: 0, sourceId: "api", targetId: "db", ...(edgeLabel === undefined ? {} : { label: edgeLabel }) }
  ];
}

test("an unlabeled connector is sent as a bare relationship, never as 'connection'", () => {
  const { textContext } = buildDiagramPromptContext(diagram());
  assert.match(textContext, /^- API -> Docs DB$/m);
  assert.doesNotMatch(textContext, /connection/i);
});

test("an empty or whitespace connector label is not sent", () => {
  for (const label of ["", "   "]) {
    const { textContext } = buildDiagramPromptContext(diagram(label));
    assert.match(textContext, /^- API -> Docs DB$/m);
    assert.doesNotMatch(textContext, /connection/i);
  }
});

test("the legacy auto-filled 'Connection' label is treated as empty", () => {
  const { textContext } = buildDiagramPromptContext(diagram("Connection"));
  assert.match(textContext, /^- API -> Docs DB$/m);
  assert.doesNotMatch(textContext, /connection/i);
});

test("a label the candidate typed is sent with the relationship", () => {
  const { textContext } = buildDiagramPromptContext(diagram("reads chunks"));
  assert.match(textContext, /^- API -> Docs DB \(reads chunks\)$/m);
});
