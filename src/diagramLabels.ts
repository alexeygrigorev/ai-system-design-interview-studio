import type { DiagramShape } from "./types";

/**
 * Text that older builds stamped on every new connector. It carries no meaning,
 * so it is treated exactly like an empty label: not rendered, not sent to the
 * interviewer.
 */
export const LEGACY_DEFAULT_CONNECTOR_LABEL = "Connection";

/** Placeholder shown in the inline editor of a connector; never saved as the label. */
export const CONNECTOR_LABEL_PLACEHOLDER = "Add label";

/** The user-meaningful label of a connector, or undefined when it is empty/the legacy default. */
export function connectorLabelText(label: string | undefined) {
  const trimmed = label?.trim();
  if (!trimmed) return undefined;
  if (trimmed.toLowerCase() === LEGACY_DEFAULT_CONNECTOR_LABEL.toLowerCase()) return undefined;
  return trimmed;
}

/** Apply an inline label edit. Empty input clears the label instead of storing "". */
export function applyLabelEdit(shapes: DiagramShape[], shapeId: string, input: string) {
  const nextLabel = input.trim();
  return shapes.map((shape) => (
    shape.id === shapeId ? { ...shape, label: nextLabel || undefined } : shape
  ));
}

/** Drop meaningless connector labels (empty / legacy "Connection") from a diagram. */
export function withoutPlaceholderConnectorLabels(shapes: DiagramShape[]): DiagramShape[] {
  return shapes.map((shape) => {
    if (shape.type !== "arrow" || shape.label === undefined) return shape;
    const label = connectorLabelText(shape.label);
    if (label === shape.label) return shape;
    const { label: _dropped, ...rest } = shape;
    return label ? { ...rest, label } : rest;
  });
}

/** The diagram payload sent to the interviewer API. */
export function interviewerCanvasSummary(shapes: DiagramShape[]): DiagramShape[] {
  return withoutPlaceholderConnectorLabels(shapes);
}

interface ConnectorEndpoint {
  shapeId: string;
  handle: { id: string; x: number; y: number };
}

/** A new connector between two shapes. It starts with no label (the editor opens empty). */
export function newConnectorShape(id: string, source: ConnectorEndpoint, target: ConnectorEndpoint, color: string): DiagramShape {
  return {
    id,
    type: "arrow",
    x: source.handle.x,
    y: source.handle.y,
    width: target.handle.x - source.handle.x,
    height: target.handle.y - source.handle.y,
    color,
    sourceId: source.shapeId,
    targetId: target.shapeId,
    sourceHandleId: source.handle.id,
    targetHandleId: target.handle.id
  };
}

/**
 * Word-wrap note text to fit a box. Long words are hard-split, and when the text
 * exceeds maxLines the last line is ellipsized so nothing runs out of the note.
 */
export function wrapNoteText(text: string, maxChars: number, maxLines: number): string[] {
  const width = Math.max(4, Math.floor(maxChars));
  const lines: string[] = [];
  for (const paragraph of text.split(/\r?\n/)) {
    let current = "";
    for (const rawWord of paragraph.split(/\s+/).filter(Boolean)) {
      let word = rawWord;
      while (word.length > width) {
        if (current) { lines.push(current); current = ""; }
        lines.push(word.slice(0, width));
        word = word.slice(width);
      }
      if (!current) current = word;
      else if (current.length + 1 + word.length <= width) current += ` ${word}`;
      else { lines.push(current); current = word; }
    }
    lines.push(current);
  }
  while (lines.length > 1 && lines[lines.length - 1] === "") lines.pop();
  const limit = Math.max(1, maxLines);
  if (lines.length <= limit) return lines;
  const kept = lines.slice(0, limit);
  const last = kept[limit - 1];
  kept[limit - 1] = `${last.length > width - 3 ? last.slice(0, width - 3) : last}...`;
  return kept;
}
