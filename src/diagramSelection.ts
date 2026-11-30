import type { DiagramShape, Point } from "./types";

export interface RectBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export function normalizeMarqueeRect(start: Point, current: Point): RectBounds {
  const x = Math.min(start.x, current.x);
  const y = Math.min(start.y, current.y);
  return {
    x,
    y,
    width: Math.abs(current.x - start.x),
    height: Math.abs(current.y - start.y)
  };
}

export function isMultiSelectEvent(event: { shiftKey?: boolean; ctrlKey?: boolean; metaKey?: boolean }): boolean {
  return Boolean(event.shiftKey || event.ctrlKey || event.metaKey);
}

export function toggleSelection(currentIds: string[], id: string, additive: boolean): string[] {
  if (!additive) return [id];
  return currentIds.includes(id)
    ? currentIds.filter((existing) => existing !== id)
    : [...currentIds, id];
}

export function rectsIntersect(a: RectBounds, b: RectBounds): boolean {
  return (
    a.x <= b.x + b.width
    && a.x + a.width >= b.x
    && a.y <= b.y + b.height
    && a.y + a.height >= b.y
  );
}

function pointInRect(point: Point, rect: RectBounds): boolean {
  return (
    point.x >= rect.x
    && point.x <= rect.x + rect.width
    && point.y >= rect.y
    && point.y <= rect.y + rect.height
  );
}

function segmentsIntersect(a1: Point, a2: Point, b1: Point, b2: Point): boolean {
  const ccw = (p1: Point, p2: Point, p3: Point) =>
    (p3.y - p1.y) * (p2.x - p1.x) > (p2.y - p1.y) * (p3.x - p1.x);
  const collinear = (p1: Point, p2: Point, p3: Point) =>
    Math.abs((p3.y - p1.y) * (p2.x - p1.x) - (p2.y - p1.y) * (p3.x - p1.x)) < 1e-6
    && Math.min(p1.x, p2.x) <= p3.x + 1e-6
    && p3.x <= Math.max(p1.x, p2.x) + 1e-6
    && Math.min(p1.y, p2.y) <= p3.y + 1e-6
    && p3.y <= Math.max(p1.y, p2.y) + 1e-6;

  if (collinear(a1, a2, b1) || collinear(a1, a2, b2) || collinear(b1, b2, a1) || collinear(b1, b2, a2)) {
    return true;
  }
  return ccw(a1, b1, b2) !== ccw(a2, b1, b2) && ccw(a1, a2, b1) !== ccw(a1, a2, b2);
}

export function segmentIntersectsRect(start: Point, end: Point, rect: RectBounds): boolean {
  if (pointInRect(start, rect) || pointInRect(end, rect)) return true;
  const topLeft = { x: rect.x, y: rect.y };
  const topRight = { x: rect.x + rect.width, y: rect.y };
  const bottomRight = { x: rect.x + rect.width, y: rect.y + rect.height };
  const bottomLeft = { x: rect.x, y: rect.y + rect.height };
  return (
    segmentsIntersect(start, end, topLeft, topRight)
    || segmentsIntersect(start, end, topRight, bottomRight)
    || segmentsIntersect(start, end, bottomRight, bottomLeft)
    || segmentsIntersect(start, end, bottomLeft, topLeft)
  );
}

export function selectShapesInMarquee(
  shapes: DiagramShape[],
  marquee: RectBounds,
  getNodeBounds: (shape: DiagramShape) => RectBounds,
  getConnectorEndpoints: (shape: DiagramShape, allShapes: DiagramShape[]) => { start: Point; end: Point }
): string[] {
  const selected: string[] = [];
  for (const shape of shapes) {
    if (shape.connectorKind === "note-link") continue;
    if (shape.type === "arrow") {
      const endpoints = getConnectorEndpoints(shape, shapes);
      if (pointInRect(endpoints.start, marquee) && pointInRect(endpoints.end, marquee)) {
        selected.push(shape.id);
      }
      continue;
    }
    if (rectsIntersect(getNodeBounds(shape), marquee)) {
      selected.push(shape.id);
    }
  }
  return selected;
}

export function mergeMarqueeSelection(currentIds: string[], marqueeIds: string[], additive: boolean): string[] {
  if (!additive) return marqueeIds;
  const merged = new Set(currentIds);
  for (const id of marqueeIds) merged.add(id);
  return [...merged];
}

export function deleteSelectedShapes(shapes: DiagramShape[], selectedIds: string[]): DiagramShape[] {
  if (selectedIds.length === 0) return shapes;
  const idsToDelete = new Set(
    selectedIds.filter((id) => shapes.find((shape) => shape.id === id)?.connectorKind !== "note-link")
  );
  if (idsToDelete.size === 0) return shapes;
  return shapes.filter((shape) => (
    !idsToDelete.has(shape.id)
    && (!shape.sourceId || !idsToDelete.has(shape.sourceId))
    && (!shape.targetId || !idsToDelete.has(shape.targetId))
  ));
}

export function isTextInputTarget(target: EventTarget | null): boolean {
  if (!target || typeof target !== "object") return false;
  const el = target as { tagName?: string; isContentEditable?: boolean };
  const tagName = el.tagName?.toUpperCase();
  return tagName === "INPUT" || tagName === "TEXTAREA" || tagName === "SELECT" || Boolean(el.isContentEditable);
}
