import { useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties } from "react";
import {
  ChevronDown,
  Circle,
  Diamond,
  Download,
  Film,
  FlipHorizontal2,
  FlipVertical2,
  Gauge,
  Hexagon,
  LayoutGrid,
  Minus,
  MoveUpRight,
  PanelBottom,
  PanelRight,
  RectangleHorizontal,
  RotateCcw,
  SlidersHorizontal,
  Square,
  Star,
  Trash2,
  Triangle,
  Video,
} from "lucide-react";
import {
  BRUSH_PRESETS,
  evaluatePanelCamera,
  findExactKeyframe,
  flipStrokeAround,
  getBrushPreset,
  getCombinedBounds,
} from "../canvas";
import { drawStroke } from "../canvas/strokeEngine";
import {
  boardActions,
  flattenPanels,
  useBoardStore,
} from "../store/useBoardStore";
import type { BrushPreset, CameraEasing, ShapeKind, Stroke } from "../types/board";
import {
  PANEL_LABELS,
  WORKSPACE_PRESETS,
  type PanelId,
  type WorkspaceLayoutState,
} from "../types/workspaceLayout";
import { BoardLogo } from "./BoardLogo";
import type { ExportTab } from "./BoardExportModal";
import type { ImageExportScope } from "../export";
import type { SettingsTab } from "./BoardSettingsModal";
import { ColorWheel } from "./ColorWheel";

type MenuKey = "file" | "edit" | "scene" | "view" | "window" | null;

const SHAPE_ITEMS: { id: ShapeKind; label: string; icon: typeof Square }[] = [
  { id: "rect", label: "Rect", icon: Square },
  { id: "roundedRect", label: "Rounded", icon: RectangleHorizontal },
  { id: "ellipse", label: "Ellipse", icon: Circle },
  { id: "line", label: "Line", icon: Minus },
  { id: "arrow", label: "Arrow", icon: MoveUpRight },
  { id: "triangle", label: "Triangle", icon: Triangle },
  { id: "polygon", label: "Polygon", icon: Hexagon },
  { id: "star", label: "Star", icon: Star },
];

interface TopToolbarProps {
  onOpenSettings: (tab?: SettingsTab) => void;
  onOpenExport: (tab?: ExportTab, imageScope?: ImageExportScope) => void;
  onSaveProject: (saveAs?: boolean) => void;
  onSaveUnpackedFolder: () => void;
  onOpenProjectFile: () => void;
  onOpenProjectFolder: () => void;
  onInsertImage: () => void;
  onCheckUpdates: () => void;
  updateAvailable?: boolean;
  workspaceLayout?: WorkspaceLayoutState;
  onTogglePanel?: (panelId: PanelId) => void;
  onApplyWorkspacePreset?: (presetName: string) => void;
  onResetWorkspaceLayout?: () => void;
}

function PresetPreviewCanvas({ preset }: { preset: BrushPreset }) {
  const ref = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    const themePrimary =
      typeof window !== "undefined"
        ? getComputedStyle(document.documentElement)
            .getPropertyValue("--text-primary")
            .trim() || "#ece8df"
        : "#ece8df";

    const previewStroke: Stroke = {
      id: `preview-${preset.id}`,
      kind: "brush",
      presetId: preset.id,
      color: preset.defaultColor ?? themePrimary,
      size: Math.min(18, Math.max(2.5, preset.size * 0.72)),
      opacity: preset.opacity,
      taper: preset.taper,
      pressureSize: preset.pressureSize,
      cap: preset.cap,
      texture: preset.texture,
      points: [
        { x: 10, y: 16, pressure: 0.25 },
        { x: 34, y: 8, pressure: 0.8 },
        { x: 64, y: 18, pressure: 0.9 },
        { x: 94, y: 10, pressure: 0.55 },
        { x: 112, y: 14, pressure: 0.2 },
      ],
    };
    drawStroke(ctx, previewStroke, true);
  }, [preset]);

  return <canvas ref={ref} width={122} height={24} className="preset-preview" />;
}

