import { useSyncExternalStore } from "react";
import type { ThemeMode } from "@luminis/ui-tokens/themes";
import { BRUSH_PRESETS, getBrushPreset } from "../canvas/brushPresets";
import { evaluatePanelCamera } from "../canvas/cameraEngine";
import { deleteRecentHandle } from "../project/recentHandlesDb";
import type {
  AudioClip,
  BoardProject,
  BoardProjectSourceKind,
  BoardWorkspaceView,
  BrushPreset,
  BrushSettings,
  CameraEasing,
  CameraKeyframe,
  CameraPose,
  CameraViewMode,
  CanvasTool,
  DrawingLayer,
  EraserMode,
  FlattenedPanel,
  ImageStrokeMeta,
  OnionSkinSettings,
  Panel,
  RecentBoardProject,
  ShapeKind,
  ShapeToolSettings,
  StageGuides,
  Stroke,
  TimelineMarker,
} from "../types/board";

let uidCounter = 1;
export function createId(prefix: string): string {
  uidCounter += 1;
  return `${prefix}-${Date.now().toString(36)}-${uidCounter.toString(36)}`;
}

export function flattenPanels(project: BoardProject): FlattenedPanel[] {
  const result: FlattenedPanel[] = [];
  let cursor = 0;
  let index = 0;
  for (const scene of project.scenes) {
    for (const panel of scene.panels) {
      const startFrame = cursor;
      const endFrame = cursor + panel.durationFrames;
      result.push({
        sceneId: scene.id,
        sceneNumber: scene.number,
        sceneHeading: scene.heading,
        panel,
        startFrame,
        endFrame,
        index,
      });
      cursor = endFrame;
      index += 1;
    }
  }
  return result;
}

export function getTotalFrames(project: BoardProject): number {
  let total = 0;
  for (const scene of project.scenes) {
    for (const panel of scene.panels) {
      total += panel.durationFrames;
    }
  }
  return Math.max(1, total);
}

export function findPanelAtFrame(
  flattened: FlattenedPanel[],
  frame: number
): FlattenedPanel | null {
  if (flattened.length === 0) return null;
  const clamped = Math.max(0, frame);
  for (const item of flattened) {
    if (clamped >= item.startFrame && clamped < item.endFrame) {
      return item;
    }
  }
  return flattened[flattened.length - 1];
}

