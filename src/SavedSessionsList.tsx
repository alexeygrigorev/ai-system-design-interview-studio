import React from "react";
import { Trash2, Upload } from "lucide-react";
import { formatSavedSessionDate, type SavedSessionEntry } from "./savedSessions";

export interface SavedSessionsListProps {
  sessions: SavedSessionEntry[];
  onLoad: (entry: SavedSessionEntry) => void;
  onDelete: (id: string) => void;
  onImportFile: () => void;
  locale?: string;
}

export function SavedSessionsList({
  sessions,
  onLoad,
  onDelete,
  onImportFile,
  locale
}: SavedSessionsListProps) {
  return (
    <section className="saved-sessions-section" aria-label="Saved sessions">
      <div className="saved-sessions-header">
        <h2>{sessions.length > 0 ? `Saved sessions (${sessions.length})` : "Saved sessions"}</h2>
        <button className="saved-sessions-import" onClick={onImportFile} type="button">
          <Upload size={14} />
          Import JSON
        </button>
      </div>

      {sessions.length === 0 ? (
        <div className="saved-sessions-empty" role="status">
          No saved sessions yet. Click Save session during an interview to resume it here later.
        </div>
      ) : (
        <ul className="saved-sessions-list">
          {sessions.map((entry) => (
            <li key={entry.id} className="saved-session-row">
              <button className="saved-session-item" onClick={() => onLoad(entry)} type="button">
                <span className="saved-session-title">{entry.title}</span>
                <span className="saved-session-date">{formatSavedSessionDate(entry.savedAt, locale)}</span>
              </button>
              <button
                className="icon-button saved-session-delete"
                onClick={() => onDelete(entry.id)}
                aria-label={`Delete saved session ${entry.title}`}
                title="Delete saved session"
                type="button"
              >
                <Trash2 size={15} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
