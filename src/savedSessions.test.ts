import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { LEGACY_DEFAULT_CONNECTOR_LABEL } from "./diagramLabels";
import {
  deleteSavedSession,
  formatSavedSessionDate,
  loadPersistedState,
  loadSavedSessions,
  restoreSessionSnapshot,
  SAVED_SESSIONS_STORAGE_KEY,
  savePersistedState,
  saveSessionToLibrary,
  SESSION_STORAGE_KEY,
  type PersistedState,
  type SessionSnapshot,
  type StorageLike
} from "./savedSessions";
import { SavedSessionsList } from "./SavedSessionsList";

function createMemoryStorage(): StorageLike & { store: Map<string, string> } {
  const store = new Map<string, string>();
  return {
    store,
    getItem(key: string) {
      return store.get(key) ?? null;
    },
    setItem(key: string, value: string) {
      store.set(key, value);
    },
    removeItem(key: string) {
      store.delete(key);
    }
  };
}

function makeSnapshot(overrides: Partial<SessionSnapshot> = {}): SessionSnapshot {
  return {
    savedAt: "2026-11-30T14:30:00.000Z",
    session: {
      level: "staff",
      duration: 60,
      persona: "adversarial",
      feedbackMode: "end_only",
      topic: "Enterprise RAG Search Assistant",
      constraints: ["Enforce document ACLs", "Sub-2s p95 latency"],
      brief: {
        problem: "Enterprise RAG Search Assistant",
        context: "Internal employees search across private wikis and tickets.",
        constraints: ["Enforce document ACLs", "Sub-2s p95 latency"],
        examples: ["How do I rotate production credentials?"]
      }
    },
    messages: [
      { role: "assistant", content: "Problem: Enterprise RAG Search Assistant" },
      { role: "user", content: "First, let's clarify permissions and indexing freshness." }
    ],
    shapes: [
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
        id: "arrow-1",
        type: "arrow",
        x: 240,
        y: 155,
        width: 120,
        height: 0,
        color: "#2563eb",
        label: LEGACY_DEFAULT_CONNECTOR_LABEL,
        sourceId: "node-1",
        targetId: "node-2"
      }
    ],
    remainingSeconds: 2145,
    answer: "We should enforce ACL filtering at retrieval time.",
    ...overrides
  };
}

test("saveSessionToLibrary stores snapshots in browser storage newest-first and supports deletion", () => {
  const storage = createMemoryStorage();
  const older = makeSnapshot({
    savedAt: "2026-11-29T10:00:00.000Z",
    session: {
      ...makeSnapshot().session,
      topic: "Code Review Copilot"
    }
  });
  const newer = makeSnapshot({
    savedAt: "2026-11-30T15:45:00.000Z",
    session: {
      ...makeSnapshot().session,
      topic: "Enterprise RAG Search Assistant"
    }
  });

  saveSessionToLibrary(older, storage);
  const afterSecondSave = saveSessionToLibrary(newer, storage);

  assert.equal(afterSecondSave.length, 2);
  assert.equal(afterSecondSave[0].title, "Enterprise RAG Search Assistant");
  assert.equal(afterSecondSave[0].savedAt, "2026-11-30T15:45:00.000Z");
  assert.equal(afterSecondSave[1].title, "Code Review Copilot");
  assert.equal(afterSecondSave[1].savedAt, "2026-11-29T10:00:00.000Z");

  const afterDelete = deleteSavedSession(afterSecondSave[0].id, storage);
  assert.equal(afterDelete.length, 1);
  assert.equal(afterDelete[0].title, "Code Review Copilot");
});

test("restoreSessionSnapshot restores diagram, chat history, and interview state", () => {
  const snapshot = makeSnapshot();
  const restored = restoreSessionSnapshot(snapshot);

  assert.equal(restored.activeTopic, "Enterprise RAG Search Assistant");
  assert.equal(restored.activeBrief.problem, "Enterprise RAG Search Assistant");
  assert.equal(restored.persona, "adversarial");
  assert.equal(restored.activePersona, "adversarial");
  assert.equal(restored.level, "staff");
  assert.equal(restored.duration, 60);
  assert.equal(restored.remainingSeconds, 2145);
  assert.equal(restored.answer, "We should enforce ACL filtering at retrieval time.");
  assert.deepEqual(restored.activeConstraints, ["Enforce document ACLs", "Sub-2s p95 latency"]);
  assert.equal(restored.messages.length, 2);
  assert.equal(restored.messages[1].content, "First, let's clarify permissions and indexing freshness.");
  assert.equal(restored.shapes.length, 2);
  assert.equal(restored.shapes[0].label, "Query API");
  assert.equal(restored.shapes[1].label, undefined);
});

