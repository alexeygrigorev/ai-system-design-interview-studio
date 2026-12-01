import {
  Copy,
  Cpu,
  Database,
  Hand,
  ListRestart,
  Minus,
  MousePointer2,
  Plus,
  RectangleHorizontal,
  Server,
  StickyNote,
  Trash2,
  UserCheck,
  UserRound,
  Wrench
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { ComponentType, Dispatch, ReactNode, SetStateAction } from "react";
import { IndexIcon, QueueIcon } from "./diagramIcons";
import { applyLabelEdit, CONNECTOR_LABEL_PLACEHOLDER, connectorLabelText, newConnectorShape, wrapNoteText } from "./diagramLabels";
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
import type { DiagramShape, Point, PrimitiveKind, Tool } from "./types";

interface DiagramBoardProps {
  shapes: DiagramShape[];
  setShapes: Dispatch<SetStateAction<DiagramShape[]>>;
  sessionControls?: (actions: {
    canRedo: boolean;
    canUndo: boolean;
    clearCanvas: () => void;
    redo: () => void;
    undo: () => void;
  }) => ReactNode;
}

type ConnectionHandle = { id: string; x: number; y: number };
type HandleSide = "top" | "right" | "bottom" | "left";
type LabelPlacement = Point & { anchor: "middle" | "start" | "end" };

const componentColor = "var(--diagram-component)";
const noteColor = "var(--diagram-note)";
const connectorColor = componentColor;
const handleColor = "var(--diagram-handle)";
const shapeLabelSize = 16;
const shapeLabelWeight = 500;
const minZoom = 0.5;
const maxZoom = 2;

type PrimitiveIcon = ComponentType<{ size?: number | string }>;

// Every toolbar icon mirrors the node it creates on the canvas.
const componentKinds: Array<{ kind: PrimitiveKind; label: string; icon: PrimitiveIcon }> = [
  { kind: "generic", label: "Component", icon: RectangleHorizontal },
  { kind: "user", label: "User", icon: UserRound },
  { kind: "service", label: "Service", icon: Server },
  { kind: "datastore", label: "Datastore", icon: Database },
  { kind: "queue", label: "Queue", icon: QueueIcon },
  { kind: "vector-index", label: "Index", icon: IndexIcon },
  { kind: "model", label: "Model", icon: Cpu },
  { kind: "tool", label: "Tool", icon: Wrench },
  { kind: "human-review", label: "Human review", icon: UserCheck }
];

// Box nodes drawn as "glyph above label"; the glyph is the same lucide icon as the toolbar button.
const boxGlyphs: Partial<Record<PrimitiveKind, typeof Server>> = {
  model: Cpu,
  service: Server,
  tool: Wrench
};
const boxGlyphSize = 24;

// Shapes whose label sits outside the drawn shape, where a connector attached on
// the label's side would run through it. Their label moves to a free side.
const outsideLabelPrimitives = new Set<PrimitiveKind>(["datastore", "vector-index", "queue", "user"]);
const labelSidePreference: HandleSide[] = ["bottom", "top", "right", "left"];

function shapeBounds(shape: DiagramShape) {
  if (shape.type === "arrow") {
    const x2 = shape.x + shape.width;
    const y2 = shape.y + shape.height;
    return {
      x: Math.min(shape.x, x2),
      y: Math.min(shape.y, y2),
      width: Math.abs(shape.width),
      height: Math.abs(shape.height)
    };
  }

  return {
    x: shape.x,
    y: shape.y,
    width: shape.width,
    height: shape.height
  };
}

function centerOf(shape: DiagramShape): Point {
  const bounds = shapeBounds(shape);
  return {
    x: bounds.x + bounds.width / 2,
    y: bounds.y + bounds.height / 2
  };
}

function shapeContains(shape: DiagramShape, point: Point) {
  const bounds = shapeBounds(shape);
  return point.x >= bounds.x - 10
    && point.x <= bounds.x + bounds.width + 10
    && point.y >= bounds.y - 10
    && point.y <= bounds.y + bounds.height + 10;
}

function findShapeAt(shapes: DiagramShape[], point: Point) {
  return [...shapes]
    .reverse()
    .find((shape) => shape.type !== "arrow" && shapeContains(shape, point));
}

function isConnectableShape(shape: DiagramShape | null | undefined): shape is DiagramShape {
  return Boolean(shape && shape.type !== "arrow" && shape.type !== "note");
}

function primitiveKindFromDragData(value: string) {
  return componentKinds.find((component) => component.kind === value)?.kind;
}

function distanceToSegment(point: Point, start: Point, end: Point) {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const lengthSquared = dx * dx + dy * dy;
  if (lengthSquared === 0) return Math.hypot(point.x - start.x, point.y - start.y);
  const t = Math.max(0, Math.min(1, ((point.x - start.x) * dx + (point.y - start.y) * dy) / lengthSquared));
  const projection = {
    x: start.x + t * dx,
    y: start.y + t * dy
  };
  return Math.hypot(point.x - projection.x, point.y - projection.y);
}

function displayLabel(label: string) {
  return label.length > 24 ? `${label.slice(0, 21)}...` : label;
}

function labelTextWidth(label: string) {
  return Math.max(36, displayLabel(label).length * shapeLabelSize * 0.58);
}

function labelBounds(shape: DiagramShape, shapes: DiagramShape[]) {
  if (!shape.label) return null;
  const position = labelPosition(shape, shapes);
  return labelBoundsAt(shape, position);
}

function labelBoundsAt(shape: DiagramShape, position: LabelPlacement) {
  const textWidth = labelTextWidth(shape.label ?? "");
  const height = shapeLabelSize + 10;

  if (position.anchor === "start") {
    return {
      x: position.x - 6,
      y: position.y - shapeLabelSize - 4,
      width: textWidth + 12,
      height
    };
  }

  if (position.anchor === "end") {
    return {
      x: position.x - textWidth - 6,
      y: position.y - shapeLabelSize - 4,
      width: textWidth + 12,
      height
    };
  }

  if (shape.type === "arrow") {
    return {
      x: position.x - textWidth / 2 - 8,
      y: position.y - height / 2,
      width: textWidth + 16,
      height
    };
  }

  return {
    x: position.x - textWidth / 2 - 8,
    y: position.y - shapeLabelSize - 4,
    width: textWidth + 16,
    height
  };
}

function labelContains(shape: DiagramShape, shapes: DiagramShape[], point: Point) {
  const bounds = labelBounds(shape, shapes);
  if (!bounds) return false;
  return point.x >= bounds.x
    && point.x <= bounds.x + bounds.width
    && point.y >= bounds.y
    && point.y <= bounds.y + bounds.height;
}

function findLabelAt(shapes: DiagramShape[], point: Point) {
  return [...shapes]
    .reverse()
    .find((shape) => labelContains(shape, shapes, point));
}

function defaultSize(kind: PrimitiveKind) {
  if (kind === "user") return { width: 124, height: 90, type: "ellipse" as const };
  if (kind === "human-review") return { width: 150, height: 90, type: "ellipse" as const };
  if (kind === "datastore" || kind === "vector-index") return { width: 106, height: 122, type: "rect" as const };
  if (kind === "queue") return { width: 184, height: 64, type: "rect" as const };
  if (kind === "model" || kind === "service" || kind === "tool") return { width: 176, height: 72, type: "rect" as const };
  return { width: 176, height: 64, type: "rect" as const };
}

export function visualShapeBounds(shape: DiagramShape) {
  const bounds = shapeBounds(shape);
  const label = centerOf(shape);

  if (shape.primitive === "datastore" || shape.primitive === "vector-index") {
    const visualWidth = 67;
    const visualHeight = 101;
    const visualX = label.x - visualWidth / 2;
    const visualY = label.y - 56.5;
    return {
      x: visualX,
      y: visualY,
      width: visualWidth,
      height: visualHeight
    };
  }

  if (shape.primitive === "queue") {
    const tubeHeight = Math.max(18, Math.min(34, shape.height - 22));
    const tubeWidth = Math.min(shape.width - 16, 150);
    return {
      x: label.x - tubeWidth / 2,
      y: shape.y + 10,
      width: tubeWidth,
      height: tubeHeight
    };
  }

  if (shape.primitive === "user") {
    return {
      x: label.x - 28,
      y: shape.y + 10,
      width: 56,
      height: 58
    };
  }

  return bounds;
}

function connectionHandles(shape: DiagramShape): ConnectionHandle[] {
  const bounds = visualShapeBounds(shape);
  return [
    { id: "top", x: bounds.x + bounds.width / 2, y: bounds.y },
    { id: "right", x: bounds.x + bounds.width, y: bounds.y + bounds.height / 2 },
    { id: "bottom", x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height },
    { id: "left", x: bounds.x, y: bounds.y + bounds.height / 2 }
  ];
}

function nearestConnectionHandle(shape: DiagramShape, point: Point) {
  return connectionHandles(shape).reduce((nearest, handle) => (
    Math.hypot(point.x - handle.x, point.y - handle.y) < Math.hypot(point.x - nearest.x, point.y - nearest.y)
      ? handle
      : nearest
  ));
}

function connectionHandleById(shape: DiagramShape, handleId: string | undefined) {
  return connectionHandles(shape).find((handle) => handle.id === handleId);
}

function inferConnectionHandles(source: DiagramShape, target: DiagramShape) {
  const sourceHandles = connectionHandles(source);
  const targetHandles = connectionHandles(target);
  let best = { source: sourceHandles[0], target: targetHandles[0], distance: Number.POSITIVE_INFINITY };

  for (const sourceHandle of sourceHandles) {
    for (const targetHandle of targetHandles) {
      const distance = Math.hypot(sourceHandle.x - targetHandle.x, sourceHandle.y - targetHandle.y);
      if (distance < best.distance) best = { source: sourceHandle, target: targetHandle, distance };
    }
  }

  return best;
}

export function connectorEndpoints(shape: DiagramShape, shapes: DiagramShape[]) {
  const source = shapes.find((candidate) => candidate.id === shape.sourceId);
  const target = shapes.find((candidate) => candidate.id === shape.targetId);

  if (source && target) {
    const inferred = inferConnectionHandles(source, target);
    const sourceHandle = connectionHandleById(source, shape.sourceHandleId) ?? inferred.source;
    const targetHandle = connectionHandleById(target, shape.targetHandleId) ?? inferred.target;
    return { start: sourceHandle, end: targetHandle };
  }

  return {
    start: { x: shape.x, y: shape.y },
    end: { x: shape.x + shape.width, y: shape.y + shape.height }
  };
}

function refreshConnectedArrow(shape: DiagramShape, shapes: DiagramShape[]) {
  if (shape.type !== "arrow") return shape;
  const source = shapes.find((candidate) => candidate.id === shape.sourceId);
  const target = shapes.find((candidate) => candidate.id === shape.targetId);
  if (!source || !target) return shape;

  const handles = inferConnectionHandles(source, target);
  return {
    ...shape,
    sourceHandleId: handles.source.id,
    targetHandleId: handles.target.id,
    x: handles.source.x,
    y: handles.source.y,
    width: handles.target.x - handles.source.x,
    height: handles.target.y - handles.source.y
  };
}

function refreshArrowsForMovedShapes(shapes: DiagramShape[], movedShapeIds: Set<string>) {
  return shapes.map((shape) => (
    (shape.sourceId && movedShapeIds.has(shape.sourceId)) || (shape.targetId && movedShapeIds.has(shape.targetId))
      ? refreshConnectedArrow(shape, shapes)
      : shape
  ));
}

function attachedHandleSides(shape: DiagramShape, shapes: DiagramShape[]) {
  const sides = new Set<string>();
  for (const connector of shapes) {
    if (connector.type !== "arrow") continue;
    if (connector.sourceId !== shape.id && connector.targetId !== shape.id) continue;
    const source = shapes.find((candidate) => candidate.id === connector.sourceId);
    const target = shapes.find((candidate) => candidate.id === connector.targetId);
    if (!source || !target) continue;
    const inferred = inferConnectionHandles(source, target);
    if (connector.sourceId === shape.id) {
      sides.add(connectionHandleById(source, connector.sourceHandleId)?.id ?? inferred.source.id);
    }
    if (connector.targetId === shape.id) {
      sides.add(connectionHandleById(target, connector.targetHandleId)?.id ?? inferred.target.id);
    }
  }
  return sides;
}

/** Side of an outside-labelled shape where its label goes: the first side with no connector attached. */
export function nodeLabelSide(shape: DiagramShape, shapes: DiagramShape[]): HandleSide {
  const used = attachedHandleSides(shape, shapes);
  return labelSidePreference.find((side) => !used.has(side)) ?? "bottom";
}

export function labelPosition(shape: DiagramShape, shapes: DiagramShape[]): LabelPlacement {
  const label = centerOf(shape);

  if (shape.type === "arrow") {
    const endpoints = connectorEndpoints(shape, shapes);
    return {
      x: (endpoints.start.x + endpoints.end.x) / 2,
      y: (endpoints.start.y + endpoints.end.y) / 2 + 4,
      anchor: "middle"
    };
  }

  // Keep inside labels in place until a bottom attachment would cross them.
  // All components then share the same collision-aware outside placement.
  const attached = attachedHandleSides(shape, shapes);
  if (shape.primitive && (outsideLabelPrimitives.has(shape.primitive) || attached.has("bottom"))) {
    return outsideLabelPosition(shape, shapes, attached);
  }

  if (shape.type === "note") {
    return { x: shape.x + 14, y: shape.y + 30, anchor: "start" };
  }

  const position: LabelPlacement = {
    x: label.x,
    y: shape.primitive && boxGlyphs[shape.primitive]
      ? shape.y + shape.height - 14
      : shape.type === "ellipse" ? shape.y + shape.height - 15 : label.y + 6,
    anchor: "middle"
  };
  const bounds = labelBoundsAt(shape, position);
  const crossesLabel = shapes.some((edge) => {
    if (edge.type !== "arrow" || (edge.sourceId !== shape.id && edge.targetId !== shape.id)) return false;
    const { start, end } = connectorEndpoints(edge, shapes);
    return segmentCrossesLabel(start, end, bounds);
  });
  return crossesLabel ? outsideLabelPosition(shape, shapes, attached) : position;
}

/** Diagonal connectors can cross a label even on a side with no attachment. */
function segmentCrossesLabel(start: Point, end: Point, bounds: ReturnType<typeof labelBoundsAt>) {
  let low = 0;
  let high = 1;
  for (const axis of ["x", "y"] as const) {
    const min = bounds[axis] - 3;
    const max = bounds[axis] + (axis === "x" ? bounds.width : bounds.height) + 3;
    const delta = end[axis] - start[axis];
    if (delta === 0) {
      if (start[axis] < min || start[axis] > max) return false;
    } else {
      const a = (min - start[axis]) / delta;
      const b = (max - start[axis]) / delta;
      low = Math.max(low, Math.min(a, b));
      high = Math.min(high, Math.max(a, b));
      if (low > high) return false;
    }
  }
  return true;
}

function outsideLabelPosition(shape: DiagramShape, shapes: DiagramShape[], attached: Set<string>): LabelPlacement {
  const visual = visualShapeBounds(shape);
  const segments = shapes
    .filter((edge) => edge.type === "arrow" && (edge.sourceId === shape.id || edge.targetId === shape.id))
    .map((edge) => connectorEndpoints(edge, shapes));
  function candidate(side: HandleSide): LabelPlacement {
    if (side === "top") {
      const gap = shape.primitive === "vector-index" ? 26 : 10;
      return { x: visual.x + visual.width / 2, y: visual.y - gap, anchor: "middle" };
    }
    if (side === "right") {
      return { x: visual.x + visual.width + 10, y: visual.y + visual.height / 2 + 5, anchor: "start" };
    }
    if (side === "left") {
      return { x: visual.x - 10, y: visual.y + visual.height / 2 + 5, anchor: "end" };
    }
    return { x: visual.x + visual.width / 2, y: visual.y + visual.height + (shape.primitive === "user" ? 14 : 18), anchor: "middle" };
  }
  function clear(position: LabelPlacement) {
    const bounds = labelBoundsAt(shape, position);
    return !segments.some(({ start, end }) => segmentCrossesLabel(start, end, bounds));
  }
  for (const side of labelSidePreference) {
    if (attached.has(side)) continue;
    const position = candidate(side);
    if (clear(position)) return position;
  }
  // If all handles are occupied, try corners rather than falling back onto an
  // attached handle. Finite segments guarantee an expanding search terminates.
  for (let ring = 1; ; ring++) {
    for (const side of labelSidePreference) {
      for (const direction of [-1, 1]) {
        const position = candidate(side);
        if (side === "top" || side === "bottom") {
          position.x += direction * ring * (visual.width / 2 + labelTextWidth(shape.label ?? "") / 2 + 24);
        } else {
          position.y += direction * ring * (visual.height / 2 + shapeLabelSize + 24);
        }
        if (clear(position)) return position;
      }
    }
  }
}

function editorAnchorPosition(shape: DiagramShape, shapes: DiagramShape[]): Point {
  const position = labelPosition(shape, shapes);
  if (shape.type === "arrow") return position;
  const y = position.y - shapeLabelSize * 0.35;
  if (shape.type === "note" || position.anchor === "middle") return { x: position.x, y };
  const halfWidth = labelTextWidth(shape.label ?? "") / 2;
  return { x: position.anchor === "start" ? position.x + halfWidth : position.x - halfWidth, y };
}

function findConnectorAt(shapes: DiagramShape[], point: Point) {
  return [...shapes]
    .reverse()
    .find((shape) => {
      if (shape.type !== "arrow") return false;
      if (shape.connectorKind === "note-link") return false;
      const endpoints = connectorEndpoints(shape, shapes);
      return distanceToSegment(point, endpoints.start, endpoints.end) <= 12;
    });
}

export function DiagramBoard({ shapes, setShapes, sessionControls }: DiagramBoardProps) {
  const [tool, setTool] = useState<Tool>("hand");
  const [componentKind, setComponentKind] = useState<PrimitiveKind>("service");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [dragStart, setDragStart] = useState<Point | null>(null);
  const [panStart, setPanStart] = useState<{ clientX: number; clientY: number; origin: Point } | null>(null);
  const [isSpacePressed, setIsSpacePressed] = useState(false);
  const [marquee, setMarquee] = useState<{ start: Point; current: Point; additive: boolean; baseSelection: string[] } | null>(null);
  const [connectorDrag, setConnectorDrag] = useState<{ sourceId: string; sourceHandleId: string; start: Point; current: Point } | null>(null);
  const [reattachDrag, setReattachDrag] = useState<{ arrowId: string; endpoint: "source" | "target"; fixed: Point; current: Point } | null>(null);
  const [draggingComponentKind, setDraggingComponentKind] = useState<PrimitiveKind | null>(null);
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; point: Point; shapeId?: string } | null>(null);
  const [indexChooser, setIndexChooser] = useState<{ x: number; y: number; shapeId: string } | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingLabel, setEditingLabel] = useState("");
  const [canvasViewBox, setCanvasViewBox] = useState({ width: 1200, height: 760 });
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState<Point>({ x: 0, y: 0 });
  const [undoStack, setUndoStack] = useState<DiagramShape[][]>([]);
  const [redoStack, setRedoStack] = useState<DiagramShape[][]>([]);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const editorRef = useRef<HTMLInputElement | null>(null);
  const dragSnapshotRef = useRef<DiagramShape[] | null>(null);
  const didDragRef = useRef(false);
  const pendingClickCollapseRef = useRef<string | null>(null);
  const panClearSelectionOnClickRef = useRef(false);
  const isSpacePressedRef = useRef(false);
  const nonComponentToolRef = useRef<"hand" | "select">("hand");
  const clipboardRef = useRef<DiagramShape[]>([]);
  const pasteCountRef = useRef(0);
  const zoomedViewBoxRef = useRef({ x: 0, y: 0, width: 1200, height: 760 });
  const skipNextEditCommitRef = useRef(false);
  const lastClickRef = useRef<{ shapeId: string; point: Point; time: number } | null>(null);

  const selectedIdSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const selectedNodeCount = useMemo(
    () => shapes.filter((shape) => shape.type !== "arrow" && selectedIdSet.has(shape.id)).length,
    [selectedIdSet, shapes]
  );
  const selectedShape = selectedIds.length === 1 ? (shapes.find((shape) => shape.id === selectedIds[0]) ?? null) : null;
  const editingShape = shapes.find((shape) => shape.id === editingId) ?? null;
  const canvasClass = useMemo(() => (
    [
      "drawing-surface",
      tool === "hand" ? "hand-mode" : "",
      tool === "select" ? "selecting" : "",
      isSpacePressed ? "space-panning" : "",
      panStart ? "panning" : "",
      draggingComponentKind ? "component-dropping" : ""
    ].filter(Boolean).join(" ")
  ), [draggingComponentKind, isSpacePressed, panStart, tool]);
  const zoomedViewBox = useMemo(() => {
    const width = canvasViewBox.width / zoom;
    const height = canvasViewBox.height / zoom;
    return {
      x: (canvasViewBox.width - width) / 2 + pan.x,
      y: (canvasViewBox.height - height) / 2 + pan.y,
      width,
      height
    };
  }, [canvasViewBox, pan, zoom]);
  zoomedViewBoxRef.current = zoomedViewBox;

  function toCanvasPoint(event: { clientX: number; clientY: number }) {
    const svg = svgRef.current;
    if (!svg) return { x: 0, y: 0 };
    const point = svg.createSVGPoint();
    point.x = event.clientX;
    point.y = event.clientY;
    const transformed = point.matrixTransform(svg.getScreenCTM()?.inverse());
    return { x: transformed.x, y: transformed.y };
  }

  function toViewportPoint(point: Point) {
    const svg = svgRef.current;
    const matrix = svg?.getScreenCTM();
    if (!svg || !matrix) return null;
    const svgPoint = svg.createSVGPoint();
    svgPoint.x = point.x;
    svgPoint.y = point.y;
    const transformed = svgPoint.matrixTransform(matrix);
    return { x: transformed.x, y: transformed.y };
  }

  function toViewportFontSize() {
    const matrix = svgRef.current?.getScreenCTM();
    if (!matrix) return shapeLabelSize;
    return Math.max(11, Math.round(shapeLabelSize * Math.abs(matrix.d) * 10) / 10);
  }

  function rememberHistory(previousShapes: DiagramShape[]) {
    setUndoStack((currentStack) => [...currentStack.slice(-49), previousShapes]);
    setRedoStack([]);
  }

  function commitShapes(updater: (currentShapes: DiagramShape[]) => DiagramShape[]) {
    const nextShapes = updater(shapes);
    if (nextShapes === shapes) return;
    rememberHistory(shapes);
    setShapes(nextShapes);
  }

  function applyHistoricalShapes(nextShapes: DiagramShape[]) {
    setShapes(nextShapes);
    setSelectedIds((current) => current.filter((id) => nextShapes.some((shape) => shape.id === id)));
    if (connectorDrag && !nextShapes.some((shape) => shape.id === connectorDrag.sourceId)) setConnectorDrag(null);
    if (reattachDrag && !nextShapes.some((shape) => shape.id === reattachDrag.arrowId)) setReattachDrag(null);
    setContextMenu(null);
  }

  function addComponent(point: Point, screenPoint?: Point, kind: PrimitiveKind = componentKind) {
    const size = defaultSize(kind);
    const activeKind = componentKinds.find((component) => component.kind === kind) ?? componentKinds[0];
    const next: DiagramShape = {
      id: crypto.randomUUID(),
      type: size.type,
      primitive: kind,
      x: point.x - size.width / 2,
      y: point.y - size.height / 2,
      width: size.width,
      height: size.height,
      color: componentColor,
      label: activeKind.label,
      indexKind: kind === "vector-index" ? "vector" : undefined
    };
    commitShapes((currentShapes) => [...currentShapes, next]);
    setSelectedIds([next.id]);
    setTool(nonComponentToolRef.current);
    if (kind === "vector-index" && screenPoint) {
      setIndexChooser({ x: screenPoint.x, y: screenPoint.y, shapeId: next.id });
    } else {
      setIndexChooser(null);
    }
  }

  function addNote(point: Point, sourceId?: string) {
    const source = sourceId ? shapes.find((shape) => shape.id === sourceId) : undefined;
    const linkSource = isConnectableShape(source) ? source : undefined;
    const notePoint = linkSource
      ? { x: shapeBounds(linkSource).x + shapeBounds(linkSource).width + 138, y: centerOf(linkSource).y }
      : point;
    const next: DiagramShape = {
      id: crypto.randomUUID(),
      type: "note",
      x: notePoint.x - 100,
      y: notePoint.y - 44,
      width: 200,
      height: 88,
      color: noteColor,
      label: "Note"
    };
    const nextShapes = linkSource
      ? (() => {
        const sourceHandle = nearestConnectionHandle(linkSource, centerOf(next));
        const targetHandle = nearestConnectionHandle(next, sourceHandle);
        const connector: DiagramShape = {
          id: crypto.randomUUID(),
          type: "arrow",
          x: sourceHandle.x,
          y: sourceHandle.y,
          width: targetHandle.x - sourceHandle.x,
          height: targetHandle.y - sourceHandle.y,
          color: connectorColor,
          connectorKind: "note-link",
          sourceId: linkSource.id,
          targetId: next.id,
          sourceHandleId: sourceHandle.id,
          targetHandleId: targetHandle.id
        };
        return [next, connector];
      })()
      : [next];
    commitShapes((currentShapes) => [...currentShapes, ...nextShapes]);
    setSelectedIds([next.id]);
    setTool(nonComponentToolRef.current);
  }

  function addConnector(sourceId: string, sourceHandleId: string, target: DiagramShape, targetPoint: Point) {
    if (sourceId === target.id) return;
    const source = shapes.find((shape) => shape.id === sourceId);
    if (!isConnectableShape(source) || !isConnectableShape(target)) return;
    const sourceHandle = connectionHandleById(source, sourceHandleId) ?? nearestConnectionHandle(source, centerOf(target));
    const targetHandle = nearestConnectionHandle(target, targetPoint);
    const next = newConnectorShape(
      crypto.randomUUID(),
      { shapeId: source.id, handle: sourceHandle },
      { shapeId: target.id, handle: targetHandle },
      connectorColor
    );
    commitShapes((currentShapes) => [...currentShapes, next]);
    setSelectedIds([next.id]);
    skipNextEditCommitRef.current = false;
    // The label box opens empty; typing labels the edge, leaving it empty keeps it unlabeled.
    setEditingId(next.id);
    setEditingLabel("");
    setConnectorDrag(null);
    setTool(nonComponentToolRef.current);
  }

  function openEditor(shape: DiagramShape) {
    setSelectedIds([shape.id]);
    setContextMenu(null);
    skipNextEditCommitRef.current = false;
    setEditingId(shape.id);
    setEditingLabel(shape.label ?? "");
  }

  function isDoubleClick(hit: DiagramShape | undefined, point: Point) {
    if (!hit) {
      lastClickRef.current = null;
      return false;
    }

    const now = window.performance.now();
    const previous = lastClickRef.current;
    lastClickRef.current = { shapeId: hit.id, point, time: now };
    if (!previous || previous.shapeId !== hit.id || now - previous.time > 450) return false;

    const dx = point.x - previous.point.x;
    const dy = point.y - previous.point.y;
    return Math.hypot(dx, dy) <= 12;
  }

  function onPointerDown(event: React.PointerEvent<SVGSVGElement>) {
    const point = toCanvasPoint(event);
    const hit = findShapeAt(shapes, point) ?? findLabelAt(shapes, point);
    const connectorHit = hit ? undefined : findConnectorAt(shapes, point);

    if (tool === "component" && event.button === 0 && !isSpacePressedRef.current) {
      event.stopPropagation();
      addComponent(point, { x: event.clientX, y: event.clientY });
      return;
    }

    if (event.button === 1 || isSpacePressedRef.current || (tool === "select" && event.altKey && !hit && !connectorHit)) {
      if (event.button === 1) event.preventDefault();
      panClearSelectionOnClickRef.current = false;
      setPanStart({ clientX: event.clientX, clientY: event.clientY, origin: pan });
      didDragRef.current = false;
      event.currentTarget.setPointerCapture(event.pointerId);
      return;
    }

    if (isDoubleClick(hit, point) && hit) {
      event.preventDefault();
      openEditor(hit);
      setDragStart(null);
      return;
    }

    const targetHit = hit ?? connectorHit;
    const additive = isMultiSelectEvent(event);

    if (targetHit) {
      let nextSelectedIds: string[];
      if (additive) {
        nextSelectedIds = toggleSelection(selectedIds, targetHit.id, true);
        setSelectedIds(nextSelectedIds);
        pendingClickCollapseRef.current = null;
      } else if (selectedIds.includes(targetHit.id)) {
        nextSelectedIds = selectedIds;
        pendingClickCollapseRef.current = selectedIds.length > 1 ? targetHit.id : null;
      } else {
        nextSelectedIds = [targetHit.id];
        setSelectedIds(nextSelectedIds);
        pendingClickCollapseRef.current = null;
      }

      const draggableHit = nextSelectedIds.includes(targetHit.id) && canDragSelectedShape(tool);
      setDragStart(draggableHit ? point : null);
      if (draggableHit) {
        dragSnapshotRef.current = shapes;
        didDragRef.current = false;
        event.currentTarget.setPointerCapture(event.pointerId);
      }
      return;
    }

    if (shouldPanOnEmptyCanvas(tool)) {
      pendingClickCollapseRef.current = null;
      panClearSelectionOnClickRef.current = !additive;
      setPanStart({ clientX: event.clientX, clientY: event.clientY, origin: pan });
      didDragRef.current = false;
      event.currentTarget.setPointerCapture(event.pointerId);
      return;
    }

    if (shouldStartMarqueeOnEmptyCanvas(tool)) {
      pendingClickCollapseRef.current = null;
      if (!additive) setSelectedIds([]);
      setDragStart(null);
      setMarquee({
        start: point,
        current: point,
        additive,
        baseSelection: additive ? selectedIds : []
      });
      event.currentTarget.setPointerCapture(event.pointerId);
    }
  }

  function onPointerMove(event: React.PointerEvent<SVGSVGElement>) {
    if (panStart) {
      const svg = svgRef.current;
      if (!svg) return;
      const rect = svg.getBoundingClientRect();
      const dx = ((event.clientX - panStart.clientX) * zoomedViewBox.width) / rect.width;
      const dy = ((event.clientY - panStart.clientY) * zoomedViewBox.height) / rect.height;
      if (dx !== 0 || dy !== 0) didDragRef.current = true;
      setPan({ x: panStart.origin.x - dx, y: panStart.origin.y - dy });
      return;
    }
    if (reattachDrag) {
      setReattachDrag({ ...reattachDrag, current: toCanvasPoint(event) });
      return;
    }
    if (connectorDrag) {
      setConnectorDrag({ ...connectorDrag, current: toCanvasPoint(event) });
      return;
    }
    if (marquee) {
      const point = toCanvasPoint(event);
      setMarquee((current) => (current ? { ...current, current: point } : null));
      const rect = normalizeMarqueeRect(marquee.start, point);
      if (rect.width >= 4 || rect.height >= 4) {
        const hits = selectShapesInMarquee(shapes, rect, visualShapeBounds, connectorEndpoints);
        setSelectedIds(mergeMarqueeSelection(marquee.baseSelection, hits, marquee.additive));
      }
      return;
    }
    if (!canDragSelectedShape(tool) || selectedIds.length === 0 || !dragStart) return;
    const point = toCanvasPoint(event);
    const dx = point.x - dragStart.x;
    const dy = point.y - dragStart.y;
    if (dx !== 0 || dy !== 0) didDragRef.current = true;
    setShapes((currentShapes) => {
      const movedIds = resolveMovedShapeIds(currentShapes, selectedIds);
      const movedShapes = currentShapes.map((shape) => (
        movedIds.has(shape.id) ? { ...shape, x: shape.x + dx, y: shape.y + dy } : shape
      ));
      return refreshArrowsForMovedShapes(movedShapes, movedIds);
    });
    setDragStart(point);
  }

  function onPointerUp(event: React.PointerEvent<SVGSVGElement>) {
    if (reattachDrag) {
      const point = toCanvasPoint(event);
      const target = findShapeAt(shapes, point);
      if (isConnectableShape(target)) {
        commitShapes((currentShapes) => currentShapes.map((shape) => {
          if (shape.id !== reattachDrag.arrowId || shape.type !== "arrow") return shape;
          if (shape.connectorKind === "note-link") return shape;
          if (reattachDrag.endpoint === "source" && target.id === shape.targetId) return shape;
          if (reattachDrag.endpoint === "target" && target.id === shape.sourceId) return shape;
          const targetHandle = nearestConnectionHandle(target, point);
          const nextShape = reattachDrag.endpoint === "source"
            ? { ...shape, sourceId: target.id, sourceHandleId: targetHandle.id }
            : { ...shape, targetId: target.id, targetHandleId: targetHandle.id };
          const endpoints = connectorEndpoints(nextShape, currentShapes);
          return {
            ...nextShape,
            x: endpoints.start.x,
            y: endpoints.start.y,
            width: endpoints.end.x - endpoints.start.x,
            height: endpoints.end.y - endpoints.start.y
          };
        }));
      }
      setReattachDrag(null);
      return;
    }
    if (connectorDrag) {
      const point = toCanvasPoint(event);
      const target = findShapeAt(shapes, point);
      if (isConnectableShape(target)) addConnector(connectorDrag.sourceId, connectorDrag.sourceHandleId, target, point);
      setConnectorDrag(null);
      return;
    }
    if (marquee) {
      const rect = normalizeMarqueeRect(marquee.start, marquee.current);
      if (rect.width >= 4 || rect.height >= 4) {
        const hits = selectShapesInMarquee(shapes, rect, visualShapeBounds, connectorEndpoints);
        setSelectedIds(mergeMarqueeSelection(marquee.baseSelection, hits, marquee.additive));
      } else if (!marquee.additive) {
        setSelectedIds([]);
      }
      setMarquee(null);
      return;
    }
    if (panStart) {
      if (!didDragRef.current && panClearSelectionOnClickRef.current) {
        setSelectedIds([]);
      }
      panClearSelectionOnClickRef.current = false;
      setPanStart(null);
      didDragRef.current = false;
      return;
    }
    if (!didDragRef.current && pendingClickCollapseRef.current) {
      setSelectedIds([pendingClickCollapseRef.current]);
    }
    pendingClickCollapseRef.current = null;
    if (didDragRef.current && dragSnapshotRef.current) {
      rememberHistory(dragSnapshotRef.current);
    }
    dragSnapshotRef.current = null;
    didDragRef.current = false;
    setDragStart(null);
  }

  function selectTool(nextTool: Tool) {
    if (nextTool === "hand" || nextTool === "select") {
      nonComponentToolRef.current = nextTool;
    }
    setTool(nextTool);
    setConnectorDrag(null);
    setPanStart(null);
    setMarquee(null);
    setContextMenu(null);
  }

  function startComponentToolbarDrag(event: React.DragEvent<HTMLButtonElement>, kind: PrimitiveKind) {
    setComponentKind(kind);
    setDraggingComponentKind(kind);
    event.dataTransfer.effectAllowed = "copy";
    event.dataTransfer.setData("application/x-aisd-component", kind);
    event.dataTransfer.setData("text/plain", kind);
  }

  function finishComponentToolbarDrag() {
    setDraggingComponentKind(null);
  }

  function onCanvasDragOver(event: React.DragEvent<SVGSVGElement>) {
    if (!draggingComponentKind) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
  }

  function onCanvasDrop(event: React.DragEvent<SVGSVGElement>) {
    const droppedKind = primitiveKindFromDragData(event.dataTransfer.getData("application/x-aisd-component")) ?? draggingComponentKind;
    if (!droppedKind) return;
    event.preventDefault();
    addComponent(toCanvasPoint(event), { x: event.clientX, y: event.clientY }, droppedKind);
    setDraggingComponentKind(null);
  }

  function changeZoom(delta: number) {
    setZoom((current) => Math.min(maxZoom, Math.max(minZoom, Math.round((current + delta) * 10) / 10)));
  }

  function deleteSelected() {
    if (selectedIds.length === 0) return;
    commitShapes((currentShapes) => deleteSelectedShapes(currentShapes, selectedIds));
    setSelectedIds([]);
    setContextMenu(null);
  }

  function duplicateSelected() {
    const { clonedShapes, clonedIds } = cloneSelectedShapes(shapes, selectedIds);
    if (clonedShapes.length === 0) return;
    commitShapes((currentShapes) => [...currentShapes, ...clonedShapes]);
    setSelectedIds(clonedIds);
    setContextMenu(null);
    setIndexChooser(null);
  }

  function copySelected() {
    const extracted = extractClipboardShapes(shapes, selectedIds);
    if (extracted.length === 0) return false;
    clipboardRef.current = extracted;
    pasteCountRef.current = 0;
    return true;
  }

  function pasteClipboard() {
    if (clipboardRef.current.length === 0) return false;
    pasteCountRef.current += 1;
    const offset = { x: 28 * pasteCountRef.current, y: 28 * pasteCountRef.current };
    const { clonedShapes, clonedIds } = pasteClipboardShapes(clipboardRef.current, offset);
    if (clonedShapes.length === 0) return false;
    commitShapes((currentShapes) => [...currentShapes, ...clonedShapes]);
    setSelectedIds(clonedIds);
    setContextMenu(null);
    setIndexChooser(null);
    return true;
  }

  function undo() {
    const previousShapes = undoStack.at(-1);
    if (!previousShapes) return;
    setUndoStack((currentStack) => currentStack.slice(0, -1));
    setRedoStack((currentStack) => [...currentStack.slice(-49), shapes]);
    applyHistoricalShapes(previousShapes);
  }

  function redo() {
    const nextShapes = redoStack.at(-1);
    if (!nextShapes) return;
    setRedoStack((currentStack) => currentStack.slice(0, -1));
    setUndoStack((currentStack) => [...currentStack.slice(-49), shapes]);
    applyHistoricalShapes(nextShapes);
  }

  function clearShapes() {
    if (shapes.length && !window.confirm("Clear the canvas? This removes all components, notes, and connectors.")) {
      return;
    }
    commitShapes(() => []);
    setSelectedIds([]);
    setConnectorDrag(null);
    setReattachDrag(null);
    setContextMenu(null);
    setIndexChooser(null);
    nonComponentToolRef.current = "hand";
    setTool("hand");
  }

  function startEditing(event: React.MouseEvent<SVGGElement>, shape: DiagramShape) {
    event.stopPropagation();
    openEditor(shape);
  }

  function commitEditing() {
    if (skipNextEditCommitRef.current) {
      skipNextEditCommitRef.current = false;
      return;
    }
    if (!editingId) return;
    const shapeId = editingId;
    commitShapes((currentShapes) => {
      const current = currentShapes.find((shape) => shape.id === shapeId);
      // Leaving a new edge's empty box untouched is not an edit worth an undo step.
      if (current && (current.label ?? "") === editingLabel.trim()) return currentShapes;
      return applyLabelEdit(currentShapes, shapeId, editingLabel);
    });
    skipNextEditCommitRef.current = true;
    setEditingId(null);
    setEditingLabel("");
  }

  function cancelEditing() {
    skipNextEditCommitRef.current = true;
    setEditingId(null);
    setEditingLabel("");
  }

  function onContextMenu(event: React.MouseEvent<SVGSVGElement>) {
    event.preventDefault();
    const point = toCanvasPoint(event);
    const hit = findShapeAt(shapes, point) ?? findLabelAt(shapes, point);
    const connectorHit = hit ? undefined : findConnectorAt(shapes, point);
    if (!hit) {
      if (connectorHit && !selectedIds.includes(connectorHit.id)) {
        setSelectedIds([connectorHit.id]);
      } else if (!connectorHit) {
        setSelectedIds([]);
      }
      setContextMenu({ x: event.clientX, y: event.clientY, point, shapeId: connectorHit?.id });
      return;
    }
    if (!selectedIds.includes(hit.id)) {
      setSelectedIds([hit.id]);
    }
    setContextMenu({ x: event.clientX, y: event.clientY, point, shapeId: hit.id });
    setIndexChooser(null);
  }

  function onCanvasDoubleClick(event: React.MouseEvent<SVGSVGElement>) {
    const point = toCanvasPoint(event);
    const hit = findShapeAt(shapes, point) ?? findLabelAt(shapes, point);
    const connectorHit = hit ? undefined : findConnectorAt(shapes, point);
    if (hit || connectorHit || tool !== "select") return;
    event.preventDefault();
    addComponent(point, undefined, "generic");
  }

  function startConnectorDrag(event: React.PointerEvent<SVGCircleElement>, sourceId: string, start: ConnectionHandle) {
    event.stopPropagation();
    const source = shapes.find((shape) => shape.id === sourceId);
    if (!isConnectableShape(source)) return;
    setSelectedIds([sourceId]);
    setConnectorDrag({ sourceId, sourceHandleId: start.id, start, current: start });
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function startReattachDrag(event: React.PointerEvent<SVGCircleElement>, arrow: DiagramShape, endpoint: "source" | "target") {
    event.stopPropagation();
    const endpoints = connectorEndpoints(arrow, shapes);
    setSelectedIds([arrow.id]);
    setReattachDrag({
      arrowId: arrow.id,
      endpoint,
      fixed: endpoint === "source" ? endpoints.end : endpoints.start,
      current: endpoint === "source" ? endpoints.start : endpoints.end
    });
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function addContextNote() {
    if (!contextMenu) return;
    addNote(contextMenu.point, contextMenu.shapeId);
    setContextMenu(null);
  }

  function chooseIndexKind(shapeId: string, indexKind: "vector" | "text") {
    commitShapes((currentShapes) => currentShapes.map((shape) => (
      shape.id === shapeId ? { ...shape, indexKind, label: shape.label ?? "Index" } : shape
    )));
    setIndexChooser(null);
  }

  function toggleIndexKind(shapeId: string) {
    commitShapes((currentShapes) => currentShapes.map((shape) => {
      if (shape.id !== shapeId || shape.primitive !== "vector-index") return shape;
      return { ...shape, indexKind: shape.indexKind === "text" ? "vector" : "text" };
    }));
    setContextMenu(null);
  }

  function changeShapePrimitive(shapeId: string, primitive: PrimitiveKind) {
    commitShapes((currentShapes) => {
      const changedShapes = currentShapes.map((shape) => {
        if (shape.id !== shapeId || shape.type === "arrow" || shape.type === "note") return shape;
        const nextSize = defaultSize(primitive);
        const center = centerOf(shape);
        return {
          ...shape,
          type: nextSize.type,
          primitive,
          x: center.x - nextSize.width / 2,
          y: center.y - nextSize.height / 2,
          width: nextSize.width,
          height: nextSize.height,
          indexKind: primitive === "vector-index" ? shape.indexKind ?? "vector" : undefined
        };
      });
      return refreshArrowsForMovedShapes(changedShapes, new Set([shapeId]));
    });
    setSelectedIds([shapeId]);
    setContextMenu(null);
    setIndexChooser(null);
  }

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (editingId !== null || isTextInputTarget(event.target)) {
        return;
      }
      if (event.code === "Space") {
        event.preventDefault();
        if (!isSpacePressedRef.current) {
          isSpacePressedRef.current = true;
          setIsSpacePressed(true);
        }
        return;
      }
      if ((event.key === "Delete" || event.key === "Backspace") && selectedIds.length > 0) {
        event.preventDefault();
        deleteSelected();
      }
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "d") {
        event.preventDefault();
        duplicateSelected();
      }
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "c") {
        const activeTextSelection = window.getSelection()?.toString();
        if (!activeTextSelection && copySelected()) {
          event.preventDefault();
        }
      }
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "v") {
        if (pasteClipboard()) {
          event.preventDefault();
        }
      }
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "z" && !event.shiftKey) {
        event.preventDefault();
        undo();
      }
      if ((event.metaKey || event.ctrlKey) && (event.key.toLowerCase() === "y" || (event.shiftKey && event.key.toLowerCase() === "z"))) {
        event.preventDefault();
        redo();
      }
      if (event.key === "Escape") setContextMenu(null);
      if (event.key === "Escape") setIndexChooser(null);
      if (event.key === "Escape") cancelEditing();
    }

    function onKeyUp(event: KeyboardEvent) {
      if (event.code === "Space" && isSpacePressedRef.current) {
        isSpacePressedRef.current = false;
        setIsSpacePressed(false);
      }
    }

    function onBlur() {
      if (isSpacePressedRef.current) {
        isSpacePressedRef.current = false;
        setIsSpacePressed(false);
      }
    }

    function onPointerDown() {
      setContextMenu(null);
      setIndexChooser(null);
    }

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    window.addEventListener("pointerdown", onPointerDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("pointerdown", onPointerDown);
    };
  }, [editingId, redoStack, selectedIds, shapes, undoStack]);

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;

    function onWheel(event: WheelEvent) {
      const currentSvg = svgRef.current;
      if (!currentSvg) return;
      event.preventDefault();
      if (event.ctrlKey || event.metaKey) {
        const delta = event.deltaY < 0 ? 0.1 : -0.1;
        setZoom((current) => Math.min(maxZoom, Math.max(minZoom, Math.round((current + delta) * 10) / 10)));
        return;
      }
      const rect = currentSvg.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const viewBox = zoomedViewBoxRef.current;
      const dx = (event.deltaX * viewBox.width) / rect.width;
      const dy = (event.deltaY * viewBox.height) / rect.height;
      setPan((current) => ({ x: current.x + dx, y: current.y + dy }));
    }

    svg.addEventListener("wheel", onWheel, { passive: false });
    return () => svg.removeEventListener("wheel", onWheel);
  }, []);

  useEffect(() => {
    if (!editingId) return;
    editorRef.current?.focus();
    editorRef.current?.select();
  }, [editingId]);

  useEffect(() => {
    const currentSvg = svgRef.current;
    if (!currentSvg) return;
    const observedSvg = currentSvg;

    function updateViewBox() {
      const rect = observedSvg.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const nextHeight = Math.round((1200 * rect.height) / rect.width);
      setCanvasViewBox((current) => (
        current.height === nextHeight ? current : { width: 1200, height: nextHeight }
      ));
    }

    updateViewBox();
    const observer = new ResizeObserver(updateViewBox);
    observer.observe(observedSvg);
    window.addEventListener("resize", updateViewBox);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", updateViewBox);
    };
  }, []);

  function renderSelectionOutline(shape: DiagramShape) {
    const bounds = visualShapeBounds(shape);
    const pad = 6;
    return (
      <rect
        className="selection-highlight"
        x={bounds.x - pad}
        y={bounds.y - pad}
        width={bounds.width + pad * 2}
        height={bounds.height + pad * 2}
        rx="8"
        fill="none"
        stroke="var(--active-border)"
        strokeWidth="2"
        strokeDasharray="5 3"
        pointerEvents="none"
      />
    );
  }

  function renderNodeLabel(shape: DiagramShape) {
    if (!shape.label) return null;
    const placement = labelPosition(shape, shapes);
    const outside = Boolean(shape.primitive && (outsideLabelPrimitives.has(shape.primitive) || attachedHandleSides(shape, shapes).has("bottom")));
    return (
      <text
        x={placement.x}
        y={placement.y}
        textAnchor={placement.anchor}
        fill="var(--text-strong)"
        fontSize={shapeLabelSize}
        fontWeight={shapeLabelWeight}
        // Outside labels get a background halo so a crossing connector can never strike through them.
        {...(outside ? { paintOrder: "stroke", stroke: "var(--canvas-bg)", strokeLinejoin: "round" as const, strokeWidth: 6 } : {})}
      >
        <title>{shape.label}</title>
        {displayLabel(shape.label)}
      </text>
    );
  }

  const editorPosition = editingShape ? toViewportPoint(editorAnchorPosition(editingShape, shapes)) : null;
  const editorFontSize = editingShape ? toViewportFontSize() : shapeLabelSize;
  const editorTextLength = editingLabel.length || (editingShape?.type === "arrow" ? CONNECTOR_LABEL_PLACEHOLDER.length : 0);
  const editorWidth = Math.min(280, Math.max(44, editorTextLength * editorFontSize * 0.62 + 18));
  const contextShape = contextMenu?.shapeId ? shapes.find((shape) => shape.id === contextMenu.shapeId) : null;

  return (
    <section className="board-panel simple-board" aria-label="Architecture diagram board">
      <div className="board-toolbar simple-toolbar">
        <div className="tool-strip" aria-label="Diagram actions">
          <button
            aria-label="Hand tool"
            aria-pressed={tool === "hand"}
            className={tool === "hand" ? "icon-button active" : "icon-button"}
            onClick={() => selectTool("hand")}
            title="Hand (pan canvas)"
            type="button"
          >
            <Hand size={18} />
          </button>
          <button
            aria-label="Cursor tool"
            aria-pressed={tool === "select"}
            className={tool === "select" ? "icon-button active" : "icon-button"}
            onClick={() => selectTool("select")}
            title="Cursor (select)"
            type="button"
          >
            <MousePointer2 size={18} />
          </button>
          <button
            aria-label="Duplicate selected"
            className="icon-button"
            disabled={selectedNodeCount === 0}
            onClick={duplicateSelected}
            title="Duplicate selected (Ctrl/Cmd+D)"
            type="button"
          >
            <Copy size={17} />
          </button>
        </div>
        <div className="component-toolbar" aria-label="Component types">
          {componentKinds.map(({ kind, label, icon: Icon }) => (
            <button
              key={kind}
              aria-grabbed={draggingComponentKind === kind}
              className={tool === "component" && componentKind === kind ? "component-chip active" : "component-chip"}
              draggable
              onClick={() => { setComponentKind(kind); selectTool("component"); }}
              onDragEnd={finishComponentToolbarDrag}
              onDragStart={(event) => startComponentToolbarDrag(event, kind)}
              title={label}
              aria-label={`Add ${label}`}
              type="button"
            >
              <Icon size={15} />
            </button>
          ))}
        </div>
        {sessionControls && (
          <div className="canvas-session-controls">
            {sessionControls({
              canRedo: redoStack.length > 0,
              canUndo: undoStack.length > 0,
              clearCanvas: clearShapes,
              redo,
              undo
            })}
          </div>
        )}
      </div>

      <div className="canvas-zoom-controls" aria-label="Canvas zoom controls">
        <button className="icon-button" onClick={() => changeZoom(-0.1)} disabled={zoom <= minZoom} title="Zoom out" type="button">
          <Minus size={18} />
        </button>
        <button className="zoom-button" onClick={() => { setZoom(1); setPan({ x: 0, y: 0 }); }} title="Reset zoom" type="button">
          {Math.round(zoom * 100)}%
        </button>
        <button className="icon-button" onClick={() => changeZoom(0.1)} disabled={zoom >= maxZoom} title="Zoom in" type="button">
          <Plus size={18} />
        </button>
      </div>

      <svg
        ref={svgRef}
        className={canvasClass}
        viewBox={`${zoomedViewBox.x} ${zoomedViewBox.y} ${zoomedViewBox.width} ${zoomedViewBox.height}`}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onDoubleClick={onCanvasDoubleClick}
        onDragOver={onCanvasDragOver}
        onDrop={onCanvasDrop}
        onContextMenu={onContextMenu}
        preserveAspectRatio="none"
      >
        <defs>
          <pattern id="grid" width="28" height="28" patternUnits="userSpaceOnUse">
            <path d="M 28 0 L 0 0 0 28" fill="none" stroke="var(--diagram-grid)" strokeWidth="1" />
          </pattern>
          <marker id="connector-preview-arrowhead" markerWidth="10" markerHeight="10" refX="8" refY="3" orient="auto">
            <path d="M 0 0 L 8 3 L 0 6 z" fill={connectorColor} />
          </marker>
        </defs>
        <rect x={zoomedViewBox.x} y={zoomedViewBox.y} width={zoomedViewBox.width} height={zoomedViewBox.height} fill="url(#grid)" />
        {connectorDrag && (
          <line
            x1={connectorDrag.start.x}
            y1={connectorDrag.start.y}
            x2={connectorDrag.current.x}
            y2={connectorDrag.current.y}
            stroke={connectorColor}
            strokeLinecap="round"
            strokeWidth="2"
            markerEnd="url(#connector-preview-arrowhead)"
          />
        )}
        {reattachDrag && (
          <line
            x1={reattachDrag.endpoint === "source" ? reattachDrag.current.x : reattachDrag.fixed.x}
            y1={reattachDrag.endpoint === "source" ? reattachDrag.current.y : reattachDrag.fixed.y}
            x2={reattachDrag.endpoint === "source" ? reattachDrag.fixed.x : reattachDrag.current.x}
            y2={reattachDrag.endpoint === "source" ? reattachDrag.fixed.y : reattachDrag.current.y}
            stroke={connectorColor}
            strokeLinecap="round"
            strokeWidth="2"
            markerEnd="url(#connector-preview-arrowhead)"
          />
        )}
        {shapes.map((shape) => {
          const selected = selectedIdSet.has(shape.id);
          const showLabel = shape.id !== editingId;
          const label = centerOf(shape);
          const strokeWidth = selected ? "3" : "2";
          if (shape.type === "rect") {
            if (shape.primitive === "datastore") {
              const visualWidth = 67;
              const visualHeight = 101;
              const visualX = label.x - visualWidth / 2;
              const visualY = label.y - 56.5;
              const topY = visualY + 12;
              const bottomY = visualY + visualHeight - 12;
              const ellipseRy = 10;
              const ellipseRx = visualWidth / 2;
              return (
                <g key={shape.id} data-shape-id={shape.id} data-selected={selected ? "true" : undefined} onDoubleClick={(event) => startEditing(event, shape)}>
                  {selected && renderSelectionOutline(shape)}
                  <path
                    d={`M ${visualX} ${topY} L ${visualX} ${bottomY} M ${visualX + visualWidth} ${topY} L ${visualX + visualWidth} ${bottomY}`}
                    fill="var(--diagram-node-bg)"
                    stroke={componentColor}
                    strokeWidth={strokeWidth}
                  />
                  <ellipse cx={label.x} cy={topY} rx={ellipseRx} ry={ellipseRy} fill="var(--diagram-node-bg)" stroke={componentColor} strokeWidth={strokeWidth} />
                  <path d={`M ${visualX} ${bottomY} A ${ellipseRx} ${ellipseRy} 0 0 0 ${visualX + visualWidth} ${bottomY}`} fill="none" stroke={componentColor} strokeWidth={strokeWidth} />
                  {showLabel && renderNodeLabel(shape)}
                </g>
              );
            }

            if (shape.primitive === "queue") {
              const tubeHeight = Math.min(34, shape.height - 22);
              const tubeWidth = Math.min(shape.width - 16, 150);
              const tubeX = label.x - tubeWidth / 2;
              const tubeY = shape.y + 10;
              const endWidth = tubeHeight * 0.72;
              const leftCx = tubeX + endWidth / 2;
              const rightStart = tubeX + tubeWidth - endWidth / 2;
              const cy = tubeY + tubeHeight / 2;
              return (
                <g key={shape.id} data-shape-id={shape.id} data-selected={selected ? "true" : undefined} onDoubleClick={(event) => startEditing(event, shape)}>
                  {selected && renderSelectionOutline(shape)}
                  <path
                    d={`M ${leftCx} ${tubeY} H ${rightStart} C ${tubeX + tubeWidth + endWidth / 4} ${tubeY}, ${tubeX + tubeWidth + endWidth / 4} ${tubeY + tubeHeight}, ${rightStart} ${tubeY + tubeHeight} H ${leftCx} C ${tubeX} ${tubeY + tubeHeight}, ${tubeX} ${tubeY}, ${leftCx} ${tubeY} Z`}
                    fill="var(--diagram-node-bg)"
                    stroke={componentColor}
                    strokeWidth={strokeWidth}
                  />
                  <ellipse cx={leftCx} cy={cy} rx={endWidth / 2} ry={tubeHeight / 2} fill="var(--diagram-node-accent)" stroke={componentColor} strokeWidth={strokeWidth} />
                  {showLabel && renderNodeLabel(shape)}
                </g>
              );
            }

            if (shape.primitive === "vector-index") {
              const visualWidth = 67;
              const visualHeight = 101;
              const visualX = label.x - visualWidth / 2;
              const visualY = label.y - 56.5;
              const topY = visualY + 12;
              const bottomY = visualY + visualHeight - 12;
              const ellipseRy = 10;
              const ellipseRx = visualWidth / 2;
              return (
                <g key={shape.id} data-shape-id={shape.id} data-selected={selected ? "true" : undefined} onDoubleClick={(event) => startEditing(event, shape)}>
                  {selected && renderSelectionOutline(shape)}
                  <path
                    d={`M ${visualX} ${topY} L ${visualX} ${bottomY} M ${visualX + visualWidth} ${topY} L ${visualX + visualWidth} ${bottomY}`}
                    fill="var(--diagram-node-bg)"
                    stroke={componentColor}
                    strokeWidth={strokeWidth}
                  />
                  <ellipse cx={label.x} cy={topY} rx={ellipseRx} ry={ellipseRy} fill="var(--diagram-node-bg)" stroke={componentColor} strokeWidth={strokeWidth} />
                  <path d={`M ${visualX} ${bottomY} A ${ellipseRx} ${ellipseRy} 0 0 0 ${visualX + visualWidth} ${bottomY}`} fill="none" stroke={componentColor} strokeWidth={strokeWidth} />
                  {shape.indexKind === "text" ? (
                    <>
                      <circle cx={visualX + visualWidth - 7} cy={topY - 12} r="7" fill="var(--diagram-node-accent)" stroke={componentColor} strokeWidth="1.5" />
                      <line x1={visualX + visualWidth - 2} y1={topY - 7} x2={visualX + visualWidth + 5} y2={topY} stroke={componentColor} strokeLinecap="round" strokeWidth="2" />
                    </>
                  ) : (
                    <>
                      <circle cx={visualX + visualWidth - 18} cy={topY - 15} r="3.2" fill={componentColor} />
                      <circle cx={visualX + visualWidth - 5} cy={topY - 11} r="3.2" fill={componentColor} />
                      <circle cx={visualX + visualWidth - 13} cy={topY + 1} r="3.2" fill={componentColor} />
                      <path d={`M ${visualX + visualWidth - 15} ${topY - 14} L ${visualX + visualWidth - 8} ${topY - 12} L ${visualX + visualWidth - 12} ${topY - 2}`} fill="none" stroke={componentColor} strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.5" />
                    </>
                  )}
                  {showLabel && renderNodeLabel(shape)}
                </g>
              );
            }

            const Glyph = shape.primitive ? boxGlyphs[shape.primitive] : undefined;
            if (Glyph) {
              // Glyph centred above the label, both inside the box: nothing overlaps or strikes the text.
              const glyphY = shape.y + Math.max(6, (shape.height - 48) / 2);
              return (
                <g key={shape.id} data-shape-id={shape.id} data-selected={selected ? "true" : undefined} onDoubleClick={(event) => startEditing(event, shape)}>
                  {selected && renderSelectionOutline(shape)}
                  <rect x={shape.x} y={shape.y} width={shape.width} height={shape.height} rx="6" fill="var(--diagram-node-bg)" stroke={componentColor} strokeWidth={strokeWidth} />
                  <Glyph x={label.x - boxGlyphSize / 2} y={glyphY} size={boxGlyphSize} color={componentColor} strokeWidth={1.75} aria-hidden="true" />
                  {showLabel && renderNodeLabel(shape)}
                </g>
              );
            }

            return (
              <g key={shape.id} data-shape-id={shape.id} data-selected={selected ? "true" : undefined} onDoubleClick={(event) => startEditing(event, shape)}>
                {selected && renderSelectionOutline(shape)}
                <rect x={shape.x} y={shape.y} width={shape.width} height={shape.height} rx="6" fill="var(--diagram-node-bg)" stroke={componentColor} strokeWidth={strokeWidth} />
                {showLabel && renderNodeLabel(shape)}
              </g>
            );
          }
          if (shape.type === "ellipse") {
            if (shape.primitive === "user") {
              return (
                <g key={shape.id} data-shape-id={shape.id} data-selected={selected ? "true" : undefined} onDoubleClick={(event) => startEditing(event, shape)}>
                  {selected && renderSelectionOutline(shape)}
                  <circle cx={label.x} cy={shape.y + 24} r="12" fill="var(--diagram-node-accent)" stroke={componentColor} strokeWidth="2" />
                  <path d={`M ${label.x - 24} ${shape.y + 59} C ${label.x - 16} ${shape.y + 42}, ${label.x + 16} ${shape.y + 42}, ${label.x + 24} ${shape.y + 59}`} fill="none" stroke={componentColor} strokeLinecap="round" strokeWidth="2.5" />
                  {showLabel && renderNodeLabel(shape)}
                </g>
              );
            }
            return (
              <g key={shape.id} data-shape-id={shape.id} data-selected={selected ? "true" : undefined} onDoubleClick={(event) => startEditing(event, shape)}>
                {selected && renderSelectionOutline(shape)}
                <ellipse cx={label.x} cy={label.y} rx={Math.abs(shape.width / 2)} ry={Math.abs(shape.height / 2)} fill="var(--diagram-node-bg)" stroke={componentColor} strokeWidth={strokeWidth} />
                {shape.primitive === "human-review" && (
                  <>
                    <circle cx={label.x} cy={shape.y + 31} r="12" fill="var(--diagram-node-accent)" stroke={componentColor} strokeWidth="2" />
                    <path d={`M ${label.x - 25} ${shape.y + 66} C ${label.x - 16} ${shape.y + 48}, ${label.x + 16} ${shape.y + 48}, ${label.x + 25} ${shape.y + 66}`} fill="none" stroke={componentColor} strokeLinecap="round" strokeWidth="2.5" />
                    <path d={`M ${shape.x + shape.width - 47} ${shape.y + 32} L ${shape.x + shape.width - 38} ${shape.y + 41} L ${shape.x + shape.width - 22} ${shape.y + 23}`} fill="none" stroke={componentColor} strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" />
                  </>
                )}
                {showLabel && renderNodeLabel(shape)}
              </g>
            );
          }
          if (shape.type === "note") {
            return (
              <g key={shape.id} data-shape-id={shape.id} data-selected={selected ? "true" : undefined} onDoubleClick={(event) => startEditing(event, shape)}>
                {selected && renderSelectionOutline(shape)}
                <rect x={shape.x} y={shape.y} width={shape.width} height={shape.height} rx="6" fill="var(--note-bg)" stroke={noteColor} strokeWidth={strokeWidth} />
                <text x={shape.x + 14} y={shape.y + 30} fill="var(--text-strong)" fontSize={shapeLabelSize} fontWeight={shapeLabelWeight}>
                  {showLabel && shape.label && <title>{shape.label}</title>}
                  {showLabel && shape.label
                    ? wrapNoteText(shape.label, (Math.abs(shape.width) - 28) / (shapeLabelSize * 0.58), Math.max(1, Math.floor((Math.abs(shape.height) - 14) / (shapeLabelSize * 1.3)))).map((line, lineIndex) => (
                      <tspan key={lineIndex} x={shape.x + 14} dy={lineIndex === 0 ? 0 : shapeLabelSize * 1.3}>{line}</tspan>
                    ))
                    : ""}
                </text>
              </g>
            );
          }
          if (shape.type === "arrow") {
            const markerId = `arrowhead-${shape.id}`;
            const isNoteLink = shape.connectorKind === "note-link";
            const endpoints = connectorEndpoints(shape, shapes);
            const midpoint = {
              x: (endpoints.start.x + endpoints.end.x) / 2,
              y: (endpoints.start.y + endpoints.end.y) / 2
            };
            const connectorLabel = connectorLabelText(shape.label);
            const labelText = connectorLabel ? displayLabel(connectorLabel) : "";
            const arrowStroke = selected ? "var(--active-border)" : (isNoteLink ? noteColor : connectorColor);
            return (
              <g key={shape.id} data-shape-id={shape.id} data-selected={selected ? "true" : undefined} onDoubleClick={(event) => startEditing(event, shape)}>
                <defs>
                  <marker id={markerId} markerWidth="10" markerHeight="10" refX="8" refY="3" orient="auto">
                    <path d="M 0 0 L 8 3 L 0 6 z" fill={arrowStroke} />
                  </marker>
                </defs>
                <line className="connector-hitline" x1={endpoints.start.x} y1={endpoints.start.y} x2={endpoints.end.x} y2={endpoints.end.y} stroke="transparent" strokeWidth="18" />
                {selected && (
                  <line
                    className="selection-highlight"
                    x1={endpoints.start.x}
                    y1={endpoints.start.y}
                    x2={endpoints.end.x}
                    y2={endpoints.end.y}
                    stroke="var(--active-border)"
                    strokeLinecap="round"
                    strokeOpacity="0.35"
                    strokeWidth="8"
                    pointerEvents="none"
                  />
                )}
                <line
                  x1={endpoints.start.x}
                  y1={endpoints.start.y}
                  x2={endpoints.end.x}
                  y2={endpoints.end.y}
                  stroke={arrowStroke}
                  strokeDasharray={isNoteLink ? "5 6" : undefined}
                  strokeLinecap="round"
                  strokeOpacity={isNoteLink && !selected ? "0.72" : undefined}
                  strokeWidth={selected ? "3" : (isNoteLink ? "1.6" : "2")}
                  markerEnd={isNoteLink ? undefined : `url(#${markerId})`}
                />
                {!isNoteLink && showLabel && connectorLabel && (
                  <text x={midpoint.x} y={midpoint.y + 4} textAnchor="middle" dominantBaseline="middle" fill="var(--text-strong)" fontSize={shapeLabelSize} fontWeight={shapeLabelWeight} paintOrder="stroke" stroke="var(--diagram-node-bg)" strokeLinecap="round" strokeLinejoin="round" strokeWidth="7">
                    <title>{connectorLabel}</title>
                    {labelText}
                  </text>
                )}
              </g>
            );
          }
          return null;
        })}
        {marquee && (() => {
          const rect = normalizeMarqueeRect(marquee.start, marquee.current);
          if (rect.width < 2 && rect.height < 2) return null;
          return (
            <rect
              className="marquee-selection-rect"
              x={rect.x}
              y={rect.y}
              width={rect.width}
              height={rect.height}
              fill="var(--active-bg)"
              fillOpacity="0.35"
              stroke="var(--active-border)"
              strokeWidth="1.5"
              strokeDasharray="5 3"
              pointerEvents="none"
            />
          );
        })()}
        {isConnectableShape(selectedShape) && connectionHandles(selectedShape).map((handle) => (
          <circle
            key={`${selectedShape.id}-${handle.id}`}
            className="connection-handle"
            cx={handle.x}
            cy={handle.y}
            r="8"
            fill={handleColor}
            stroke="var(--diagram-node-bg)"
            strokeWidth="3"
            onPointerDown={(event) => startConnectorDrag(event, selectedShape.id, handle)}
          />
        ))}
        {selectedShape && selectedShape.type === "arrow" && (() => {
          const endpoints = connectorEndpoints(selectedShape, shapes);
          return (
            <>
              <circle
                className="connection-handle"
                cx={endpoints.start.x}
                cy={endpoints.start.y}
                r="8"
                fill={handleColor}
                stroke="var(--diagram-node-bg)"
                strokeWidth="3"
                onPointerDown={(event) => startReattachDrag(event, selectedShape, "source")}
              />
              <circle
                className="connection-handle"
                cx={endpoints.end.x}
                cy={endpoints.end.y}
                r="8"
                fill={handleColor}
                stroke="var(--diagram-node-bg)"
                strokeWidth="3"
                onPointerDown={(event) => startReattachDrag(event, selectedShape, "target")}
              />
            </>
          );
        })()}
      </svg>
      {editingShape && editorPosition && (
        <input
          ref={editorRef}
          className={[
            "label-editor",
            editingShape.type === "arrow" ? "connector-label-editor" : "",
            editingShape.type === "note" ? "note-label-editor" : ""
          ].filter(Boolean).join(" ")}
          value={editingLabel}
          onChange={(event) => setEditingLabel(event.target.value)}
          onBlur={commitEditing}
          onKeyDown={(event) => {
            if (event.key === "Enter") commitEditing();
            if (event.key === "Escape") cancelEditing();
          }}
          placeholder={editingShape.type === "arrow" ? CONNECTOR_LABEL_PLACEHOLDER : undefined}
          style={{ fontSize: editorFontSize, left: editorPosition.x, top: editorPosition.y, width: editorWidth }}
          aria-label={editingShape.type === "arrow" ? "Edit connection label" : "Edit component title"}
        />
      )}
      {indexChooser && (
        <div className="canvas-context-menu index-kind-menu" style={{ left: indexChooser.x, top: indexChooser.y }} onPointerDown={(event) => event.stopPropagation()}>
          <button onClick={() => chooseIndexKind(indexChooser.shapeId, "vector")} type="button">
            Vector
          </button>
          <button onClick={() => chooseIndexKind(indexChooser.shapeId, "text")} type="button">
            Text
          </button>
        </div>
      )}
      {contextMenu && (
        <div className="canvas-context-menu" style={{ left: contextMenu.x, top: contextMenu.y }} onPointerDown={(event) => event.stopPropagation()}>
          {(!contextShape || isConnectableShape(contextShape)) && (
            <button onClick={addContextNote} type="button">
              <StickyNote size={16} />
              Add note
            </button>
          )}
          {contextMenu.shapeId && (
            <>
              {contextShape && contextShape.type !== "arrow" && contextShape.type !== "note" && (
                <div className="context-menu-group">
                  <div className="context-menu-label">
                    <ListRestart size={14} />
                    Change type
                  </div>
                  {componentKinds.map(({ kind, label, icon: Icon }) => (
                    <button
                      key={kind}
                      className={contextShape.primitive === kind ? "active" : ""}
                      onClick={() => changeShapePrimitive(contextMenu.shapeId!, kind)}
                      type="button"
                    >
                      <Icon size={16} />
                      {label}
                    </button>
                  ))}
                </div>
              )}
              {contextShape?.primitive === "vector-index" && (
                <button onClick={() => toggleIndexKind(contextMenu.shapeId!)} type="button">
                  {contextShape.indexKind === "text" ? "Switch to Vector" : "Switch to Text"}
                </button>
              )}
            </>
          )}
          {contextMenu.shapeId && selectedNodeCount > 0 && (
            <button onClick={duplicateSelected} type="button">
              <Copy size={16} />
              Duplicate
            </button>
          )}
          {contextMenu.shapeId && (
            <button className="danger" onClick={deleteSelected} disabled={!selectedIds.includes(contextMenu.shapeId)} type="button">
              <Trash2 size={16} />
              Delete
            </button>
          )}
        </div>
      )}
    </section>
  );
}
