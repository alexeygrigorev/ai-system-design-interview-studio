import { connectorLabelText } from "./diagramLabels";
import type { ChatMessage, DiagramShape, SessionConfig } from "./types";

export interface SessionMarkdownExportInput {
  exportedAt?: string;
  session: SessionConfig;
  messages: ChatMessage[];
  shapes: DiagramShape[];
  remainingSeconds?: number;
  assessment?: string;
}

export function filenamePart(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 48) || "interview";
}

export function sessionMarkdownFilename(topic: string): string {
  return `${filenamePart(topic)}-summary.md`;
}

function shapeName(shape: DiagramShape): string {
  return shape.label?.trim() || shape.primitive?.replace("-", " ") || shape.type;
}

function shapeKind(shape: DiagramShape): string {
  if (shape.primitive === "vector-index" && shape.indexKind) return `${shape.indexKind} index`;
  return shape.primitive?.replace("-", " ") ?? shape.type;
}

function formatUtcTimestamp(isoDate: string): string {
  const parsed = new Date(isoDate);
  if (Number.isNaN(parsed.getTime())) return isoDate;
  const year = parsed.getUTCFullYear();
  const month = String(parsed.getUTCMonth() + 1).padStart(2, "0");
  const day = String(parsed.getUTCDate()).padStart(2, "0");
  const hours = String(parsed.getUTCHours()).padStart(2, "0");
  const minutes = String(parsed.getUTCMinutes()).padStart(2, "0");
  return `${year}-${month}-${day} ${hours}:${minutes} UTC`;
}

function formatDurationSeconds(seconds: number): string {
  const safeSeconds = Math.max(0, Math.floor(seconds));
  const minutes = Math.floor(safeSeconds / 60);
  const rem = safeSeconds % 60;
  return `${minutes}:${String(rem).padStart(2, "0")}`;
}

