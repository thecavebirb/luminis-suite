import { AlignCenter, Eye, Sparkles, SpellCheck, Timer } from "lucide-react";
import {
  NOVEL_ELEMENT_LABELS,
  NovelElementType,
} from "../editor/novel/schema";
import {
  PANEL_ELEMENT_LABELS,
  PanelElementType,
} from "../editor/panel/schema";
import {
  SCREENPLAY_ELEMENT_LABELS,
  ScreenplayElementType,
} from "../editor/screenplay/schema";
import {
  DocumentKind,
  NovelReports,
  PanelScriptDoc,
  RevisionState,
  ScreenplayReports,
  ViewMode,
} from "../types/luminis";
import { countPanelScriptStats } from "../editor/panel/panelSerializer";

interface StatusBarProps {
  kind: DocumentKind;
  panelDoc?: PanelScriptDoc | null;
  viewMode: ViewMode;
  activeScreenplayElement: ScreenplayElementType;
  activeNovelElement: NovelElementType;
  activePanelElement: PanelElementType;
  activePage: number;
  totalPages: number;
  dirty: boolean;
  lastSavedAt: string | null;
  screenplayReports: ScreenplayReports | null;
  novelReports: NovelReports | null;
  sessionWordsDelta: number;
  sessionTargetWords: number;
  sprintRunning: boolean;
  sprintSeconds: number;
  typewriterMode: boolean;
  focusMode: boolean;
  spellCheck: boolean;
  revisionState: RevisionState;
  onSelectScreenplayElement: (t: ScreenplayElementType) => void;
  onSelectNovelElement: (t: NovelElementType) => void;
  onSelectPanelElement: (t: PanelElementType) => void;
  onToggleTypewriter: () => void;
  onToggleFocus: () => void;
  onToggleSpellCheck: () => void;
  onOpenWritingSettings: () => void;
  onOpenRevisionSettings: () => void;
}

