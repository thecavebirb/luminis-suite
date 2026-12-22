import { createElement, useEffect, useRef, useState } from "react";
import type { CSSProperties } from "react";
import { applyThemeToDocument } from "@luminis/ui-tokens/themes";
import { extractErrorMessage } from "./bridge/tauriBridge";
import { StageCanvas, evaluatePanelCamera, findExactKeyframe } from "./canvas";
import { translateStroke } from "./canvas/vectorEngine";
import {
  BoardExportModal,
  BoardSettingsModal,
  BoardWelcomeView,
  CameraInspector,
  ColorWheel,
  LayerPanel,
  PanelInspector,
  ToolRail,
  TopToolbar,
  UpdateBanner,
  WallView,
  type ExportTab,
  type SettingsTab,
} from "./components";
import { useAppUpdater } from "./hooks/useAppUpdater";
import {
  DockablePanelGroup,
  PANEL_ICONS,
} from "./components/DockablePanelGroup";
import {
  DEFAULT_WORKSPACE_LAYOUT,
  PANEL_LABELS,
  WORKSPACE_PRESETS,
  loadWorkspaceLayout,
  saveWorkspaceLayout,
  type DockZone,
  type PanelGroupConfig,
  type PanelId,
  type WorkspaceLayoutState,
} from "./types/workspaceLayout";
import type { ImageExportScope } from "./export";
import { usePlaybackEngine } from "./playback";
import { pickImageForCanvas } from "./project/imageImport";
import {
  clearActiveProjectHandles,
  openProjectFile,
  openProjectFromFolder,
  openRecentProject,
  saveProjectFile,
  saveProjectToFolder,
} from "./project/otioProjectIO";
import {
  boardActions,
  flattenPanels,
  getTotalFrames,
  useBoardStore,
} from "./store/useBoardStore";
import { TimelinePanel } from "./timeline";
import type { CanvasTool, RecentBoardProject } from "./types/board";