function escapeMermaidLabel(value: string): string {
  return value.replace(/"/g, "'").replace(/\r?\n/g, " ").trim();
}

/**
 * Plain-text summary of the diagram canvas for the in-app "Diagram text" popover.
 */
export function diagramTextSummary(shapes: DiagramShape[]): string {
  if (!shapes.length) return "No diagram components provided.";

  const components = shapes.filter((shape) => shape.type === "rect" || shape.type === "ellipse");
  const notes = shapes.filter((shape) => shape.type === "note");
  const arrows = shapes.filter((shape) => shape.type === "arrow");
  const byId = new Map(shapes.map((shape) => [shape.id, shape]));
  const connectedIds = new Set<string>();

  const componentLines = components.length
    ? components.map((shape) => `- ${shapeName(shape)} (${shapeKind(shape)})`)
    : ["- None detected."];
  const noteLines = notes.length
    ? notes.map((shape) => `- ${shapeName(shape)}`)
    : ["- None detected."];
  const relationshipLines = arrows.length
    ? arrows.map((arrow) => {
      const source = arrow.sourceId ? byId.get(arrow.sourceId) : undefined;
      const target = arrow.targetId ? byId.get(arrow.targetId) : undefined;
      if (!source || !target) return "- Unconnected connector";
      connectedIds.add(source.id);
      connectedIds.add(target.id);
      const edgeLabel = connectorLabelText(arrow.label);
      const label = edgeLabel ? ` (${edgeLabel})` : "";
      return `- ${shapeName(source)} -> ${shapeName(target)}${label}`;
    })
    : ["- None detected."];
  const unconnected = [...components, ...notes].filter((shape) => !connectedIds.has(shape.id));
  const unconnectedLines = unconnected.length
    ? unconnected.map((shape) => `- ${shapeName(shape)} (${shapeKind(shape)})`)
    : ["- None detected."];

  return [
    "Components:",
    ...componentLines,
    "",
    "Notes:",
    ...noteLines,
    "",
    "Relationships inferred from arrows:",
    ...relationshipLines,
    "",
    "Unconnected or non-relationship artifacts:",
    ...unconnectedLines
  ].join("\n");
}

/**
 * Builds a Mermaid flowchart representation of diagram components and connections,
 * or null if there are no components or connected arrows.
 */
export function formatDiagramMermaid(shapes: DiagramShape[]): string | null {
  const nodes = shapes.filter((shape) => shape.type === "rect" || shape.type === "ellipse");
  const arrows = shapes.filter((shape) => shape.type === "arrow");
  if (nodes.length === 0 && arrows.length === 0) return null;

  const byId = new Map(shapes.map((shape) => [shape.id, shape]));
  const nodeAlias = new Map<string, string>();
  nodes.forEach((node, index) => {
    nodeAlias.set(node.id, `n${index}`);
  });

  const lines: string[] = ["flowchart LR"];
  for (const node of nodes) {
    const alias = nodeAlias.get(node.id)!;
    const label = escapeMermaidLabel(`${shapeName(node)} (${shapeKind(node)})`);
    lines.push(`  ${alias}["${label}"]`);
  }

  let hasEdge = false;
  for (const arrow of arrows) {
    const source = arrow.sourceId ? byId.get(arrow.sourceId) : undefined;
    const target = arrow.targetId ? byId.get(arrow.targetId) : undefined;
    if (!source || !target) continue;
    const sourceAlias = nodeAlias.get(source.id);
    const targetAlias = nodeAlias.get(target.id);
    if (!sourceAlias || !targetAlias) continue;
    hasEdge = true;
    const edgeLabel = connectorLabelText(arrow.label);
    if (edgeLabel) {
      lines.push(`  ${sourceAlias} -->|"${escapeMermaidLabel(edgeLabel)}"| ${targetAlias}`);
    } else {
      lines.push(`  ${sourceAlias} --> ${targetAlias}`);
    }
  }

  if (nodes.length === 0 && !hasEdge) return null;
  return lines.join("\n");
}

function formatDiagramMarkdown(shapes: DiagramShape[]): string {
  if (!shapes.length) {
    return "_No diagram components provided._";
  }

  const components = shapes.filter((shape) => shape.type === "rect" || shape.type === "ellipse");
  const notes = shapes.filter((shape) => shape.type === "note");
  const arrows = shapes.filter((shape) => shape.type === "arrow");
  const byId = new Map(shapes.map((shape) => [shape.id, shape]));

  const sections: string[] = [];

  if (components.length > 0) {
    sections.push(
      "### Components",
      "",
      ...components.map((shape) => `- **${shapeName(shape)}** (${shapeKind(shape)})`)
    );
  }

  if (notes.length > 0) {
    if (sections.length > 0) sections.push("");
    sections.push(
      "### Notes",
      "",
      ...notes.map((shape) => `- ${shapeName(shape)}`)
    );
  }

  const connectionLines = arrows
    .map((arrow) => {
      const source = arrow.sourceId ? byId.get(arrow.sourceId) : undefined;
      const target = arrow.targetId ? byId.get(arrow.targetId) : undefined;
      if (!source || !target) return "- Unconnected connector";
      const edgeLabel = connectorLabelText(arrow.label);
      return edgeLabel
        ? `- ${shapeName(source)} -> ${shapeName(target)} (${edgeLabel})`
        : `- ${shapeName(source)} -> ${shapeName(target)}`;
    });

  if (connectionLines.length > 0) {
    if (sections.length > 0) sections.push("");
    sections.push("### Connections", "", ...connectionLines);
  }

  const mermaid = formatDiagramMermaid(shapes);
  if (mermaid) {
    if (sections.length > 0) sections.push("");
    sections.push("```mermaid", mermaid, "```");
  }

  return sections.length > 0 ? sections.join("\n") : "_No diagram components provided._";
}

/**
 * Serializes an interview session (metadata, problem statement, diagram summary,
 * chat transcript, and optional final assessment) into a readable Markdown document.
 */
export function formatSessionMarkdown(input: SessionMarkdownExportInput): string {
  const {
    exportedAt = new Date().toISOString(),
    session,
    messages,
    shapes,
    remainingSeconds,
    assessment
  } = input;

  const title = session.brief?.problem?.trim() || session.topic?.trim() || "System Design Interview";
  const requirements = session.brief?.constraints?.length
    ? session.brief.constraints
    : session.constraints;
  const examples = session.brief?.examples ?? [];

  const lines: string[] = [
    `# ${title}`,
    "",
    `- **Date:** ${formatUtcTimestamp(exportedAt)}`,
    `- **Level:** ${session.level}`,
    `- **Interviewer persona:** ${session.persona}`,
    `- **Duration:** ${session.duration} min`
  ];

  if (typeof remainingSeconds === "number" && Number.isFinite(remainingSeconds)) {
    lines.push(`- **Time remaining:** ${formatDurationSeconds(remainingSeconds)}`);
  }

  lines.push("", "## Problem Statement", "");

  if (session.brief?.context?.trim()) {
    lines.push(session.brief.context.trim());
  } else if (requirements.length === 0 && examples.length === 0) {
    lines.push("_No problem details available._");
  }

  if (requirements.length > 0) {
    lines.push("", "### Requirements", "", ...requirements.map((item) => `- ${item}`));
  }

  if (examples.length > 0) {
    lines.push("", "### Examples", "", ...examples.map((item) => `- ${item}`));
  }

  lines.push("", "## Diagram Summary", "", formatDiagramMarkdown(shapes));

  lines.push("", "## Interview Transcript", "");

  const nonEmptyMessages = messages.filter((message) => message.content.trim().length > 0);
  if (nonEmptyMessages.length === 0) {
    lines.push("_No messages recorded._");
  } else {
    nonEmptyMessages.forEach((message, index) => {
      if (index > 0) lines.push("");
      const speaker = message.role === "assistant" ? "Interviewer" : "Candidate";
      lines.push(`### ${speaker}`, "", message.content.trim());
    });
  }

  if (assessment?.trim()) {
    lines.push("", "## Final Assessment", "", assessment.trim());
  }

  return `${lines.join("\n")}\n`;
}