export function StatusBar({
  kind,
  panelDoc,
  viewMode,
  activeScreenplayElement,
  activeNovelElement,
  activePanelElement,
  activePage,
  totalPages,
  dirty,
  lastSavedAt,
  screenplayReports,
  novelReports,
  sessionWordsDelta,
  sessionTargetWords,
  sprintRunning,
  sprintSeconds,
  typewriterMode,
  focusMode,
  spellCheck,
  revisionState,
  onSelectScreenplayElement,
  onSelectNovelElement,
  onSelectPanelElement,
  onToggleTypewriter,
  onToggleFocus,
  onToggleSpellCheck,
  onOpenWritingSettings,
  onOpenRevisionSettings,
}: StatusBarProps) {
  const mins = Math.floor(sprintSeconds / 60);
  const secs = sprintSeconds % 60;
  const sprintLabel = `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;

  const activeRevSet =
    revisionState.sets.find((s) => s.id === revisionState.active_set_id) ??
    revisionState.sets[0];

  return (
    <footer className="status-bar">
      <div className="status-group">
        {viewMode === "page" ? (
          kind === "screenplay" ? (
            <select
              className="element-pill"
              value={activeScreenplayElement}
              onChange={(e) =>
                onSelectScreenplayElement(e.target.value as ScreenplayElementType)
              }
              title="Current Screenplay Element (Tab / Ctrl+1..8)"
              aria-label="Current Screenplay Element"
            >
              {(Object.keys(SCREENPLAY_ELEMENT_LABELS) as ScreenplayElementType[]).map(
                (key) => (
                  <option key={key} value={key}>
                    {SCREENPLAY_ELEMENT_LABELS[key]}
                  </option>
                )
              )}
            </select>
          ) : kind === "panel" && panelDoc ? (
            <select
              className="element-pill"
              value={activePanelElement}
              onChange={(e) =>
                onSelectPanelElement(e.target.value as PanelElementType)
              }
              title="Current Panel Script Element (Tab / Shift+Tab / Ctrl+1..8)"
              aria-label="Current Panel Script Element"
            >
              {(Object.keys(PANEL_ELEMENT_LABELS) as PanelElementType[])
                .filter(
                  (key) =>
                    panelDoc.format === "webtoon" ||
                    (key !== "scroll_cue" && key !== "hook") ||
                    key === activePanelElement
                )
                .map((key) => (
                  <option key={key} value={key}>
                    {PANEL_ELEMENT_LABELS[key]}
                  </option>
                ))}
            </select>
          ) : (
            <select
              className="element-pill"
              value={activeNovelElement}
              onChange={(e) => onSelectNovelElement(e.target.value as NovelElementType)}
              title="Current Novel Block (Ctrl+1..4)"
              aria-label="Current Novel Block"
            >
              {(Object.keys(NOVEL_ELEMENT_LABELS) as NovelElementType[]).map((key) => (
                <option key={key} value={key}>
                  {NOVEL_ELEMENT_LABELS[key]}
                </option>
              ))}
            </select>
          )
        ) : (
          <span className="status-view-label">
            {viewMode === "cards"
              ? "Index Cards"
              : kind === "screenplay" || kind === "panel"
              ? "Title Page"
              : "Cover Designer"}
          </span>
        )}

        {kind === "screenplay" && revisionState.enabled && (
          <button
            className="element-pill"
            style={{
              borderColor: activeRevSet?.color || "var(--accent)",
              color: activeRevSet?.color || "var(--accent)",
              fontWeight: 600,
            }}
            onClick={onOpenRevisionSettings}
            title="Configure Revision Mode"
          >
            <Sparkles size={11} style={{ marginRight: 4, verticalAlign: "-1px" }} />
            {activeRevSet?.name ?? "Revisions On"}
            {revisionState.pages_locked ? " · Locked" : ""}
          </button>
        )}
      </div>

      <div className="status-group status-telemetry">
        {viewMode === "page" && (
          <>
            <button
              className={`status-icon-btn ${typewriterMode ? "active" : ""}`}
              onClick={onToggleTypewriter}
              title={typewriterMode ? "Typewriter Mode: On" : "Typewriter Mode: Off"}
              aria-label="Toggle Typewriter Mode"
              aria-pressed={typewriterMode}
            >
              <AlignCenter size={13} />
            </button>
            <button
              className={`status-icon-btn ${focusMode ? "active" : ""}`}
              onClick={onToggleFocus}
              title={focusMode ? "Focus Mode: On" : "Focus Mode: Off"}
              aria-label="Toggle Focus Mode"
              aria-pressed={focusMode}
            >
              <Eye size={13} />
            </button>
            <button
              className={`status-icon-btn ${spellCheck ? "active" : ""}`}
              onClick={onToggleSpellCheck}
              title={spellCheck ? "Spellcheck: On" : "Spellcheck: Off"}
              aria-label="Toggle Spellcheck"
              aria-pressed={spellCheck}
            >
              <SpellCheck size={13} />
            </button>

            <span className="status-sep">·</span>
          </>
        )}

        <button
          className="status-link-btn"
          onClick={onOpenWritingSettings}
          title="Open Writing Sprint & Session Goal"
        >
          {sprintRunning && <Timer size={11} style={{ color: "var(--accent)" }} />}
          <span>
            {sprintRunning
              ? `Sprint ${sprintLabel}`
              : `Session ${sessionWordsDelta >= 0 ? `+${sessionWordsDelta}` : sessionWordsDelta}/${sessionTargetWords}`}
          </span>
        </button>

        <span className="status-sep">·</span>

        {kind === "screenplay" ? (
          <span>
            p.{activePage}/{totalPages} · {(screenplayReports?.total_words ?? 0).toLocaleString()} words
          </span>
        ) : kind === "panel" && panelDoc ? (
          (() => {
            const st = countPanelScriptStats(panelDoc);
            return (
              <span>
                p.{activePage}/{totalPages} · {st.containers}{" "}
                {panelDoc.format === "webtoon" ? "ep" : "pg"} · {st.panels} panels ·{" "}
                {st.words.toLocaleString()} words
              </span>
            );
          })()
        ) : (
          <span>
            {(novelReports?.total_words ?? 0).toLocaleString()} words · ~{novelReports?.est_reading_minutes ?? 0}m
          </span>
        )}

        <span className="status-sep">·</span>

        <span className="status-save-state">
          <span className={`status-dot ${dirty ? "dirty" : "saved"}`} />
          {dirty
            ? "Unsaved"
            : lastSavedAt
            ? `Saved ${new Date(lastSavedAt).toLocaleTimeString([], {
                hour: "2-digit",
                minute: "2-digit",
              })}`
            : "Local"}
        </span>
      </div>
    </footer>
  );
}
