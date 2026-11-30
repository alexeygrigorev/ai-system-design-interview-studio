import { withoutPlaceholderConnectorLabels } from "./diagramLabels";
import type { CandidateLevel, ChatMessage, DiagramShape, InterviewBrief, Persona, SessionConfig } from "./types";

export const SESSION_STORAGE_KEY = "ai-system-design-trainer.session.v1";
export const SAVED_SESSIONS_STORAGE_KEY = "ai-system-design-trainer.saved-sessions.v1";
export const MAX_SAVED_SESSIONS = 50;

export type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export interface PersistedState {
  level: CandidateLevel;
  duration: number;
  persona: Persona | "random";
  topic: string;
  customTopic: string;
  messages: ChatMessage[];
  answer: string;
  shapes: DiagramShape[];
  screen: "setup" | "interview";
  activePersona: Persona;
  activeTopic: string;
  activeConstraints: string[];
  activeBrief?: InterviewBrief;
  remainingSeconds: number;
}

export interface SessionSnapshot {
  savedAt: string;
  session: SessionConfig;
  messages: ChatMessage[];
  shapes: DiagramShape[];
  remainingSeconds: number;
  answer: string;
}

export interface SavedSessionEntry {
  id: string;
  title: string;
  savedAt: string;
  snapshot: SessionSnapshot;
}

export interface RestoredSessionState {
  level: CandidateLevel;
  duration: number;
  persona: Persona;
  topic: string;
  customTopic: string;
  activePersona: Persona;
  activeTopic: string;
  activeConstraints: string[];
  activeBrief: InterviewBrief;
  messages: ChatMessage[];
  shapes: DiagramShape[];
  answer: string;
  remainingSeconds: number;
}

function defaultStorage(): StorageLike | null {
  try {
    return typeof window !== "undefined" ? window.localStorage : null;
  } catch {
    return null;
  }
}

function generateEntryId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `session-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function isSessionSnapshot(value: unknown): value is {
  savedAt?: unknown;
  answer?: unknown;
  messages?: unknown;
  remainingSeconds?: unknown;
  session?: Partial<SessionConfig>;
  shapes?: unknown;
} {
  return typeof value === "object" && value !== null && "session" in value;
}

export function restoreSessionSnapshot(value: unknown): RestoredSessionState {
  if (!isSessionSnapshot(value) || !value.session) {
    throw new Error("This file is not a saved interview session.");
  }

  const loadedSession = value.session;
  if (!loadedSession.brief || !loadedSession.topic || !loadedSession.persona || !loadedSession.level || !loadedSession.duration) {
    throw new Error("The saved session is missing interview details.");
  }

  const loadedMessages = Array.isArray(value.messages) ? value.messages as ChatMessage[] : [];
  const loadedShapes = Array.isArray(value.shapes) ? value.shapes as DiagramShape[] : [];
  const loadedAnswer = typeof value.answer === "string" ? value.answer : "";
  const loadedRemainingSeconds = typeof value.remainingSeconds === "number" && Number.isFinite(value.remainingSeconds)
    ? Math.max(0, value.remainingSeconds)
    : loadedSession.duration * 60;

  return {
    level: loadedSession.level,
    duration: loadedSession.duration,
    persona: loadedSession.persona,
    topic: "__custom__",
    customTopic: loadedSession.topic,
    activePersona: loadedSession.persona,
    activeTopic: loadedSession.topic,
    activeConstraints: Array.isArray(loadedSession.constraints) ? loadedSession.constraints : [],
    activeBrief: loadedSession.brief,
    messages: loadedMessages,
    shapes: withoutPlaceholderConnectorLabels(loadedShapes),
    answer: loadedAnswer,
    remainingSeconds: loadedRemainingSeconds
  };
}

function isValidSavedSessionEntry(value: unknown): value is SavedSessionEntry {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as Partial<SavedSessionEntry>;
  if (typeof candidate.id !== "string" || !candidate.id) return false;
  if (typeof candidate.title !== "string" || !candidate.title.trim()) return false;
  if (typeof candidate.savedAt !== "string" || !candidate.savedAt) return false;
  if (!candidate.snapshot) return false;
  try {
    restoreSessionSnapshot(candidate.snapshot);
    return true;
  } catch {
    return false;
  }
}

export function loadSavedSessions(storage: StorageLike | null = defaultStorage()): SavedSessionEntry[] {
  if (!storage) return [];
  try {
    const raw = storage.getItem(SAVED_SESSIONS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(isValidSavedSessionEntry)
      .sort((a, b) => Date.parse(b.savedAt) - Date.parse(a.savedAt));
  } catch {
    return [];
  }
}

export function saveSessionToLibrary(
  snapshot: SessionSnapshot,
  storage: StorageLike | null = defaultStorage()
): SavedSessionEntry[] {
  const restored = restoreSessionSnapshot(snapshot);
  const title = restored.activeTopic.trim() || restored.activeBrief.problem.trim() || "Untitled session";
  const savedAt = typeof snapshot.savedAt === "string" && snapshot.savedAt
    ? snapshot.savedAt
    : new Date().toISOString();

  const entry: SavedSessionEntry = {
    id: generateEntryId(),
    title,
    savedAt,
    snapshot: {
      ...snapshot,
      savedAt,
      shapes: restored.shapes
    }
  };

  const existing = loadSavedSessions(storage);
  const next = [entry, ...existing].slice(0, MAX_SAVED_SESSIONS);
  if (storage) {
    storage.setItem(SAVED_SESSIONS_STORAGE_KEY, JSON.stringify(next));
  }
  return next;
}

export function deleteSavedSession(
  id: string,
  storage: StorageLike | null = defaultStorage()
): SavedSessionEntry[] {
  const next = loadSavedSessions(storage).filter((entry) => entry.id !== id);
  if (storage) {
    storage.setItem(SAVED_SESSIONS_STORAGE_KEY, JSON.stringify(next));
  }
  return next;
}

export function loadPersistedState(storage: StorageLike | null = defaultStorage()): Partial<PersistedState> {
  if (!storage) return {};
  try {
    const raw = storage.getItem(SESSION_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Partial<PersistedState>;
    if (!parsed || typeof parsed !== "object" || parsed.screen !== "interview" || !parsed.activeBrief) return {};
    return parsed;
  } catch {
    return {};
  }
}

export function savePersistedState(
  state: PersistedState,
  storage: StorageLike | null = defaultStorage()
): void {
  if (!storage) return;
  storage.setItem(SESSION_STORAGE_KEY, JSON.stringify(state));
}

export function formatSavedSessionDate(isoDate: string, locale?: string): string {
  const parsed = new Date(isoDate);
  if (Number.isNaN(parsed.getTime())) return "Unknown date";
  return new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeStyle: "short"
  }).format(parsed);
}
