import assert from "node:assert/strict";
import test from "node:test";
import { LEGACY_DEFAULT_CONNECTOR_LABEL } from "./diagramLabels";
import {
  diagramTextSummary,
  formatDiagramMermaid,
  formatSessionMarkdown,
  sessionMarkdownFilename
} from "./sessionExport";
import type { DiagramShape, SessionConfig } from "./types";

function makeSession(overrides: Partial<SessionConfig> = {}): SessionConfig {
  return {
    level: "staff",
    duration: 45,
    persona: "neutral",
    feedbackMode: "end_only",
    topic: "Enterprise RAG Search Assistant",
    constraints: ["Enforce document ACLs", "Sub-2s p95 latency"],
    brief: {
      problem: "Enterprise RAG Search Assistant",
      context: "Internal employees search across private wikis, tickets, and design docs.",
      constraints: ["Enforce document ACLs", "Sub-2s p95 latency"],
      examples: ["How do I rotate production credentials?"]
    },
    ...overrides
  };
}

function makeShapes(): DiagramShape[] {
  return [
    {
      id: "node-1",
      type: "rect",
      primitive: "service",
      x: 100,
      y: 120,
      width: 140,
      height: 70,
      color: "#2563eb",
      label: "Query API"
    },
    {
      id: "node-2",
      type: "rect",
      primitive: "vector-index",
      indexKind: "vector",
      x: 340,
      y: 120,
      width: 140,
      height: 70,
      color: "#0f766e",
      label: "Chunk Store"
    },
    {
      id: "note-1",
      type: "note",
      x: 100,
      y: 260,
      width: 160,
      height: 80,
      color: "#f59e0b",
      label: "Filter ACLs before rerank"
    },
    {
      id: "arrow-1",
      type: "arrow",
      x: 240,
      y: 155,
      width: 100,
      height: 0,
      color: "#2563eb",
      label: "hybrid query",
      sourceId: "node-1",
      targetId: "node-2"
    },
    {
      id: "arrow-2",
      type: "arrow",
      x: 240,
      y: 185,
      width: 100,
      height: 0,
      color: "#2563eb",
      label: LEGACY_DEFAULT_CONNECTOR_LABEL,
      sourceId: "node-2",
      targetId: "node-1"
    }
  ];
}

test("formatSessionMarkdown exports metadata, problem statement, diagram, transcript, and assessment", () => {
  const markdown = formatSessionMarkdown({
    exportedAt: "2026-11-30T14:30:00.000Z",
    session: makeSession(),
    messages: [
      { role: "assistant", content: "Problem: Enterprise RAG Search Assistant\n\nLet's begin." },
      { role: "user", content: "I will start with document ingestion and ACL filtering." }
    ],
    shapes: makeShapes(),
    remainingSeconds: 1205,
    assessment: "### Strengths\n- Clear ACL boundary.\n\n### Gaps\n- Add rate-limiting details."
  });

  assert.match(markdown, /^# Enterprise RAG Search Assistant/m);
  assert.match(markdown, /- \*\*Date:\*\* 2026-11-30 14:30 UTC/);
  assert.match(markdown, /- \*\*Level:\*\* staff/);
  assert.match(markdown, /- \*\*Interviewer persona:\*\* neutral/);
  assert.match(markdown, /- \*\*Duration:\*\* 45 min/);
  assert.match(markdown, /- \*\*Time remaining:\*\* 20:05/);

  assert.match(markdown, /## Problem Statement/);
  assert.match(markdown, /Internal employees search across private wikis, tickets, and design docs\./);
  assert.match(markdown, /### Requirements/);
  assert.match(markdown, /- Enforce document ACLs/);
  assert.match(markdown, /### Examples/);
  assert.match(markdown, /- How do I rotate production credentials\?/);

  assert.match(markdown, /## Diagram Summary/);
  assert.match(markdown, /- \*\*Query API\*\* \(service\)/);
  assert.match(markdown, /- \*\*Chunk Store\*\* \(vector index\)/);
  assert.match(markdown, /- Filter ACLs before rerank/);
  assert.match(markdown, /- Query API -> Chunk Store \(hybrid query\)/);
  assert.match(markdown, /- Chunk Store -> Query API$/m);
  assert.doesNotMatch(markdown, /\(Connection\)/);
  assert.match(markdown, /```mermaid\nflowchart LR/);
  assert.match(markdown, /n0 -->\|"hybrid query"\| n1/);

  assert.match(markdown, /## Interview Transcript/);
  assert.match(markdown, /### Interviewer\n\nProblem: Enterprise RAG Search Assistant/);
  assert.match(markdown, /### Candidate\n\nI will start with document ingestion and ACL filtering\./);

  assert.match(markdown, /## Final Assessment/);
  assert.match(markdown, /### Strengths\n- Clear ACL boundary\./);
});

test("formatSessionMarkdown handles empty diagram and omitted final assessment", () => {
  const markdown = formatSessionMarkdown({
    exportedAt: "2026-11-30T14:30:00.000Z",
    session: makeSession({ brief: undefined }),
    messages: [],
    shapes: []
  });

  assert.match(markdown, /^# Enterprise RAG Search Assistant/m);
  assert.match(markdown, /### Requirements\n\n- Enforce document ACLs/);
  assert.match(markdown, /## Diagram Summary\n\n_No diagram components provided\._/);
  assert.doesNotMatch(markdown, /```mermaid/);
  assert.match(markdown, /## Interview Transcript\n\n_No messages recorded\._/);
  assert.doesNotMatch(markdown, /## Final Assessment/);
});

test("diagramTextSummary and formatDiagramMermaid handle empty and populated diagrams", () => {
  assert.equal(diagramTextSummary([]), "No diagram components provided.");
  assert.equal(formatDiagramMermaid([]), null);

  const summary = diagramTextSummary(makeShapes());
  assert.match(summary, /Query API \(service\)/);
  assert.match(summary, /Query API -> Chunk Store \(hybrid query\)/);
  assert.doesNotMatch(summary, /Connection/);
});

test("sessionMarkdownFilename produces a clean .md filename", () => {
  assert.equal(sessionMarkdownFilename("Enterprise RAG Search Assistant!"), "enterprise-rag-search-assistant-summary.md");
  assert.equal(sessionMarkdownFilename("   "), "interview-summary.md");
});