test("restoreSessionSnapshot rejects malformed snapshots", () => {
  assert.throws(() => restoreSessionSnapshot(null), /not a saved interview session/i);
  assert.throws(() => restoreSessionSnapshot({ session: { topic: "Incomplete" } }), /missing interview details/i);
});

test("SavedSessionsList renders titles and formatted dates for saved entries", () => {
  const storage = createMemoryStorage();
  const entries = saveSessionToLibrary(makeSnapshot(), storage);
  const expectedDate = formatSavedSessionDate(entries[0].savedAt, "en-US");

  const html = renderToStaticMarkup(
    createElement(SavedSessionsList, {
      sessions: entries,
      onLoad: () => {},
      onDelete: () => {},
      onImportFile: () => {},
      locale: "en-US"
    })
  );

  assert.match(html, /Saved sessions \(1\)/);
  assert.match(html, /Enterprise RAG Search Assistant/);
  assert.ok(html.includes(expectedDate), `Expected rendered HTML to include formatted date "${expectedDate}"`);
  assert.match(html, /Import JSON/);
});

test("SavedSessionsList renders a clear empty state when no sessions are saved", () => {
  const html = renderToStaticMarkup(
    createElement(SavedSessionsList, {
      sessions: [],
      onLoad: () => {},
      onDelete: () => {},
      onImportFile: () => {}
    })
  );

  assert.match(html, /No saved sessions yet/);
  assert.doesNotMatch(html, /class="saved-sessions-list"/);
});

test("saved library and restored active session persist across page reload and session reset", () => {
  const storage = createMemoryStorage();
  const snapshot = makeSnapshot();

  // Save to library and restore into active session state
  const saved = saveSessionToLibrary(snapshot, storage);
  const restored = restoreSessionSnapshot(saved[0].snapshot);
  const persisted: PersistedState = {
    ...restored,
    screen: "interview"
  };
  savePersistedState(persisted, storage);

  // Simulate full page reload (fresh reads from storage)
  const reloadedLibrary = loadSavedSessions(storage);
  const reloadedActive = loadPersistedState(storage);

  assert.equal(reloadedLibrary.length, 1);
  assert.equal(reloadedLibrary[0].title, "Enterprise RAG Search Assistant");
  assert.equal(reloadedActive.screen, "interview");
  assert.equal(reloadedActive.activeTopic, "Enterprise RAG Search Assistant");
  assert.equal(reloadedActive.remainingSeconds, 2145);
  assert.equal(reloadedActive.answer, "We should enforce ACL filtering at retrieval time.");
  assert.equal(reloadedActive.messages?.length, 2);
  assert.equal(reloadedActive.shapes?.length, 2);

  // Clearing the active autosave slot (e.g., Select problem) leaves the saved library intact
  storage.removeItem(SESSION_STORAGE_KEY);
  assert.deepEqual(loadPersistedState(storage), {});
  assert.equal(loadSavedSessions(storage).length, 1);
});

test("loadSavedSessions ignores corrupted JSON or invalid entries", () => {
  const storage = createMemoryStorage();
  storage.setItem(SAVED_SESSIONS_STORAGE_KEY, "not-valid-json");
  assert.deepEqual(loadSavedSessions(storage), []);

  storage.setItem(
    SAVED_SESSIONS_STORAGE_KEY,
    JSON.stringify([
      { id: "bad-1", title: "Broken", savedAt: "2026-11-30T00:00:00.000Z", snapshot: {} },
      {
        id: "good-1",
        title: "Valid Session",
        savedAt: "2026-11-30T12:00:00.000Z",
        snapshot: makeSnapshot()
      }
    ])
  );
  const loaded = loadSavedSessions(storage);
  assert.equal(loaded.length, 1);
  assert.equal(loaded[0].id, "good-1");
});
