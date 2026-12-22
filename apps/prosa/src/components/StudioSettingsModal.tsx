import { useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  AlignCenter,
  ArrowUpCircle,
  Check,
  CheckCircle2,
  ChevronDown,
  Download,
  ExternalLink,
  Eye,
  FileText,
  Loader2,
  Lock,
  Monitor,
  Moon,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Sun,
  Timer,
  X,
} from "lucide-react";
import {
  LUMINIS_GITHUB_REPO,
  formatBytes,
} from "@luminis/ui-tokens/updater";
import type { AppUpdaterState } from "../hooks/useAppUpdater";
import {
  DocumentKind,
  formatThemePref,
  NovelDoc,
  NovelLayout,
  NovelMetadata,
  PanelFormat,
  PanelScriptDoc,
  PaperSize,
  parseThemePref,
  RevisionState,
  ScreenplayDoc,
  ScriptFormat,
  THEME_PALETTES,
  ThemeColorScheme,
  ThemeMode,
  ThemePaletteId,
  TitlePageEntry,
} from "../types/luminis";

export type StudioSettingsSection =
  | "writing"
  | "format"
  | "revisions"
  | "metadata"
  | "updates";

interface StudioSettingsModalProps {
  open: boolean;
  initialSection?: StudioSettingsSection;
  kind: DocumentKind | null;
  doc: ScreenplayDoc | NovelDoc | PanelScriptDoc | null;
  scriptFormat: ScriptFormat;
  theme: ThemeMode;
  whitePages: boolean;
  focusMode: boolean;
  typewriterMode: boolean;
  spellCheck: boolean;
  novelLayout: NovelLayout;
  dropCaps: boolean;
  paperSize: PaperSize;
  showSceneNumbers: boolean;
  autoContd: boolean;
  ghostSuggestions: boolean;
  revisionState: RevisionState | null;
  sessionWordsDelta: number;
  sessionTargetWords: number;
  sprintRunning: boolean;
  sprintSeconds: number;
  updater: AppUpdaterState;
  onClose: () => void;
  onSetTheme: (t: ThemeMode) => void;
  onToggleWhitePages: () => void;
  onToggleFocus: () => void;
  onToggleTypewriter: () => void;
  onToggleSpellCheck: () => void;
  onSetNovelLayout: (l: NovelLayout) => void;
  onSetScriptFormat: (f: ScriptFormat) => void;
  onSetPanelFormat: (f: PanelFormat) => void;
  onToggleDropCaps: () => void;
  onTogglePaperSize: () => void;
  onToggleSceneNumbers: () => void;
  onToggleAutoContd: () => void;
  onToggleGhostSuggestions: () => void;
  onToggleDualDialogue: () => void;
  onToggleRevisionMode: () => void;
  onSelectRevisionSet: (setId: string) => void;
  onToggleLockPages: () => void;
  onUpdateSessionTarget: (words: number) => void;
  onToggleSprint: () => void;
  onSetSprintMinutes: (mins: number) => void;
  onUpdateScreenplayTitlePage: (entries: TitlePageEntry[]) => void;
  onUpdateNovelMetadata: (meta: NovelMetadata) => void;
}

