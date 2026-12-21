export type PanelId =
  | "tools"
  | "layers"
  | "color"
  | "camera"
  | "notes"
  | "timeline";

export type DockZone = "left" | "right" | "bottom" | "floating";

export interface PanelGroupConfig {
  id: string;
  zone: DockZone;
  panels: PanelId[];
  activePanel: PanelId;
  collapsed: boolean;
  /** Width in px for left/right zones, height in px for bottom zone */
  size: number;
  /** Floating window coordinates (only used when zone === "floating") */
  x?: number;
  y?: number;
  width?: number;
  height?: number;
}

export interface WorkspaceLayoutState {
  presetName: string;
  groups: PanelGroupConfig[];
}

export const PANEL_LABELS: Record<PanelId, string> = {
  tools: "Tools",
  layers: "Layers",
  color: "Color",
  camera: "Cam",
  notes: "Notes",
  timeline: "Timeline",
};

export const DEFAULT_WORKSPACE_LAYOUT: WorkspaceLayoutState = {
  presetName: "Default",
  groups: [
    {
      id: "dock-left",
      zone: "left",
      panels: ["tools"],
      activePanel: "tools",
      collapsed: false,
      size: 54,
    },
    {
      id: "dock-right",
      zone: "right",
      panels: ["layers", "color", "camera", "notes"],
      activePanel: "layers",
      collapsed: false,
      size: 276,
    },
    {
      id: "dock-bottom",
      zone: "bottom",
      panels: ["timeline"],
      activePanel: "timeline",
      collapsed: false,
      size: 210,
    },
  ],
};

export const WORKSPACE_PRESETS: Record<string, WorkspaceLayoutState> = {
  Default: DEFAULT_WORKSPACE_LAYOUT,
  Drawing: {
    presetName: "Drawing",
    groups: [
      {
        id: "dock-left",
        zone: "left",
        panels: ["tools"],
        activePanel: "tools",
        collapsed: false,
        size: 54,
      },
      {
        id: "dock-right",
        zone: "right",
        panels: ["layers", "color"],
        activePanel: "layers",
        collapsed: false,
        size: 260,
      },
      {
        id: "dock-bottom",
        zone: "bottom",
        panels: ["timeline"],
        activePanel: "timeline",
        collapsed: true,
        size: 210,
      },
    ],
  },
  Storyboard: {
    presetName: "Storyboard",
    groups: [
      {
        id: "dock-left",
        zone: "left",
        panels: ["tools"],
        activePanel: "tools",
        collapsed: false,
        size: 54,
      },
      {
        id: "dock-right",
        zone: "right",
        panels: ["notes", "camera", "layers", "color"],
        activePanel: "notes",
        collapsed: false,
        size: 300,
      },
      {
        id: "dock-bottom",
        zone: "bottom",
        panels: ["timeline"],
        activePanel: "timeline",
        collapsed: false,
        size: 260,
      },
    ],
  },
};

const STORAGE_KEY = "luminis.board.workspaceLayout.v1";

export function loadWorkspaceLayout(): WorkspaceLayoutState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_WORKSPACE_LAYOUT;
    const parsed = JSON.parse(raw) as WorkspaceLayoutState;
    if (!parsed || !Array.isArray(parsed.groups) || parsed.groups.length === 0) {
      return DEFAULT_WORKSPACE_LAYOUT;
    }
    return parsed;
  } catch {
    return DEFAULT_WORKSPACE_LAYOUT;
  }
}

export function saveWorkspaceLayout(layout: WorkspaceLayoutState): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(layout));
  } catch {
    // ignore storage errors
  }
}
