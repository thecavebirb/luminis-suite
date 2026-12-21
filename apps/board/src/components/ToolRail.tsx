import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Brush,
  Eraser,
  Hand,
  ImagePlus,
  Lasso,
  Layers,
  MousePointer2,
  Pipette,
  Redo2,
  Shapes,
  Undo2,
  Video,
} from "lucide-react";
import { pickImageForCanvas } from "../project/imageImport";
import { boardActions, useBoardStore } from "../store/useBoardStore";
import type { CanvasTool } from "../types/board";
import { ColorWheel } from "./ColorWheel";
import { OnionSkinPopover } from "./OnionSkinPopover";

const TOOLS: {
  id: CanvasTool;
  label: string;
  shortcut: string;
  icon: typeof Brush;
}[] = [
  { id: "select", label: "Select & Move (Hold for temp)", shortcut: "V", icon: MousePointer2 },
  { id: "brush", label: "Vector Brush", shortcut: "B", icon: Brush },
  { id: "shape", label: "Shape Tools", shortcut: "U", icon: Shapes },
  { id: "lassoFill", label: "Lasso Fill", shortcut: "L", icon: Lasso },
  { id: "eraser", label: "Vector Eraser (Hold for temp)", shortcut: "E", icon: Eraser },
  { id: "eyedropper", label: "Eyedropper (or Alt in Brush)", shortcut: "I", icon: Pipette },
  { id: "camera", label: "Camera Frame & Keyframes", shortcut: "C", icon: Video },
  { id: "hand", label: "Pan Canvas (or Space+Drag)", shortcut: "H", icon: Hand },
];

