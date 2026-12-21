import React, { useRef, useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  FileText,
  Film,
  GripHorizontal,
  Layers,
  Palette,
  Video,
  Wrench,
  X,
} from "lucide-react";
import {
  PANEL_LABELS,
  type DockZone,
  type PanelGroupConfig,
  type PanelId,
} from "../types/workspaceLayout";

const PANEL_ICONS: Record<PanelId, React.ComponentType<{ size?: number }>> = {
  tools: Wrench,
  layers: Layers,
  color: Palette,
  camera: Video,
  notes: FileText,
  timeline: Film,
};

interface DockablePanelGroupProps {
  group: PanelGroupConfig;
  renderPanel: (panelId: PanelId) => React.ReactNode;
  onSelectTab: (groupId: string, panelId: PanelId) => void;
  onToggleCollapse: (groupId: string) => void;
  onClosePanel: (groupId: string, panelId: PanelId) => void;
  onMovePanel: (panelId: PanelId, targetZone: DockZone, targetGroupId?: string) => void;
  onUpdateFloating: (
    groupId: string,
    patch: Partial<Pick<PanelGroupConfig, "x" | "y" | "width" | "height">>
  ) => void;
}

export const DockablePanelGroup: React.FC<DockablePanelGroupProps> = ({
  group,
  renderPanel,
  onSelectTab,
  onToggleCollapse,
  onClosePanel,
  onMovePanel,
  onUpdateFloating,
}) => {
  const dragRef = useRef<{
    startX: number;
    startY: number;
    origX: number;
    origY: number;
  } | null>(null);
  const [isDragOver, setIsDragOver] = useState(false);

  if (group.panels.length === 0) return null;

  const isFloating = group.zone === "floating";
  const isCompactRail =
    group.zone === "left" && group.panels.length === 1 && group.panels[0] === "tools";
  const needsInspectorPadding =
    group.activePanel !== "tools" && group.activePanel !== "timeline";

  const handleHeaderPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isFloating) return;
    if ((e.target as HTMLElement).closest("button")) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      origX: group.x ?? 120,
      origY: group.y ?? 120,
    };
  };

  const handleHeaderPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current) return;
    const dx = e.clientX - dragRef.current.startX;
    const dy = e.clientY - dragRef.current.startY;
    onUpdateFloating(group.id, {
      x: Math.max(0, dragRef.current.origX + dx),
      y: Math.max(40, dragRef.current.origY + dy),
    });
  };

  const handleHeaderPointerUp = () => {
    dragRef.current = null;
  };

  return (
    <section
      className={`dock-panel-group dock-zone-${group.zone} ${isFloating ? "is-floating" : ""} ${isCompactRail ? "is-compact-rail" : ""} ${isDragOver ? "is-drag-over" : ""}`}
      style={
        isFloating
          ? {
              position: "fixed",
              left: group.x ?? 120,
              top: group.y ?? 120,
              width: group.width ?? 284,
              height: group.collapsed ? "auto" : group.height ?? 380,
              zIndex: 60,
            }
          : undefined
      }
      onDragOver={(e) => {
        e.preventDefault();
        if (!isDragOver) setIsDragOver(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) {
          setIsDragOver(false);
        }
      }}
      onDrop={(e) => {
        e.preventDefault();
        setIsDragOver(false);
        const panelId = e.dataTransfer.getData("text/panel-id") as PanelId;
        if (panelId) {
          onMovePanel(panelId, group.zone, group.id);
        }
      }}
    >
      <header
        className="dock-panel-header"
        onPointerDown={handleHeaderPointerDown}
        onPointerMove={handleHeaderPointerMove}
        onPointerUp={handleHeaderPointerUp}
      >
        <div className="dock-panel-tabs" role="tablist">
          {isFloating && (
            <span className="dock-panel-grip" aria-hidden="true">
              <GripHorizontal size={12} />
            </span>
          )}
          {group.panels.map((pid) => {
            const active = pid === group.activePanel;
            const Icon = PANEL_ICONS[pid];
            return (
              <button
                key={pid}
                type="button"
                role="tab"
                draggable
                aria-selected={active}
                className={`dock-panel-tab ${active ? "is-active" : ""}`}
                onClick={() => onSelectTab(group.id, pid)}
                onDragStart={(e) => {
                  e.dataTransfer.setData("text/panel-id", pid);
                  e.dataTransfer.effectAllowed = "move";
                }}
                title={`${PANEL_LABELS[pid]} — Drag tab to dock or float`}
              >
                <Icon size={13} />
                {!isCompactRail && <span>{PANEL_LABELS[pid]}</span>}
              </button>
            );
          })}
        </div>
        {!isCompactRail && (
          <div className="dock-panel-actions">
            <button
              type="button"
              className="dock-panel-icon-btn"
              onClick={() => onToggleCollapse(group.id)}
              title={group.collapsed ? "Expand panel" : "Collapse panel"}
            >
              {group.collapsed ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
            </button>
            <button
              type="button"
              className="dock-panel-icon-btn"
              onClick={() => onClosePanel(group.id, group.activePanel)}
              title="Close active tab"
            >
              <X size={13} />
            </button>
          </div>
        )}
      </header>

      {!group.collapsed && (
        <div
          className={`dock-panel-body ${needsInspectorPadding ? "has-inspector-padding" : ""}`}
        >
          <div key={group.activePanel} className="dock-panel-content">
            {renderPanel(group.activePanel)}
          </div>
        </div>
      )}
    </section>
  );
};