export function StudioSettingsModal({
  open,
  initialSection = "writing",
  kind,
  doc,
  scriptFormat,
  theme,
  whitePages,
  focusMode,
  typewriterMode,
  spellCheck,
  novelLayout,
  dropCaps,
  paperSize,
  showSceneNumbers,
  autoContd,
  ghostSuggestions,
  revisionState,
  sessionWordsDelta,
  sessionTargetWords,
  sprintRunning,
  sprintSeconds,
  updater,
  onClose,
  onSetTheme,
  onToggleWhitePages,
  onToggleFocus,
  onToggleTypewriter,
  onToggleSpellCheck,
  onSetNovelLayout,
  onSetScriptFormat,
  onSetPanelFormat,
  onToggleDropCaps,
  onTogglePaperSize,
  onToggleSceneNumbers,
  onToggleAutoContd,
  onToggleGhostSuggestions,
  onToggleDualDialogue,
  onToggleRevisionMode,
  onSelectRevisionSet,
  onToggleLockPages,
  onUpdateSessionTarget,
  onToggleSprint,
  onSetSprintMinutes,
  onUpdateScreenplayTitlePage,
  onUpdateNovelMetadata,
}: StudioSettingsModalProps) {
  const [section, setSection] = useState<StudioSettingsSection>(initialSection);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [sprintMinsInput, setSprintMinsInput] = useState(() =>
    String(Math.max(1, Math.round(sprintSeconds / 60)))
  );
  const [goalInput, setGoalInput] = useState(() => String(sessionTargetWords));
  const paletteDropdownRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (open) {
      const safeInitial =
        !doc &&
        (initialSection === "format" ||
          initialSection === "revisions" ||
          initialSection === "metadata")
          ? "writing"
          : initialSection;
      setSection(safeInitial);
      setPaletteOpen(false);
      setSprintMinsInput(String(Math.max(1, Math.round(sprintSeconds / 60))));
      setGoalInput(String(sessionTargetWords));
    }
  }, [open, initialSection, doc]);

  useEffect(() => {
    setGoalInput(String(sessionTargetWords));
  }, [sessionTargetWords]);

  useEffect(() => {
    if (!paletteOpen) return;
    const onDown = (e: MouseEvent) => {
      if (
        paletteDropdownRef.current &&
        !paletteDropdownRef.current.contains(e.target as Node)
      ) {
        setPaletteOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setPaletteOpen(false);
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [paletteOpen]);

  if (!open) return null;

  const spDoc = kind === "screenplay" ? (doc as ScreenplayDoc) : null;
  const nvDoc = kind === "novel" ? (doc as NovelDoc) : null;

  const getTitleField = (keyName: string): string => {
    if (!spDoc) return "";
    const found = spDoc.title_page.find(
      (e) => e.key.toLowerCase() === keyName.toLowerCase()
    );
    return found ? found.values.join("\n") : "";
  };

  const setTitleField = (keyName: string, val: string) => {
    if (!spDoc) return;
    const next = spDoc.title_page.map((e) => ({ ...e, values: [...e.values] }));
    const idx = next.findIndex((e) => e.key.toLowerCase() === keyName.toLowerCase());
    const values = val
      .split("\n")
      .map((s) => s.trimEnd())
      .filter((s, _i, arr) => s.length > 0 || arr.length === 1);
    if (idx >= 0) {
      if (val.trim() === "") next.splice(idx, 1);
      else next[idx].values = values;
    } else if (val.trim() !== "") {
      next.push({ key: keyName, values });
    }
    onUpdateScreenplayTitlePage(next);
  };

  const mins = Math.floor(sprintSeconds / 60);
  const secs = sprintSeconds % 60;
  const sprintLabel = `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  const sessionPct =
    sessionTargetWords > 0
      ? Math.min(100, Math.max(0, Math.round((Math.max(0, sessionWordsDelta) / sessionTargetWords) * 100)))
      : 0;

  const parsedTheme = parseThemePref(theme);
  const previewIsDark =
    parsedTheme.mode === "dark" ||
    (parsedTheme.mode === "system" &&
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-color-scheme: dark)").matches);

  const selectPalette = (p: ThemePaletteId) => {
    onSetTheme(formatThemePref(p, parsedTheme.mode));
    setPaletteOpen(false);
  };
  const selectColorScheme = (m: ThemeColorScheme) => {
    onSetTheme(formatThemePref(parsedTheme.palette, m));
  };

  const activePalette =
    THEME_PALETTES.find((p) => p.id === parsedTheme.palette) ?? THEME_PALETTES[0];
  const activeSwatches = previewIsDark
    ? activePalette.darkSwatches
    : activePalette.lightSwatches;

  const commitSprintMinutes = () => {
    const parsed = parseInt(sprintMinsInput, 10);
    if (!Number.isNaN(parsed) && parsed >= 1 && parsed <= 240) {
      onSetSprintMinutes(parsed);
      setSprintMinsInput(String(parsed));
    } else {
      setSprintMinsInput(String(Math.max(1, Math.round(sprintSeconds / 60))));
    }
  };

  const commitGoalWords = () => {
    const parsed = parseInt(goalInput, 10);
    if (!Number.isNaN(parsed) && parsed >= 50 && parsed <= 100000) {
      onUpdateSessionTarget(parsed);
      setGoalInput(String(parsed));
    } else {
      setGoalInput(String(sessionTargetWords));
    }
  };

  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <div
        className="modal-card studio-modal"
        onMouseDown={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="Studio Settings"
      >
        <div className="modal-header">
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <SlidersHorizontal size={15} style={{ color: "var(--accent)" }} />
            <span style={{ fontWeight: 600, fontSize: 14 }}>Studio &amp; Document Controls</span>
          </div>
          <button className="icon-btn" onClick={onClose} aria-label="Close settings">
            <X size={15} />
          </button>
        </div>

        <div className="studio-modal-body">
          <nav className="studio-modal-nav" aria-label="Settings sections">
            <button
              className={section === "writing" ? "active" : ""}
              onClick={() => setSection("writing")}
            >
              <Timer size={14} />
              <span>Writing &amp; Sprint</span>
            </button>
            {doc && kind && (
              <button
                className={section === "format" ? "active" : ""}
                onClick={() => setSection("format")}
              >
                <FileText size={14} />
                <span>Page &amp; Format</span>
              </button>
            )}
            {doc && kind === "screenplay" && revisionState && (
              <button
                className={section === "revisions" ? "active" : ""}
                onClick={() => setSection("revisions")}
              >
                <Sparkles size={14} />
                <span>Revision Mode</span>
              </button>
            )}
            {doc && kind && (
              <button
                className={section === "metadata" ? "active" : ""}
                onClick={() => setSection("metadata")}
              >
                <SlidersHorizontal size={14} />
                <span>{kind === "screenplay" ? "Title Page" : "Book Metadata"}</span>
              </button>
            )}
            <button
              className={section === "updates" ? "active" : ""}
              onClick={() => setSection("updates")}
            >
              <ArrowUpCircle size={14} />
              <span>Updates</span>
              {updater.status === "available" && (
                <span className="update-nav-dot" aria-label="Update available" />
              )}
            </button>
          </nav>

          <div className="studio-modal-content">
            {section === "writing" && (
              <div className="settings-stack">
                <div className="settings-group">
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 10,
                      flexWrap: "wrap",
                    }}
                  >
                    <div className="settings-title">Appearance &amp; Theme</div>
                    <div
                      className="segmented segmented-sliding"
                      aria-label="Color Mode"
                      style={
                        {
                          "--seg-count": 3,
                          "--seg-idx":
                            parsedTheme.mode === "light"
                              ? 0
                              : parsedTheme.mode === "dark"
                              ? 1
                              : 2,
                        } as React.CSSProperties
                      }
                    >
                      <span className="segmented-thumb" aria-hidden="true" />
                      <button
                        className={parsedTheme.mode === "light" ? "active" : ""}
                        onClick={() => selectColorScheme("light")}
                      >
                        <Sun size={12} />
                        <span>Light</span>
                      </button>
                      <button
                        className={parsedTheme.mode === "dark" ? "active" : ""}
                        onClick={() => selectColorScheme("dark")}
                      >
                        <Moon size={12} />
                        <span>Dark</span>
                      </button>
                      <button
                        className={parsedTheme.mode === "system" ? "active" : ""}
                        onClick={() => selectColorScheme("system")}
                      >
                        <Monitor size={12} />
                        <span>System</span>
                      </button>
                    </div>
                  </div>

                  <div className="palette-dropdown" ref={paletteDropdownRef}>
                    <button
                      type="button"
                      className={`palette-select-trigger ${paletteOpen ? "open" : ""}`}
                      onClick={() => setPaletteOpen((v) => !v)}
                      aria-haspopup="listbox"
                      aria-expanded={paletteOpen}
                      aria-label="Color Palette"
                    >
                      <div className="palette-select-value">
                        <div className="theme-swatch-strip compact">
                          {activeSwatches.map((hex, i) => (
                            <span
                              key={i}
                              className="theme-swatch-dot"
                              style={{ background: hex }}
                            />
                          ))}
                        </div>
                        <span className="palette-select-label">{activePalette.label}</span>
                      </div>
                      <ChevronDown
                        size={14}
                        className={`palette-chevron ${paletteOpen ? "open" : ""}`}
                      />
                    </button>

                    {paletteOpen && (
                      <div
                        className="palette-select-menu"
                        role="listbox"
                        aria-label="Choose color palette"
                      >
                        {THEME_PALETTES.map((p) => {
                          const active = parsedTheme.palette === p.id;
                          const swatches = previewIsDark ? p.darkSwatches : p.lightSwatches;
                          return (
                            <button
                              key={p.id}
                              type="button"
                              role="option"
                              aria-selected={active}
                              className={`palette-select-option ${active ? "active" : ""}`}
                              onClick={() => selectPalette(p.id)}
                            >
                              <div className="palette-select-value">
                                <div className="theme-swatch-strip compact">
                                  {swatches.map((hex, i) => (
                                    <span
                                      key={i}
                                      className="theme-swatch-dot"
                                      style={{ background: hex }}
                                    />
                                  ))}
                                </div>
                                <span>{p.label}</span>
                              </div>
                              {active && (
                                <Check
                                  size={13}
                                  className="check-pop"
                                  style={{ color: "var(--accent)", flexShrink: 0 }}
                                />
                              )}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  <label className="settings-check-row" style={{ marginTop: 4 }}>
                    <input
                      type="checkbox"
                      checked={whitePages}
                      onChange={onToggleWhitePages}
                    />
                    <div>
                      <strong>Keep Pages White</strong>
                      <span>Always render manuscript sheets as crisp white paper with dark ink, even in dark themes</span>
                    </div>
                  </label>
                </div>

                <div className="settings-group">
                  <div className="settings-title">Drafting Ergonomics</div>
                  <div className="settings-row-pair">
                    <button
                      className={`setting-toggle-card ${focusMode ? "active" : ""}`}
                      onClick={onToggleFocus}
                    >
                      <Eye size={15} />
                      <div>
                        <strong>Focus Mode</strong>
                        <span>Dim surrounding paragraphs</span>
                      </div>
                    </button>
                    <button
                      className={`setting-toggle-card ${typewriterMode ? "active" : ""}`}
                      onClick={onToggleTypewriter}
                    >
                      <AlignCenter size={15} />
                      <div>
                        <strong>Typewriter Scroll</strong>
                        <span>Keep active line centered</span>
                      </div>
                    </button>
                  </div>
                  <label className="settings-check-row" style={{ marginTop: 8 }}>
                    <input
                      type="checkbox"
                      checked={spellCheck}
                      onChange={onToggleSpellCheck}
                    />
                    <div>
                      <strong>Spellcheck</strong>
                      <span>Highlight misspelled words with right-click suggestions</span>
                    </div>
                  </label>
                </div>

                <div className="settings-group">
                  <div className="settings-title">Writing Sprint</div>
                  <div className="sprint-box">
                    <div className={`sprint-clock ${sprintRunning ? "running" : ""}`}>
                      {sprintLabel}
                    </div>
                    <div className="sprint-controls-row">
                      <button className="primary-btn" onClick={onToggleSprint}>
                        {sprintRunning ? <Pause size={13} /> : <Play size={13} />}
                        <span>{sprintRunning ? "Pause" : "Start Sprint"}</span>
                      </button>
                      <div className="inline-num-field" title="Sprint duration in minutes (1–240)">
                        <input
                          type="number"
                          min={1}
                          max={240}
                          value={sprintMinsInput}
                          aria-label="Sprint duration in minutes"
                          onChange={(e) => setSprintMinsInput(e.target.value)}
                          onBlur={commitSprintMinutes}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") commitSprintMinutes();
                          }}
                        />
                        <span className="inline-num-unit">min</span>
                      </div>
                      <button
                        type="button"
                        className="icon-btn"
                        style={{ border: "1px solid var(--border-subtle)" }}
                        onClick={commitSprintMinutes}
                        title="Apply & Reset Sprint Timer"
                        aria-label="Apply and reset sprint timer"
                      >
                        <RotateCcw size={13} />
                      </button>
                    </div>
                  </div>
                </div>

                <div className="settings-group">
                  <div className="settings-title">
                    Session Goal ·{" "}
                    <span style={{ fontWeight: 400, color: "var(--text-secondary)" }}>
                      {sessionWordsDelta >= 0 ? `+${sessionWordsDelta}` : sessionWordsDelta} /{" "}
                      {sessionTargetWords.toLocaleString()} words ({sessionPct}%)
                    </span>
                  </div>
                  <div className="session-goal-track" aria-hidden="true">
                    <div
                      className="session-goal-fill"
                      style={{ width: `${sessionPct}%` }}
                    />
                  </div>
                  <div className="session-goal-controls">
                    {[500, 1000, 1500, 2000].map((target) => (
                      <button
                        key={target}
                        type="button"
                        className={`tool-btn ${sessionTargetWords === target ? "active" : ""}`}
                        style={{ border: "1px solid var(--border-subtle)" }}
                        onClick={() => onUpdateSessionTarget(target)}
                      >
                        {target.toLocaleString()}
                      </button>
                    ))}
                    <div className="inline-num-field" title="Custom session word goal">
                      <input
                        type="number"
                        min={50}
                        max={100000}
                        step={50}
                        value={goalInput}
                        aria-label="Custom session word goal"
                        onChange={(e) => setGoalInput(e.target.value)}
                        onBlur={commitGoalWords}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") commitGoalWords();
                        }}
                      />
                      <span className="inline-num-unit">words</span>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {section === "format" && doc && kind && (
              <div className="settings-stack">
                {kind === "screenplay" ? (
                  <>
                    <div className="settings-group">
                      <div className="settings-title">Script Format Profile</div>
                      <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                        {(
                          [
                            ["screenplay", "Screenplay (WGA)"],
                            ["single_cam", "Single-Cam TV"],
                            ["stageplay", "Stageplay (Theater)"],
                            ["multicam", "Multi-Cam Sitcom"],
                            ["audio_drama", "Audio Drama / Podcast"],
                          ] as const
                        ).map(([id, label]) => (
                          <button
                            key={id}
                            className={`tool-btn ${scriptFormat === id ? "active" : ""}`}
                            style={{ border: "1px solid var(--border-subtle)" }}
                            onClick={() => onSetScriptFormat(id)}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="settings-group">
                      <div className="settings-title">Paper Size</div>
                      <div className="segmented" style={{ width: "fit-content" }}>
                        <button
                          className={paperSize === "us_letter" ? "active" : ""}
                          onClick={() => paperSize !== "us_letter" && onTogglePaperSize()}
                        >
                          US Letter (8.5 × 11 in)
                        </button>
                        <button
                          className={paperSize === "a4" ? "active" : ""}
                          onClick={() => paperSize !== "a4" && onTogglePaperSize()}
                        >
                          A4 (210 × 297 mm)
                        </button>
                      </div>
                    </div>

                    <div className="settings-group">
                      <div className="settings-title">Script Formatting</div>
                      <div className="settings-check-list">
                        <label className="settings-check-row">
                          <input type="checkbox" checked={showSceneNumbers} onChange={onToggleSceneNumbers} />
                          <div>
                            <strong>Show Scene Numbers</strong>
                            <span>Display left and right scene numbers in Page View</span>
                          </div>
                        </label>
                        <label className="settings-check-row">
                          <input type="checkbox" checked={autoContd} onChange={onToggleAutoContd} />
                          <div>
                            <strong>Auto Character (CONT&apos;D)</strong>
                            <span>Append (CONT&apos;D) when the same character speaks across action</span>
                          </div>
                        </label>
                        <label className="settings-check-row">
                          <input
                            type="checkbox"
                            checked={ghostSuggestions}
                            onChange={onToggleGhostSuggestions}
                          />
                          <div>
                            <strong>Inline Screenplay Suggestions</strong>
                            <span>Show subtle ghost completions for INT./EXT., times of day, and transitions (Tab or → to accept)</span>
                          </div>
                        </label>
                      </div>
                      <button
                        className="tool-btn"
                        style={{ width: "fit-content", border: "1px solid var(--border-subtle)", marginTop: 4 }}
                        onClick={() => {
                          onToggleDualDialogue();
                          onClose();
                        }}
                      >
                        Toggle Dual Dialogue at Cursor (Ctrl+Shift+D)
                      </button>
                    </div>
                  </>
                ) : kind === "panel" ? (
                  <div className="settings-group">
                    <div className="settings-title">Panel Script Format</div>
                    <div className="segmented" style={{ width: "fit-content" }}>
                      <button
                        className={(doc as PanelScriptDoc).format === "comic" ? "active" : ""}
                        onClick={() => onSetPanelFormat("comic")}
                      >
                        Print Comic (Page → Panel)
                      </button>
                      <button
                        className={(doc as PanelScriptDoc).format === "webtoon" ? "active" : ""}
                        onClick={() => onSetPanelFormat("webtoon")}
                      >
                        Webtoon (Vertical Scroll)
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    <div className="settings-group">
                      <div className="settings-title">Prose Format Profile</div>
                      <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                        {(
                          [
                            ["book", "Trade Book (6×9)"],
                            ["shunn", "Shunn Novel"],
                            ["short_story", "Short Story (Shunn)"],
                            ["web_novel", "Web Novel / Serial"],
                            ["flow", "Pageless Flow"],
                          ] as const
                        ).map(([id, label]) => (
                          <button
                            key={id}
                            className={`tool-btn ${novelLayout === id ? "active" : ""}`}
                            style={{ border: "1px solid var(--border-subtle)" }}
                            onClick={() => onSetNovelLayout(id)}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="settings-group">
                      <div className="settings-title">Typography</div>
                      <label className="settings-check-row">
                        <input type="checkbox" checked={dropCaps} onChange={onToggleDropCaps} />
                        <div>
                          <strong>Chapter Drop Caps</strong>
                          <span>Render decorative opening initials in Trade Book layout</span>
                        </div>
                      </label>
                    </div>
                  </>
                )}
              </div>
            )}

            {section === "revisions" && kind === "screenplay" && revisionState && (
              <div className="settings-stack">
                <div className="settings-group">
                  <div className="settings-title">Production Revision Tracking</div>
                  <div className="settings-check-list">
                    <label className="settings-check-row">
                      <input type="checkbox" checked={revisionState.enabled} onChange={onToggleRevisionMode} />
                      <div>
                        <strong>Enable Revision Mode</strong>
                        <span>Mark edited blocks with right-margin asterisks (*) in the active draft color</span>
                      </div>
                    </label>
                    <label className="settings-check-row">
                      <input type="checkbox" checked={revisionState.pages_locked} onChange={onToggleLockPages} />
                      <div>
                        <strong>
                          <Lock size={11} style={{ marginRight: 4, verticalAlign: "-1px" }} />
                          Lock Pages (A-Pages Mode)
                        </strong>
                        <span>Preserve locked page references and keep omitted scenes numbered</span>
                      </div>
                    </label>
                  </div>
                </div>

                <div className="settings-group">
                  <div className="settings-title">Active Revision Set</div>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                    {revisionState.sets.map((s) => {
                      const active = revisionState.active_set_id === s.id;
                      return (
                        <button
                          key={s.id}
                          className={`tool-btn ${active ? "active" : ""}`}
                          style={{
                            border: `1px solid ${active ? s.color : "var(--border-subtle)"}`,
                            gap: 7,
                          }}
                          onClick={() => onSelectRevisionSet(s.id)}
                        >
                          <span
                            style={{
                              width: 9,
                              height: 9,
                              borderRadius: "50%",
                              background: s.color,
                            }}
                          />
                          <span>{s.name}</span>
                        </button>
                      );
                    })}
                  </div>
                  <div style={{ fontSize: 12, color: "var(--text-muted)", marginTop: 4 }}>
                    {Object.keys(revisionState.revised_blocks).length} revised blocks ·{" "}
                    {revisionState.omitted_scene_ids.length} omitted scenes (saved in <code>.luminis.json</code>)
                  </div>
                </div>
              </div>
            )}

            {section === "metadata" && kind === "screenplay" && spDoc && (
              <div className="form-stack">
                <label className="field-label">
                  Title
                  <input className="field-input" value={getTitleField("Title")} onChange={(e) => setTitleField("Title", e.target.value)} />
                </label>
                <div className="settings-row-pair">
                  <label className="field-label">
                    Credit
                    <input className="field-input" value={getTitleField("Credit")} placeholder="Written by" onChange={(e) => setTitleField("Credit", e.target.value)} />
                  </label>
                  <label className="field-label">
                    Author(s)
                    <input className="field-input" value={getTitleField("Author")} onChange={(e) => setTitleField("Author", e.target.value)} />
                  </label>
                </div>
                <div className="settings-row-pair">
                  <label className="field-label">
                    Source
                    <input className="field-input" value={getTitleField("Source")} placeholder="Based on..." onChange={(e) => setTitleField("Source", e.target.value)} />
                  </label>
                  <label className="field-label">
                    Draft Date
                    <input className="field-input" value={getTitleField("Draft date")} onChange={(e) => setTitleField("Draft date", e.target.value)} />
                  </label>
                </div>
                <label className="field-label">
                  Contact
                  <textarea className="field-textarea" value={getTitleField("Contact")} onChange={(e) => setTitleField("Contact", e.target.value)} />
                </label>
              </div>
            )}

            {section === "metadata" && kind === "novel" && nvDoc && (
              <div className="form-stack">
                <label className="field-label">
                  Book Title
                  <input className="field-input" value={nvDoc.metadata.title} onChange={(e) => onUpdateNovelMetadata({ ...nvDoc.metadata, title: e.target.value })} />
                </label>
                <label className="field-label">
                  Subtitle
                  <input className="field-input" value={nvDoc.metadata.subtitle} onChange={(e) => onUpdateNovelMetadata({ ...nvDoc.metadata, subtitle: e.target.value })} />
                </label>
                <div className="settings-row-pair">
                  <label className="field-label">
                    Author
                    <input className="field-input" value={nvDoc.metadata.author} onChange={(e) => onUpdateNovelMetadata({ ...nvDoc.metadata, author: e.target.value })} />
                  </label>
                  <label className="field-label">
                    Shunn Surname
                    <input className="field-input" value={nvDoc.metadata.surname} placeholder="SURNAME" onChange={(e) => onUpdateNovelMetadata({ ...nvDoc.metadata, surname: e.target.value })} />
                  </label>
                </div>
                <label className="field-label">
                  Manuscript Target Words
                  <input
                    className="field-input"
                    type="number"
                    min={0}
                    value={nvDoc.metadata.target_words ?? ""}
                    onChange={(e) =>
                      onUpdateNovelMetadata({
                        ...nvDoc.metadata,
                        target_words: e.target.value ? Number(e.target.value) : null,
                      })
                    }
                  />
                </label>
              </div>
            )}

            {section === "updates" && (
              <div className="settings-stack">
                <div className="settings-group">
                  <div className="update-header-row">
                    <div>
                      <div className="settings-title" style={{ marginBottom: 2 }}>
                        Luminis Prosa v{updater.currentVersion}
                      </div>
                      <div className="update-sub-text">
                        Connected to GitHub Releases ({LUMINIS_GITHUB_REPO})
                      </div>
                    </div>
                    <button
                      type="button"
                      className="tool-btn"
                      style={{ border: "1px solid var(--border-subtle)" }}
                      disabled={
                        updater.status === "checking" ||
                        updater.status === "downloading" ||
                        updater.status === "installing"
                      }
                      onClick={() =>
                        void updater.checkNow({
                          silent: false,
                          showBanner: false,
                        })
                      }
                    >
                      {updater.status === "checking" ? (
                        <Loader2 size={13} className="update-spin" />
                      ) : (
                        <RefreshCw size={13} />
                      )}
                      <span>
                        {updater.status === "checking"
                          ? "Checking..."
                          : "Check for Updates"}
                      </span>
                    </button>
                  </div>

                  <label className="settings-check-row" style={{ marginTop: 4 }}>
                    <input
                      type="checkbox"
                      checked={updater.autoCheck}
                      onChange={(e) => updater.setAutoCheck(e.target.checked)}
                    />
                    <div>
                      <strong>Automatic Update Checks</strong>
                      <span>Check GitHub Releases on startup and notify when a newer build is published</span>
                    </div>
                  </label>

                  <div className="update-meta-row">
                    <span>
                      {updater.lastCheckedAt
                        ? `Last checked ${new Date(updater.lastCheckedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`
                        : "Not checked yet this session"}
                    </span>
                    <button
                      type="button"
                      className="update-link-btn"
                      onClick={updater.openReleasesPage}
                    >
                      <span>View Releases on GitHub</span>
                      <ExternalLink size={11} />
                    </button>
                  </div>
                </div>

                {updater.status === "up-to-date" && (
                  <div className="settings-group update-status-card is-ok">
                    <div className="update-status-head">
                      <CheckCircle2 size={15} className="update-ok-icon" />
                      <strong>You are up to date</strong>
                    </div>
                    <div className="update-sub-text">
                      Luminis Prosa v{updater.currentVersion} is the latest release.
                      {updater.note ? ` ${updater.note}` : ""}
                    </div>
                  </div>
                )}

                {updater.status === "error" && updater.error && (
                  <div className="settings-group update-status-card is-error">
                    <div className="update-status-head">
                      <AlertCircle size={15} className="update-err-icon" />
                      <strong>Update check failed</strong>
                    </div>
                    <div className="update-sub-text">{updater.error}</div>
                  </div>
                )}

                {updater.updateInfo && (
                  <div className="settings-group update-status-card is-available">
                    <div className="update-header-row">
                      <div>
                        <div className="settings-title" style={{ marginBottom: 2 }}>
                          Version {updater.updateInfo.version} Available
                        </div>
                        <div className="update-sub-text">
                          {updater.updateInfo.mode === "native"
                            ? "Signed installer ready for in-app update"
                            : "Available to download from GitHub Releases"}
                          {updater.updateInfo.date
                            ? ` · ${new Date(updater.updateInfo.date).toLocaleDateString()}`
                            : ""}
                        </div>
                      </div>
                      <button
                        type="button"
                        className="update-btn-primary"
                        disabled={
                          updater.status === "downloading" ||
                          updater.status === "installing"
                        }
                        onClick={() => void updater.installOrDownload()}
                      >
                        {updater.status === "downloading" ||
                        updater.status === "installing" ? (
                          <Loader2 size={13} className="update-spin" />
                        ) : updater.updateInfo.mode === "native" ? (
                          <Download size={13} />
                        ) : (
                          <ExternalLink size={13} />
                        )}
                        <span>
                          {updater.status === "installing"
                            ? "Restarting..."
                            : updater.status === "downloading"
                              ? "Downloading..."
                              : updater.updateInfo.mode === "native"
                                ? "Install & Restart"
                                : "Open GitHub Release"}
                        </span>
                      </button>
                    </div>

                    {(updater.status === "downloading" ||
                      updater.status === "installing") && (
                      <div className="update-progress-wrap">
                        <div className="update-progress-track">
                          <div
                            className={`update-progress-fill ${updater.progress === null ? "is-indeterminate" : ""}`}
                            style={
                              updater.progress !== null
                                ? { width: `${updater.progress}%` }
                                : undefined
                            }
                          />
                        </div>
                        <div className="update-progress-meta">
                          <span>
                            {updater.status === "installing"
                              ? "Applying update and restarting Luminis Prosa..."
                              : updater.progress !== null
                                ? `Downloading package... ${updater.progress}%`
                                : "Downloading package..."}
                          </span>
                          {updater.totalBytes ? (
                            <span>
                              {formatBytes(updater.downloadedBytes)} /{" "}
                              {formatBytes(updater.totalBytes)}
                            </span>
                          ) : null}
                        </div>
                      </div>
                    )}

                    {updater.updateInfo.notes && (
                      <pre className="update-notes-box">
                        {updater.updateInfo.notes}
                      </pre>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