export function ToolRail() {
  const activeTool = useBoardStore((s) => s.brush.tool);
  const brushColor = useBoardStore((s) => s.brush.color);
  const onionEnabled = useBoardStore((s) => s.onionSkin.enabled);
  const onionMode = useBoardStore((s) => s.onionSkin.mode);
  const canUndo = useBoardStore((s) => s.past.length > 0);
  const canRedo = useBoardStore((s) => s.future.length > 0);

  const [onionPopoverPos, setOnionPopoverPos] = useState<{
    left: number;
    top: number;
  } | null>(null);
  const [colorPopoverPos, setColorPopoverPos] = useState<{
    left: number;
    top: number;
  } | null>(null);

  const railRef = useRef<HTMLElement | null>(null);
  const onionBtnRef = useRef<HTMLButtonElement | null>(null);
  const colorBtnRef = useRef<HTMLButtonElement | null>(null);
  const onionPopoverRef = useRef<HTMLDivElement | null>(null);
  const colorPopoverRef = useRef<HTMLDivElement | null>(null);
  const holdTimerRef = useRef<number | null>(null);
  const longPressTriggeredRef = useRef(false);

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        railRef.current?.contains(target) ||
        onionPopoverRef.current?.contains(target) ||
        colorPopoverRef.current?.contains(target)
      ) {
        return;
      }
      setOnionPopoverPos(null);
      setColorPopoverPos(null);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOnionPopoverPos(null);
        setColorPopoverPos(null);
      }
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, []);

  const clearHoldTimer = () => {
    if (holdTimerRef.current !== null) {
      window.clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
  };

  const computeSidePos = (
    el: HTMLElement | null,
    estimatedHeight: number,
    estimatedWidth = 260
  ) => {
    if (!el) return { left: 52, top: 74 };
    const rect = el.getBoundingClientRect();
    const maxTop = Math.max(12, window.innerHeight - estimatedHeight - 12);
    const top = Math.max(12, Math.min(rect.top, maxTop));
    const maxLeft = Math.max(12, window.innerWidth - estimatedWidth - 12);
    const left = Math.max(12, Math.min(rect.right + 8, maxLeft));
    return { left, top };
  };

  // Clamp portaled Onion Skin popover precisely against viewport edges using its actual height
  useLayoutEffect(() => {
    if (!onionPopoverPos) return;
    const clamp = () => {
      const pop = onionPopoverRef.current;
      const anchor = onionBtnRef.current;
      if (!pop || !anchor) return;
      const popRect = pop.getBoundingClientRect();
      const next = computeSidePos(anchor, popRect.height, popRect.width);
      setOnionPopoverPos((prev) =>
        prev &&
        Math.abs(prev.top - next.top) < 1 &&
        Math.abs(prev.left - next.left) < 1
          ? prev
          : next
      );
    };
    clamp();
    window.addEventListener("resize", clamp);
    return () => window.removeEventListener("resize", clamp);
  }, [Boolean(onionPopoverPos), onionMode]);

  // Clamp portaled Color Wheel popover precisely against viewport edges
  useLayoutEffect(() => {
    if (!colorPopoverPos) return;
    const clamp = () => {
      const pop = colorPopoverRef.current;
      const anchor = colorBtnRef.current;
      if (!pop || !anchor) return;
      const popRect = pop.getBoundingClientRect();
      const next = computeSidePos(anchor, popRect.height, popRect.width);
      setColorPopoverPos((prev) =>
        prev &&
        Math.abs(prev.top - next.top) < 1 &&
        Math.abs(prev.left - next.left) < 1
          ? prev
          : next
      );
    };
    clamp();
    window.addEventListener("resize", clamp);
    return () => window.removeEventListener("resize", clamp);
  }, [Boolean(colorPopoverPos)]);

  const openOnionPopover = () => {
    setColorPopoverPos(null);
    setOnionPopoverPos(computeSidePos(onionBtnRef.current, 400, 260));
  };

  const handleOnionPointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0) return;
    longPressTriggeredRef.current = false;
    clearHoldTimer();
    holdTimerRef.current = window.setTimeout(() => {
      longPressTriggeredRef.current = true;
      openOnionPopover();
    }, 320);
  };

  const handleOnionPointerUp = () => {
    clearHoldTimer();
  };

  const handleOnionClick = () => {
    if (longPressTriggeredRef.current) {
      longPressTriggeredRef.current = false;
      return;
    }
    boardActions.toggleOnionSkin();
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

  return (
    <aside ref={railRef} className="board-tool-rail" aria-label="Studio Tools">
      <div className="rail-group">
        {TOOLS.map((t) => {
          const Icon = t.icon;
          const isActive = activeTool === t.id;
          return (
            <button
              key={t.id}
              type="button"
              className={`rail-btn ${isActive ? "is-active" : ""}`}
              title={`${t.label} (${t.shortcut})`}
              onClick={() => boardActions.setTool(t.id)}
            >
              <Icon size={15} />
            </button>
          );
        })}
        <button
          type="button"
          className="rail-btn"
          title="Insert Image (Ctrl+Shift+I · or drag & drop image onto canvas)"
          onClick={handleInsertImage}
        >
          <ImagePlus size={15} />
        </button>
      </div>

      <div className="rail-divider" />

      <div className="rail-popover-anchor">
        <button
          ref={colorBtnRef}
          type="button"
          className="rail-color-swatch"
          style={{ backgroundColor: brushColor }}
          title="Brush Color Wheel"
          onClick={() => {
            setOnionPopoverPos(null);
            setColorPopoverPos((prev) =>
              prev ? null : computeSidePos(colorBtnRef.current, 340)
            );
          }}
        />
        {colorPopoverPos &&
          createPortal(
            <div
              ref={colorPopoverRef}
              className="floating-popover color-popover rail-fixed-popover"
              style={{ left: colorPopoverPos.left, top: colorPopoverPos.top }}
            >
              <ColorWheel
                color={brushColor}
                onChange={(hex) => boardActions.setBrushColor(hex)}
              />
            </div>,
            document.body
          )}
      </div>

      <div className="rail-divider" />

      <div className="rail-group">
        <div className="rail-popover-anchor">
          <button
            ref={onionBtnRef}
            type="button"
            className={`rail-btn has-hold ${onionEnabled ? "is-active" : ""}`}
            title="Onion Skin (O) · Hold or Right-click for settings"
            onPointerDown={handleOnionPointerDown}
            onPointerUp={handleOnionPointerUp}
            onPointerLeave={handleOnionPointerUp}
            onClick={handleOnionClick}
            onContextMenu={(e) => {
              e.preventDefault();
              clearHoldTimer();
              setColorPopoverPos(null);
              setOnionPopoverPos((prev) =>
                prev ? null : computeSidePos(onionBtnRef.current, 400, 260)
              );
            }}
          >
            <Layers size={15} />
            <span className="hold-corner-dot" />
          </button>

          {onionPopoverPos &&
            createPortal(
              <div
                ref={onionPopoverRef}
                className="rail-fixed-popover"
                style={{ left: onionPopoverPos.left, top: onionPopoverPos.top }}
              >
                <OnionSkinPopover onClose={() => setOnionPopoverPos(null)} />
              </div>,
              document.body
            )}
        </div>
      </div>

      <div className="rail-divider" />

      <div className="rail-group">
        <button
          type="button"
          className="rail-btn"
          title="Undo (Ctrl+Z)"
          disabled={!canUndo}
          onClick={() => boardActions.undo()}
        >
          <Undo2 size={14} />
        </button>
        <button
          type="button"
          className="rail-btn"
          title="Redo (Ctrl+Shift+Z)"
          disabled={!canRedo}
          onClick={() => boardActions.redo()}
        >
          <Redo2 size={14} />
        </button>
      </div>
    </aside>
  );
}
