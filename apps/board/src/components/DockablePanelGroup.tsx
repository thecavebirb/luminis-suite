import React, { useRef } from "react";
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
  type PanelGroupConfig,
  type PanelId,
} from "../types/workspaceLayout";

export const PANEL_ICONS: Record<PanelId, React.ComponentType<{ size?: number }>> = {
  tools: Wrench,
  layers: Layers,
  color: Palette,
  camera: Video,
  notes: FileText,
  timeline: Film,
};

const DRAG_THRESHOLD_PX = 6;

interface DockablePanelGroupProps {
  group: PanelGroupConfig;
  renderPanel: (panelId: PanelId) => React.ReactNode;
  onSelectTab: (groupId: string, panelId: PanelId) => void;
  onToggleCollapse: (groupId: string) => void;
  onClosePanel: (groupId: string, panelId: PanelId) => void;
  onUpdateFloating: (
    groupId: string,
    patch: Partial<Pick<PanelGroupConfig, "x" | "y" | "width" | "height">>
  ) => void;
  isDropTarget?: boolean;
  draggingPanelId?: PanelId | null;
  onStartPanelDrag: (
    panelId: PanelId,
    sourceGroupId: string,
    clientX: number,
    clientY: number
  ) => void;
  onUpdatePanelDrag: (clientX: number, clientY: number) => void;
  onEndPanelDrag: (clientX: number, clientY: number) => void;
  onCancelPanelDrag: () => void;
}

export const DockablePanelGroup: React.FC<DockablePanelGroupProps> = ({
  group,
  renderPanel,
  onSelectTab,
  onToggleCollapse,
  onClosePanel,
  onUpdateFloating,
  isDropTarget = false,
  draggingPanelId = null,
  onStartPanelDrag,
  onUpdatePanelDrag,
  onEndPanelDrag,
  onCancelPanelDrag,
}) => {
  const dragRef = useRef<{
    startX: number;
    startY: number;
    origX: number;
    origY: number;
  } | null>(null);
  const resizeRef = useRef<{
    startX: number;
    startY: number;
    origW: number;
    origH: number;
  } | null>(null);
  const suppressTabClickRef = useRef(false);

  if (group.panels.length === 0) return null;

  const isFloating = group.zone === "floating";
  const isCompactRail =
    group.zone === "left" && group.panels.length === 1 && group.panels[0] === "tools";
  const needsInspectorPadding =
    group.activePanel !== "tools" && group.activePanel !== "timeline";

  const handleHeaderPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isFloating || e.button !== 0) return;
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
      x: Math.max(0, Math.min(window.innerWidth - 120, dragRef.current.origX + dx)),
      y: Math.max(40, Math.min(window.innerHeight - 60, dragRef.current.origY + dy)),
    });
  };

  const handleHeaderPointerUp = () => {
    dragRef.current = null;
  };

  const handleResizePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isFloating || e.button !== 0) return;
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    resizeRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      origW: group.width ?? 284,
      origH: group.height ?? 380,
    };
  };

  const handleResizePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!resizeRef.current) return;
    const dx = e.clientX - resizeRef.current.startX;
    const dy = e.clientY - resizeRef.current.startY;
    onUpdateFloating(group.id, {
      width: Math.max(220, Math.min(window.innerWidth - 40, resizeRef.current.origW + dx)),
      height: Math.max(180, Math.min(window.innerHeight - 60, resizeRef.current.origH + dy)),
    });
  };

  const handleResizePointerUp = () => {
    resizeRef.current = null;
  };

  const handleTabPointerDown = (
    e: React.PointerEvent<HTMLButtonElement>,
    pid: PanelId
  ) => {
    if (e.button !== 0) return;
    const startX = e.clientX;
    const startY = e.clientY;
    const pointerId = e.pointerId;
    let started = false;

    const cleanup = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      window.removeEventListener("keydown", onKeyDown);
    };

    const onMove = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return;
      if (!started) {
        if (Math.hypot(ev.clientX - startX, ev.clientY - startY) < DRAG_THRESHOLD_PX) {
          return;
        }
        started = true;
        suppressTabClickRef.current = true;
        onStartPanelDrag(pid, group.id, ev.clientX, ev.clientY);
      } else {
        onUpdatePanelDrag(ev.clientX, ev.clientY);
      }
    };

    const onUp = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return;
      cleanup();
      if (started) {
        onEndPanelDrag(ev.clientX, ev.clientY);
        requestAnimationFrame(() => {
          suppressTabClickRef.current = false;
        });
      }
    };

    const onCancel = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return;
      cleanup();
      if (started) {
        onCancelPanelDrag();
        requestAnimationFrame(() => {
          suppressTabClickRef.current = false;
        });
      }
    };

    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        cleanup();
        if (started) {
          onCancelPanelDrag();
          suppressTabClickRef.current = false;
        }
      }
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    window.addEventListener("keydown", onKeyDown);
  };

  return (
    <section
      data-dock-group-id={group.id}
      data-dock-zone={group.zone}
      className={`dock-panel-group dock-zone-${group.zone} ${isFloating ? "is-floating" : ""} ${isCompactRail ? "is-compact-rail" : ""} ${isDropTarget ? "is-drag-over" : ""}`}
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
    >
      <header
        className="dock-panel-header"
        onPointerDown={handleHeaderPointerDown}
        onPointerMove={handleHeaderPointerMove}
        onPointerUp={handleHeaderPointerUp}
        onPointerCancel={handleHeaderPointerUp}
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
                aria-selected={active}
                className={`dock-panel-tab ${active ? "is-active" : ""} ${draggingPanelId === pid ? "is-dragging" : ""}`}
                onPointerDown={(e) => handleTabPointerDown(e, pid)}
                onClick={() => {
                  if (suppressTabClickRef.current) return;
                  onSelectTab(group.id, pid);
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

      {isFloating && !group.collapsed && (
        <div
          className="dock-floating-resize-handle"
          onPointerDown={handleResizePointerDown}
          onPointerMove={handleResizePointerMove}
          onPointerUp={handleResizePointerUp}
          onPointerCancel={handleResizePointerUp}
          title="Drag to resize panel"
        />
      )}
    </section>
  );
};