export function TopToolbar({
  onOpenSettings,
  onOpenExport,
  onSaveProject,
  onSaveUnpackedFolder,
  onOpenProjectFile,
  onOpenProjectFolder,
  onInsertImage,
  onCheckUpdates,
  updateAvailable = false,
  workspaceLayout,
  onTogglePanel,
  onApplyWorkspacePreset,
  onResetWorkspaceLayout,
}: TopToolbarProps) {
  const project = useBoardStore((s) => s.project);
  const activePanelId = useBoardStore((s) => s.activePanelId);
  const activeLayerId = useBoardStore((s) => s.activeLayerId);
  const selectedStrokeIds = useBoardStore((s) => s.selectedStrokeIds);
  const clipboardCount = useBoardStore((s) => s.clipboardStrokes.length);
  const playheadFrame = useBoardStore((s) => s.playheadFrame);
  const brush = useBoardStore((s) => s.brush);
  const shape = useBoardStore((s) => s.shape);
  const onionSkin = useBoardStore((s) => s.onionSkin);
  const guides = useBoardStore((s) => s.guides);
  const cameraViewMode = useBoardStore((s) => s.cameraViewMode);
  const workspaceView = useBoardStore((s) => s.workspaceView);
  const layout = useBoardStore((s) => s.layout);
  const canUndo = useBoardStore((s) => s.past.length > 0);
  const canRedo = useBoardStore((s) => s.future.length > 0);

  const [openMenu, setOpenMenu] = useState<MenuKey>(null);
  const [presetOpen, setPresetOpen] = useState(false);
  const [colorOpen, setColorOpen] = useState(false);
  const [fillColorOpen, setFillColorOpen] = useState(false);

  const rootRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpenMenu(null);
        setPresetOpen(false);
        setColorOpen(false);
        setFillColorOpen(false);
      }
    };
    window.addEventListener("mousedown", onDown);
    return () => window.removeEventListener("mousedown", onDown);
  }, []);

  const flattened = useMemo(() => flattenPanels(project), [project]);
  const activeEntry = useMemo(
    () => flattened.find((f) => f.panel.id === activePanelId) ?? flattened[0],
    [flattened, activePanelId]
  );
  const activePanel = activeEntry?.panel ?? null;
  const activeLayer =
    activePanel?.layers.find((l) => l.id === activeLayerId) ?? null;

  const localFrame = activeEntry
    ? Math.max(
        0,
        Math.min(
          activeEntry.panel.durationFrames - 1,
          playheadFrame - activeEntry.startFrame
        )
      )
    : 0;

  const currentCamera = useMemo(
    () => evaluatePanelCamera(activePanel, localFrame),
    [activePanel, localFrame]
  );
  const exactKf = useMemo(
    () => findExactKeyframe(activePanel, localFrame),
    [activePanel, localFrame]
  );

  const selectedStrokes = useMemo(() => {
    if (!activeLayer || selectedStrokeIds.length === 0) return [];
    const set = new Set(selectedStrokeIds);
    return activeLayer.strokes.filter((s) => set.has(s.id));
  }, [activeLayer, selectedStrokeIds]);

  const selectionBounds = useMemo(
    () => getCombinedBounds(selectedStrokes),
    [selectedStrokes]
  );

  const activePreset = getBrushPreset(brush.presetId);

  const exportProjectJson = () => {
    const blob = new Blob([JSON.stringify(project, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${project.title.replace(/[^a-z0-9-_]+/gi, "_") || "storyboard"}.lboard.json`;
    a.click();
    URL.revokeObjectURL(url);
    setOpenMenu(null);
  };

  const handleFlipSelected = (axis: "horizontal" | "vertical") => {
    if (!selectionBounds) return;
    const cx = selectionBounds.x + selectionBounds.width * 0.5;
    const cy = selectionBounds.y + selectionBounds.height * 0.5;
    boardActions.transformSelectedStrokes(
      (s) => flipStrokeAround(s, axis, cx, cy),
      true
    );
  };

  const updateCameraField = (patch: Partial<typeof currentCamera>) => {
    if (!activePanel) return;
    boardActions.upsertCameraKeyframe(
      activePanel.id,
      localFrame,
      { ...currentCamera, ...patch },
      exactKf?.easing ?? "linear",
      true
    );
  };

  const runMenuAction = (fn: () => void) => {
    fn();
    setOpenMenu(null);
  };

  return (
    <header ref={rootRef} className="ps-topbar">
      {/* Row 1: Streamlined Menu Bar + Title + View Switch + Settings */}
      <div className="ps-menubar">
        <div className="ps-menu-left">
          <div className="ps-brand">
            <BoardLogo size={16} className="brand-icon" />
            <span>Luminis Board</span>
          </div>

          <nav className="ps-menus" aria-label="Application Menu">
            {/* FILE */}
            <div className="ps-menu-item">
              <button
                type="button"
                className={`ps-menu-trigger ${openMenu === "file" ? "is-open" : ""}`}
                onClick={() => setOpenMenu(openMenu === "file" ? null : "file")}
              >
                File
              </button>
              {openMenu === "file" && (
                <div className="ps-dropdown">
                  <button
                    type="button"
                    onClick={() =>
                      runMenuAction(() => boardActions.setShowWelcome(true))
                    }
                  >
                    <span>Welcome / New Storyboard...</span>
                  </button>
                  <div className="ps-drop-sep" />
                  <button
                    type="button"
                    onClick={() => runMenuAction(() => onSaveProject(false))}
                  >
                    <span>Save Project (.lboard)</span>
                    <kbd>Ctrl+S</kbd>
                  </button>
                  <button
                    type="button"
                    onClick={() => runMenuAction(() => onSaveProject(true))}
                  >
                    <span>Save Project As...</span>
                    <kbd>Ctrl+Shift+S</kbd>
                  </button>
                  <button
                    type="button"
                    onClick={() => runMenuAction(onOpenProjectFile)}
                  >
                    <span>Open Project (.lboard)...</span>
                    <kbd>Ctrl+O</kbd>
                  </button>
                  <div className="ps-drop-sep" />
                  <button
                    type="button"
                    onClick={() => runMenuAction(onInsertImage)}
                  >
                    <span>Insert Image...</span>
                    <kbd>Ctrl+Shift+I</kbd>
                  </button>
                  <div className="ps-drop-sep" />
                  <button
                    type="button"
                    onClick={() => runMenuAction(() => onOpenExport("pdf"))}
                  >
                    <span>Export Storyboard PDF...</span>
                    <kbd>Ctrl+E</kbd>
                  </button>
                  <button
                    type="button"
                    onClick={() => runMenuAction(() => onOpenExport("mp4"))}
                  >
                    <span>Export MP4 Video...</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      runMenuAction(() => onOpenExport("images", "all"))
                    }
                  >
                    <span>Export PNG / JPG Panels...</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      runMenuAction(() => onOpenExport("images", "active"))
                    }
                  >
                    <span>Export Active Panel (PNG/JPG)...</span>
                  </button>
                  <div className="ps-drop-sep" />
                  <button
                    type="button"
                    onClick={() => runMenuAction(onSaveUnpackedFolder)}
                  >
                    <span>Save Unpacked OTIO Folder...</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => runMenuAction(onOpenProjectFolder)}
                  >
                    <span>Open Unpacked OTIO Folder...</span>
                  </button>
                  <button type="button" onClick={exportProjectJson}>
                    <span>Save JSON Backup (.lboard.json)</span>
                  </button>
                  <div className="ps-drop-sep" />
                  <button
                    type="button"
                    onClick={() =>
                      runMenuAction(() => onOpenSettings("project"))
                    }
                  >
                    <span>Project Settings...</span>
                    <kbd>Ctrl+,</kbd>
                  </button>
                  <button
                    type="button"
                    onClick={() => runMenuAction(onCheckUpdates)}
                  >
                    <span>Check for Updates...</span>
                  </button>
                </div>
              )}
            </div>

            {/* EDIT */}
            <div className="ps-menu-item">
              <button
                type="button"
                className={`ps-menu-trigger ${openMenu === "edit" ? "is-open" : ""}`}
                onClick={() => setOpenMenu(openMenu === "edit" ? null : "edit")}
              >
                Edit
              </button>
              {openMenu === "edit" && (
                <div className="ps-dropdown">
                  <button
                    type="button"
                    disabled={!canUndo}
                    onClick={() => runMenuAction(() => boardActions.undo())}
                  >
                    <span>Undo</span>
                    <kbd>Ctrl+Z</kbd>
                  </button>
                  <button
                    type="button"
                    disabled={!canRedo}
                    onClick={() => runMenuAction(() => boardActions.redo())}
                  >
                    <span>Redo</span>
                    <kbd>Ctrl+Shift+Z</kbd>
                  </button>
                  <div className="ps-drop-sep" />
                  <button
                    type="button"
                    disabled={selectedStrokeIds.length === 0}
                    onClick={() =>
                      runMenuAction(() => boardActions.cutSelectedStrokes())
                    }
                  >
                    <span>Cut Strokes</span>
                    <kbd>Ctrl+X</kbd>
                  </button>
                  <button
                    type="button"
                    disabled={selectedStrokeIds.length === 0}
                    onClick={() =>
                      runMenuAction(() => boardActions.copySelectedStrokes())
                    }
                  >
                    <span>Copy Strokes</span>
                    <kbd>Ctrl+C</kbd>
                  </button>
                  <button
                    type="button"
                    disabled={clipboardCount === 0}
                    onClick={() =>
                      runMenuAction(() => boardActions.pasteStrokes(0))
                    }
                  >
                    <span>Paste Strokes</span>
                    <kbd>Ctrl+V</kbd>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      runMenuAction(() =>
                        boardActions.selectAllStrokesOnActiveLayer()
                      )
                    }
                  >
                    <span>Select All on Layer</span>
                    <kbd>Ctrl+A</kbd>
                  </button>
                  <div className="ps-drop-sep" />
                  <button
                    type="button"
                    disabled={!activeLayer}
                    onClick={() =>
                      runMenuAction(
                        () =>
                          activePanel &&
                          activeLayer &&
                          boardActions.clearLayer(activePanel.id, activeLayer.id)
                      )
                    }
                  >
                    <span>Clear Active Layer</span>
                  </button>
                </div>
              )}
            </div>

            {/* SCENE */}
            <div className="ps-menu-item">
              <button
                type="button"
                className={`ps-menu-trigger ${openMenu === "scene" ? "is-open" : ""}`}
                onClick={() =>
                  setOpenMenu(openMenu === "scene" ? null : "scene")
                }
              >
                Scene
              </button>
              {openMenu === "scene" && (
                <div className="ps-dropdown">
                  <button
                    type="button"
                    onClick={() =>
                      runMenuAction(() => boardActions.addSceneAfterActive())
                    }
                  >
                    <span>New Scene After Active</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      runMenuAction(() =>
                        boardActions.splitSceneAtPanel(activePanelId)
                      )
                    }
                  >
                    <span>Start New Scene at Active Panel</span>
                  </button>
                  <button
                    type="button"
                    disabled={
                      !activeEntry ||
                      project.scenes.findIndex(
                        (s) => s.id === activeEntry.sceneId
                      ) <= 0
                    }
                    onClick={() =>
                      runMenuAction(
                        () =>
                          activeEntry &&
                          boardActions.mergeSceneWithPrevious(
                            activeEntry.sceneId
                          )
                      )
                    }
                  >
                    <span>Merge Scene with Previous</span>
                  </button>
                  <div className="ps-drop-sep" />
                  <button
                    type="button"
                    onClick={() =>
                      runMenuAction(() => boardActions.addPanelAfterActive())
                    }
                  >
                    <span>New Panel After Active</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      runMenuAction(() => boardActions.duplicateActivePanel())
                    }
                  >
                    <span>Duplicate Panel</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      runMenuAction(() => boardActions.splitPanelAtPlayhead())
                    }
                  >
                    <span>Split Panel at Playhead</span>
                    <kbd>Ctrl+B</kbd>
                  </button>
                  <div className="ps-drop-sep" />
                  <button
                    type="button"
                    onClick={() =>
                      runMenuAction(
                        () =>
                          activePanel &&
                          boardActions.upsertCameraKeyframe(
                            activePanel.id,
                            localFrame,
                            currentCamera,
                            "linear",
                            true
                          )
                      )
                    }
                  >
                    <span>Add Camera Keyframe</span>
                    <kbd>F6</kbd>
                  </button>
                </div>
              )}
            </div>

            {/* VIEW */}
            <div className="ps-menu-item">
              <button
                type="button"
                className={`ps-menu-trigger ${openMenu === "view" ? "is-open" : ""}`}
                onClick={() => setOpenMenu(openMenu === "view" ? null : "view")}
              >
                View
              </button>
              {openMenu === "view" && (
                <div className="ps-dropdown">
                  <button
                    type="button"
                    onClick={() =>
                      runMenuAction(() => boardActions.toggleWorkspaceView())
                    }
                  >
                    <span>
                      {workspaceView === "wall"
                        ? "Switch to Timeline View"
                        : "Switch to Wall View"}
                    </span>
                    <kbd>Shift+W</kbd>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      runMenuAction(() => boardActions.toggleCameraViewMode())
                    }
                  >
                    <span>
                      {cameraViewMode === "camera" ? "✓ " : ""}Camera View Preview
                    </span>
                    <kbd>Tab</kbd>
                  </button>
                  <div className="ps-drop-sep" />
                  <button
                    type="button"
                    onClick={() =>
                      runMenuAction(() => boardActions.triggerViewport("fit"))
                    }
                  >
                    <span>Fit Artboard</span>
                    <kbd>Ctrl+0</kbd>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      runMenuAction(() => boardActions.triggerViewport("flipH"))
                    }
                  >
                    <span>Flip / Mirror Canvas</span>
                    <kbd>F</kbd>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      runMenuAction(() => boardActions.setTool("rotate"))
                    }
                  >
                    <span>Rotate Canvas Tool</span>
                    <kbd>R</kbd>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      runMenuAction(() =>
                        boardActions.triggerViewport("resetView")
                      )
                    }
                  >
                    <span>Reset View</span>
                    <kbd>Shift+0</kbd>
                  </button>
                  <div className="ps-drop-sep" />
                  <button
                    type="button"
                    onClick={() =>
                      runMenuAction(() => boardActions.toggleOnionSkin())
                    }
                  >
                    <span>{onionSkin.enabled ? "✓ " : ""}Onion Skin</span>
                    <kbd>O</kbd>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      runMenuAction(() => boardActions.toggleGuide("safeFrames"))
                    }
                  >
                    <span>{guides.safeFrames ? "✓ " : ""}Safe Guides</span>
                    <kbd>G</kbd>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      runMenuAction(() =>
                        boardActions.toggleGuide("ruleOfThirds")
                      )
                    }
                  >
                    <span>{guides.ruleOfThirds ? "✓ " : ""}Rule of Thirds</span>
                    <kbd>Shift+G</kbd>
                  </button>
                  <div className="ps-drop-sep" />
                  <button
                    type="button"
                    onClick={() =>
                      runMenuAction(() => onOpenSettings("shortcuts"))
                    }
                  >
                    <span>Keyboard Shortcuts</span>
                    <kbd>?</kbd>
                  </button>
                </div>
              )}
            </div>

            {/* WINDOW */}
            <div className="ps-menu-item">
              <button
                type="button"
                className={`ps-menu-trigger ${openMenu === "window" ? "is-open" : ""}`}
                onClick={() => setOpenMenu(openMenu === "window" ? null : "window")}
              >
                Window
              </button>
              {openMenu === "window" && (
                <div className="ps-dropdown">
                  {(Object.keys(PANEL_LABELS) as PanelId[]).map((pid) => {
                    const isVisible = Boolean(
                      workspaceLayout?.groups.some((g) => g.panels.includes(pid))
                    );
                    return (
                      <button
                        key={pid}
                        type="button"
                        onClick={() => runMenuAction(() => onTogglePanel?.(pid))}
                      >
                        <span>
                          {isVisible ? "✓ " : ""}
                          {PANEL_LABELS[pid]}
                        </span>
                      </button>
                    );
                  })}
                  <div className="ps-drop-sep" />
                  {Object.keys(WORKSPACE_PRESETS).map((presetName) => (
                    <button
                      key={presetName}
                      type="button"
                      onClick={() =>
                        runMenuAction(() => onApplyWorkspacePreset?.(presetName))
                      }
                    >
                      <span>
                        {workspaceLayout?.presetName === presetName ? "✓ " : ""}
                        Workspace: {presetName}
                      </span>
                    </button>
                  ))}
                  <div className="ps-drop-sep" />
                  <button
                    type="button"
                    onClick={() =>
                      runMenuAction(() => onResetWorkspaceLayout?.())
                    }
                  >
                    <span>Reset Workspace Layout</span>
                  </button>
                </div>
              )}
            </div>
          </nav>
        </div>

        <input
          type="text"
          className="ps-project-title"
          value={project.title}
          onChange={(e) => boardActions.setProjectTitle(e.target.value)}
          aria-label="Project Title"
        />

        <div className="ps-menu-right">
          <div
            className="seg-control seg-sliding compact"
            role="tablist"
            aria-label="Workspace View"
            style={
              {
                "--seg-count": 2,
                "--seg-idx": workspaceView === "timeline" ? 0 : 1,
              } as CSSProperties
            }
          >
            <span className="segmented-thumb" aria-hidden="true" />
            <button
              type="button"
              role="tab"
              aria-selected={workspaceView === "timeline"}
              className={workspaceView === "timeline" ? "is-active" : ""}
              title="Timeline View (Shift+W)"
              onClick={() => boardActions.setWorkspaceView("timeline")}
            >
              <Film size={12} />
              <span>Timeline</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={workspaceView === "wall"}
              className={workspaceView === "wall" ? "is-active" : ""}
              title="Storyboard Wall View (Shift+W)"
              onClick={() => boardActions.setWorkspaceView("wall")}
            >
              <LayoutGrid size={12} />
              <span>Wall</span>
            </button>
          </div>

          <div className="dock-toggle-group" aria-label="Toggle Panels">
            {workspaceView === "timeline" && (
              <button
                type="button"
                className={`dock-toggle-btn ${layout.showTimeline ? "is-active" : ""}`}
                title="Toggle Timeline (Shift+T)"
                onClick={() =>
                  boardActions.togglePanelVisibility("showTimeline")
                }
              >
                <PanelBottom size={13} />
              </button>
            )}
            <button
              type="button"
              className={`dock-toggle-btn ${layout.showInspector ? "is-active" : ""}`}
              title="Toggle Inspector (Shift+I)"
              onClick={() =>
                boardActions.togglePanelVisibility("showInspector")
              }
            >
              <PanelRight size={13} />
            </button>
          </div>

          <button
            type="button"
            className="tl-btn primary top-export-btn"
            title="Export PDF, MP4, or PNG/JPG Panels (Ctrl+E)"
            onClick={() => onOpenExport("pdf")}
          >
            <Download size={12} />
            <span>Export</span>
          </button>

          <button
            type="button"
            className="ps-help-btn icon-btn-badged"
            title={
              updateAvailable
                ? "Studio Settings · Update Available (Ctrl+,)"
                : "Studio Settings (Ctrl+,)"
            }
            onClick={() => onOpenSettings(updateAvailable ? "updates" : "appearance")}
          >
            <SlidersHorizontal size={13} />
            {updateAvailable && <span className="icon-btn-dot" aria-hidden="true" />}
          </button>
        </div>
      </div>

      {/* Row 2: Focused, Uncluttered Context Options Bar (Timeline View only) */}
      {workspaceView === "timeline" && (
      <div className="ps-options-bar">
        {/* ---- BRUSH OPTIONS ---- */}
        {brush.tool === "brush" && (
          <>
            <div className="opt-popover-anchor">
              <button
                type="button"
                className="opt-preset-trigger"
                onClick={() => {
                  setPresetOpen((o) => !o);
                  setColorOpen(false);
                }}
              >
                <span
                  className="opt-size-dot"
                  style={{
                    width: Math.max(5, Math.min(13, brush.size * 0.5)),
                    height: Math.max(5, Math.min(13, brush.size * 0.5)),
                    backgroundColor: brush.color,
                  }}
                />
                <span>{activePreset.name}</span>
                <ChevronDown size={12} />
              </button>

              {presetOpen && (
                <div className="floating-popover preset-popover">
                  <div className="popover-header">
                    <span>Brush Presets</span>
                  </div>
                  <div className="preset-list">
                    {BRUSH_PRESETS.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        className={`preset-item ${brush.presetId === p.id ? "is-active" : ""}`}
                        onClick={() => {
                          boardActions.applyBrushPreset(p.id);
                          setPresetOpen(false);
                        }}
                      >
                        <div className="preset-item-top">
                          <span className="preset-name">{p.name}</span>
                          <span className="preset-meta">
                            {p.size}px · {Math.round(p.opacity * 100)}%
                          </span>
                        </div>
                        <PresetPreviewCanvas preset={p} />
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <div className="opt-popover-anchor">
              <button
                type="button"
                className="opt-color-trigger"
                title="Color Wheel"
                onClick={() => {
                  setColorOpen((o) => !o);
                  setPresetOpen(false);
                }}
              >
                <span
                  className="opt-color-chip"
                  style={{ backgroundColor: brush.color }}
                />
                <span className="opt-color-hex">{brush.color}</span>
              </button>

              {colorOpen && (
                <div className="floating-popover color-popover">
                  <ColorWheel
                    color={brush.color}
                    onChange={(hex) => boardActions.setBrushColor(hex)}
                  />
                </div>
              )}
            </div>

            <div className="opt-sep" />

            <div className="opt-slider">
              <span>Size</span>
              <input
                type="range"
                min={1}
                max={80}
                value={brush.size}
                onChange={(e) =>
                  boardActions.setBrushSize(Number(e.target.value))
                }
              />
              <span className="opt-num">{brush.size}px</span>
            </div>

            <div className="opt-slider">
              <span>Opacity</span>
              <input
                type="range"
                min={5}
                max={100}
                value={Math.round(brush.opacity * 100)}
                onChange={(e) =>
                  boardActions.setBrushOpacity(Number(e.target.value) / 100)
                }
              />
              <span className="opt-num">{Math.round(brush.opacity * 100)}%</span>
            </div>

            <div className="opt-slider">
              <span>Smooth</span>
              <input
                type="range"
                min={0}
                max={100}
                value={brush.smoothing}
                onChange={(e) =>
                  boardActions.setBrushSmoothing(Number(e.target.value))
                }
              />
              <span className="opt-num">{brush.smoothing}%</span>
            </div>

            <div className="opt-slider">
              <span>Stabilizer</span>
              <input
                type="range"
                min={0}
                max={100}
                value={brush.stabilizer ?? 0}
                onChange={(e) =>
                  boardActions.setBrushStabilizer(Number(e.target.value))
                }
              />
              <span className="opt-num">{brush.stabilizer ?? 0}%</span>
            </div>

            {(brush.stabilizer ?? 0) > 0 && (
              <button
                type="button"
                className={`opt-toggle-btn ${brush.stabilizerMode === "string" ? "is-active" : ""}`}
                title="Toggle Stabilizer Mode (Weighted vs Lazy String)"
                onClick={() =>
                  boardActions.setBrushStabilizerMode(
                    brush.stabilizerMode === "string" ? "weighted" : "string"
                  )
                }
              >
                <span>{brush.stabilizerMode === "string" ? "String" : "Weighted"}</span>
              </button>
            )}

            <div className="opt-slider">
              <span>Taper</span>
              <input
                type="range"
                min={0}
                max={100}
                value={Math.round(brush.taper * 100)}
                onChange={(e) =>
                  boardActions.setBrushTaper(Number(e.target.value) / 100)
                }
              />
              <span className="opt-num">{Math.round(brush.taper * 100)}%</span>
            </div>

            <button
              type="button"
              className={`opt-toggle-btn ${brush.pressureSize ? "is-active" : ""}`}
              title="Pressure / Velocity Controls Width"
              onClick={() => boardActions.togglePressureSize()}
            >
              <Gauge size={13} />
              <span>Pressure</span>
            </button>
          </>
        )}

        {/* ---- LASSO FILL OPTIONS ---- */}
        {brush.tool === "lassoFill" && (
          <>
            <span className="opt-label">Lasso Fill:</span>
            <div className="opt-slider">
              <span>Opacity</span>
              <input
                type="range"
                min={5}
                max={100}
                value={Math.round(brush.opacity * 100)}
                onChange={(e) =>
                  boardActions.setBrushOpacity(Number(e.target.value) / 100)
                }
              />
              <span className="opt-num">{Math.round(brush.opacity * 100)}%</span>
            </div>
            <div className="opt-sep" />
            <div className="opt-slider" title="Lasso contour smoothing">
              <span>Smooth</span>
              <input
                type="range"
                min={0}
                max={100}
                value={Math.round(brush.smoothing)}
                onChange={(e) =>
                  boardActions.setBrushSmoothing(Number(e.target.value))
                }
              />
              <span className="opt-num">{Math.round(brush.smoothing)}%</span>
            </div>
          </>
        )}

        {/* ---- SHAPE TOOL OPTIONS ---- */}
        {brush.tool === "shape" && (
          <>
            <div className="shape-picker-group" role="group" aria-label="Shape Type">
              {SHAPE_ITEMS.map((item) => {
                const Icon = item.icon;
                const active = shape.kind === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    className={`opt-toggle-btn ${active ? "is-active" : ""}`}
                    title={`${item.label} Shape`}
                    onClick={() => boardActions.setShapeKind(item.id)}
                  >
                    <Icon size={12} />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </div>

            <div className="opt-sep" />

            <div className="opt-popover-anchor">
              <button
                type="button"
                className="opt-color-trigger"
                title="Stroke Color"
                onClick={() => {
                  setColorOpen((o) => !o);
                  setFillColorOpen(false);
                }}
              >
                <span
                  className="opt-color-chip"
                  style={{ backgroundColor: brush.color }}
                />
                <span>Stroke</span>
              </button>
              {colorOpen && (
                <div className="floating-popover color-popover">
                  <ColorWheel
                    color={brush.color}
                    onChange={(hex) => boardActions.setBrushColor(hex, false)}
                  />
                </div>
              )}
            </div>

            <div className="opt-slider">
              <span>Width</span>
              <input
                type="range"
                min={1}
                max={60}
                value={Math.min(60, Math.round(brush.size))}
                onChange={(e) =>
                  boardActions.setBrushSize(Number(e.target.value), false)
                }
              />
              <span className="opt-num">{Math.round(brush.size)}px</span>
            </div>

            <div className="opt-slider">
              <span>Opacity</span>
              <input
                type="range"
                min={5}
                max={100}
                value={Math.round(brush.opacity * 100)}
                onChange={(e) =>
                  boardActions.setBrushOpacity(Number(e.target.value) / 100, false)
                }
              />
              <span className="opt-num">{Math.round(brush.opacity * 100)}%</span>
            </div>

            {shape.kind !== "line" && (
              <>
                <div className="opt-sep" />
                <button
                  type="button"
                  className={`opt-toggle-btn ${shape.fillEnabled ? "is-active" : ""}`}
                  title="Toggle Shape Fill"
                  onClick={() => boardActions.toggleShapeFill(false)}
                >
                  <span>Fill</span>
                </button>
                {shape.fillEnabled && (
                  <div className="opt-popover-anchor">
                    <button
                      type="button"
                      className="opt-color-trigger"
                      title="Fill Color"
                      onClick={() => {
                        setFillColorOpen((o) => !o);
                        setColorOpen(false);
                      }}
                    >
                      <span
                        className="opt-color-chip"
                        style={{ backgroundColor: shape.fillColor }}
                      />
                    </button>
                    {fillColorOpen && (
                      <div className="floating-popover color-popover">
                        <ColorWheel
                          color={shape.fillColor}
                          onChange={(hex) =>
                            boardActions.setShapeFillColor(hex, false)
                          }
                        />
                      </div>
                    )}
                  </div>
                )}
              </>
            )}

            <div className="opt-sep" />
            <span className="opt-status">Shift: Constrain · Alt: Center</span>
          </>
        )}

        {/* ---- ERASER OPTIONS ---- */}
        {brush.tool === "eraser" && (
          <>
            <div
              className="seg-control seg-sliding compact"
              style={
                {
                  "--seg-count": 2,
                  "--seg-idx": brush.eraserMode === "mask" ? 0 : 1,
                } as CSSProperties
              }
            >
              <span className="segmented-thumb" aria-hidden="true" />
              <button
                type="button"
                className={brush.eraserMode === "mask" ? "is-active" : ""}
                onClick={() => boardActions.setEraserMode("mask")}
              >
                Mask
              </button>
              <button
                type="button"
                className={brush.eraserMode === "stroke" ? "is-active" : ""}
                onClick={() => boardActions.setEraserMode("stroke")}
              >
                Stroke Cutter
              </button>
            </div>

            <div className="opt-sep" />

            <div className="opt-slider">
              <span>Size</span>
              <input
                type="range"
                min={4}
                max={100}
                value={brush.eraserSize}
                onChange={(e) =>
                  boardActions.setBrushSize(Number(e.target.value))
                }
              />
              <span className="opt-num">{brush.eraserSize}px</span>
            </div>
          </>
        )}

        {/* ---- EYEDROPPER OPTIONS ---- */}
        {brush.tool === "eyedropper" && (
          <>
            <span
              className="opt-color-chip"
              style={{ backgroundColor: brush.color }}
            />
            <span className="opt-color-hex">{brush.color}</span>
            <span className="opt-status">
              Click or drag on canvas to pick color (or hold Alt while brushing)
            </span>
          </>
        )}

        {/* ---- SELECT & MOVE OPTIONS ---- */}
        {brush.tool === "select" && (
          <>
            <span className="opt-status">
              {selectedStrokeIds.length > 0
                ? `${selectedStrokeIds.length} selected`
                : "Click an object or drag marquee"}
            </span>

            {selectedStrokeIds.length > 0 && (
              <>
                <div className="opt-sep" />

                {selectedStrokes.some(
                  (s) => s.kind === "brush" || s.kind === "shape"
                ) && (
                  <>
                    <div className="opt-popover-anchor">
                      <button
                        type="button"
                        className="opt-color-trigger"
                        onClick={() => {
                          setColorOpen((o) => !o);
                          setFillColorOpen(false);
                        }}
                      >
                        <span
                          className="opt-color-chip"
                          style={{
                            backgroundColor:
                              selectedStrokes.find(
                                (s) => s.kind === "brush" || s.kind === "shape"
                              )?.color ?? brush.color,
                          }}
                        />
                        <span>Color</span>
                      </button>
                      {colorOpen && (
                        <div className="floating-popover color-popover">
                          <ColorWheel
                            color={
                              selectedStrokes.find(
                                (s) => s.kind === "brush" || s.kind === "shape"
                              )?.color ?? brush.color
                            }
                            onChange={(hex) =>
                              boardActions.setBrushColor(hex, true)
                            }
                          />
                        </div>
                      )}
                    </div>

                    <div className="opt-slider">
                      <span>Size</span>
                      <input
                        type="range"
                        min={1}
                        max={80}
                        value={Math.round(
                          selectedStrokes.find(
                            (s) => s.kind === "brush" || s.kind === "shape"
                          )?.size ?? brush.size
                        )}
                        onChange={(e) =>
                          boardActions.setBrushSize(Number(e.target.value), true)
                        }
                      />
                      <span className="opt-num">
                        {Math.round(
                          selectedStrokes.find(
                            (s) => s.kind === "brush" || s.kind === "shape"
                          )?.size ?? brush.size
                        )}
                        px
                      </span>
                    </div>
                  </>
                )}

                {selectedStrokes.some(
                  (s) => s.kind === "shape" && s.shapeType !== "line"
                ) && (
                  <>
                    <button
                      type="button"
                      className={`opt-toggle-btn ${
                        selectedStrokes.some((s) => s.kind === "shape" && !!s.fillColor)
                          ? "is-active"
                          : ""
                      }`}
                      onClick={() => boardActions.toggleShapeFill(true)}
                    >
                      <span>Fill</span>
                    </button>
                    <div className="opt-popover-anchor">
                      <button
                        type="button"
                        className="opt-color-trigger"
                        title="Selected Shape Fill Color"
                        onClick={() => {
                          setFillColorOpen((o) => !o);
                          setColorOpen(false);
                        }}
                      >
                        <span
                          className="opt-color-chip"
                          style={{
                            backgroundColor:
                              selectedStrokes.find(
                                (s) => s.kind === "shape" && !!s.fillColor
                              )?.fillColor ?? shape.fillColor,
                          }}
                        />
                      </button>
                      {fillColorOpen && (
                        <div className="floating-popover color-popover">
                          <ColorWheel
                            color={
                              selectedStrokes.find(
                                (s) => s.kind === "shape" && !!s.fillColor
                              )?.fillColor ?? shape.fillColor
                            }
                            onChange={(hex) =>
                              boardActions.setShapeFillColor(hex, true)
                            }
                          />
                        </div>
                      )}
                    </div>
                  </>
                )}

                <div className="opt-slider">
                  <span>Opacity</span>
                  <input
                    type="range"
                    min={5}
                    max={100}
                    value={Math.round(
                      (selectedStrokes[0]?.opacity ?? brush.opacity) * 100
                    )}
                    onChange={(e) =>
                      boardActions.setBrushOpacity(
                        Number(e.target.value) / 100,
                        true
                      )
                    }
                  />
                  <span className="opt-num">
                    {Math.round(
                      (selectedStrokes[0]?.opacity ?? brush.opacity) * 100
                    )}
                    %
                  </span>
                </div>

                <div className="opt-sep" />

                <button
                  type="button"
                  className="tl-btn is-icon-only"
                  title="Flip Horizontal"
                  onClick={() => handleFlipSelected("horizontal")}
                >
                  <FlipHorizontal2 size={13} />
                </button>
                <button
                  type="button"
                  className="tl-btn is-icon-only"
                  title="Flip Vertical"
                  onClick={() => handleFlipSelected("vertical")}
                >
                  <FlipVertical2 size={13} />
                </button>
                <button
                  type="button"
                  className="tl-btn is-icon-only danger"
                  title="Delete Selected (Del)"
                  onClick={() => boardActions.deleteSelectedStrokes()}
                >
                  <Trash2 size={13} />
                </button>
              </>
            )}
          </>
        )}

        {/* ---- CAMERA OPTIONS ---- */}
        {brush.tool === "camera" && activePanel && (
          <>
            <button
              type="button"
              className={`opt-toggle-btn ${exactKf ? "is-active" : ""}`}
              onClick={() => {
                if (exactKf) {
                  boardActions.deleteCameraKeyframe(activePanel.id, exactKf.id);
                } else {
                  boardActions.upsertCameraKeyframe(
                    activePanel.id,
                    localFrame,
                    currentCamera,
                    "linear",
                    true
                  );
                }
              }}
            >
              <Diamond size={12} />
              <span>
                {exactKf ? `KF f${localFrame}` : `+ Keyframe f${localFrame}`}
              </span>
            </button>

            <div className="opt-sep" />

            <label className="opt-num-field">
              <span>X</span>
              <input
                type="number"
                step={10}
                value={Math.round(currentCamera.x)}
                onChange={(e) =>
                  updateCameraField({ x: Number(e.target.value) || 0 })
                }
              />
            </label>
            <label className="opt-num-field">
              <span>Y</span>
              <input
                type="number"
                step={10}
                value={Math.round(currentCamera.y)}
                onChange={(e) =>
                  updateCameraField({ y: Number(e.target.value) || 0 })
                }
              />
            </label>
            <label className="opt-num-field">
              <span>Zoom</span>
              <input
                type="number"
                step={5}
                min={25}
                max={400}
                value={Math.round(currentCamera.zoom * 100)}
                onChange={(e) =>
                  updateCameraField({
                    zoom: Math.max(0.25, (Number(e.target.value) || 100) / 100),
                  })
                }
              />
              <span className="unit">%</span>
            </label>
            <label className="opt-num-field">
              <span>Rot</span>
              <input
                type="number"
                step={1}
                value={Math.round(currentCamera.rotationDeg)}
                onChange={(e) =>
                  updateCameraField({
                    rotationDeg: Number(e.target.value) || 0,
                  })
                }
              />
              <span className="unit">°</span>
            </label>

            {exactKf && (
              <select
                className="opt-select"
                value={exactKf.easing}
                onChange={(e) =>
                  boardActions.updateCameraKeyframeEasing(
                    activePanel.id,
                    exactKf.id,
                    e.target.value as CameraEasing
                  )
                }
              >
                <option value="linear">Linear</option>
                <option value="easeInOut">Ease In-Out</option>
                <option value="easeIn">Ease In</option>
                <option value="easeOut">Ease Out</option>
                <option value="hold">Hold</option>
              </select>
            )}

            <button
              type="button"
              className={`opt-toggle-btn ${cameraViewMode === "camera" ? "is-active" : ""}`}
              title="Preview Final Camera Framing (Tab)"
              onClick={() => boardActions.toggleCameraViewMode()}
            >
              <Video size={12} />
              <span>Camera View</span>
            </button>

            <button
              type="button"
              className="opt-toggle-btn"
              onClick={() => boardActions.resetPanelCamera(activePanel.id)}
            >
              <RotateCcw size={12} />
              <span>Reset</span>
            </button>
          </>
        )}

        {/* ---- HAND / ROTATE OPTIONS ---- */}
        {(brush.tool === "hand" || brush.tool === "rotate") && (
          <>
            <button
              type="button"
              className="opt-toggle-btn"
              onClick={() => boardActions.triggerViewport("fit")}
            >
              Fit Screen
            </button>
            <button
              type="button"
              className="opt-toggle-btn"
              onClick={() => boardActions.triggerViewport("100")}
            >
              100%
            </button>
            <button
              type="button"
              className="opt-toggle-btn"
              onClick={() => boardActions.triggerViewport("flipH")}
            >
              Flip View
            </button>
            <button
              type="button"
              className="opt-toggle-btn"
              onClick={() => boardActions.triggerViewport("resetView")}
            >
              <RotateCcw size={12} />
              <span>Reset View</span>
            </button>
          </>
        )}
      </div>
      )}
    </header>
  );
}