export function App() {
  const brushColor = useBoardStore((s) => s.brush.color);
  const theme = useBoardStore((s) => s.theme);
  const layout = useBoardStore((s) => s.layout);
  const workspaceView = useBoardStore((s) => s.workspaceView);
  const showWelcome = useBoardStore((s) => s.showWelcome);
  const toast = useBoardStore((s) => s.toast);
  const [settingsTab, setSettingsTab] = useState<SettingsTab | null>(null);
  const [exportReq, setExportReq] = useState<{
    tab: ExportTab;
    imageScope?: ImageExportScope;
  } | null>(null);
  const openingProjectRef = useRef(false);
  const [workspaceLayout, setWorkspaceLayout] = useState<WorkspaceLayoutState>(() =>
    loadWorkspaceLayout()
  );
  const workspaceLayoutRef = useRef(workspaceLayout);
  workspaceLayoutRef.current = workspaceLayout;
  const workspaceViewRef = useRef(workspaceView);
  workspaceViewRef.current = workspaceView;

  const [panelDrag, setPanelDrag] = useState<{
    panelId: PanelId;
    sourceGroupId: string;
    x: number;
    y: number;
    targetZone: DockZone;
    targetGroupId?: string;
    edgeHint: "left" | "right" | "bottom" | null;
  } | null>(null);
  const panelDragRef = useRef(panelDrag);
  panelDragRef.current = panelDrag;

  useEffect(() => {
    saveWorkspaceLayout(workspaceLayout);
  }, [workspaceLayout]);

  const handleSelectTab = (groupId: string, panelId: PanelId) => {
    setWorkspaceLayout((prev) => ({
      ...prev,
      groups: prev.groups.map((g) =>
        g.id === groupId ? { ...g, activePanel: panelId, collapsed: false } : g
      ),
    }));
  };

  const handleToggleCollapse = (groupId: string) => {
    setWorkspaceLayout((prev) => ({
      ...prev,
      groups: prev.groups.map((g) =>
        g.id === groupId ? { ...g, collapsed: !g.collapsed } : g
      ),
    }));
  };

  const handleClosePanel = (groupId: string, panelId: PanelId) => {
    setWorkspaceLayout((prev) => ({
      ...prev,
      groups: prev.groups
        .map((g) => {
          if (g.id !== groupId) return g;
          const nextPanels = g.panels.filter((p) => p !== panelId);
          return {
            ...g,
            panels: nextPanels,
            activePanel:
              g.activePanel === panelId ? nextPanels[0] ?? panelId : g.activePanel,
          };
        })
        .filter((g) => g.panels.length > 0),
    }));
  };

  const handleMovePanel = (
    panelId: PanelId,
    targetZone: DockZone,
    targetGroupId?: string,
    dropPos?: { x: number; y: number }
  ) => {
    if (targetZone === "left") {
      boardActions.updateLayout({ showToolRail: true });
    } else if (targetZone === "right") {
      boardActions.updateLayout({ showInspector: true });
    } else if (targetZone === "bottom") {
      boardActions.updateLayout({ showTimeline: true });
    }

    setWorkspaceLayout((prev) => {
      const stripped = prev.groups
        .map((g) => {
          if (!g.panels.includes(panelId)) return g;
          const nextPanels = g.panels.filter((p) => p !== panelId);
          return {
            ...g,
            panels: nextPanels,
            activePanel:
              g.activePanel === panelId ? nextPanels[0] ?? panelId : g.activePanel,
          };
        })
        .filter((g) => g.panels.length > 0);

      if (targetZone === "floating" && !targetGroupId) {
        const newGroup: PanelGroupConfig = {
          id: `float-${panelId}-${Date.now()}`,
          zone: "floating",
          panels: [panelId],
          activePanel: panelId,
          collapsed: false,
          size: 280,
          x: dropPos?.x ?? 160,
          y: dropPos?.y ?? 100,
          width: panelId === "timeline" ? 560 : 284,
          height: panelId === "timeline" ? 260 : 380,
        };
        return { ...prev, groups: [...stripped, newGroup] };
      }

      const targetExists = stripped.some(
        (g) => (targetGroupId && g.id === targetGroupId) || g.zone === targetZone
      );
      if (!targetExists) {
        const newGroup: PanelGroupConfig = {
          id: `dock-${targetZone}`,
          zone: targetZone,
          panels: [panelId],
          activePanel: panelId,
          collapsed: false,
          size:
            targetZone === "left"
              ? panelId === "tools"
                ? 54
                : 260
              : targetZone === "bottom"
                ? 210
                : 276,
        };
        return { ...prev, groups: [...stripped, newGroup] };
      }

      return {
        ...prev,
        groups: stripped.map((g) => {
          const match = targetGroupId ? g.id === targetGroupId : g.zone === targetZone;
          if (!match) return g;
          return {
            ...g,
            panels: g.panels.includes(panelId) ? g.panels : [...g.panels, panelId],
            activePanel: panelId,
            collapsed: false,
          };
        }),
      };
    });
  };

  const resolvePanelDropTarget = (x: number, y: number) => {
    const groups = workspaceLayoutRef.current.groups;
    const inWall = workspaceViewRef.current === "wall";
    const edgeBand = 52;
    const topBarHeight = 44;

    if (!inWall && y >= window.innerHeight - edgeBand) {
      const bottom = groups.find((g) => g.zone === "bottom");
      return {
        targetZone: "bottom" as DockZone,
        targetGroupId: bottom?.id,
        edgeHint: "bottom" as const,
      };
    }
    if (!inWall && x <= edgeBand && y >= topBarHeight) {
      const left = groups.find((g) => g.zone === "left");
      return {
        targetZone: "left" as DockZone,
        targetGroupId: left?.id,
        edgeHint: "left" as const,
      };
    }
    if (x >= window.innerWidth - edgeBand && y >= topBarHeight) {
      const right = groups.find((g) => g.zone === "right");
      return {
        targetZone: "right" as DockZone,
        targetGroupId: right?.id,
        edgeHint: "right" as const,
      };
    }

    const els = document.elementsFromPoint(x, y);
    for (const el of els) {
      const groupEl = (el as HTMLElement).closest?.("[data-dock-group-id]") as HTMLElement | null;
      if (groupEl) {
        const groupId = groupEl.dataset.dockGroupId;
        const zone = groupEl.dataset.dockZone as DockZone | undefined;
        if (groupId && zone) {
          return {
            targetZone: zone,
            targetGroupId: groupId,
            edgeHint: null,
          };
        }
      }
    }

    return {
      targetZone: "floating" as DockZone,
      targetGroupId: undefined,
      edgeHint: null,
    };
  };

  const handleStartPanelDrag = (
    panelId: PanelId,
    sourceGroupId: string,
    clientX: number,
    clientY: number
  ) => {
    const resolved = resolvePanelDropTarget(clientX, clientY);
    const next = {
      panelId,
      sourceGroupId,
      x: clientX,
      y: clientY,
      ...resolved,
    };
    panelDragRef.current = next;
    setPanelDrag(next);
  };

  const handleUpdatePanelDrag = (clientX: number, clientY: number) => {
    const cur = panelDragRef.current;
    if (!cur) return;
    const resolved = resolvePanelDropTarget(clientX, clientY);
    const next = {
      ...cur,
      x: clientX,
      y: clientY,
      ...resolved,
    };
    panelDragRef.current = next;
    setPanelDrag(next);
  };

  const handleEndPanelDrag = (clientX: number, clientY: number) => {
    const cur = panelDragRef.current;
    panelDragRef.current = null;
    setPanelDrag(null);
    if (!cur) return;
    const resolved = resolvePanelDropTarget(clientX, clientY);
    if (resolved.targetGroupId && resolved.targetGroupId === cur.sourceGroupId) {
      return;
    }
    handleMovePanel(cur.panelId, resolved.targetZone, resolved.targetGroupId, {
      x: Math.max(12, Math.min(window.innerWidth - 300, clientX - 120)),
      y: Math.max(48, Math.min(window.innerHeight - 120, clientY - 16)),
    });
  };

  const handleCancelPanelDrag = () => {
    panelDragRef.current = null;
    setPanelDrag(null);
  };

  const handleUpdateFloating = (
    groupId: string,
    patch: Partial<Pick<PanelGroupConfig, "x" | "y" | "width" | "height">>
  ) => {
    setWorkspaceLayout((prev) => ({
      ...prev,
      groups: prev.groups.map((g) => (g.id === groupId ? { ...g, ...patch } : g)),
    }));
  };

  const handleTogglePanel = (panelId: PanelId) => {
    const isVisible = workspaceLayout.groups.some((g) => g.panels.includes(panelId));
    if (isVisible) {
      setWorkspaceLayout((prev) => ({
        ...prev,
        groups: prev.groups
          .map((g) => {
            if (!g.panels.includes(panelId)) return g;
            const nextPanels = g.panels.filter((p) => p !== panelId);
            return {
              ...g,
              panels: nextPanels,
              activePanel:
                g.activePanel === panelId ? nextPanels[0] ?? panelId : g.activePanel,
            };
          })
          .filter((g) => g.panels.length > 0),
      }));
    } else {
      const defaultZone: DockZone =
        panelId === "tools" ? "left" : panelId === "timeline" ? "bottom" : "right";
      handleMovePanel(panelId, defaultZone);
    }
  };

  const handleApplyWorkspacePreset = (presetName: string) => {
    const preset = WORKSPACE_PRESETS[presetName];
    if (!preset) return;
    setWorkspaceLayout(preset);
    boardActions.updateLayout({
      showToolRail: true,
      showInspector: true,
      showTimeline: true,
    });
  };

  const handleResetWorkspaceLayout = () => {
    setWorkspaceLayout(DEFAULT_WORKSPACE_LAYOUT);
    boardActions.updateLayout({
      showToolRail: true,
      showInspector: true,
      showTimeline: true,
      inspectorWidth: 276,
      timelineHeight: 254,
    });
  };

  const renderModularPanel = (panelId: PanelId) => {
    switch (panelId) {
      case "tools":
        return <ToolRail />;
      case "layers":
        return <LayerPanel />;
      case "color":
        return (
          <div className="inspector-section color-tab-section">
            <span className="section-heading">Color Wheel</span>
            <ColorWheel
              color={brushColor}
              onChange={(hex) => boardActions.setBrushColor(hex, true)}
              size={Math.min(230, Math.max(168, layout.inspectorWidth - 52))}
            />
          </div>
        );
      case "camera":
        return <CameraInspector />;
      case "notes":
        return <PanelInspector />;
      case "timeline":
        return <TimelinePanel onExportPanel={openPanelExport} />;
    }
  };

  const leftGroup = workspaceLayout.groups.find((g) => g.zone === "left");
  const rightGroup = workspaceLayout.groups.find((g) => g.zone === "right");
  const bottomGroup = workspaceLayout.groups.find((g) => g.zone === "bottom");
  const floatingGroups = workspaceLayout.groups.filter((g) => g.zone === "floating");

  const updater = useAppUpdater({
    appId: "board",
    appName: "Luminis Board",
    fallbackVersion: "0.1.2",
  });

  const handleCheckUpdates = () => {
    setExportReq(null);
    setSettingsTab("updates");
    void updater.checkNow({ silent: false, showBanner: false });
  };

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => boardActions.notify(null), 3200);
    return () => window.clearTimeout(t);
  }, [toast]);

  const handleSaveProject = async (saveAs = false) => {
    try {
      boardActions.notify("Saving .lboard project...");
      const res = await saveProjectFile(
        boardActions.getState().project,
        saveAs
      );
      if (res.saved) {
        boardActions.recordSavedProject(res.filename, {
          filePath: res.filePath ?? null,
          sourceKind: res.sourceKind ?? "file",
          handleKey: res.handleKey ?? null,
        });
        const sizeLabel =
          res.byteSize >= 1024 * 1024
            ? `${(res.byteSize / (1024 * 1024)).toFixed(2)} MB`
            : `${Math.max(1, Math.round(res.byteSize / 1024))} KB`;
        boardActions.notify(
          `Saved ${res.filename} (${sizeLabel} · SVG + OTIO)`
        );
      } else {
        boardActions.notify(null);
      }
    } catch (err) {
      boardActions.notify(
        extractErrorMessage(err) || "Failed to save .lboard project."
      );
    }
  };

  const handleSaveUnpackedFolder = async () => {
    try {
      boardActions.notify("Writing unpacked OTIO project folder...");
      const res = await saveProjectToFolder(
        boardActions.getState().project,
        true
      );
      if (res.saved) {
        boardActions.recordSavedProject(res.folderName, {
          filePath: res.filePath ?? null,
          sourceKind: res.sourceKind ?? "folder",
          handleKey: res.handleKey ?? null,
        });
        boardActions.notify(
          `Unpacked to ${res.folderName}/ (${res.fileCount} files)`
        );
      } else {
        boardActions.notify(null);
      }
    } catch (err) {
      boardActions.notify(
        extractErrorMessage(err) || "Failed to save unpacked folder."
      );
    }
  };

  const handleOpenProjectFile = async () => {
    try {
      const res = await openProjectFile();
      if (res.opened && res.project) {
        boardActions.loadProject(res.project, res.filename ?? null, {
          filePath: res.filePath ?? null,
          sourceKind: res.sourceKind ?? "file",
          handleKey: res.handleKey ?? null,
        });
        boardActions.notify(`Opened ${res.filename ?? res.project.title}`);
      }
    } catch (err) {
      boardActions.notify(
        extractErrorMessage(err) || "Failed to open .lboard file."
      );
    }
  };

  const handleOpenProjectFolder = async () => {
    try {
      const res = await openProjectFromFolder();
      if (res.opened && res.project) {
        boardActions.loadProject(res.project, res.folderName ?? null, {
          filePath: res.filePath ?? null,
          sourceKind: res.sourceKind ?? "folder",
          handleKey: res.handleKey ?? null,
        });
        boardActions.notify(`Opened ${res.folderName ?? res.project.title}`);
      }
    } catch (err) {
      boardActions.notify(
        extractErrorMessage(err) || "Failed to open project folder."
      );
    }
  };

  const handleOpenRecentProject = async (entry: RecentBoardProject) => {
    if (openingProjectRef.current) return;
    openingProjectRef.current = true;
    try {
      boardActions.notify(`Opening ${entry.title}...`);
      const res = await openRecentProject(entry);
      if (res.opened && res.project) {
        boardActions.loadProject(
          res.project,
          res.filename ?? entry.folderName ?? null,
          {
            filePath: res.filePath ?? entry.filePath ?? null,
            sourceKind: res.sourceKind ?? entry.sourceKind ?? "file",
            handleKey: res.handleKey ?? entry.handleKey ?? null,
          }
        );
        boardActions.notify(`Opened ${res.filename ?? res.project.title}`);
        return;
      }
      if (res.notFound) {
        boardActions.notify(
          `Could not find "${entry.folderName ?? entry.title}" — it may have been moved or deleted.`
        );
        return;
      }
      if (res.needsRelink) {
        boardActions.notify(
          `Select "${entry.folderName ?? entry.title}" once to link it for direct opening.`
        );
        if (entry.sourceKind === "folder") {
          await handleOpenProjectFolder();
        } else {
          await handleOpenProjectFile();
        }
        return;
      }
      boardActions.notify(null);
    } catch (err) {
      boardActions.notify(
        extractErrorMessage(err) || "Failed to open recent project."
      );
    } finally {
      openingProjectRef.current = false;
    }
  };

  const handleInsertImage = async () => {
    try {
      const meta = await pickImageForCanvas();
      if (meta) {
        boardActions.insertImageStroke(meta);
        boardActions.notify(`Inserted ${meta.name ?? "image"}`);
      }
    } catch (err) {
      boardActions.notify(
        err instanceof Error ? err.message : "Failed to insert image."
      );
    }
  };

  const openPanelExport = (panelId: string) => {
    boardActions.selectPanel(panelId, true);
    setSettingsTab(null);
    setExportReq({ tab: "images", imageScope: "active" });
  };

  // Sync Luminis theme attributes (data-palette, data-color-scheme, data-theme) identically to Prosa
  useEffect(() => {
    const apply = () => applyThemeToDocument(theme, "dark");
    apply();
    const mq =
      typeof window !== "undefined"
        ? window.matchMedia("(prefers-color-scheme: dark)")
        : null;
    if (!mq) return;
    mq.addEventListener("change", apply);
    return () => mq.removeEventListener("change", apply);
  }, [theme]);

  const springToolRef = useRef<{
    key: string;
    prevTool: CanvasTool;
    pressedAt: number;
  } | null>(null);
  const spaceStateRef = useRef<{ active: boolean; panned: boolean }>({
    active: false,
    panned: false,
  });
  const kHeldRef = useRef(false);

  usePlaybackEngine();

  useEffect(() => {
    const isTypingTarget = (target: EventTarget | null) => {
      const el = target as HTMLElement | null;
      return (
        !!el &&
        (el.tagName === "INPUT" ||
          el.tagName === "TEXTAREA" ||
          el.tagName === "SELECT" ||
          el.isContentEditable)
      );
    };

    const toggleCameraKeyframeAtPlayhead = () => {
      const s = boardActions.getState();
      const flat = flattenPanels(s.project);
      const entry = flat.find((f) => f.panel.id === s.activePanelId);
      if (!entry) return;
      const localFrame = Math.max(
        0,
        Math.min(
          entry.panel.durationFrames - 1,
          s.playheadFrame - entry.startFrame
        )
      );
      const existing = findExactKeyframe(entry.panel, localFrame);
      if (existing) {
        boardActions.deleteCameraKeyframe(entry.panel.id, existing.id);
      } else {
        const pose = evaluatePanelCamera(entry.panel, localFrame);
        boardActions.upsertCameraKeyframe(
          entry.panel.id,
          localFrame,
          pose,
          "linear",
          true
        );
      }
    };

    const onPointerDownGlobal = () => {
      if (spaceStateRef.current.active) {
        spaceStateRef.current.panned = true;
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (isTypingTarget(e.target)) return;

      const mod = e.metaKey || e.ctrlKey;
      const key = e.key.toLowerCase();

      if (e.key === "?" && !mod) {
        e.preventDefault();
        setSettingsTab((curr) => (curr === "shortcuts" ? null : "shortcuts"));
        return;
      }

      if (mod) {
        if (key === ",") {
          e.preventDefault();
          setExportReq(null);
          setSettingsTab((curr) => (curr ? null : "appearance"));
          return;
        }
        if (key === "s") {
          e.preventDefault();
          if (!boardActions.getState().showWelcome) {
            void handleSaveProject(e.shiftKey);
          }
          return;
        }
        if (key === "o") {
          e.preventDefault();
          void handleOpenProjectFile();
          return;
        }
        if (key === "i" && e.shiftKey) {
          e.preventDefault();
          if (!boardActions.getState().showWelcome) {
            void handleInsertImage();
          }
          return;
        }
        if (key === "e") {
          e.preventDefault();
          if (!boardActions.getState().showWelcome) {
            setSettingsTab(null);
            setExportReq((curr) => (curr ? null : { tab: "pdf" }));
          }
          return;
        }
        if (key === "z" && !e.shiftKey) {
          e.preventDefault();
          boardActions.undo();
          return;
        }
        if ((key === "z" && e.shiftKey) || key === "y") {
          e.preventDefault();
          boardActions.redo();
          return;
        }
        if (key === "a") {
          e.preventDefault();
          boardActions.selectAllStrokesOnActiveLayer();
          return;
        }
        if (key === "c") {
          e.preventDefault();
          boardActions.copySelectedStrokes();
          return;
        }
        if (key === "x") {
          e.preventDefault();
          boardActions.cutSelectedStrokes();
          return;
        }
        if (key === "v") {
          e.preventDefault();
          boardActions.pasteStrokes(0);
          return;
        }
        if (key === "d") {
          e.preventDefault();
          boardActions.duplicateSelectedStrokes();
          return;
        }
        if (key === "b") {
          e.preventDefault();
          boardActions.splitAtPlayhead();
          return;
        }
        if (key === "0") {
          e.preventDefault();
          boardActions.triggerViewport("fit");
          return;
        }
        if (key === "1") {
          e.preventDefault();
          boardActions.triggerViewport("100");
          return;
        }
        if (key === "=" || key === "+") {
          e.preventDefault();
          boardActions.triggerViewport("zoomIn");
          return;
        }
        if (key === "-") {
          e.preventDefault();
          boardActions.triggerViewport("zoomOut");
          return;
        }
        return;
      }

      if (boardActions.getState().showWelcome) {
        if (key === "escape" && settingsTab) {
          setSettingsTab(null);
        }
        return;
      }

      const s = boardActions.getState();

      // ---- Spacebar: Hold + Drag = Pan, Quick Tap = Play/Pause ----
      if (e.code === "Space") {
        e.preventDefault();
        if (!e.repeat && !spaceStateRef.current.active) {
          spaceStateRef.current = { active: true, panned: false };
          boardActions.setSpacePanActive(true);
        }
        return;
      }

      // ---- Modular Workspace Panel Toggles ----
      if (key === "tab" && e.shiftKey) {
        e.preventDefault();
        boardActions.toggleFocusMode();
        return;
      }
      if (key === "tab") {
        e.preventDefault();
        boardActions.toggleCameraViewMode();
        return;
      }
      if (e.shiftKey && key === "w") {
        e.preventDefault();
        boardActions.toggleWorkspaceView();
        return;
      }
      if (e.shiftKey && key === "t") {
        e.preventDefault();
        boardActions.togglePanelVisibility("showTimeline");
        return;
      }
      if (e.shiftKey && key === "i") {
        e.preventDefault();
        boardActions.togglePanelVisibility("showInspector");
        return;
      }
      if (e.shiftKey && key === "l") {
        e.preventDefault();
        boardActions.togglePanelVisibility("showToolRail");
        return;
      }

      // ---- F6 or Shift+K: Toggle Camera Keyframe ----
      if (key === "f6" || (key === "k" && e.shiftKey)) {
        e.preventDefault();
        toggleCameraKeyframeAtPlayhead();
        return;
      }

      if (e.shiftKey && e.code === "Digit0") {
        e.preventDefault();
        boardActions.triggerViewport("resetView");
        return;
      }

      if (e.shiftKey && key === "g") {
        e.preventDefault();
        boardActions.toggleGuide("ruleOfThirds");
        return;
      }

      if (!e.shiftKey && !e.altKey && /^Digit[0-9]$/.test(e.code)) {
        const digit = Number(e.code.replace("Digit", ""));
        const opacity = digit === 0 ? 1 : digit / 10;
        boardActions.setBrushOpacity(opacity, true);
        return;
      }

      if (
        s.brush.tool === "select" &&
        s.selectedStrokeIds.length > 0 &&
        ["arrowup", "arrowdown", "arrowleft", "arrowright"].includes(key)
      ) {
        e.preventDefault();
        const step = e.shiftKey ? 16 : 2;
        const dx = key === "arrowleft" ? -step : key === "arrowright" ? step : 0;
        const dy = key === "arrowup" ? -step : key === "arrowdown" ? step : 0;
        boardActions.transformSelectedStrokes(
          (st) => translateStroke(st, dx, dy),
          true
        );
        return;
      }

      if ((key === "e" || key === "v") && !e.repeat) {
        const targetTool: CanvasTool = key === "e" ? "eraser" : "select";
        if (s.brush.tool !== targetTool) {
          springToolRef.current = {
            key,
            prevTool: s.brush.tool,
            pressedAt: performance.now(),
          };
          boardActions.setTool(targetTool);
        }
        return;
      }

      if (key === "k") {
        kHeldRef.current = true;
        boardActions.shuttlePause();
        return;
      }
      if (key === "j") {
        if (kHeldRef.current) {
          boardActions.setPlayheadFrame(s.playheadFrame - 1, true);
        } else {
          boardActions.shuttleReverse();
        }
        return;
      }
      if (key === "l") {
        if (kHeldRef.current) {
          boardActions.setPlayheadFrame(s.playheadFrame + 1, true);
        } else {
          boardActions.shuttleForward();
        }
        return;
      }

      switch (key) {
        case "b":
          boardActions.setTool("brush");
          break;
        case "u":
          boardActions.setTool("shape");
          break;
        case "i":
          boardActions.setTool("eyedropper");
          break;
        case "c":
          boardActions.setTool("camera");
          break;
        case "h":
          boardActions.setTool("hand");
          break;
        case "r":
          boardActions.setTool("rotate");
          break;
        case "f":
          boardActions.triggerViewport("flipH");
          break;
        case "delete":
        case "backspace":
          if (s.selectedStrokeIds.length > 0) {
            e.preventDefault();
            boardActions.deleteSelectedStrokes();
          } else if (s.selectedAudioClip) {
            e.preventDefault();
            boardActions.deleteAudioClip(
              s.selectedAudioClip.trackId,
              s.selectedAudioClip.clipId
            );
          }
          break;
        case "escape":
          if (exportReq) {
            return;
          } else if (settingsTab) {
            setSettingsTab(null);
          } else if (s.selectedAudioClip) {
            boardActions.selectAudioClip(null);
          } else {
            boardActions.clearSelection();
          }
          break;
        case "[":
          boardActions.setBrushSize(
            (s.brush.tool === "eraser" ? s.brush.eraserSize : s.brush.size) -
              (e.shiftKey ? 10 : 2)
          );
          break;
        case "]":
          boardActions.setBrushSize(
            (s.brush.tool === "eraser" ? s.brush.eraserSize : s.brush.size) +
              (e.shiftKey ? 10 : 2)
          );
          break;
        case "o":
          boardActions.toggleOnionSkin();
          break;
        case "g":
          boardActions.toggleGuide("safeFrames");
          break;
        case "m":
          boardActions.addMarker(s.playheadFrame, `Beat f${s.playheadFrame}`);
          break;
        case ",":
          boardActions.stepPanel(-1);
          break;
        case ".":
          boardActions.stepPanel(1);
          break;
        case "arrowleft":
          e.preventDefault();
          boardActions.setPlayheadFrame(s.playheadFrame - 1, true);
          break;
        case "arrowright":
          e.preventDefault();
          boardActions.setPlayheadFrame(s.playheadFrame + 1, true);
          break;
        case "home":
          boardActions.setPlayheadFrame(0, true);
          break;
        case "end":
          boardActions.setPlayheadFrame(getTotalFrames(s.project) - 1, true);
          break;
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      const key = e.key.toLowerCase();

      if (e.code === "Space" && spaceStateRef.current.active) {
        const didPan = spaceStateRef.current.panned;
        spaceStateRef.current = { active: false, panned: false };
        boardActions.setSpacePanActive(false);
        if (!didPan) {
          boardActions.togglePlaying();
        }
        return;
      }

      if (key === "k") {
        kHeldRef.current = false;
      }

      if (springToolRef.current && springToolRef.current.key === key) {
        const heldMs = performance.now() - springToolRef.current.pressedAt;
        const prevTool = springToolRef.current.prevTool;
        springToolRef.current = null;
        if (heldMs >= 220) {
          boardActions.setTool(prevTool);
        }
      }
    };

    const onBlur = () => {
      kHeldRef.current = false;
      springToolRef.current = null;
      if (spaceStateRef.current.active) {
        spaceStateRef.current = { active: false, panned: false };
        boardActions.setSpacePanActive(false);
      }
    };

    window.addEventListener("pointerdown", onPointerDownGlobal, true);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("pointerdown", onPointerDownGlobal, true);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
    };
  }, [settingsTab, exportReq]);

  // ---- Resizable Splitters ----
  const startResizeInspector = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const startX = e.clientX;
    const initialW = layout.inspectorWidth;
    const onMove = (ev: PointerEvent) => {
      const dx = startX - ev.clientX;
      boardActions.updateLayout({ inspectorWidth: initialW + dx });
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  const startResizeTimeline = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const startY = e.clientY;
    const initialH = layout.timelineHeight;
    const onMove = (ev: PointerEvent) => {
      const dy = startY - ev.clientY;
      boardActions.updateLayout({ timelineHeight: initialH + dy });
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  const railWidth = Math.round(46 * layout.uiScale);
  const scaledInspectorWidth = Math.round(layout.inspectorWidth * layout.uiScale);
  const scaledTimelineHeight = Math.round(layout.timelineHeight * layout.uiScale);

  const isWallView = workspaceView === "wall";
  const showLeftDock = !isWallView && layout.showToolRail && Boolean(leftGroup);
  const showRightDock = layout.showInspector && Boolean(rightGroup);
  const showTimelineRow = !isWallView && layout.showTimeline && Boolean(bottomGroup);
  const isLeftCompactRail =
    Boolean(leftGroup) &&
    leftGroup!.panels.length === 1 &&
    leftGroup!.panels[0] === "tools";
  const effectiveLeftWidth = isLeftCompactRail
    ? railWidth
    : Math.round((leftGroup?.size && leftGroup.size > 80 ? leftGroup.size : 260) * layout.uiScale);

  const shellStyle: CSSProperties = {
    gridTemplateRows: showTimelineRow
      ? `auto minmax(0, 1fr) 5px ${bottomGroup?.collapsed ? "auto" : `${scaledTimelineHeight}px`}`
      : `auto minmax(0, 1fr)`,
    ["--ui-scale" as string]: String(layout.uiScale),
  };

  const workspaceColumns: string[] = [];
  if (showLeftDock) workspaceColumns.push(`${effectiveLeftWidth}px`);
  workspaceColumns.push("minmax(0, 1fr)");
  if (showRightDock) {
    workspaceColumns.push("5px", `${scaledInspectorWidth}px`);
  }

  if (showWelcome) {
    return (
      <div
        className="board-shell is-welcome"
        style={{ ["--ui-scale" as string]: String(layout.uiScale) }}
      >
        <BoardWelcomeView
          onCreateProject={(spec) => {
            clearActiveProjectHandles();
            boardActions.createCustomProject(spec);
          }}
          onOpenSample={() => {
            clearActiveProjectHandles();
            boardActions.openSampleProject();
          }}
          onOpenFile={() => void handleOpenProjectFile()}
          onOpenFolder={() => void handleOpenProjectFolder()}
          onOpenRecent={(rp) => void handleOpenRecentProject(rp)}
          onRemoveRecent={(rp) => boardActions.removeRecentProject(rp)}
          onOpenSettings={() => setSettingsTab("appearance")}
        />

        {settingsTab && (
          <BoardSettingsModal
            initialTab={settingsTab}
            updater={updater}
            onClose={() => setSettingsTab(null)}
          />
        )}

        <UpdateBanner
          updater={updater}
          onOpenDetails={() => {
            setSettingsTab("updates");
            updater.dismissBanner();
          }}
        />

        {toast && (
          <div role="status" aria-live="polite" className="board-toast">
            {toast}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="board-shell" style={shellStyle}>
      <TopToolbar
        onOpenSettings={(tab = "appearance") => {
          setExportReq(null);
          setSettingsTab(tab);
        }}
        onOpenExport={(tab = "pdf", imageScope) => {
          setSettingsTab(null);
          setExportReq({ tab, imageScope });
        }}
        onSaveProject={(saveAs) => void handleSaveProject(saveAs)}
        onSaveUnpackedFolder={() => void handleSaveUnpackedFolder()}
        onOpenProjectFile={() => void handleOpenProjectFile()}
        onOpenProjectFolder={() => void handleOpenProjectFolder()}
        onInsertImage={() => void handleInsertImage()}
        onCheckUpdates={handleCheckUpdates}
        updateAvailable={updater.status === "available"}
        workspaceLayout={workspaceLayout}
        onTogglePanel={handleTogglePanel}
        onApplyWorkspacePreset={handleApplyWorkspacePreset}
        onResetWorkspaceLayout={handleResetWorkspaceLayout}
      />

      <div
        className="board-workspace"
        style={{ gridTemplateColumns: workspaceColumns.join(" ") }}
      >
        {showLeftDock && leftGroup && (
          <DockablePanelGroup
            group={leftGroup}
            renderPanel={renderModularPanel}
            onSelectTab={handleSelectTab}
            onToggleCollapse={handleToggleCollapse}
            onClosePanel={handleClosePanel}
            onUpdateFloating={handleUpdateFloating}
            isDropTarget={
              panelDrag !== null &&
              panelDrag.targetGroupId === leftGroup.id &&
              panelDrag.sourceGroupId !== leftGroup.id
            }
            draggingPanelId={panelDrag?.panelId ?? null}
            onStartPanelDrag={handleStartPanelDrag}
            onUpdatePanelDrag={handleUpdatePanelDrag}
            onEndPanelDrag={handleEndPanelDrag}
            onCancelPanelDrag={handleCancelPanelDrag}
          />
        )}

        {isWallView ? (
          <WallView onExportPanel={openPanelExport} />
        ) : (
          <main className="board-stage">
            <StageCanvas onExportPanel={openPanelExport} />
          </main>
        )}

        {showRightDock && rightGroup && (
          <>
            <div
              className="workspace-splitter-v"
              title="Drag to resize Inspector · Double-click to reset"
              onPointerDown={startResizeInspector}
              onDoubleClick={() =>
                boardActions.updateLayout({ inspectorWidth: 276 })
              }
            />
            <aside className="board-inspector">
              <DockablePanelGroup
                group={rightGroup}
                renderPanel={renderModularPanel}
                onSelectTab={handleSelectTab}
                onToggleCollapse={handleToggleCollapse}
                onClosePanel={handleClosePanel}
                onUpdateFloating={handleUpdateFloating}
                isDropTarget={
                  panelDrag !== null &&
                  panelDrag.targetGroupId === rightGroup.id &&
                  panelDrag.sourceGroupId !== rightGroup.id
                }
                draggingPanelId={panelDrag?.panelId ?? null}
                onStartPanelDrag={handleStartPanelDrag}
                onUpdatePanelDrag={handleUpdatePanelDrag}
                onEndPanelDrag={handleEndPanelDrag}
                onCancelPanelDrag={handleCancelPanelDrag}
              />
            </aside>
          </>
        )}
      </div>

      {showTimelineRow && bottomGroup && (
        <>
          <div
            className="workspace-splitter-h"
            title="Drag to resize Timeline · Double-click to reset"
            onPointerDown={startResizeTimeline}
            onDoubleClick={() =>
              boardActions.updateLayout({ timelineHeight: 254 })
            }
          />
          <DockablePanelGroup
            group={bottomGroup}
            renderPanel={renderModularPanel}
            onSelectTab={handleSelectTab}
            onToggleCollapse={handleToggleCollapse}
            onClosePanel={handleClosePanel}
            onUpdateFloating={handleUpdateFloating}
            isDropTarget={
              panelDrag !== null &&
              panelDrag.targetGroupId === bottomGroup.id &&
              panelDrag.sourceGroupId !== bottomGroup.id
            }
            draggingPanelId={panelDrag?.panelId ?? null}
            onStartPanelDrag={handleStartPanelDrag}
            onUpdatePanelDrag={handleUpdatePanelDrag}
            onEndPanelDrag={handleEndPanelDrag}
            onCancelPanelDrag={handleCancelPanelDrag}
          />
        </>
      )}

      {floatingGroups.map((fg) => (
        <DockablePanelGroup
          key={fg.id}
          group={fg}
          renderPanel={renderModularPanel}
          onSelectTab={handleSelectTab}
          onToggleCollapse={handleToggleCollapse}
          onClosePanel={handleClosePanel}
          onUpdateFloating={handleUpdateFloating}
          isDropTarget={
            panelDrag !== null &&
            panelDrag.targetGroupId === fg.id &&
            panelDrag.sourceGroupId !== fg.id
          }
          draggingPanelId={panelDrag?.panelId ?? null}
          onStartPanelDrag={handleStartPanelDrag}
          onUpdatePanelDrag={handleUpdatePanelDrag}
          onEndPanelDrag={handleEndPanelDrag}
          onCancelPanelDrag={handleCancelPanelDrag}
        />
      ))}

      {panelDrag && (
        <div className="dock-drag-overlay" aria-hidden="true">
          {!isWallView && (
            <div
              className={`dock-edge-zone dock-edge-left ${panelDrag.edgeHint === "left" ? "is-active" : ""}`}
            >
              <span>Dock Left</span>
            </div>
          )}
          <div
            className={`dock-edge-zone dock-edge-right ${panelDrag.edgeHint === "right" ? "is-active" : ""}`}
          >
            <span>Dock Right</span>
          </div>
          {!isWallView && (
            <div
              className={`dock-edge-zone dock-edge-bottom ${panelDrag.edgeHint === "bottom" ? "is-active" : ""}`}
            >
              <span>Dock Bottom</span>
            </div>
          )}
          <div
            className="dock-drag-ghost"
            style={{
              left: panelDrag.x + 14,
              top: panelDrag.y + 14,
            }}
          >
            {createElement(PANEL_ICONS[panelDrag.panelId], { size: 13 })}
            <span>{PANEL_LABELS[panelDrag.panelId]}</span>
            <span className="dock-drag-ghost-hint">
              {panelDrag.targetGroupId === panelDrag.sourceGroupId
                ? "Keep here"
                : panelDrag.edgeHint === "left"
                  ? "Dock Left"
                  : panelDrag.edgeHint === "right"
                    ? "Dock Right"
                    : panelDrag.edgeHint === "bottom"
                      ? "Dock Bottom"
                      : panelDrag.targetGroupId
                        ? "Add Tab"
                        : "Float"}
            </span>
          </div>
        </div>
      )}

      {settingsTab && (
        <BoardSettingsModal
          initialTab={settingsTab}
          updater={updater}
          onClose={() => setSettingsTab(null)}
        />
      )}

      {exportReq && (
        <BoardExportModal
          initialTab={exportReq.tab}
          initialImageScope={exportReq.imageScope}
          onClose={() => setExportReq(null)}
        />
      )}

      <UpdateBanner
        updater={updater}
        onOpenDetails={() => {
          setExportReq(null);
          setSettingsTab("updates");
          updater.dismissBanner();
        }}
      />

      {toast && (
        <div role="status" aria-live="polite" className="board-toast">
          {toast}
        </div>
      )}
    </div>
  );
}