export function formatTimecode(frame: number, fps: number): string {
  const safeFps = Math.max(1, Math.round(fps));
  const f = Math.max(0, Math.floor(frame));
  const frames = f % safeFps;
  const totalSeconds = Math.floor(f / safeFps);
  const seconds = totalSeconds % 60;
  const minutes = Math.floor(totalSeconds / 60) % 60;
  const hours = Math.floor(totalSeconds / 3600);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}:${pad(frames)}`;
}

/**
 * Parses an editable timeline timestamp into a 0-based frame index.
 * Accepts `HH:MM:SS:FF`, `MM:SS:FF`, `MM:SS(.frac)`, seconds (`2.5s` / `2.5`), or frame count (`48` / `48f`).
 */
export function parseTimecode(input: string, fps: number): number | null {
  const raw = input.trim().toLowerCase();
  if (!raw) return null;
  const safeFps = Math.max(1, Math.round(fps));
  const exactFps = Math.max(1, fps);

  if (raw.includes(":") || raw.includes(";")) {
    const parts = raw.split(/[:;]/).map((p) => p.trim());
    if (parts.some((p) => p === "")) return null;
    if (parts.length === 4) {
      const nums = parts.map((p) => (/^\d+$/.test(p) ? Number(p) : NaN));
      if (nums.some((n) => !Number.isFinite(n) || n < 0)) return null;
      const [h, m, s, f] = nums;
      return (h * 3600 + m * 60 + s) * safeFps + f;
    }
    if (parts.length === 3) {
      const nums = parts.map((p) => (/^\d+$/.test(p) ? Number(p) : NaN));
      if (nums.some((n) => !Number.isFinite(n) || n < 0)) return null;
      const [m, s, f] = nums;
      return (m * 60 + s) * safeFps + f;
    }
    if (parts.length === 2) {
      if (!/^\d+$/.test(parts[0]) || !/^\d+(?:\.\d+)?$/.test(parts[1])) {
        return null;
      }
      const m = Number(parts[0]);
      const s = Number(parts[1]);
      return Math.round((m * 60 + s) * exactFps);
    }
    return null;
  }

  const secMatch = raw.match(/^(\d+(?:\.\d+)?)s$/);
  if (secMatch) {
    return Math.round(Number(secMatch[1]) * exactFps);
  }
  if (/^\d*\.\d+$/.test(raw)) {
    return Math.round(Number(raw) * exactFps);
  }
  const frameMatch = raw.match(/^(?:f|#)?(\d+)f?$/);
  if (frameMatch) {
    return Number(frameMatch[1]);
  }
  return null;
}

function makeInitialLayers(): DrawingLayer[] {
  return [
    {
      id: createId("layer"),
      name: "",
      visible: true,
      locked: false,
      opacity: 1,
      strokes: [],
      assetPath: null,
    },
  ];
}

function cloneStrokes(strokes: Stroke[], offsetX = 0, offsetY = 0): Stroke[] {
  return strokes.map((s) => ({
    ...s,
    id: createId("stroke"),
    points: s.points.map((pt) => ({
      ...pt,
      x: pt.x + offsetX,
      y: pt.y + offsetY,
    })),
  }));
}

function createStarterProject(): BoardProject {
  const p1Layers = makeInitialLayers();
  p1Layers[0].strokes = [
    {
      id: createId("stroke"),
      kind: "brush",
      presetId: "rough-blue",
      color: "#2563eb",
      size: 6,
      opacity: 0.55,
      taper: 0.6,
      pressureSize: true,
      cap: "round",
      texture: "pencil",
      points: [
        { x: 140, y: 690, pressure: 0.45 },
        { x: 560, y: 682, pressure: 0.6 },
        { x: 1020, y: 686, pressure: 0.62 },
        { x: 1480, y: 690, pressure: 0.56 },
        { x: 1780, y: 684, pressure: 0.42 },
      ],
    },
    {
      id: createId("stroke"),
      kind: "brush",
      presetId: "toon-ink",
      color: "#1c1a17",
      size: 7,
      opacity: 0.95,
      taper: 0.72,
      pressureSize: true,
      cap: "round",
      texture: "smooth",
      points: [
        { x: 892, y: 422, pressure: 0.45 },
        { x: 936, y: 374, pressure: 0.68 },
        { x: 994, y: 378, pressure: 0.72 },
        { x: 1030, y: 426, pressure: 0.68 },
        { x: 1014, y: 492, pressure: 0.62 },
        { x: 960, y: 522, pressure: 0.55 },
        { x: 904, y: 494, pressure: 0.6 },
        { x: 892, y: 422, pressure: 0.45 },
      ],
    },
    {
      id: createId("stroke"),
      kind: "brush",
      presetId: "toon-ink",
      color: "#1c1a17",
      size: 7,
      opacity: 0.95,
      taper: 0.72,
      pressureSize: true,
      cap: "round",
      texture: "smooth",
      points: [
        { x: 828, y: 688, pressure: 0.52 },
        { x: 856, y: 565, pressure: 0.72 },
        { x: 958, y: 530, pressure: 0.66 },
        { x: 1064, y: 568, pressure: 0.72 },
        { x: 1092, y: 688, pressure: 0.5 },
      ],
    },
  ];

  const p1: Panel = {
    id: createId("panel"),
    name: "01",
    durationFrames: 48,
    dialogue: "EXT. RIDGE — WIND HOWLS.",
    actionNotes: "Wide establishing shot. Lone silhouette faces the horizon.",
    cameraNotes: "Slow linear push-in 14%",
    layers: p1Layers,
    cameraKeyframes: [
      {
        id: createId("ckf"),
        frame: 0,
        x: 0,
        y: 0,
        zoom: 1,
        rotationDeg: 0,
        easing: "linear",
      },
      {
        id: createId("ckf"),
        frame: 47,
        x: 0,
        y: -24,
        zoom: 1.14,
        rotationDeg: 0,
        easing: "linear",
      },
    ],
  };

  const p2: Panel = {
    id: createId("panel"),
    name: "02",
    durationFrames: 36,
    dialogue: "KAI (O.S.)\nWe don't have much daylight left.",
    actionNotes: "Medium close-up. Character turns toward camera.",
    cameraNotes: "Static, shallow DOF",
    layers: makeInitialLayers(),
    cameraKeyframes: [],
  };

  const p3: Panel = {
    id: createId("panel"),
    name: "03",
    durationFrames: 60,
    dialogue: "",
    actionNotes: "Over-the-shoulder view toward the valley beacons lighting up.",
    cameraNotes: "Pan right to reveal valley",
    layers: makeInitialLayers(),
    cameraKeyframes: [],
  };

  const p4: Panel = {
    id: createId("panel"),
    name: "01",
    durationFrames: 48,
    dialogue: "KAI\nLet's move.",
    actionNotes: "Cut to boots stepping off the ledge into the trail.",
    cameraNotes: "Handheld tilt down",
    layers: makeInitialLayers(),
    cameraKeyframes: [],
  };

  return {
    schemaVersion: 2,
    id: createId("proj"),
    title: "Sequence 01 — The Ridge",
    fps: 24,
    resolution: { width: 1920, height: 1080 },
    scenes: [
      {
        id: createId("scene"),
        number: "1",
        heading: "EXT. MOUNTAIN RIDGE - DUSK",
        panels: [p1, p2, p3],
      },
      {
        id: createId("scene"),
        number: "2",
        heading: "EXT. VALLEY TRAIL - CONTINUOUS",
        panels: [p4],
      },
    ],
    audioTracks: [
      {
        id: createId("atrack"),
        name: "Dialogue",
        muted: false,
        solo: false,
        locked: false,
        volume: 1,
        clips: [],
      },
      {
        id: createId("atrack"),
        name: "SFX / Music",
        muted: false,
        solo: false,
        locked: false,
        volume: 0.85,
        clips: [],
      },
    ],
    markers: [
      {
        id: createId("marker"),
        frame: 0,
        label: "Opening Beat",
        color: "#f59e0b",
      },
      {
        id: createId("marker"),
        frame: 144,
        label: "Scene 2 Cut",
        color: "#38bdf8",
      },
    ],
  };
}

export type ViewportAction =
  | "fit"
  | "100"
  | "zoomIn"
  | "zoomOut"
  | "flipH"
  | "resetView";

export type WorkspacePresetId = "storyboard" | "drawing" | "animatic" | "minimal";

export interface WorkspaceLayout {
  preset: WorkspacePresetId | "custom";
  showToolRail: boolean;
  showInspector: boolean;
  showTimeline: boolean;
  inspectorWidth: number;
  timelineHeight: number;
  uiScale: number; // 0.85 .. 1.25
}

const LAYOUT_STORAGE_KEY = "luminis.board.layout.v1";
const THEME_STORAGE_KEY = "luminis_theme";
const RECENT_STORAGE_KEY = "luminis.board.recent.v1";

function loadRecentProjects(): RecentBoardProject[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(RECENT_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as RecentBoardProject[]) : [];
  } catch {
    return [];
  }
}

function persistRecentProjects(items: RecentBoardProject[]) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(
      RECENT_STORAGE_KEY,
      JSON.stringify(items.slice(0, 8))
    );
  } catch {
    // ignore storage errors
  }
}

function loadInitialTheme(): ThemeMode {
  if (typeof window === "undefined") return "default:dark";
  try {
    return window.localStorage.getItem(THEME_STORAGE_KEY) || "default:dark";
  } catch {
    return "default:dark";
  }
}

const WORKSPACE_PRESETS: Record<WorkspacePresetId, WorkspaceLayout> = {
  storyboard: {
    preset: "storyboard",
    showToolRail: true,
    showInspector: true,
    showTimeline: true,
    inspectorWidth: 276,
    timelineHeight: 254,
    uiScale: 1,
  },
  drawing: {
    preset: "drawing",
    showToolRail: true,
    showInspector: true,
    showTimeline: false,
    inspectorWidth: 268,
    timelineHeight: 254,
    uiScale: 1,
  },
  animatic: {
    preset: "animatic",
    showToolRail: true,
    showInspector: false,
    showTimeline: true,
    inspectorWidth: 276,
    timelineHeight: 330,
    uiScale: 1,
  },
  minimal: {
    preset: "minimal",
    showToolRail: false,
    showInspector: false,
    showTimeline: false,
    inspectorWidth: 276,
    timelineHeight: 254,
    uiScale: 1,
  },
};

function loadInitialLayout(): WorkspaceLayout {
  if (typeof window === "undefined") return WORKSPACE_PRESETS.storyboard;
  try {
    const raw = window.localStorage.getItem(LAYOUT_STORAGE_KEY);
    if (!raw) return WORKSPACE_PRESETS.storyboard;
    const parsed = JSON.parse(raw) as Partial<WorkspaceLayout>;
    return {
      ...WORKSPACE_PRESETS.storyboard,
      ...parsed,
      inspectorWidth: Math.max(
        210,
        Math.min(480, Number(parsed.inspectorWidth) || 276)
      ),
      timelineHeight: Math.max(
        160,
        Math.min(520, Number(parsed.timelineHeight) || 254)
      ),
      uiScale: Math.max(0.85, Math.min(1.25, Number(parsed.uiScale) || 1)),
    };
  } catch {
    return WORKSPACE_PRESETS.storyboard;
  }
}

function persistLayout(layout: WorkspaceLayout) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(LAYOUT_STORAGE_KEY, JSON.stringify(layout));
  } catch {
    // ignore storage quota / privacy errors
  }
}

export interface BoardState {
  project: BoardProject;
  activePanelId: string;
  activeLayerId: string;
  selectedStrokeIds: string[];
  selectedAudioClip: { trackId: string; clipId: string } | null;
  clipboardStrokes: Stroke[];
  clipboardCameraPose: CameraPose | null;
  playheadFrame: number;
  isPlaying: boolean;
  playbackRate: number; // 1, 2, 4, -1, -2, -4
  isLooping: boolean;
  snapping: boolean;
  pixelsPerFrame: number;
  videoTrackVisible: boolean;
  videoTrackLocked: boolean;
  brush: BrushSettings;
  shape: ShapeToolSettings;
  recentColors: string[];
  onionSkin: OnionSkinSettings;
  guides: StageGuides;
  cameraViewMode: CameraViewMode;
  workspaceView: BoardWorkspaceView;
  showWelcome: boolean;
  projectFolderName: string | null;
  projectFilePath: string | null;
  projectSourceKind: BoardProjectSourceKind | null;
  projectHandleKey: string | null;
  recentProjects: RecentBoardProject[];
  toast: string | null;
  spacePanActive: boolean;
  theme: ThemeMode;
  layout: WorkspaceLayout;
  viewportCommand: { id: number; action: ViewportAction } | null;
  past: BoardProject[];
  future: BoardProject[];
}

const MAX_HISTORY = 80;

const initialProject = createStarterProject();
const initialPanel = initialProject.scenes[0].panels[0];
const defaultPreset = BRUSH_PRESETS[0];

let viewportCmdSeq = 0;

let state: BoardState = {
  project: initialProject,
  activePanelId: initialPanel.id,
  activeLayerId: initialPanel.layers[0].id,
  selectedStrokeIds: [],
  selectedAudioClip: null,
  clipboardStrokes: [],
  clipboardCameraPose: null,
  playheadFrame: 0,
  isPlaying: false,
  playbackRate: 1,
  isLooping: true,
  snapping: true,
  pixelsPerFrame: 4.5,
  videoTrackVisible: true,
  videoTrackLocked: false,
  brush: {
    tool: "brush",
    presetId: defaultPreset.id,
    color: "#1c1a17",
    size: defaultPreset.size,
    opacity: defaultPreset.opacity,
    smoothing: defaultPreset.smoothing,
    stabilizer: 0,
    stabilizerMode: "weighted",
    taper: defaultPreset.taper,
    pressureSize: defaultPreset.pressureSize,
    cap: defaultPreset.cap,
    texture: defaultPreset.texture,
    eraserSize: 28,
    eraserMode: "mask",
  },
  shape: {
    kind: "rect",
    fillEnabled: false,
    fillColor: "#3b82f6",
    polygonSides: 5,
  },
  recentColors: [
    "#1c1a17",
    "#2563eb",
    "#dc2626",
    "#4b5563",
    "#b45309",
    "#94a3b8",
  ],
  onionSkin: {
    enabled: true,
    prevCount: 1,
    nextCount: 1,
    opacity: 0.28,
    falloff: true,
    prevColor: "#ef4444",
    nextColor: "#22c55e",
    mode: "tint",
    drawInFront: false,
  },
  guides: {
    safeFrames: true,
    ruleOfThirds: false,
    cameraOverlay: true,
    perspectiveRuler: {
      enabled: false,
      mode: "2pt",
      horizonY: 0.48,
      vanishingPoints: [
        { x: 0.12, y: 0.48 },
        { x: 0.88, y: 0.48 },
        { x: 0.5, y: 1.35 },
      ],
      snapToRuler: true,
      editHandles: true,
      opacity: 0.75,
    },
  },
  cameraViewMode: "stage",
  workspaceView: "timeline",
  showWelcome: true,
  projectFolderName: null,
  projectFilePath: null,
  projectSourceKind: null,
  projectHandleKey: null,
  recentProjects: loadRecentProjects(),
  toast: null,
  spacePanActive: false,
  theme: loadInitialTheme(),
  layout: loadInitialLayout(),
  viewportCommand: null,
  past: [],
  future: [],
};

const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) {
    listener();
  }
}

function setState(updater: (prev: BoardState) => BoardState) {
  state = updater(state);
  emit();
}

function commitProject(
  mutator: (project: BoardProject) => BoardProject,
  extra?: Partial<BoardState>
) {
  setState((prev) => {
    const nextProject = mutator(prev.project);
    const past = [...prev.past, prev.project].slice(-MAX_HISTORY);
    return {
      ...prev,
      ...extra,
      project: nextProject,
      past,
      future: [],
    };
  });
}

function updatePanelById(
  project: BoardProject,
  panelId: string,
  updater: (panel: Panel) => Panel
): BoardProject {
  return {
    ...project,
    scenes: project.scenes.map((scene) => ({
      ...scene,
      panels: scene.panels.map((p) => (p.id === panelId ? updater(p) : p)),
    })),
  };
}

function findPanel(project: BoardProject, panelId: string): Panel | null {
  for (const scene of project.scenes) {
    for (const panel of scene.panels) {
      if (panel.id === panelId) return panel;
    }
  }
  return null;
}

export const boardActions = {
  getState: () => state,

  // ---- Project ----
  setProjectTitle(title: string) {
    setState((prev) => ({
      ...prev,
      project: { ...prev.project, title },
    }));
  },

  setProjectResolution(width: number, height: number) {
    commitProject((project) => ({
      ...project,
      resolution: {
        width: Math.max(320, Math.min(7680, Math.round(width))),
        height: Math.max(240, Math.min(4320, Math.round(height))),
      },
    }));
  },

  setProjectFps(fps: number) {
    const clamped = Math.max(1, Math.min(120, Math.round(fps * 1000) / 1000));
    commitProject((project) => ({
      ...project,
      fps: clamped,
    }));
  },

  setShowWelcome(show: boolean) {
    setState((prev) => ({
      ...prev,
      showWelcome: show,
      isPlaying: show ? false : prev.isPlaying,
    }));
  },

  notify(message: string | null) {
    setState((prev) => ({ ...prev, toast: message }));
  },

  recordSavedProject(
    folderName?: string | null,
    meta?: {
      filePath?: string | null;
      sourceKind?: BoardProjectSourceKind | null;
      handleKey?: string | null;
    }
  ) {
    const proj = state.project;
    const panelCount = flattenPanels(proj).length;
    const resolvedFolderName = folderName ?? state.projectFolderName ?? undefined;
    const resolvedFilePath =
      meta?.filePath !== undefined
        ? meta.filePath ?? undefined
        : state.projectFilePath ?? undefined;
    const resolvedSourceKind =
      meta?.sourceKind !== undefined
        ? meta.sourceKind ?? undefined
        : state.projectSourceKind ?? undefined;
    const resolvedHandleKey =
      meta?.handleKey !== undefined
        ? meta.handleKey ?? undefined
        : state.projectHandleKey ?? undefined;

    const entry: RecentBoardProject = {
      id: proj.id,
      title: proj.title.trim() || "Untitled Storyboard",
      resolution: { ...proj.resolution },
      fps: proj.fps,
      panelCount,
      savedAt: new Date().toISOString(),
      folderName: resolvedFolderName,
      filePath: resolvedFilePath,
      sourceKind: resolvedSourceKind,
      handleKey: resolvedHandleKey,
    };

    const isSameRecent = (r: RecentBoardProject): boolean => {
      if (
        entry.filePath &&
        r.filePath &&
        r.filePath.toLowerCase() === entry.filePath.toLowerCase()
      ) {
        return true;
      }
      if (entry.handleKey && r.handleKey && r.handleKey === entry.handleKey) {
        return true;
      }
      // Replace legacy entries (no saved path/handle) or entries without distinct locations
      const rIsLegacy = !r.filePath && !r.handleKey;
      const entryIsLegacy = !entry.filePath && !entry.handleKey;
      if (rIsLegacy || entryIsLegacy) {
        if (r.id === entry.id) return true;
        if (entry.folderName && r.folderName === entry.folderName) return true;
      }
      return false;
    };

    const nextRecent = [
      entry,
      ...state.recentProjects.filter((r) => !isSameRecent(r)),
    ].slice(0, 8);
    persistRecentProjects(nextRecent);
    setState((prev) => ({
      ...prev,
      projectFolderName: resolvedFolderName ?? null,
      projectFilePath: resolvedFilePath ?? null,
      projectSourceKind: resolvedSourceKind ?? null,
      projectHandleKey: resolvedHandleKey ?? null,
      recentProjects: nextRecent,
    }));
  },

  removeRecentProject(target: RecentBoardProject) {
    const nextRecent = state.recentProjects.filter((r) => {
      if (target.filePath && r.filePath) {
        return r.filePath.toLowerCase() !== target.filePath.toLowerCase();
      }
      if (target.handleKey && r.handleKey) {
        return r.handleKey !== target.handleKey;
      }
      return !(
        r.id === target.id &&
        r.savedAt === target.savedAt &&
        (r.folderName ?? "") === (target.folderName ?? "")
      );
    });
    if (target.handleKey) {
      void deleteRecentHandle(target.handleKey);
    }
    persistRecentProjects(nextRecent);
    setState((prev) => ({
      ...prev,
      recentProjects: nextRecent,
    }));
  },

  createCustomProject(spec: {
    title?: string;
    width: number;
    height: number;
    fps: number;
  }) {
    const fresh: BoardProject = {
      schemaVersion: 2,
      id: createId("proj"),
      title: spec.title?.trim() || "Untitled Storyboard",
      fps: Math.max(1, Math.min(120, Math.round(spec.fps * 1000) / 1000)),
      resolution: {
        width: Math.max(320, Math.min(7680, Math.round(spec.width))),
        height: Math.max(240, Math.min(4320, Math.round(spec.height))),
      },
      scenes: [
        {
          id: createId("scene"),
          number: "1",
          heading: "INT. SCENE ONE - DAY",
          panels: [
            {
              id: createId("panel"),
              name: "01",
              durationFrames: Math.max(12, Math.round(spec.fps * 2)),
              dialogue: "",
              actionNotes: "",
              cameraNotes: "",
              layers: makeInitialLayers(),
              cameraKeyframes: [],
            },
          ],
        },
      ],
      audioTracks: [
        {
          id: createId("atrack"),
          name: "Dialogue",
          muted: false,
          solo: false,
          locked: false,
          volume: 1,
          clips: [],
        },
        {
          id: createId("atrack"),
          name: "SFX / Music",
          muted: false,
          solo: false,
          locked: false,
          volume: 0.85,
          clips: [],
        },
      ],
      markers: [],
    };
    const firstPanel = fresh.scenes[0].panels[0];
    setState((prev) => ({
      ...prev,
      project: fresh,
      activePanelId: firstPanel.id,
      activeLayerId: firstPanel.layers[0].id,
      selectedStrokeIds: [],
      selectedAudioClip: null,
      playheadFrame: 0,
      isPlaying: false,
      playbackRate: 1,
      showWelcome: false,
      projectFolderName: null,
      projectFilePath: null,
      projectSourceKind: null,
      projectHandleKey: null,
      past: [],
      future: [],
    }));
  },

  openSampleProject() {
    const sample = createStarterProject();
    const firstPanel = sample.scenes[0].panels[0];
    setState((prev) => ({
      ...prev,
      project: sample,
      activePanelId: firstPanel.id,
      activeLayerId: firstPanel.layers[0].id,
      selectedStrokeIds: [],
      selectedAudioClip: null,
      playheadFrame: 0,
      isPlaying: false,
      playbackRate: 1,
      showWelcome: false,
      projectFolderName: null,
      projectFilePath: null,
      projectSourceKind: null,
      projectHandleKey: null,
      past: [],
      future: [],
    }));
  },

  loadProject(
    project: BoardProject,
    folderName: string | null = null,
    meta?: {
      filePath?: string | null;
      sourceKind?: BoardProjectSourceKind | null;
      handleKey?: string | null;
    }
  ) {
    const flat = flattenPanels(project);
    const firstPanel = flat[0]?.panel;
    if (!firstPanel) return;
    if (firstPanel.layers.length === 0) {
      firstPanel.layers = makeInitialLayers();
    }
    setState((prev) => ({
      ...prev,
      project,
      activePanelId: firstPanel.id,
      activeLayerId: firstPanel.layers[0].id,
      selectedStrokeIds: [],
      selectedAudioClip: null,
      playheadFrame: 0,
      isPlaying: false,
      playbackRate: 1,
      showWelcome: false,
      projectFolderName: folderName,
      projectFilePath: meta?.filePath ?? null,
      projectSourceKind: meta?.sourceKind ?? null,
      projectHandleKey: meta?.handleKey ?? null,
      past: [],
      future: [],
    }));
    boardActions.recordSavedProject(folderName, {
      filePath: meta?.filePath ?? null,
      sourceKind: meta?.sourceKind ?? null,
      handleKey: meta?.handleKey ?? null,
    });
  },

  resetNewProject() {
    boardActions.createCustomProject({
      title: "Untitled Storyboard",
      width: state.project.resolution.width,
      height: state.project.resolution.height,
      fps: state.project.fps,
    });
  },

  // ---- Selection & Playback (incl. DaVinci J/K/L Shuttle) ----
  setPlayheadFrame(frame: number, syncActivePanel = true) {
    setState((prev) => {
      const total = getTotalFrames(prev.project);
      const clamped = Math.max(0, Math.min(total - 1, Math.round(frame)));
      if (!syncActivePanel) {
        return { ...prev, playheadFrame: clamped };
      }
      const flat = flattenPanels(prev.project);
      const hit = findPanelAtFrame(flat, clamped);
      if (!hit || hit.panel.id === prev.activePanelId) {
        return { ...prev, playheadFrame: clamped };
      }
      const nextLayerId =
        hit.panel.layers.find((l) => l.visible && !l.locked)?.id ??
        hit.panel.layers[0]?.id ??
        "";
      return {
        ...prev,
        playheadFrame: clamped,
        activePanelId: hit.panel.id,
        activeLayerId: nextLayerId,
        selectedStrokeIds: [],
      };
    });
  },

  selectPanel(panelId: string, jumpPlayhead = true) {
    setState((prev) => {
      const flat = flattenPanels(prev.project);
      const hit = flat.find((f) => f.panel.id === panelId);
      if (!hit) return prev;
      const keepLayer = hit.panel.layers.find(
        (l) => l.id === prev.activeLayerId
      );
      const nextLayerId =
        keepLayer?.id ??
        hit.panel.layers.find((l) => l.visible && !l.locked)?.id ??
        hit.panel.layers[0]?.id ??
        "";
      const playheadInside =
        prev.playheadFrame >= hit.startFrame &&
        prev.playheadFrame < hit.endFrame;
      return {
        ...prev,
        activePanelId: hit.panel.id,
        activeLayerId: nextLayerId,
        selectedStrokeIds:
          hit.panel.id === prev.activePanelId ? prev.selectedStrokeIds : [],
        selectedAudioClip: null,
        playheadFrame:
          jumpPlayhead && !playheadInside ? hit.startFrame : prev.playheadFrame,
      };
    });
  },

  stepPanel(delta: -1 | 1) {
    const flat = flattenPanels(state.project);
    const idx = flat.findIndex((f) => f.panel.id === state.activePanelId);
    if (idx === -1) return;
    const next = flat[Math.max(0, Math.min(flat.length - 1, idx + delta))];
    if (next) {
      boardActions.selectPanel(next.panel.id, true);
    }
  },

  setPlaying(isPlaying: boolean) {
    setState((prev) => ({
      ...prev,
      isPlaying,
      playbackRate: isPlaying ? prev.playbackRate || 1 : 1,
    }));
  },

  togglePlaying() {
    setState((prev) => ({
      ...prev,
      isPlaying: !prev.isPlaying,
      playbackRate: 1,
    }));
  },

  shuttleForward() {
    setState((prev) => {
      if (!prev.isPlaying || prev.playbackRate < 0) {
        return { ...prev, isPlaying: true, playbackRate: 1 };
      }
      const nextRate =
        prev.playbackRate === 1 ? 2 : prev.playbackRate === 2 ? 4 : 4;
      return { ...prev, isPlaying: true, playbackRate: nextRate };
    });
  },

  shuttleReverse() {
    setState((prev) => {
      if (!prev.isPlaying || prev.playbackRate > 0) {
        return { ...prev, isPlaying: true, playbackRate: -1 };
      }
      const nextRate =
        prev.playbackRate === -1 ? -2 : prev.playbackRate === -2 ? -4 : -4;
      return { ...prev, isPlaying: true, playbackRate: nextRate };
    });
  },

  shuttlePause() {
    setState((prev) => ({ ...prev, isPlaying: false, playbackRate: 1 }));
  },

  toggleLooping() {
    setState((prev) => ({ ...prev, isLooping: !prev.isLooping }));
  },

  toggleSnapping() {
    setState((prev) => ({ ...prev, snapping: !prev.snapping }));
  },

  setPixelsPerFrame(ppf: number) {
    setState((prev) => ({
      ...prev,
      pixelsPerFrame: Math.max(1.2, Math.min(24, ppf)),
    }));
  },

  toggleVideoTrackVisible() {
    setState((prev) => ({
      ...prev,
      videoTrackVisible: !prev.videoTrackVisible,
    }));
  },

  toggleVideoTrackLocked() {
    setState((prev) => ({
      ...prev,
      videoTrackLocked: !prev.videoTrackLocked,
    }));
  },

  setSpacePanActive(active: boolean) {
    setState((prev) =>
      prev.spacePanActive === active
        ? prev
        : { ...prev, spacePanActive: active }
    );
  },

  triggerViewport(action: ViewportAction) {
    viewportCmdSeq += 1;
    setState((prev) => ({
      ...prev,
      viewportCommand: { id: viewportCmdSeq, action },
    }));
  },

  // ---- Theme & Modular Workspace Layout ----
  setTheme(theme: ThemeMode) {
    setState((prev) => ({ ...prev, theme }));
    if (typeof window !== "undefined") {
      try {
        window.localStorage.setItem(THEME_STORAGE_KEY, theme);
      } catch {
        // ignore storage errors
      }
    }
  },

  updateLayout(patch: Partial<WorkspaceLayout>) {
    setState((prev) => {
      const next: WorkspaceLayout = {
        ...prev.layout,
        ...patch,
        preset: patch.preset ?? "custom",
      };
      next.inspectorWidth = Math.max(210, Math.min(480, Math.round(next.inspectorWidth)));
      next.timelineHeight = Math.max(160, Math.min(520, Math.round(next.timelineHeight)));
      next.uiScale = Math.max(0.85, Math.min(1.25, Math.round(next.uiScale * 100) / 100));
      persistLayout(next);
      return { ...prev, layout: next };
    });
  },

  togglePanelVisibility(which: "showToolRail" | "showInspector" | "showTimeline") {
    const curr = state.layout[which];
    boardActions.updateLayout({ [which]: !curr });
  },

  applyWorkspacePreset(preset: WorkspacePresetId) {
    setState((prev) => {
      const next: WorkspaceLayout = {
        ...WORKSPACE_PRESETS[preset],
        uiScale: prev.layout.uiScale,
      };
      persistLayout(next);
      return { ...prev, layout: next };
    });
  },

  toggleFocusMode() {
    const l = state.layout;
    const allHidden = !l.showToolRail && !l.showInspector && !l.showTimeline;
    if (allHidden) {
      boardActions.applyWorkspacePreset("storyboard");
    } else {
      boardActions.applyWorkspacePreset("minimal");
    }
  },

  // ---- Tools, Brush Presets & Real-Time Brush Edits ----
  setTool(tool: CanvasTool) {
    setState((prev) => ({
      ...prev,
      brush: { ...prev.brush, tool },
      selectedStrokeIds: tool === "select" ? prev.selectedStrokeIds : [],
    }));
  },

  applyBrushPreset(presetId: string) {
    const preset: BrushPreset = getBrushPreset(presetId);
    setState((prev) => {
      const nextColor = preset.defaultColor ?? prev.brush.color;
      const nextBrush: BrushSettings = {
        ...prev.brush,
        tool: "brush",
        presetId: preset.id,
        size: preset.size,
        opacity: preset.opacity,
        smoothing: preset.smoothing,
        taper: preset.taper,
        pressureSize: preset.pressureSize,
        cap: preset.cap,
        texture: preset.texture,
        color: nextColor,
      };
      return {
        ...prev,
        brush: nextBrush,
      };
    });
  },

  setBrushColor(color: string, applyToSelection = true) {
    const normalized = color.toLowerCase();
    setState((prev) => {
      const recent = [
        normalized,
        ...prev.recentColors.filter((c) => c.toLowerCase() !== normalized),
      ].slice(0, 10);

      let nextProject = prev.project;
      if (applyToSelection && prev.selectedStrokeIds.length > 0) {
        const selected = new Set(prev.selectedStrokeIds);
        nextProject = updatePanelById(prev.project, prev.activePanelId, (p) => ({
          ...p,
          layers: p.layers.map((l) =>
            l.id === prev.activeLayerId
              ? {
                  ...l,
                  strokes: l.strokes.map((s) =>
                    selected.has(s.id) &&
                    (s.kind === "brush" || s.kind === "shape")
                      ? { ...s, color: normalized }
                      : s
                  ),
                }
              : l
          ),
        }));
      }

      return {
        ...prev,
        project: nextProject,
        brush: { ...prev.brush, color: normalized },
        recentColors: recent,
      };
    });
  },

  setBrushSize(size: number, applyToSelection = true) {
    const clamped = Math.max(1, Math.min(120, Math.round(size)));
    setState((prev) => {
      if (prev.brush.tool === "eraser") {
        return { ...prev, brush: { ...prev.brush, eraserSize: clamped } };
      }
      let nextProject = prev.project;
      if (applyToSelection && prev.selectedStrokeIds.length > 0) {
        const selected = new Set(prev.selectedStrokeIds);
        nextProject = updatePanelById(prev.project, prev.activePanelId, (p) => ({
          ...p,
          layers: p.layers.map((l) =>
            l.id === prev.activeLayerId
              ? {
                  ...l,
                  strokes: l.strokes.map((s) =>
                    selected.has(s.id) &&
                    (s.kind === "brush" || s.kind === "shape")
                      ? { ...s, size: clamped }
                      : s
                  ),
                }
              : l
          ),
        }));
      }
      return {
        ...prev,
        project: nextProject,
        brush: { ...prev.brush, size: clamped },
      };
    });
  },

  setBrushOpacity(opacity: number, applyToSelection = true) {
    const clamped = Math.max(0.05, Math.min(1, opacity));
    setState((prev) => {
      let nextProject = prev.project;
      if (applyToSelection && prev.selectedStrokeIds.length > 0) {
        const selected = new Set(prev.selectedStrokeIds);
        nextProject = updatePanelById(prev.project, prev.activePanelId, (p) => ({
          ...p,
          layers: p.layers.map((l) =>
            l.id === prev.activeLayerId
              ? {
                  ...l,
                  strokes: l.strokes.map((s) =>
                    selected.has(s.id) && s.kind !== "eraser"
                      ? { ...s, opacity: clamped }
                      : s
                  ),
                }
              : l
          ),
        }));
      }
      return {
        ...prev,
        project: nextProject,
        brush: { ...prev.brush, opacity: clamped },
      };
    });
  },

  setBrushSmoothing(smoothing: number) {
    setState((prev) => ({
      ...prev,
      brush: {
        ...prev.brush,
        smoothing: Math.max(0, Math.min(100, Math.round(smoothing))),
      },
    }));
  },

  setBrushStabilizer(stabilizer: number) {
    setState((prev) => ({
      ...prev,
      brush: {
        ...prev.brush,
        stabilizer: Math.max(0, Math.min(100, Math.round(stabilizer))),
      },
    }));
  },

  setBrushStabilizerMode(mode: "weighted" | "string") {
    setState((prev) => ({
      ...prev,
      brush: { ...prev.brush, stabilizerMode: mode },
    }));
  },

  setPerspectiveRuler(next: NonNullable<BoardState["guides"]["perspectiveRuler"]>) {
    setState((prev) => ({
      ...prev,
      guides: { ...prev.guides, perspectiveRuler: next },
    }));
  },

  togglePerspectiveRuler() {
    setState((prev) => {
      const cur = prev.guides.perspectiveRuler ?? {
        enabled: false,
        mode: "2pt" as const,
        horizonY: 0.48,
        vanishingPoints: [
          { x: 0.12, y: 0.48 },
          { x: 0.88, y: 0.48 },
          { x: 0.5, y: 1.35 },
        ],
        snapToRuler: true,
        editHandles: true,
        opacity: 0.75,
      };
      return {
        ...prev,
        guides: {
          ...prev.guides,
          perspectiveRuler: { ...cur, enabled: !cur.enabled },
        },
      };
    });
  },

  setBrushTaper(taper: number) {
    setState((prev) => ({
      ...prev,
      brush: { ...prev.brush, taper: Math.max(0, Math.min(1, taper)) },
    }));
  },

  togglePressureSize() {
    setState((prev) => ({
      ...prev,
      brush: { ...prev.brush, pressureSize: !prev.brush.pressureSize },
    }));
  },

  setEraserMode(mode: EraserMode) {
    setState((prev) => ({
      ...prev,
      brush: { ...prev.brush, eraserMode: mode },
    }));
  },

  setShapeKind(kind: ShapeKind) {
    setState((prev) => ({
      ...prev,
      shape: { ...prev.shape, kind },
      brush: { ...prev.brush, tool: "shape" },
    }));
  },

  toggleShapeFill(applyToSelection = true) {
    const nextEnabled = !state.shape.fillEnabled;
    setState((prev) => ({
      ...prev,
      shape: { ...prev.shape, fillEnabled: nextEnabled },
    }));
    if (applyToSelection && state.selectedStrokeIds.length > 0) {
      const selected = new Set(state.selectedStrokeIds);
      const fillVal = nextEnabled ? state.shape.fillColor : null;
      commitProject((project) =>
        updatePanelById(project, state.activePanelId, (panel) => ({
          ...panel,
          layers: panel.layers.map((layer) =>
            layer.id === state.activeLayerId
              ? {
                  ...layer,
                  strokes: layer.strokes.map((s) =>
                    selected.has(s.id) && s.kind === "shape"
                      ? { ...s, fillColor: fillVal }
                      : s
                  ),
                }
              : layer
          ),
        }))
      );
    }
  },

  setShapeFillColor(color: string, applyToSelection = true) {
    setState((prev) => ({
      ...prev,
      shape: { ...prev.shape, fillColor: color, fillEnabled: true },
    }));
    if (applyToSelection && state.selectedStrokeIds.length > 0) {
      const selected = new Set(state.selectedStrokeIds);
      commitProject((project) =>
        updatePanelById(project, state.activePanelId, (panel) => ({
          ...panel,
          layers: panel.layers.map((layer) =>
            layer.id === state.activeLayerId
              ? {
                  ...layer,
                  strokes: layer.strokes.map((s) =>
                    selected.has(s.id) && s.kind === "shape"
                      ? { ...s, fillColor: color }
                      : s
                  ),
                }
              : layer
          ),
        }))
      );
    }
  },

  insertImageStroke(image: ImageStrokeMeta) {
    const panel = findPanel(state.project, state.activePanelId);
    if (!panel) return;

    const artW = state.project.resolution.width;
    const artH = state.project.resolution.height;
    const natW = Math.max(1, image.naturalWidth);
    const natH = Math.max(1, image.naturalHeight);
    const fitScale = Math.min(1, (artW * 0.72) / natW, (artH * 0.72) / natH);
    const w = natW * fitScale;
    const h = natH * fitScale;
    const left = (artW - w) * 0.5;
    const top = (artH - h) * 0.5;

    const newStroke: Stroke = {
      id: createId("img"),
      kind: "image",
      presetId: "image",
      color: "#ffffff",
      size: 0,
      opacity: 1,
      taper: 0,
      pressureSize: false,
      cap: "round",
      texture: "smooth",
      rotation: 0,
      closed: true,
      image,
      points: [
        { x: left, y: top, pressure: 1 },
        { x: left + w, y: top, pressure: 1 },
        { x: left + w, y: top + h, pressure: 1 },
        { x: left, y: top + h, pressure: 1 },
      ],
    };

    const currentLayer = panel.layers.find((l) => l.id === state.activeLayerId);
    const needsNewLayer =
      !currentLayer || currentLayer.locked || !currentLayer.visible;
    const targetLayerId = needsNewLayer ? createId("layer") : currentLayer.id;

    commitProject(
      (project) =>
        updatePanelById(project, panel.id, (p) => {
          if (needsNewLayer) {
            return {
              ...p,
              layers: [
                ...p.layers,
                {
                  id: targetLayerId,
                  name: image.name ? image.name.replace(/\.[^.]+$/, "") : "",
                  visible: true,
                  locked: false,
                  opacity: 1,
                  strokes: [newStroke],
                  assetPath: null,
                },
              ],
            };
          }
          return {
            ...p,
            layers: p.layers.map((l) =>
              l.id === targetLayerId
                ? { ...l, strokes: [...l.strokes, newStroke] }
                : l
            ),
          };
        }),
      {
        activeLayerId: targetLayerId,
        selectedStrokeIds: [newStroke.id],
        brush: { ...state.brush, tool: "select" },
      }
    );
  },

  // ---- Onion Skin & Guides ----
  toggleOnionSkin() {
    setState((prev) => ({
      ...prev,
      onionSkin: { ...prev.onionSkin, enabled: !prev.onionSkin.enabled },
    }));
  },

  updateOnionSkin(patch: Partial<OnionSkinSettings>) {
    setState((prev) => ({
      ...prev,
      onionSkin: { ...prev.onionSkin, ...patch },
    }));
  },

  toggleGuide(key: keyof StageGuides) {
    setState((prev) => ({
      ...prev,
      guides: { ...prev.guides, [key]: !prev.guides[key] },
    }));
  },

  setCameraViewMode(mode: CameraViewMode) {
    setState((prev) => ({ ...prev, cameraViewMode: mode }));
  },

  toggleCameraViewMode() {
    setState((prev) => ({
      ...prev,
      cameraViewMode: prev.cameraViewMode === "stage" ? "camera" : "stage",
    }));
  },

  setWorkspaceView(view: BoardWorkspaceView) {
    setState((prev) => ({
      ...prev,
      workspaceView: view,
      isPlaying: view === "wall" ? false : prev.isPlaying,
    }));
  },

  toggleWorkspaceView() {
    setState((prev) => {
      const next: BoardWorkspaceView =
        prev.workspaceView === "timeline" ? "wall" : "timeline";
      return {
        ...prev,
        workspaceView: next,
        isPlaying: next === "wall" ? false : prev.isPlaying,
      };
    });
  },

  // ---- Vector Strokes, Selection & Clipboard ----
  addStroke(panelId: string, layerId: string, stroke: Stroke) {
    commitProject((project) =>
      updatePanelById(project, panelId, (panel) => ({
        ...panel,
        layers: panel.layers.map((layer) =>
          layer.id === layerId
            ? { ...layer, strokes: [...layer.strokes, stroke] }
            : layer
        ),
      }))
    );
  },

  eraseStrokesByIds(panelId: string, layerId: string, strokeIds: string[]) {
    if (strokeIds.length === 0) return;
    const removeSet = new Set(strokeIds);
    commitProject((project) =>
      updatePanelById(project, panelId, (panel) => ({
        ...panel,
        layers: panel.layers.map((layer) =>
          layer.id === layerId
            ? {
                ...layer,
                strokes: layer.strokes.filter((s) => !removeSet.has(s.id)),
              }
            : layer
        ),
      }))
    );
  },

  setSelectedStrokes(ids: string[]) {
    setState((prev) => ({ ...prev, selectedStrokeIds: ids }));
  },

  clearSelection() {
    setState((prev) =>
      prev.selectedStrokeIds.length === 0
        ? prev
        : { ...prev, selectedStrokeIds: [] }
    );
  },

  selectAllStrokesOnActiveLayer() {
    const panel = findPanel(state.project, state.activePanelId);
    const layer = panel?.layers.find((l) => l.id === state.activeLayerId);
    if (!layer) return;
    const ids = layer.strokes
      .filter((s) => s.kind !== "eraser")
      .map((s) => s.id);
    setState((prev) => ({
      ...prev,
      brush: { ...prev.brush, tool: "select" },
      selectedStrokeIds: ids,
    }));
  },

  copySelectedStrokes() {
    const panel = findPanel(state.project, state.activePanelId);
    const layer = panel?.layers.find((l) => l.id === state.activeLayerId);
    if (!layer || state.selectedStrokeIds.length === 0) return;
    const sel = new Set(state.selectedStrokeIds);
    const copied = cloneStrokes(layer.strokes.filter((s) => sel.has(s.id)));
    setState((prev) => ({ ...prev, clipboardStrokes: copied }));
  },

  cutSelectedStrokes() {
    boardActions.copySelectedStrokes();
    boardActions.deleteSelectedStrokes();
  },

  pasteStrokes(offset = 0) {
    if (state.clipboardStrokes.length === 0) return;
    const panel = findPanel(state.project, state.activePanelId);
    const layer = panel?.layers.find((l) => l.id === state.activeLayerId);
    if (!panel || !layer || layer.locked || !layer.visible) return;
    const pasted = cloneStrokes(state.clipboardStrokes, offset, offset);
    commitProject(
      (project) =>
        updatePanelById(project, panel.id, (p) => ({
          ...p,
          layers: p.layers.map((l) =>
            l.id === layer.id ? { ...l, strokes: [...l.strokes, ...pasted] } : l
          ),
        })),
      {
        brush: { ...state.brush, tool: "select" },
        selectedStrokeIds: pasted.map((s) => s.id),
      }
    );
  },

  duplicateSelectedStrokes() {
    const panel = findPanel(state.project, state.activePanelId);
    const layer = panel?.layers.find((l) => l.id === state.activeLayerId);
    if (!panel || !layer || state.selectedStrokeIds.length === 0) return;
    const sel = new Set(state.selectedStrokeIds);
    const duped = cloneStrokes(
      layer.strokes.filter((s) => sel.has(s.id)),
      24,
      24
    );
    commitProject(
      (project) =>
        updatePanelById(project, panel.id, (p) => ({
          ...p,
          layers: p.layers.map((l) =>
            l.id === layer.id ? { ...l, strokes: [...l.strokes, ...duped] } : l
          ),
        })),
      { selectedStrokeIds: duped.map((s) => s.id) }
    );
  },

  deleteSelectedStrokes() {
    if (state.selectedStrokeIds.length === 0) return;
    const removeSet = new Set(state.selectedStrokeIds);
    commitProject(
      (project) =>
        updatePanelById(project, state.activePanelId, (panel) => ({
          ...panel,
          layers: panel.layers.map((layer) =>
            layer.id === state.activeLayerId
              ? {
                  ...layer,
                  strokes: layer.strokes.filter((s) => !removeSet.has(s.id)),
                }
              : layer
          ),
        })),
      { selectedStrokeIds: [] }
    );
  },

  transformSelectedStrokes(
    mapper: (stroke: Stroke) => Stroke,
    recordHistory = false
  ) {
    if (state.selectedStrokeIds.length === 0) return;
    const selected = new Set(state.selectedStrokeIds);
    const apply = (project: BoardProject) =>
      updatePanelById(project, state.activePanelId, (panel) => ({
        ...panel,
        layers: panel.layers.map((layer) =>
          layer.id === state.activeLayerId
            ? {
                ...layer,
                strokes: layer.strokes.map((s) =>
                  selected.has(s.id) ? mapper(s) : s
                ),
              }
            : layer
        ),
      }));

    if (recordHistory) {
      commitProject(apply);
    } else {
      setState((prev) => ({ ...prev, project: apply(prev.project) }));
    }
  },

  reorderSelectedStrokes(where: "front" | "back") {
    if (state.selectedStrokeIds.length === 0) return;
    const selected = new Set(state.selectedStrokeIds);
    commitProject((project) =>
      updatePanelById(project, state.activePanelId, (panel) => ({
        ...panel,
        layers: panel.layers.map((layer) => {
          if (layer.id !== state.activeLayerId) return layer;
          const picked = layer.strokes.filter((s) => selected.has(s.id));
          const rest = layer.strokes.filter((s) => !selected.has(s.id));
          return {
            ...layer,
            strokes: where === "front" ? [...rest, ...picked] : [...picked, ...rest],
          };
        }),
      }))
    );
  },

  pushHistorySnapshot(beforeProject: BoardProject) {
    setState((prev) => ({
      ...prev,
      past: [...prev.past, beforeProject].slice(-MAX_HISTORY),
      future: [],
    }));
  },

  clearLayer(panelId: string, layerId: string) {
    commitProject(
      (project) =>
        updatePanelById(project, panelId, (panel) => ({
          ...panel,
          layers: panel.layers.map((layer) =>
            layer.id === layerId ? { ...layer, strokes: [] } : layer
          ),
        })),
      { selectedStrokeIds: [] }
    );
  },

  // ---- Layer Stack ----
  selectLayer(layerId: string) {
    setState((prev) => ({
      ...prev,
      activeLayerId: layerId,
      selectedStrokeIds: [],
    }));
  },

  addLayer(panelId: string) {
    const panel = findPanel(state.project, panelId);
    if (!panel) return;
    const newLayer: DrawingLayer = {
      id: createId("layer"),
      name: "",
      visible: true,
      locked: false,
      opacity: 1,
      strokes: [],
      assetPath: null,
    };
    commitProject(
      (project) =>
        updatePanelById(project, panelId, (p) => ({
          ...p,
          layers: [...p.layers, newLayer],
        })),
      { activeLayerId: newLayer.id, selectedStrokeIds: [] }
    );
  },

  duplicateLayer(panelId: string, layerId: string) {
    const panel = findPanel(state.project, panelId);
    if (!panel) return;
    const idx = panel.layers.findIndex((l) => l.id === layerId);
    if (idx === -1) return;
    const source = panel.layers[idx];
    const copy: DrawingLayer = {
      ...source,
      id: createId("layer"),
      name: source.name ? `${source.name} Copy` : "",
      strokes: cloneStrokes(source.strokes),
    };
    commitProject(
      (project) =>
        updatePanelById(project, panelId, (p) => {
          const next = [...p.layers];
          next.splice(idx + 1, 0, copy);
          return { ...p, layers: next };
        }),
      { activeLayerId: copy.id, selectedStrokeIds: [] }
    );
  },

  mergeLayerDown(panelId: string, layerId: string) {
    const panel = findPanel(state.project, panelId);
    if (!panel) return;
    const idx = panel.layers.findIndex((l) => l.id === layerId);
    // Index 0 is the bottommost layer; cannot merge down further
    if (idx <= 0) return;
    const upper = panel.layers[idx];
    const lower = panel.layers[idx - 1];
    const merged: DrawingLayer = {
      ...lower,
      strokes: [...lower.strokes, ...upper.strokes],
    };
    commitProject(
      (project) =>
        updatePanelById(project, panelId, (p) => {
          const next = [...p.layers];
          next.splice(idx - 1, 2, merged);
          return { ...p, layers: next };
        }),
      { activeLayerId: merged.id, selectedStrokeIds: [] }
    );
  },

  deleteLayer(panelId: string, layerId: string) {
    const panel = findPanel(state.project, panelId);
    if (!panel || panel.layers.length <= 1) return;
    const remaining = panel.layers.filter((l) => l.id !== layerId);
    const nextActive =
      state.activeLayerId === layerId
        ? remaining[remaining.length - 1].id
        : state.activeLayerId;
    commitProject(
      (project) =>
        updatePanelById(project, panelId, (p) => ({
          ...p,
          layers: p.layers.filter((l) => l.id !== layerId),
        })),
      { activeLayerId: nextActive, selectedStrokeIds: [] }
    );
  },

  updateLayer(
    panelId: string,
    layerId: string,
    patch: Partial<Pick<DrawingLayer, "name" | "visible" | "locked" | "opacity">>
  ) {
    setState((prev) => ({
      ...prev,
      project: updatePanelById(prev.project, panelId, (p) => ({
        ...p,
        layers: p.layers.map((l) => (l.id === layerId ? { ...l, ...patch } : l)),
      })),
    }));
  },

  moveLayer(panelId: string, layerId: string, direction: "up" | "down") {
    commitProject((project) =>
      updatePanelById(project, panelId, (p) => {
        const idx = p.layers.findIndex((l) => l.id === layerId);
        if (idx === -1) return p;
        const target = direction === "up" ? idx + 1 : idx - 1;
        if (target < 0 || target >= p.layers.length) return p;
        const next = [...p.layers];
        const [moved] = next.splice(idx, 1);
        next.splice(target, 0, moved);
        return { ...p, layers: next };
      })
    );
  },

  // ---- Camera Keyframes (Default Easing: Linear!) ----
  copyCameraPose(pose: CameraPose) {
    setState((prev) => ({ ...prev, clipboardCameraPose: { ...pose } }));
  },

  pasteCameraPose(panelId: string, localFrame: number) {
    const pose = state.clipboardCameraPose;
    if (!pose) return;
    boardActions.upsertCameraKeyframe(panelId, localFrame, pose, "linear", true);
  },

  upsertCameraKeyframe(
    panelId: string,
    localFrame: number,
    pose: CameraPose,
    easing: CameraEasing = "linear",
    recordHistory = true
  ) {
    const apply = (project: BoardProject) =>
      updatePanelById(project, panelId, (panel) => {
        const clampedFrame = Math.max(
          0,
          Math.min(panel.durationFrames - 1, Math.round(localFrame))
        );
        const clampedZoom = Math.max(0.25, Math.min(4, pose.zoom));
        const existingIdx = panel.cameraKeyframes.findIndex(
          (k) => k.frame === clampedFrame
        );
        const nextKfs = [...panel.cameraKeyframes];
        if (existingIdx >= 0) {
          nextKfs[existingIdx] = {
            ...nextKfs[existingIdx],
            x: Math.round(pose.x * 10) / 10,
            y: Math.round(pose.y * 10) / 10,
            zoom: Math.round(clampedZoom * 1000) / 1000,
            rotationDeg: Math.round(pose.rotationDeg * 10) / 10,
          };
        } else {
          nextKfs.push({
            id: createId("ckf"),
            frame: clampedFrame,
            x: Math.round(pose.x * 10) / 10,
            y: Math.round(pose.y * 10) / 10,
            zoom: Math.round(clampedZoom * 1000) / 1000,
            rotationDeg: Math.round(pose.rotationDeg * 10) / 10,
            easing,
          });
          nextKfs.sort((a, b) => a.frame - b.frame);
        }
        return { ...panel, cameraKeyframes: nextKfs };
      });

    if (recordHistory) {
      commitProject(apply);
    } else {
      setState((prev) => ({ ...prev, project: apply(prev.project) }));
    }
  },

  moveCameraKeyframe(
    panelId: string,
    keyframeId: string,
    nextFrame: number,
    recordHistory = false
  ) {
    const apply = (project: BoardProject) =>
      updatePanelById(project, panelId, (panel) => {
        const clamped = Math.max(
          0,
          Math.min(panel.durationFrames - 1, Math.round(nextFrame))
        );
        // Remove any distinct keyframe colliding at target frame only when committing
        const updated = panel.cameraKeyframes
          .map((k) => (k.id === keyframeId ? { ...k, frame: clamped } : k))
          .sort((a, b) => a.frame - b.frame);
        return { ...panel, cameraKeyframes: updated };
      });

    if (recordHistory) {
      commitProject(apply);
    } else {
      setState((prev) => ({ ...prev, project: apply(prev.project) }));
    }
  },

  duplicateCameraKeyframe(
    panelId: string,
    keyframeId: string,
    targetFrame: number
  ): string | null {
    const panel = findPanel(state.project, panelId);
    const source = panel?.cameraKeyframes.find((k) => k.id === keyframeId);
    if (!panel || !source) return null;
    const clamped = Math.max(
      0,
      Math.min(panel.durationFrames - 1, Math.round(targetFrame))
    );
    const dupId = createId("ckf");
    const dup: CameraKeyframe = { ...source, id: dupId, frame: clamped };
    commitProject((project) =>
      updatePanelById(project, panelId, (p) => ({
        ...p,
        cameraKeyframes: [...p.cameraKeyframes, dup].sort(
          (a, b) => a.frame - b.frame
        ),
      }))
    );
    return dupId;
  },

  updateCameraKeyframeEasing(
    panelId: string,
    keyframeId: string,
    easing: CameraEasing
  ) {
    commitProject((project) =>
      updatePanelById(project, panelId, (panel) => ({
        ...panel,
        cameraKeyframes: panel.cameraKeyframes.map((k) =>
          k.id === keyframeId ? { ...k, easing } : k
        ),
      }))
    );
  },

  deleteCameraKeyframe(panelId: string, keyframeId: string) {
    commitProject((project) =>
      updatePanelById(project, panelId, (panel) => ({
        ...panel,
        cameraKeyframes: panel.cameraKeyframes.filter(
          (k) => k.id !== keyframeId
        ),
      }))
    );
  },

  resetPanelCamera(panelId: string) {
    commitProject((project) =>
      updatePanelById(project, panelId, (panel) => ({
        ...panel,
        cameraKeyframes: [],
      }))
    );
  },

  // ---- Scenes ----
  selectScene(sceneId: string) {
    const scene = state.project.scenes.find((s) => s.id === sceneId);
    const firstPanel = scene?.panels[0];
    if (firstPanel) {
      boardActions.selectPanel(firstPanel.id, true);
    }
  },

  addSceneAfterActive(heading = "INT. NEW SCENE - DAY") {
    const nextNumber = String(state.project.scenes.length + 1);
    const newPanel: Panel = {
      id: createId("panel"),
      name: "01",
      durationFrames: 48,
      dialogue: "",
      actionNotes: "",
      cameraNotes: "",
      layers: makeInitialLayers(),
      cameraKeyframes: [],
    };
    const newScene = {
      id: createId("scene"),
      number: nextNumber,
      heading,
      panels: [newPanel],
    };

    commitProject(
      (project) => {
        const activeSceneIdx = project.scenes.findIndex((s) =>
          s.panels.some((p) => p.id === state.activePanelId)
        );
        const nextScenes = [...project.scenes];
        const insertAt =
          activeSceneIdx >= 0 ? activeSceneIdx + 1 : nextScenes.length;
        nextScenes.splice(insertAt, 0, newScene);
        return { ...project, scenes: nextScenes };
      },
      {
        activePanelId: newPanel.id,
        activeLayerId: newPanel.layers[0].id,
        selectedStrokeIds: [],
      }
    );

    const flat = flattenPanels(state.project);
    const hit = flat.find((f) => f.panel.id === newPanel.id);
    if (hit) {
      boardActions.setPlayheadFrame(hit.startFrame, false);
    }
  },

  splitSceneAtPanel(panelId: string) {
    commitProject((project) => {
      const sIdx = project.scenes.findIndex((s) =>
        s.panels.some((p) => p.id === panelId)
      );
      if (sIdx === -1) return project;
      const scene = project.scenes[sIdx];
      const pIdx = scene.panels.findIndex((p) => p.id === panelId);
      if (pIdx <= 0) return project; // Already the first panel of its scene

      const leftPanels = scene.panels.slice(0, pIdx);
      const rightPanels = scene.panels.slice(pIdx);
      const newScene = {
        id: createId("scene"),
        number: String(project.scenes.length + 1),
        heading: `${scene.heading} (CONT'D)`,
        panels: rightPanels,
      };
      const nextScenes = [...project.scenes];
      nextScenes.splice(
        sIdx,
        1,
        { ...scene, panels: leftPanels },
        newScene
      );
      return { ...project, scenes: nextScenes };
    });
  },

  mergeSceneWithPrevious(sceneId: string) {
    commitProject((project) => {
      const sIdx = project.scenes.findIndex((s) => s.id === sceneId);
      if (sIdx <= 0) return project;
      const prev = project.scenes[sIdx - 1];
      const curr = project.scenes[sIdx];
      const merged = {
        ...prev,
        panels: [...prev.panels, ...curr.panels],
      };
      const nextScenes = [...project.scenes];
      nextScenes.splice(sIdx - 1, 2, merged);
      return { ...project, scenes: nextScenes };
    });
  },

  updateSceneMeta(
    sceneId: string,
    patch: Partial<{ number: string; heading: string }>
  ) {
    setState((prev) => ({
      ...prev,
      project: {
        ...prev.project,
        scenes: prev.project.scenes.map((s) =>
          s.id === sceneId ? { ...s, ...patch } : s
        ),
      },
    }));
  },

  movePanelToScene(panelId: string, targetSceneId: string) {
    commitProject((project) => {
      const sourceScene = project.scenes.find((s) =>
        s.panels.some((p) => p.id === panelId)
      );
      if (!sourceScene || sourceScene.id === targetSceneId) return project;
      const movedPanel = sourceScene.panels.find((p) => p.id === panelId);
      if (!movedPanel) return project;

      const nextScenes = project.scenes
        .map((s) => {
          if (s.id === sourceScene.id) {
            return { ...s, panels: s.panels.filter((p) => p.id !== panelId) };
          }
          if (s.id === targetSceneId) {
            return { ...s, panels: [...s.panels, movedPanel] };
          }
          return s;
        })
        .filter((s) => s.panels.length > 0);

      return { ...project, scenes: nextScenes };
    });
  },

  deleteScene(sceneId: string) {
    if (state.project.scenes.length <= 1) return;
    const remaining = state.project.scenes.filter((s) => s.id !== sceneId);
    const fallbackPanel = remaining[0].panels[0];
    commitProject(
      (project) => ({
        ...project,
        scenes: project.scenes.filter((s) => s.id !== sceneId),
      }),
      {
        activePanelId: fallbackPanel.id,
        activeLayerId: fallbackPanel.layers[0]?.id ?? "",
        selectedStrokeIds: [],
      }
    );
    const flat = flattenPanels(state.project);
    const hit = flat.find((f) => f.panel.id === fallbackPanel.id);
    if (hit) {
      boardActions.setPlayheadFrame(hit.startFrame, false);
    }
  },

  // ---- Panels & Timeline Editing ----
  insertPanelRelative(targetPanelId: string, where: "before" | "after") {
    const newPanel: Panel = {
      id: createId("panel"),
      name: "New",
      durationFrames: 48,
      dialogue: "",
      actionNotes: "",
      cameraNotes: "",
      layers: makeInitialLayers(),
      cameraKeyframes: [],
    };
    commitProject(
      (project) => {
        let inserted = false;
        const scenes = project.scenes.map((scene) => {
          const idx = scene.panels.findIndex((p) => p.id === targetPanelId);
          if (idx === -1) return scene;
          inserted = true;
          const nextPanels = [...scene.panels];
          const nextNum = String(nextPanels.length + 1).padStart(2, "0");
          const insertIdx = where === "before" ? idx : idx + 1;
          nextPanels.splice(insertIdx, 0, { ...newPanel, name: nextNum });
          return { ...scene, panels: nextPanels };
        });
        if (!inserted && scenes.length > 0) {
          const last = scenes[scenes.length - 1];
          const nextNum = String(last.panels.length + 1).padStart(2, "0");
          scenes[scenes.length - 1] = {
            ...last,
            panels: [...last.panels, { ...newPanel, name: nextNum }],
          };
        }
        return { ...project, scenes };
      },
      {
        activePanelId: newPanel.id,
        activeLayerId: newPanel.layers[0].id,
        selectedStrokeIds: [],
      }
    );
    const flat = flattenPanels(state.project);
    const hit = flat.find((f) => f.panel.id === newPanel.id);
    if (hit) {
      boardActions.setPlayheadFrame(hit.startFrame, false);
    }
  },

  addPanelAfterActive() {
    boardActions.insertPanelRelative(state.activePanelId, "after");
  },

  addPanelToScene(sceneId: string) {
    const scene = state.project.scenes.find((s) => s.id === sceneId);
    if (!scene) return;
    const lastPanel = scene.panels[scene.panels.length - 1];
    if (lastPanel) {
      boardActions.insertPanelRelative(lastPanel.id, "after");
      return;
    }
    const newPanel: Panel = {
      id: createId("panel"),
      name: "01",
      durationFrames: 48,
      dialogue: "",
      actionNotes: "",
      cameraNotes: "",
      layers: makeInitialLayers(),
      cameraKeyframes: [],
    };
    commitProject(
      (project) => ({
        ...project,
        scenes: project.scenes.map((s) =>
          s.id === sceneId ? { ...s, panels: [newPanel] } : s
        ),
      }),
      {
        activePanelId: newPanel.id,
        activeLayerId: newPanel.layers[0].id,
        selectedStrokeIds: [],
      }
    );
  },

  duplicatePanelById(panelId: string) {
    const active = findPanel(state.project, panelId);
    if (!active) return;
    const copyLayers = active.layers.map((l) => ({
      ...l,
      id: createId("layer"),
      strokes: cloneStrokes(l.strokes),
    }));
    const copy: Panel = {
      ...active,
      id: createId("panel"),
      name: `${active.name}B`,
      layers: copyLayers,
      cameraKeyframes: active.cameraKeyframes.map((k) => ({
        ...k,
        id: createId("ckf"),
      })),
    };
    commitProject(
      (project) => ({
        ...project,
        scenes: project.scenes.map((scene) => {
          const idx = scene.panels.findIndex((p) => p.id === active.id);
          if (idx === -1) return scene;
          const nextPanels = [...scene.panels];
          nextPanels.splice(idx + 1, 0, copy);
          return { ...scene, panels: nextPanels };
        }),
      }),
      {
        activePanelId: copy.id,
        activeLayerId: copy.layers[0]?.id ?? "",
        selectedStrokeIds: [],
      }
    );
    const flat = flattenPanels(state.project);
    const hit = flat.find((f) => f.panel.id === copy.id);
    if (hit) {
      boardActions.setPlayheadFrame(hit.startFrame, false);
    }
  },

  duplicateActivePanel() {
    boardActions.duplicatePanelById(state.activePanelId);
  },

  splitPanelAtPlayhead() {
    const flat = flattenPanels(state.project);
    const hit = findPanelAtFrame(flat, state.playheadFrame);
    if (!hit) return;
    const localFrame = state.playheadFrame - hit.startFrame;
    if (localFrame < 4 || hit.panel.durationFrames - localFrame < 4) return;

    const splitPose = evaluatePanelCamera(hit.panel, localFrame);
    const hasCam = hit.panel.cameraKeyframes.length > 0;

    const leftKfs = hit.panel.cameraKeyframes
      .filter((k) => k.frame < localFrame)
      .map((k) => ({ ...k }));
    if (hasCam) {
      leftKfs.push({
        id: createId("ckf"),
        frame: localFrame - 1,
        ...splitPose,
        easing: "linear",
      });
    }

    const rightDuration = hit.panel.durationFrames - localFrame;
    const rightKfs = hit.panel.cameraKeyframes
      .filter((k) => k.frame >= localFrame)
      .map((k) => ({
        ...k,
        id: createId("ckf"),
        frame: k.frame - localFrame,
      }));
    if (hasCam && !rightKfs.some((k) => k.frame === 0)) {
      rightKfs.unshift({
        id: createId("ckf"),
        frame: 0,
        ...splitPose,
        easing: "linear",
      });
    }

    const rightPanel: Panel = {
      ...hit.panel,
      id: createId("panel"),
      name: `${hit.panel.name}B`,
      durationFrames: rightDuration,
      layers: hit.panel.layers.map((l) => ({
        ...l,
        id: createId("layer"),
        strokes: cloneStrokes(l.strokes),
      })),
      cameraKeyframes: rightKfs,
    };

    commitProject(
      (project) => ({
        ...project,
        scenes: project.scenes.map((scene) => {
          const idx = scene.panels.findIndex((p) => p.id === hit.panel.id);
          if (idx === -1) return scene;
          const nextPanels = [...scene.panels];
          nextPanels[idx] = {
            ...hit.panel,
            durationFrames: localFrame,
            cameraKeyframes: leftKfs,
          };
          nextPanels.splice(idx + 1, 0, rightPanel);
          return { ...scene, panels: nextPanels };
        }),
      }),
      {
        activePanelId: rightPanel.id,
        activeLayerId: rightPanel.layers[0]?.id ?? "",
        selectedStrokeIds: [],
      }
    );
  },

  reorderPanel(
    sourcePanelId: string,
    targetPanelId: string,
    position: "before" | "after"
  ) {
    if (sourcePanelId === targetPanelId) return;
    commitProject((project) => {
      let extracted: Panel | null = null;
      const stripped = project.scenes.map((scene) => {
        const idx = scene.panels.findIndex((p) => p.id === sourcePanelId);
        if (idx === -1) return scene;
        extracted = scene.panels[idx];
        return {
          ...scene,
          panels: scene.panels.filter((p) => p.id !== sourcePanelId),
        };
      });
      if (!extracted) return project;
      const movedPanel = extracted;

      const reinserted = stripped
        .map((scene) => {
          const tIdx = scene.panels.findIndex((p) => p.id === targetPanelId);
          if (tIdx === -1) return scene;
          const next = [...scene.panels];
          next.splice(position === "before" ? tIdx : tIdx + 1, 0, movedPanel);
          return { ...scene, panels: next };
        })
        .filter((scene) => scene.panels.length > 0);

      return { ...project, scenes: reinserted };
    });
  },

  movePanelStep(panelId: string, delta: -1 | 1) {
    const flat = flattenPanels(state.project);
    const idx = flat.findIndex((f) => f.panel.id === panelId);
    if (idx === -1) return;
    const targetIdx = idx + delta;
    if (targetIdx < 0 || targetIdx >= flat.length) return;
    boardActions.reorderPanel(
      panelId,
      flat[targetIdx].panel.id,
      delta < 0 ? "before" : "after"
    );
  },

  deletePanel(panelId: string) {
    const flat = flattenPanels(state.project);
    if (flat.length <= 1) return;
    const idx = flat.findIndex((f) => f.panel.id === panelId);
    const fallback = flat[Math.max(0, idx - 1)] ?? flat[1];
    commitProject(
      (project) => ({
        ...project,
        scenes: project.scenes
          .map((scene) => ({
            ...scene,
            panels: scene.panels.filter((p) => p.id !== panelId),
          }))
          .filter((scene) => scene.panels.length > 0),
      }),
      {
        activePanelId: fallback.panel.id,
        activeLayerId: fallback.panel.layers[0]?.id ?? "",
        selectedStrokeIds: [],
      }
    );
  },

  setPanelDuration(
    panelId: string,
    durationFrames: number,
    recordHistory = false
  ) {
    const clamped = Math.max(4, Math.min(2400, Math.round(durationFrames)));
    const existing = findPanel(state.project, panelId);
    if (existing && existing.durationFrames === clamped) return;

    const apply = (project: BoardProject) =>
      updatePanelById(project, panelId, (p) => ({
        ...p,
        durationFrames: clamped,
        cameraKeyframes: p.cameraKeyframes.map((k) => ({
          ...k,
          frame: Math.min(clamped - 1, k.frame),
        })),
      }));

    if (recordHistory) {
      commitProject(apply);
    } else {
      setState((prev) => ({ ...prev, project: apply(prev.project) }));
    }
  },

  /**
   * Rolling edit between two adjacent panels: moves the cut boundary by `deltaFrames`
   * (+delta grows `prevPanelId` and shrinks `nextPanelId`; -delta does the opposite),
   * keeping total timeline length and downstream clips locked in place.
   */
  rollPanelCut(
    prevPanelId: string,
    nextPanelId: string,
    deltaFrames: number,
    recordHistory = true
  ) {
    const prevPanel = findPanel(state.project, prevPanelId);
    const nextPanel = findPanel(state.project, nextPanelId);
    if (!prevPanel || !nextPanel) return;

    const minDelta = Math.max(
      4 - prevPanel.durationFrames,
      nextPanel.durationFrames - 2400
    );
    const maxDelta = Math.min(
      2400 - prevPanel.durationFrames,
      nextPanel.durationFrames - 4
    );
    const delta = Math.max(minDelta, Math.min(maxDelta, Math.round(deltaFrames)));
    if (delta === 0) return;

    const prevDur = prevPanel.durationFrames + delta;
    const nextDur = nextPanel.durationFrames - delta;

    const apply = (project: BoardProject) => ({
      ...project,
      scenes: project.scenes.map((scene) => ({
        ...scene,
        panels: scene.panels.map((p) => {
          if (p.id === prevPanelId) {
            return {
              ...p,
              durationFrames: prevDur,
              cameraKeyframes: p.cameraKeyframes.map((k) => ({
                ...k,
                frame: Math.min(prevDur - 1, k.frame),
              })),
            };
          }
          if (p.id === nextPanelId) {
            return {
              ...p,
              durationFrames: nextDur,
              cameraKeyframes: p.cameraKeyframes.map((k) => ({
                ...k,
                frame: Math.max(0, Math.min(nextDur - 1, k.frame - delta)),
              })),
            };
          }
          return p;
        }),
      })),
    });

    if (recordHistory) {
      commitProject(apply);
    } else {
      setState((prev) => ({ ...prev, project: apply(prev.project) }));
    }
  },

  /**
   * Trims frames off the start of a panel (used on the first panel's left edge),
   * shifting its camera keyframes so their timeline timing remains aligned.
   */
  trimPanelStart(
    panelId: string,
    trimFrames: number,
    recordHistory = true
  ) {
    const panel = findPanel(state.project, panelId);
    if (!panel) return;
    const trim = Math.max(
      panel.durationFrames - 2400,
      Math.min(panel.durationFrames - 4, Math.round(trimFrames))
    );
    if (trim === 0) return;
    const nextDur = panel.durationFrames - trim;

    const apply = (project: BoardProject) =>
      updatePanelById(project, panelId, (p) => ({
        ...p,
        durationFrames: nextDur,
        cameraKeyframes: p.cameraKeyframes.map((k) => ({
          ...k,
          frame: Math.max(0, Math.min(nextDur - 1, k.frame - trim)),
        })),
      }));

    if (recordHistory) {
      commitProject(apply);
    } else {
      setState((prev) => ({ ...prev, project: apply(prev.project) }));
    }
  },

  updatePanelMeta(
    panelId: string,
    patch: Partial<
      Pick<Panel, "name" | "dialogue" | "actionNotes" | "cameraNotes">
    >
  ) {
    setState((prev) => ({
      ...prev,
      project: updatePanelById(prev.project, panelId, (p) => ({
        ...p,
        ...patch,
      })),
    }));
  },

  // ---- Audio Tracks ----
  selectAudioClip(trackId: string | null, clipId: string | null = null) {
    setState((prev) => ({
      ...prev,
      selectedAudioClip: trackId && clipId ? { trackId, clipId } : null,
      selectedStrokeIds: trackId && clipId ? [] : prev.selectedStrokeIds,
    }));
  },

  /**
   * Splits the selected audio clip if the playhead is inside it; otherwise splits the active panel.
   */
  splitAtPlayhead() {
    const sel = state.selectedAudioClip;
    if (sel) {
      const track = state.project.audioTracks.find((t) => t.id === sel.trackId);
      const clip = track?.clips.find((c) => c.id === sel.clipId);
      if (track && !track.locked && clip) {
        const offset = state.playheadFrame - clip.startFrame;
        if (offset >= 4 && clip.durationFrames - offset >= 4) {
          boardActions.splitAudioClipAtPlayhead(sel.trackId, sel.clipId);
          return;
        }
      }
    }
    boardActions.splitPanelAtPlayhead();
  },

  toggleAudioTrackFlag(trackId: string, flag: "muted" | "solo" | "locked") {
    setState((prev) => ({
      ...prev,
      project: {
        ...prev.project,
        audioTracks: prev.project.audioTracks.map((t) =>
          t.id === trackId ? { ...t, [flag]: !t[flag] } : t
        ),
      },
    }));
  },

  addAudioClip(trackId: string, clip: AudioClip) {
    commitProject(
      (project) => ({
        ...project,
        audioTracks: project.audioTracks.map((t) =>
          t.id === trackId ? { ...t, clips: [...t.clips, clip] } : t
        ),
      }),
      { selectedAudioClip: { trackId, clipId: clip.id } }
    );
  },

  moveAudioClip(
    trackId: string,
    clipId: string,
    startFrame: number,
    recordHistory = false
  ) {
    const clamped = Math.max(0, Math.round(startFrame));
    const apply = (project: BoardProject) => ({
      ...project,
      audioTracks: project.audioTracks.map((t) =>
        t.id === trackId
          ? {
              ...t,
              clips: t.clips.map((c) =>
                c.id === clipId ? { ...c, startFrame: clamped } : c
              ),
            }
          : t
      ),
    });
    if (recordHistory) {
      commitProject(apply);
    } else {
      setState((prev) => ({ ...prev, project: apply(prev.project) }));
    }
  },

  trimAudioClip(
    trackId: string,
    clipId: string,
    patch: {
      startFrame: number;
      durationFrames: number;
      sourceInFrame: number;
      playbackRate?: number;
    },
    recordHistory = true
  ) {
    const nextStart = Math.max(0, Math.round(patch.startFrame));
    const nextDur = Math.max(4, Math.round(patch.durationFrames));
    const nextSourceIn = Math.max(0, Math.round(patch.sourceInFrame));

    const apply = (project: BoardProject) => ({
      ...project,
      audioTracks: project.audioTracks.map((t) =>
        t.id === trackId
          ? {
              ...t,
              clips: t.clips.map((c) => {
                if (c.id !== clipId) return c;
                const nextRate =
                  patch.playbackRate !== undefined
                    ? Math.max(
                        0.25,
                        Math.min(4, Math.round(patch.playbackRate * 100) / 100)
                      )
                    : c.playbackRate ?? 1;
                const prevRate = c.playbackRate ?? 1;
                const sourceDurationFrames = Math.max(
                  c.sourceDurationFrames ??
                    Math.round(c.sourceInFrame + c.durationFrames * prevRate),
                  Math.round(nextSourceIn + nextDur * nextRate)
                );
                return {
                  ...c,
                  startFrame: nextStart,
                  durationFrames: nextDur,
                  sourceInFrame: nextSourceIn,
                  sourceDurationFrames,
                  playbackRate: nextRate,
                };
              }),
            }
          : t
      ),
    });

    if (recordHistory) {
      commitProject(apply);
    } else {
      setState((prev) => ({ ...prev, project: apply(prev.project) }));
    }
  },

  /**
   * Changes an audio clip's playback speed multiplier (0.25x .. 4.0x) and adjusts
   * its timeline duration proportionally so the same audio segment plays faster/slower.
   */
  setAudioClipPlaybackRate(
    trackId: string,
    clipId: string,
    playbackRate: number,
    recordHistory = true
  ) {
    const nextRate = Math.max(
      0.25,
      Math.min(4, Math.round(playbackRate * 100) / 100)
    );
    const apply = (project: BoardProject) => ({
      ...project,
      audioTracks: project.audioTracks.map((t) =>
        t.id === trackId
          ? {
              ...t,
              clips: t.clips.map((c) => {
                if (c.id !== clipId) return c;
                const prevRate = c.playbackRate ?? 1;
                if (Math.abs(prevRate - nextRate) < 0.001) return c;
                const sourceSpan = c.durationFrames * prevRate;
                const nextDur = Math.max(4, Math.round(sourceSpan / nextRate));
                const sourceDurationFrames = Math.max(
                  c.sourceDurationFrames ??
                    Math.round(c.sourceInFrame + sourceSpan),
                  Math.round(c.sourceInFrame + sourceSpan)
                );
                return {
                  ...c,
                  durationFrames: nextDur,
                  playbackRate: nextRate,
                  sourceDurationFrames,
                };
              }),
            }
          : t
      ),
    });
    if (recordHistory) {
      commitProject(apply);
    } else {
      setState((prev) => ({ ...prev, project: apply(prev.project) }));
    }
  },

  setAudioClipGain(
    trackId: string,
    clipId: string,
    gain: number,
    recordHistory = true
  ) {
    const clamped = Math.max(0, Math.min(2, Math.round(gain * 100) / 100));
    const apply = (project: BoardProject) => ({
      ...project,
      audioTracks: project.audioTracks.map((t) =>
        t.id === trackId
          ? {
              ...t,
              clips: t.clips.map((c) =>
                c.id === clipId ? { ...c, gain: clamped } : c
              ),
            }
          : t
      ),
    });
    if (recordHistory) {
      commitProject(apply);
    } else {
      setState((prev) => ({ ...prev, project: apply(prev.project) }));
    }
  },

  resetAudioClipTrimAndSpeed(trackId: string, clipId: string) {
    commitProject((project) => ({
      ...project,
      audioTracks: project.audioTracks.map((t) =>
        t.id === trackId
          ? {
              ...t,
              clips: t.clips.map((c) => {
                if (c.id !== clipId) return c;
                const prevRate = c.playbackRate ?? 1;
                const fullSource = Math.max(
                  4,
                  Math.round(
                    c.sourceDurationFrames ??
                      c.sourceInFrame + c.durationFrames * prevRate
                  )
                );
                return {
                  ...c,
                  sourceInFrame: 0,
                  durationFrames: fullSource,
                  sourceDurationFrames: fullSource,
                  playbackRate: 1,
                };
              }),
            }
          : t
      ),
    }));
  },

  duplicateAudioClip(trackId: string, clipId: string) {
    let createdId: string | null = null;
    commitProject((project) => ({
      ...project,
      audioTracks: project.audioTracks.map((t) => {
        if (t.id !== trackId) return t;
        const src = t.clips.find((c) => c.id === clipId);
        if (!src) return t;
        createdId = createId("aclip");
        const dup: AudioClip = {
          ...src,
          id: createdId,
          startFrame: src.startFrame + src.durationFrames,
        };
        return { ...t, clips: [...t.clips, dup] };
      }),
    }));
    if (createdId) {
      boardActions.selectAudioClip(trackId, createdId);
    }
  },

  splitAudioClipAtPlayhead(trackId: string, clipId: string) {
    const pf = state.playheadFrame;
    let rightId: string | null = null;
    commitProject((project) => ({
      ...project,
      audioTracks: project.audioTracks.map((t) => {
        if (t.id !== trackId) return t;
        const idx = t.clips.findIndex((c) => c.id === clipId);
        if (idx === -1) return t;
        const src = t.clips[idx];
        const offset = pf - src.startFrame;
        if (offset < 4 || src.durationFrames - offset < 4) return t;
        const rate = src.playbackRate ?? 1;
        const hasFullPeaks =
          typeof src.sourceDurationFrames === "number" &&
          src.sourceDurationFrames > 0;
        const ratio = offset / src.durationFrames;
        const peakSplit = Math.max(1, Math.round(src.peaks.length * ratio));
        const left: AudioClip = {
          ...src,
          durationFrames: offset,
          peaks: hasFullPeaks ? src.peaks : src.peaks.slice(0, peakSplit),
        };
        rightId = createId("aclip");
        const right: AudioClip = {
          ...src,
          id: rightId,
          startFrame: pf,
          durationFrames: src.durationFrames - offset,
          sourceInFrame: Math.round(src.sourceInFrame + offset * rate),
          peaks: hasFullPeaks ? src.peaks : src.peaks.slice(peakSplit),
        };
        const nextClips = [...t.clips];
        nextClips.splice(idx, 1, left, right);
        return { ...t, clips: nextClips };
      }),
    }));
    if (rightId) {
      boardActions.selectAudioClip(trackId, rightId);
    }
  },

  deleteAudioClip(trackId: string, clipId: string) {
    const clearSelection =
      state.selectedAudioClip?.trackId === trackId &&
      state.selectedAudioClip?.clipId === clipId;
    commitProject(
      (project) => ({
        ...project,
        audioTracks: project.audioTracks.map((t) =>
          t.id === trackId
            ? { ...t, clips: t.clips.filter((c) => c.id !== clipId) }
            : t
        ),
      }),
      clearSelection ? { selectedAudioClip: null } : undefined
    );
  },

  // ---- Timeline Markers ----
  addMarker(frame: number, label = "Marker", color = "#f59e0b") {
    const marker: TimelineMarker = {
      id: createId("marker"),
      frame: Math.max(0, Math.round(frame)),
      label,
      color,
    };
    commitProject((project) => ({
      ...project,
      markers: [...project.markers, marker].sort((a, b) => a.frame - b.frame),
    }));
  },

  updateMarker(
    markerId: string,
    patch: Partial<Pick<TimelineMarker, "label" | "color" | "frame">>
  ) {
    commitProject((project) => ({
      ...project,
      markers: project.markers.map((m) =>
        m.id === markerId ? { ...m, ...patch } : m
      ),
    }));
  },

  deleteMarker(markerId: string) {
    commitProject((project) => ({
      ...project,
      markers: project.markers.filter((m) => m.id !== markerId),
    }));
  },

  // ---- Undo / Redo ----
  undo() {
    setState((prev) => {
      if (prev.past.length === 0) return prev;
      const previous = prev.past[prev.past.length - 1];
      const nextPast = prev.past.slice(0, -1);
      const nextFuture = [prev.project, ...prev.future].slice(0, MAX_HISTORY);
      const flat = flattenPanels(previous);
      const activeExists = flat.some((f) => f.panel.id === prev.activePanelId);
      const nextPanel = activeExists
        ? flat.find((f) => f.panel.id === prev.activePanelId)!.panel
        : flat[0].panel;
      const layerExists = nextPanel.layers.some(
        (l) => l.id === prev.activeLayerId
      );
      return {
        ...prev,
        project: previous,
        past: nextPast,
        future: nextFuture,
        activePanelId: nextPanel.id,
        activeLayerId: layerExists
          ? prev.activeLayerId
          : nextPanel.layers[0]?.id ?? "",
        selectedStrokeIds: [],
      };
    });
  },

  redo() {
    setState((prev) => {
      if (prev.future.length === 0) return prev;
      const next = prev.future[0];
      const nextFuture = prev.future.slice(1);
      const nextPast = [...prev.past, prev.project].slice(-MAX_HISTORY);
      const flat = flattenPanels(next);
      const activeExists = flat.some((f) => f.panel.id === prev.activePanelId);
      const nextPanel = activeExists
        ? flat.find((f) => f.panel.id === prev.activePanelId)!.panel
        : flat[0].panel;
      const layerExists = nextPanel.layers.some(
        (l) => l.id === prev.activeLayerId
      );
      return {
        ...prev,
        project: next,
        past: nextPast,
        future: nextFuture,
        activePanelId: nextPanel.id,
        activeLayerId: layerExists
          ? prev.activeLayerId
          : nextPanel.layers[0]?.id ?? "",
        selectedStrokeIds: [],
      };
    });
  },
};

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useBoardStore<T>(selector: (s: BoardState) => T): T {
  return useSyncExternalStore(
    subscribe,
    () => selector(state),
    () => selector(state)
  );
}
