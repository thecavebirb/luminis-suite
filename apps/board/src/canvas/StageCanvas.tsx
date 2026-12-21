import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  FlipHorizontal2,
  Grid3x3,
  Maximize2,
  PanelBottomOpen,
  Pause,
  Play,
  RotateCcw,
  Video,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { ContextMenu, type ContextMenuEntry } from "../components/ContextMenu";
import { loadImageFileToMeta } from "../project/imageImport";
import {
  boardActions,
  createId,
  flattenPanels,
  useBoardStore,
} from "../store/useBoardStore";
import type { BoardProject, CameraEasing, CameraPose, Stroke } from "../types/board";
import { BRUSH_PRESETS } from "./brushPresets";
import {
  evaluatePanelCamera,
  findExactKeyframe,
  getCameraFrameGeometry,
  pointToCameraLocal,
} from "./cameraEngine";
import { subscribeImageCache } from "./imageCache";
import { PerspectiveRulerOverlay } from "./PerspectiveRulerOverlay";
import { snapPointToPerspective } from "./perspectiveSnap";
import { PointerStabilizer } from "./stabilizer";
import { renderPanelLayers, resolvePointerPressure } from "./strokeEngine";
import {
  buildShapeGeometry,
  finalizeClosedLassoPoints,
  finalizeVectorPoints,
  flipStrokeAround,
  getCombinedBounds,
  getOrientedBounds,
  getSharedSelectionRotation,
  hitTestStroke,
  rotateStrokeAround,
  scaleStrokeInRotatedSpace,
  stabilizePoint,
  strokeIntersectsRect,
  translateStroke,
  type Rect,
} from "./vectorEngine";

interface Viewport {
  zoom: number;
  panX: number;
  panY: number;
  rotationDeg: number;
  flippedX: boolean;
}

type SelectHandle =
  | "move"
  | "nw"
  | "ne"
  | "se"
  | "sw"
  | "n"
  | "s"
  | "e"
  | "w"
  | "rotate"
  | "marquee";

type CameraHandle = "pan" | "zoom" | "rotate";

interface OrientedSelectionBox {
  cx: number;
  cy: number;
  width: number;
  height: number;
  rotation: number; // radians
}

interface SelectDragState {
  mode: SelectHandle;
  startX: number;
  startY: number;
  beforeProject: BoardProject;
  initialBox: OrientedSelectionBox;
  initialStrokes: Map<string, Stroke>;
  startAngle: number;
}

interface CameraDragState {
  mode: CameraHandle;
  startX: number;
  startY: number;
  beforeProject: BoardProject;
  initialPose: CameraPose;
  startDist: number;
  startAngle: number;
}

interface RotateViewDrag {
  startAngle: number;
  initialRotDeg: number;
}

interface EyedropperLoupe {
  x: number;
  y: number;
  hex: string;
}

const QUICK_CTX_SWATCHES = [
  "#1c1a17",
  "#4b5563",
  "#2563eb",
  "#dc2626",
  "#b45309",
  "#16a34a",
  "#faf8f3",
];

function rgbToHex(r: number, g: number, b: number): string {
  const h = (n: number) =>
    Math.max(0, Math.min(255, Math.round(n)))
      .toString(16)
      .padStart(2, "0");
  return `#${h(r)}${h(g)}${h(b)}`;
}

interface StageCanvasProps {
  onExportPanel?: (panelId: string) => void;
}

export function StageCanvas({ onExportPanel }: StageCanvasProps) {
  const project = useBoardStore((s) => s.project);
  const activePanelId = useBoardStore((s) => s.activePanelId);
  const activeLayerId = useBoardStore((s) => s.activeLayerId);
  const selectedStrokeIds = useBoardStore((s) => s.selectedStrokeIds);
  const clipboardCount = useBoardStore((s) => s.clipboardStrokes.length);
  const clipboardCameraPose = useBoardStore((s) => s.clipboardCameraPose);
  const playheadFrame = useBoardStore((s) => s.playheadFrame);
  const brush = useBoardStore((s) => s.brush);
  const shape = useBoardStore((s) => s.shape);
  const onionSkin = useBoardStore((s) => s.onionSkin);
  const guides = useBoardStore((s) => s.guides);
  const cameraViewMode = useBoardStore((s) => s.cameraViewMode);
  const spacePanActive = useBoardStore((s) => s.spacePanActive);
  const showTimeline = useBoardStore((s) => s.layout.showTimeline);
  const viewportCommand = useBoardStore((s) => s.viewportCommand);
  const isPlaying = useBoardStore((s) => s.isPlaying);
  const videoTrackVisible = useBoardStore((s) => s.videoTrackVisible);
  const videoTrackLocked = useBoardStore((s) => s.videoTrackLocked);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const liveStrokeRef = useRef<Stroke | null>(null);
  const straightOriginRef = useRef<{ x: number; y: number; pressure: number } | null>(null);
  const shapeOriginRef = useRef<{ x: number; y: number } | null>(null);
  const isDrawingRef = useRef(false);
  const isStrokeErasingRef = useRef(false);
  const isEyedroppingRef = useRef(false);
  const isPanningRef = useRef(false);
  const panStartRef = useRef({ x: 0, y: 0, panX: 0, panY: 0 });
  const rotateViewRef = useRef<RotateViewDrag | null>(null);
  const selectDragRef = useRef<SelectDragState | null>(null);
  const orientedBoxRef = useRef<{
    selectionKey: string;
    projectRef: BoardProject;
    lastBounds: Rect;
    box: OrientedSelectionBox;
  } | null>(null);
  const marqueeRectRef = useRef<Rect | null>(null);
  const cameraDragRef = useRef<CameraDragState | null>(null);

  const [containerSize, setContainerSize] = useState({ width: 960, height: 540 });
  const pointerStabilizerRef = useRef(new PointerStabilizer());
  const perspectiveAnchorRef = useRef<{ x: number; y: number; pressure: number } | null>(null);
  const perspectiveRayRef = useRef<number | null>(null);
  const [viewport, setViewport] = useState<Viewport>({
    zoom: 0.45,
    panX: 0,
    panY: 0,
    rotationDeg: 0,
    flippedX: false,
  });
  const [hasFittedOnce, setHasFittedOnce] = useState(false);
  const [cursorPos, setCursorPos] = useState<{ x: number; y: number } | null>(
    null
  );
  const [loupe, setLoupe] = useState<EyedropperLoupe | null>(null);
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number } | null>(null);
  const [guidesOpen, setGuidesOpen] = useState(false);
  const guidesPopoverRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!guidesOpen) return;
    const onDown = (e: MouseEvent) => {
      if (
        guidesPopoverRef.current &&
        !guidesPopoverRef.current.contains(e.target as Node)
      ) {
        setGuidesOpen(false);
      }
    };
    window.addEventListener("mousedown", onDown);
    return () => window.removeEventListener("mousedown", onDown);
  }, [guidesOpen]);

  const flattened = useMemo(() => flattenPanels(project), [project]);
  const activeIndex = useMemo(
    () => flattened.findIndex((f) => f.panel.id === activePanelId),
    [flattened, activePanelId]
  );
  const activeEntry = activeIndex >= 0 ? flattened[activeIndex] : flattened[0];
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

  /**
   * When previewing/playing a panel that has camera animation, automatically render
   * through the final Camera View so the artist sees the real animated framing & movement!
   */
  const effectiveCameraView =
    cameraViewMode === "camera" ||
    (isPlaying && !!activePanel && activePanel.cameraKeyframes.length > 0);

  const selectedStrokes = useMemo(() => {
    if (!activeLayer || selectedStrokeIds.length === 0) return [];
    const set = new Set(selectedStrokeIds);
    return activeLayer.strokes.filter((s) => set.has(s.id));
  }, [activeLayer, selectedStrokeIds]);

  const selectionBounds = useMemo(
    () => getCombinedBounds(selectedStrokes),
    [selectedStrokes]
  );

  const selectionKey = `${activePanelId}:${activeLayerId}:${selectedStrokeIds.join(",")}`;

  const getActiveSelectionBox = useCallback((): OrientedSelectionBox | null => {
    if (!selectionBounds || selectedStrokes.length === 0) {
      orientedBoxRef.current = null;
      return null;
    }

    const cached = orientedBoxRef.current;
    if (cached && cached.selectionKey === selectionKey) {
      if (selectDragRef.current && selectDragRef.current.mode !== "marquee") {
        return cached.box;
      }
      if (cached.projectRef === project) {
        return cached.box;
      }
      // Preserve rotation on pure translations (e.g. arrow-key nudge)
      const prevB = cached.lastBounds;
      if (
        Math.abs(selectionBounds.width - prevB.width) < 0.01 &&
        Math.abs(selectionBounds.height - prevB.height) < 0.01
      ) {
        const dx = selectionBounds.x - prevB.x;
        const dy = selectionBounds.y - prevB.y;
        const shifted: OrientedSelectionBox = {
          ...cached.box,
          cx: cached.box.cx + dx,
          cy: cached.box.cy + dy,
        };
        orientedBoxRef.current = {
          selectionKey,
          projectRef: project,
          lastBounds: selectionBounds,
          box: shifted,
        };
        return shifted;
      }
    }

    const sharedRot = getSharedSelectionRotation(selectedStrokes);
    const fresh: OrientedSelectionBox = getOrientedBounds(
      selectedStrokes,
      sharedRot
    ) ?? {
      cx: selectionBounds.x + selectionBounds.width * 0.5,
      cy: selectionBounds.y + selectionBounds.height * 0.5,
      width: selectionBounds.width,
      height: selectionBounds.height,
      rotation: 0,
    };
    orientedBoxRef.current = {
      selectionKey,
      projectRef: project,
      lastBounds: selectionBounds,
      box: fresh,
    };
    return fresh;
  }, [selectionBounds, selectedStrokes, selectionKey, project]);

  const fitToView = useCallback(
    (w = containerSize.width, h = containerSize.height, resetRotFlip = false) => {
      const pad = 44;
      const availW = Math.max(120, w - pad * 2);
      const availH = Math.max(120, h - pad * 2);
      const zoom = Math.min(
        availW / project.resolution.width,
        availH / project.resolution.height
      );
      setViewport((prev) => ({
        zoom: Math.max(0.1, Math.min(2, zoom)),
        panX: 0,
        panY: 0,
        rotationDeg: resetRotFlip ? 0 : prev.rotationDeg,
        flippedX: resetRotFlip ? false : prev.flippedX,
      }));
    },
    [
      containerSize.width,
      containerSize.height,
      project.resolution.width,
      project.resolution.height,
    ]
  );

  useEffect(() => {
    if (!viewportCommand) return;
    switch (viewportCommand.action) {
      case "fit":
        fitToView(containerSize.width, containerSize.height, false);
        break;
      case "resetView":
        fitToView(containerSize.width, containerSize.height, true);
        break;
      case "100":
        setViewport((v) => ({ ...v, zoom: 1, panX: 0, panY: 0 }));
        break;
      case "zoomIn":
        setViewport((v) => ({ ...v, zoom: Math.min(6, v.zoom * 1.25) }));
        break;
      case "zoomOut":
        setViewport((v) => ({ ...v, zoom: Math.max(0.1, v.zoom / 1.25) }));
        break;
      case "flipH":
        setViewport((v) => ({ ...v, flippedX: !v.flippedX }));
        break;
    }
  }, [viewportCommand, fitToView, containerSize.width, containerSize.height]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const observer = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (!rect) return;
      setContainerSize({
        width: Math.max(1, Math.floor(rect.width)),
        height: Math.max(1, Math.floor(rect.height)),
      });
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (
      !hasFittedOnce &&
      containerSize.width > 100 &&
      containerSize.height > 100
    ) {
      fitToView(containerSize.width, containerSize.height, true);
      setHasFittedOnce(true);
    }
  }, [hasFittedOnce, containerSize.width, containerSize.height, fitToView]);

  /**
   * Exact algebraic inverse of the viewport (pan, flipX, rotation, zoom) + camera view transform.
   */
  const screenToArtboard = useCallback(
    (clientX: number, clientY: number) => {
      const el = containerRef.current;
      if (!el) return { x: 0, y: 0 };
      const rect = el.getBoundingClientRect();
      const sx = clientX - rect.left;
      const sy = clientY - rect.top;
      const artW = project.resolution.width;
      const artH = project.resolution.height;
      const cx = rect.width * 0.5 + viewport.panX;
      const cy = rect.height * 0.5 + viewport.panY;

      let dx = sx - cx;
      let dy = sy - cy;

      if (viewport.flippedX) {
        dx = -dx;
      }

      if (viewport.rotationDeg !== 0) {
        const rad = (-viewport.rotationDeg * Math.PI) / 180;
        const cos = Math.cos(rad);
        const sin = Math.sin(rad);
        const rx = dx * cos - dy * sin;
        const ry = dx * sin + dy * cos;
        dx = rx;
        dy = ry;
      }

      let ax = dx / viewport.zoom + artW * 0.5;
      let ay = dy / viewport.zoom + artH * 0.5;

      if (effectiveCameraView) {
        const cdx = (ax - artW * 0.5) / currentCamera.zoom;
        const cdy = (ay - artH * 0.5) / currentCamera.zoom;
        const rad = (currentCamera.rotationDeg * Math.PI) / 180;
        const cos = Math.cos(rad);
        const sin = Math.sin(rad);
        ax = artW * 0.5 + currentCamera.x + (cdx * cos - cdy * sin);
        ay = artH * 0.5 + currentCamera.y + (cdx * sin + cdy * cos);
      }

      return { x: ax, y: ay };
    },
    [
      viewport,
      project.resolution.width,
      project.resolution.height,
      effectiveCameraView,
      currentCamera,
    ]
  );

  const sampleColorAtClient = useCallback((clientX: number, clientY: number) => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return;

    const rect = container.getBoundingClientRect();
    const sx = clientX - rect.left;
    const sy = clientY - rect.top;
    const dpr = window.devicePixelRatio || 1;
    const px = Math.max(0, Math.min(canvas.width - 1, Math.round(sx * dpr)));
    const py = Math.max(0, Math.min(canvas.height - 1, Math.round(sy * dpr)));
    const data = ctx.getImageData(px, py, 1, 1).data;
    // Ignore fully transparent desk areas -> fall back to paper white
    const hex =
      data[3] < 10 ? "#faf8f3" : rgbToHex(data[0], data[1], data[2]);
    setLoupe({ x: sx, y: sy, hex });
    boardActions.setBrushColor(hex, false);
  }, []);

  const drawStage = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    const cw = containerSize.width;
    const ch = containerSize.height;
    const targetW = Math.floor(cw * dpr);
    const targetH = Math.floor(ch * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }

    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cw, ch);

    const artW = project.resolution.width;
    const artH = project.resolution.height;
    const cx = cw * 0.5 + viewport.panX;
    const cy = ch * 0.5 + viewport.panY;

    const applyViewportMatrix = () => {
      ctx.translate(cx, cy);
      if (viewport.flippedX) ctx.scale(-1, 1);
      if (viewport.rotationDeg !== 0) {
        ctx.rotate((viewport.rotationDeg * Math.PI) / 180);
      }
      ctx.scale(viewport.zoom, viewport.zoom);
      ctx.translate(-artW * 0.5, -artH * 0.5);
    };

    const drawOnionSkins = () => {
      if (!onionSkin.enabled || isPlaying || activeIndex < 0) return;

      for (let d = onionSkin.prevCount; d >= 1; d--) {
        const entry = flattened[activeIndex - d];
        if (!entry) continue;
        const opacity = onionSkin.falloff
          ? onionSkin.opacity * Math.pow(0.6, d - 1)
          : onionSkin.opacity;
        renderPanelLayers(ctx, entry.panel, artW, artH, {
          tintColor: onionSkin.mode === "tint" ? onionSkin.prevColor : undefined,
          globalOpacity: opacity,
        });
      }

      for (let d = onionSkin.nextCount; d >= 1; d--) {
        const entry = flattened[activeIndex + d];
        if (!entry) continue;
        const opacity = onionSkin.falloff
          ? onionSkin.opacity * Math.pow(0.6, d - 1)
          : onionSkin.opacity;
        renderPanelLayers(ctx, entry.panel, artW, artH, {
          tintColor: onionSkin.mode === "tint" ? onionSkin.nextColor : undefined,
          globalOpacity: opacity,
        });
      }
    };

    // 1. Artboard Sheet + Clipped Artwork
    ctx.save();
    applyViewportMatrix();

    // Paper sheet with shadow
    ctx.save();
    ctx.shadowColor = "rgba(0, 0, 0, 0.48)";
    ctx.shadowBlur = 28 / viewport.zoom;
    ctx.shadowOffsetY = 8 / viewport.zoom;
    ctx.fillStyle = "#faf8f3";
    ctx.fillRect(0, 0, artW, artH);
    ctx.restore();

    // Clip to artboard
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, artW, artH);
    ctx.clip();

    if (effectiveCameraView) {
      ctx.translate(artW * 0.5, artH * 0.5);
      ctx.scale(currentCamera.zoom, currentCamera.zoom);
      ctx.rotate((-currentCamera.rotationDeg * Math.PI) / 180);
      ctx.translate(-(artW * 0.5 + currentCamera.x), -(artH * 0.5 + currentCamera.y));
    }

    if (videoTrackVisible && activePanel) {
      if (!onionSkin.drawInFront) drawOnionSkins();

      renderPanelLayers(ctx, activePanel, artW, artH, {
        activeLayerId,
        liveStroke: liveStrokeRef.current,
      });

      if (onionSkin.drawInFront) drawOnionSkins();
    }

    // Guides (hidden during final camera playback preview so preview looks clean!)
    if (guides.ruleOfThirds && !effectiveCameraView) {
      ctx.save();
      ctx.strokeStyle = "rgba(56, 189, 248, 0.35)";
      ctx.lineWidth = 1.5 / viewport.zoom;
      ctx.beginPath();
      ctx.moveTo(artW / 3, 0);
      ctx.lineTo(artW / 3, artH);
      ctx.moveTo((artW * 2) / 3, 0);
      ctx.lineTo((artW * 2) / 3, artH);
      ctx.moveTo(0, artH / 3);
      ctx.lineTo(artW, artH / 3);
      ctx.moveTo(0, (artH * 2) / 3);
      ctx.lineTo(artW, (artH * 2) / 3);
      ctx.stroke();
      ctx.restore();
    }

    if (guides.safeFrames && !effectiveCameraView) {
      ctx.save();
      ctx.lineWidth = 1 / viewport.zoom;
      ctx.setLineDash([6 / viewport.zoom, 6 / viewport.zoom]);

      const actionMarginX = artW * 0.035;
      const actionMarginY = artH * 0.035;
      ctx.strokeStyle = "rgba(28, 26, 23, 0.16)";
      ctx.strokeRect(
        actionMarginX,
        actionMarginY,
        artW - actionMarginX * 2,
        artH - actionMarginY * 2
      );

      const titleMarginX = artW * 0.05;
      const titleMarginY = artH * 0.05;
      ctx.strokeStyle = "rgba(28, 26, 23, 0.12)";
      ctx.strokeRect(
        titleMarginX,
        titleMarginY,
        artW - titleMarginX * 2,
        artH - titleMarginY * 2
      );

      ctx.setLineDash([]);
      ctx.strokeStyle = "rgba(28, 26, 23, 0.2)";
      const chSize = 18;
      ctx.beginPath();
      ctx.moveTo(artW * 0.5 - chSize, artH * 0.5);
      ctx.lineTo(artW * 0.5 + chSize, artH * 0.5);
      ctx.moveTo(artW * 0.5, artH * 0.5 - chSize);
      ctx.lineTo(artW * 0.5, artH * 0.5 + chSize);
      ctx.stroke();
      ctx.restore();
    }

    ctx.restore(); // end clip

    // Crisp border around artboard
    ctx.strokeStyle = effectiveCameraView
      ? "rgba(245, 158, 11, 0.8)"
      : "rgba(255, 255, 255, 0.18)";
    ctx.lineWidth = (effectiveCameraView ? 2 : 1) / viewport.zoom;
    ctx.strokeRect(0, 0, artW, artH);

    // 2. Unclipped Stage Overlays (Selection Box, Marquee, Camera Keyframe Frames)
    ctx.save();
    if (effectiveCameraView) {
      ctx.translate(artW * 0.5, artH * 0.5);
      ctx.scale(currentCamera.zoom, currentCamera.zoom);
      ctx.rotate((-currentCamera.rotationDeg * Math.PI) / 180);
      ctx.translate(-(artW * 0.5 + currentCamera.x), -(artH * 0.5 + currentCamera.y));
    }

    const invZ = 1 / viewport.zoom;

    const activeSelectionBox = getActiveSelectionBox();
    if (brush.tool === "select" && activeSelectionBox && !isPlaying) {
      const box = activeSelectionBox;
      const hw = box.width * 0.5;
      const hh = box.height * 0.5;
      const rotHandleY = -hh - 26 * invZ;

      ctx.save();
      ctx.translate(box.cx, box.cy);
      ctx.rotate(box.rotation);
      ctx.strokeStyle = "#38bdf8";
      ctx.lineWidth = 1.5 * invZ;
      ctx.strokeRect(-hw, -hh, box.width, box.height);

      ctx.beginPath();
      ctx.moveTo(0, -hh);
      ctx.lineTo(0, rotHandleY);
      ctx.stroke();

      ctx.fillStyle = "#0f172a";
      ctx.beginPath();
      ctx.arc(0, rotHandleY, 5.5 * invZ, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      const handles = [
        [-hw, -hh],
        [0, -hh],
        [hw, -hh],
        [hw, 0],
        [hw, hh],
        [0, hh],
        [-hw, hh],
        [-hw, 0],
      ];
      const hs = 8 * invZ;
      for (const [hx, hy] of handles) {
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(hx - hs * 0.5, hy - hs * 0.5, hs, hs);
        ctx.strokeRect(hx - hs * 0.5, hy - hs * 0.5, hs, hs);
      }
      ctx.restore();

      if (selectDragRef.current?.mode === "rotate") {
        let deg = Math.round(((box.rotation * 180) / Math.PI) % 360);
        if (deg > 180) deg -= 360;
        if (deg < -180) deg += 360;
        const label = `${deg}°`;
        const cos = Math.cos(box.rotation);
        const sin = Math.sin(box.rotation);
        const badgeLocalY = rotHandleY - 22 * invZ;
        const bx = box.cx - badgeLocalY * sin;
        const by = box.cy + badgeLocalY * cos;

        ctx.save();
        ctx.font = `600 ${11 * invZ}px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
        const tw = ctx.measureText(label).width;
        const padX = 6 * invZ;
        const padY = 3 * invZ;
        const pillW = tw + padX * 2;
        const pillH = 14 * invZ + padY * 2;
        ctx.fillStyle = "rgba(15, 23, 42, 0.88)";
        ctx.strokeStyle = "rgba(56, 189, 248, 0.7)";
        ctx.lineWidth = 1 * invZ;
        ctx.beginPath();
        ctx.roundRect(
          bx - pillW * 0.5,
          by - pillH * 0.5,
          pillW,
          pillH,
          pillH * 0.5
        );
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = "#f8fafc";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(label, bx, by + 0.5 * invZ);
        ctx.restore();
      }
    }

    if (marqueeRectRef.current) {
      const m = marqueeRectRef.current;
      ctx.save();
      ctx.fillStyle = "rgba(56, 189, 248, 0.14)";
      ctx.strokeStyle = "#38bdf8";
      ctx.lineWidth = 1.25 * invZ;
      ctx.setLineDash([5 * invZ, 4 * invZ]);
      ctx.fillRect(m.x, m.y, m.width, m.height);
      ctx.strokeRect(m.x, m.y, m.width, m.height);
      ctx.restore();
    }

    // Camera Frame Wireframes (only shown in Stage View when paused)
    const showCameraOverlay =
      !effectiveCameraView &&
      activePanel &&
      (brush.tool === "camera" ||
        (guides.cameraOverlay && activePanel.cameraKeyframes.length > 0));

    if (showCameraOverlay && activePanel) {
      const kfs = [...activePanel.cameraKeyframes].sort(
        (a, b) => a.frame - b.frame
      );

      if (kfs.length >= 2) {
        ctx.save();
        ctx.strokeStyle = "rgba(245, 158, 11, 0.7)";
        ctx.lineWidth = 2 * invZ;
        ctx.setLineDash([7 * invZ, 5 * invZ]);
        ctx.beginPath();
        kfs.forEach((k, idx) => {
          const kcx = artW * 0.5 + k.x;
          const kcy = artH * 0.5 + k.y;
          if (idx === 0) ctx.moveTo(kcx, kcy);
          else ctx.lineTo(kcx, kcy);
        });
        ctx.stroke();
        ctx.setLineDash([]);

        const drawGhostRect = (pose: CameraPose, color: string, label: string) => {
          const g = getCameraFrameGeometry(pose, artW, artH);
          ctx.save();
          ctx.translate(g.cx, g.cy);
          ctx.rotate(g.rad);
          ctx.strokeStyle = color;
          ctx.lineWidth = 1.6 * invZ;
          ctx.setLineDash([6 * invZ, 4 * invZ]);
          ctx.strokeRect(-g.w * 0.5, -g.h * 0.5, g.w, g.h);
          ctx.setLineDash([]);
          ctx.fillStyle = color;
          ctx.font = `600 ${11 * invZ}px sans-serif`;
          ctx.fillText(label, -g.w * 0.5 + 8 * invZ, -g.h * 0.5 + 16 * invZ);
          ctx.restore();
        };

        drawGhostRect(kfs[0], "#22c55e", `CAM START (f${kfs[0].frame})`);
        drawGhostRect(
          kfs[kfs.length - 1],
          "#ef4444",
          `CAM END (f${kfs[kfs.length - 1].frame})`
        );
        ctx.restore();
      }

      const g = getCameraFrameGeometry(currentCamera, artW, artH);
      ctx.save();
      ctx.translate(g.cx, g.cy);
      ctx.rotate(g.rad);

      ctx.strokeStyle =
        brush.tool === "camera" ? "#f59e0b" : "rgba(245, 158, 11, 0.85)";
      ctx.lineWidth = (brush.tool === "camera" ? 2.4 : 1.8) * invZ;
      ctx.strokeRect(-g.w * 0.5, -g.h * 0.5, g.w, g.h);

      const ch = 12 * invZ;
      ctx.beginPath();
      ctx.moveTo(-ch, 0);
      ctx.lineTo(ch, 0);
      ctx.moveTo(0, -ch);
      ctx.lineTo(0, ch);
      ctx.stroke();

      if (brush.tool === "camera") {
        const hs = 10 * invZ;
        const corners = [
          [-g.w * 0.5, -g.h * 0.5],
          [g.w * 0.5, -g.h * 0.5],
          [g.w * 0.5, g.h * 0.5],
          [-g.w * 0.5, g.h * 0.5],
        ];
        for (const [hx, hy] of corners) {
          ctx.fillStyle = "#181a1f";
          ctx.fillRect(hx - hs * 0.5, hy - hs * 0.5, hs, hs);
          ctx.strokeRect(hx - hs * 0.5, hy - hs * 0.5, hs, hs);
        }

        const rotY = -g.h * 0.5 - 28 * invZ;
        ctx.beginPath();
        ctx.moveTo(0, -g.h * 0.5);
        ctx.lineTo(0, rotY);
        ctx.stroke();
        ctx.fillStyle = "#f59e0b";
        ctx.beginPath();
        ctx.arc(0, rotY, 6 * invZ, 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.restore();
    }

    ctx.restore(); // end overlays
    ctx.restore(); // end viewport matrix
    ctx.restore(); // end dpr
  }, [
    containerSize.width,
    containerSize.height,
    project.resolution.width,
    project.resolution.height,
    viewport,
    videoTrackVisible,
    activePanel,
    activeLayerId,
    activeIndex,
    flattened,
    onionSkin,
    guides,
    effectiveCameraView,
    currentCamera,
    isPlaying,
    brush.tool,
    getActiveSelectionBox,
  ]);

  const drawStageRef = useRef(drawStage);
  drawStageRef.current = drawStage;

  useEffect(() => {
    drawStage();
  }, [drawStage]);

  useEffect(() => {
    return subscribeImageCache(() => drawStageRef.current());
  }, []);

  const canDrawOnActiveLayer =
    !!activePanel &&
    !!activeLayer &&
    activeLayer.visible &&
    !activeLayer.locked &&
    !videoTrackLocked &&
    videoTrackVisible;

  const hitTestSelectionHandle = (
    ax: number,
    ay: number,
    box: OrientedSelectionBox
  ): SelectHandle | null => {
    const invZ = 1 / viewport.zoom;
    const hitR = 11 * invZ;
    const dx = ax - box.cx;
    const dy = ay - box.cy;
    const cos = Math.cos(-box.rotation);
    const sin = Math.sin(-box.rotation);
    const lx = dx * cos - dy * sin;
    const ly = dx * sin + dy * cos;

    const hw = box.width * 0.5;
    const hh = box.height * 0.5;
    const rotY = -hh - 26 * invZ;

    if (Math.hypot(lx, ly - rotY) <= hitR) return "rotate";

    const pts: [SelectHandle, number, number][] = [
      ["nw", -hw, -hh],
      ["ne", hw, -hh],
      ["se", hw, hh],
      ["sw", -hw, hh],
      ["n", 0, -hh],
      ["s", 0, hh],
      ["e", hw, 0],
      ["w", -hw, 0],
    ];
    for (const [handle, hx, hy] of pts) {
      if (Math.hypot(lx - hx, ly - hy) <= hitR) return handle;
    }

    if (Math.abs(lx) <= hw && Math.abs(ly) <= hh) {
      return "move";
    }
    return null;
  };

  const hitTestCameraHandle = (ax: number, ay: number): CameraHandle | null => {
    const invZ = 1 / viewport.zoom;
    const artW = project.resolution.width;
    const artH = project.resolution.height;
    const g = getCameraFrameGeometry(currentCamera, artW, artH);
    const { lx, ly } = pointToCameraLocal(ax, ay, currentCamera, artW, artH);
    const hitR = 16 * invZ;

    if (Math.hypot(lx, ly - (-g.h * 0.5 - 28 * invZ)) <= hitR) {
      return "rotate";
    }

    const corners = [
      [-g.w * 0.5, -g.h * 0.5],
      [g.w * 0.5, -g.h * 0.5],
      [g.w * 0.5, g.h * 0.5],
      [-g.w * 0.5, g.h * 0.5],
    ];
    for (const [cx, cy] of corners) {
      if (Math.hypot(lx - cx, ly - cy) <= hitR) return "zoom";
    }

    if (Math.abs(lx) <= g.w * 0.5 && Math.abs(ly) <= g.h * 0.5) {
      return "pan";
    }
    return null;
  };

  const eraseVectorStrokesAt = (ax: number, ay: number) => {
    if (!activePanel || !activeLayer) return;
    const radius = brush.eraserSize * 0.5;
    const hits = activeLayer.strokes
      .filter(
        (s) =>
          (s.kind === "brush" || s.kind === "shape") &&
          hitTestStroke(s, ax, ay, radius)
      )
      .map((s) => s.id);
    if (hits.length > 0) {
      boardActions.eraseStrokesByIds(activePanel.id, activeLayer.id, hits);
    }
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    setCtxMenu(null);

    // Shift + Middle-click OR Rotate tool -> Rotate Canvas View
    if (
      (e.button === 1 && e.shiftKey) ||
      (e.button === 0 && brush.tool === "rotate" && !spacePanActive)
    ) {
      e.preventDefault();
      const rect = containerRef.current?.getBoundingClientRect();
      if (!rect) return;
      const cx = rect.left + rect.width * 0.5 + viewport.panX;
      const cy = rect.top + rect.height * 0.5 + viewport.panY;
      e.currentTarget.setPointerCapture(e.pointerId);
      rotateViewRef.current = {
        startAngle: Math.atan2(e.clientY - cy, e.clientX - cx),
        initialRotDeg: viewport.rotationDeg,
      };
      return;
    }

    // Middle-click, Space+Drag, or Hand tool -> Pan Canvas
    if (e.button === 1 || spacePanActive || brush.tool === "hand") {
      if (e.button === 2) return;
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      isPanningRef.current = true;
      panStartRef.current = {
        x: e.clientX,
        y: e.clientY,
        panX: viewport.panX,
        panY: viewport.panY,
      };
      return;
    }

    if (e.button !== 0) return;
    if (isPlaying) boardActions.setPlaying(false);

    // Eyedropper tool OR Alt+Click while in Brush tool
    if (
      brush.tool === "eyedropper" ||
      (e.altKey && brush.tool === "brush")
    ) {
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      isEyedroppingRef.current = true;
      sampleColorAtClient(e.clientX, e.clientY);
      return;
    }

    const pt = screenToArtboard(e.clientX, e.clientY);

    // ---- CAMERA TOOL ----
    if (brush.tool === "camera") {
      if (!activePanel) return;
      const mode = !effectiveCameraView
        ? hitTestCameraHandle(pt.x, pt.y) ?? "pan"
        : "pan";
      e.currentTarget.setPointerCapture(e.pointerId);
      const artW = project.resolution.width;
      const artH = project.resolution.height;
      const cx = artW * 0.5 + currentCamera.x;
      const cy = artH * 0.5 + currentCamera.y;
      cameraDragRef.current = {
        mode,
        startX: pt.x,
        startY: pt.y,
        beforeProject: boardActions.getState().project,
        initialPose: { ...currentCamera },
        startDist: Math.max(10, Math.hypot(pt.x - cx, pt.y - cy)),
        startAngle: Math.atan2(pt.y - cy, pt.x - cx),
      };
      return;
    }

    // ---- SELECT & MOVE TOOL ----
    if (brush.tool === "select") {
      if (!activeLayer || activeLayer.locked || !activeLayer.visible) return;
      e.currentTarget.setPointerCapture(e.pointerId);

      const currentBox = getActiveSelectionBox();
      if (currentBox && selectedStrokes.length > 0 && !e.shiftKey) {
        const handle = hitTestSelectionHandle(pt.x, pt.y, currentBox);
        if (handle) {
          selectDragRef.current = {
            mode: handle,
            startX: pt.x,
            startY: pt.y,
            beforeProject: boardActions.getState().project,
            initialBox: { ...currentBox },
            initialStrokes: new Map(selectedStrokes.map((s) => [s.id, s])),
            startAngle: Math.atan2(
              pt.y - currentBox.cy,
              pt.x - currentBox.cx
            ),
          };
          return;
        }
      }

      const tolerance = Math.max(6, 8 / viewport.zoom);
      let hitStroke: Stroke | null = null;
      for (let i = activeLayer.strokes.length - 1; i >= 0; i--) {
        const s = activeLayer.strokes[i];
        if (s.kind === "eraser") continue;
        if (hitTestStroke(s, pt.x, pt.y, tolerance)) {
          hitStroke = s;
          break;
        }
      }

      if (hitStroke) {
        let nextIds: string[];
        if (e.shiftKey) {
          nextIds = selectedStrokeIds.includes(hitStroke.id)
            ? selectedStrokeIds.filter((id) => id !== hitStroke!.id)
            : [...selectedStrokeIds, hitStroke.id];
        } else {
          nextIds = [hitStroke.id];
        }
        boardActions.setSelectedStrokes(nextIds);

        const nextSelected = activeLayer.strokes.filter((s) =>
          nextIds.includes(s.id)
        );
        const nextBounds = getCombinedBounds(nextSelected);
        if (nextBounds) {
          const sharedRot = getSharedSelectionRotation(nextSelected);
          const nextBox: OrientedSelectionBox = getOrientedBounds(
            nextSelected,
            sharedRot
          ) ?? {
            cx: nextBounds.x + nextBounds.width * 0.5,
            cy: nextBounds.y + nextBounds.height * 0.5,
            width: nextBounds.width,
            height: nextBounds.height,
            rotation: 0,
          };
          orientedBoxRef.current = {
            selectionKey: `${activePanelId}:${activeLayerId}:${nextIds.join(",")}`,
            projectRef: boardActions.getState().project,
            lastBounds: nextBounds,
            box: nextBox,
          };
          selectDragRef.current = {
            mode: "move",
            startX: pt.x,
            startY: pt.y,
            beforeProject: boardActions.getState().project,
            initialBox: nextBox,
            initialStrokes: new Map(nextSelected.map((s) => [s.id, s])),
            startAngle: 0,
          };
        }
        return;
      }

      if (!e.shiftKey) {
        boardActions.clearSelection();
      }
      marqueeRectRef.current = { x: pt.x, y: pt.y, width: 0, height: 0 };
      selectDragRef.current = {
        mode: "marquee",
        startX: pt.x,
        startY: pt.y,
        beforeProject: boardActions.getState().project,
        initialBox: { cx: pt.x, cy: pt.y, width: 0, height: 0, rotation: 0 },
        initialStrokes: new Map(),
        startAngle: 0,
      };
      drawStageRef.current();
      return;
    }

    // ---- SHAPE, BRUSH & ERASER TOOLS ----
    if (!canDrawOnActiveLayer || !activePanel || !activeLayer) return;

    e.currentTarget.setPointerCapture(e.pointerId);

    if (brush.tool === "shape") {
      shapeOriginRef.current = { x: pt.x, y: pt.y };
      const geom = buildShapeGeometry(
        shape.kind,
        pt.x,
        pt.y,
        pt.x + 1,
        pt.y + 1,
        e.shiftKey,
        e.altKey,
        shape.polygonSides ?? 5
      );
      liveStrokeRef.current = {
        id: createId("shape"),
        kind: "shape",
        shapeType: shape.kind,
        presetId: "shape",
        color: brush.color,
        fillColor: shape.fillEnabled ? shape.fillColor : null,
        size: brush.size,
        opacity: brush.opacity,
        taper: 0,
        pressureSize: false,
        cap: "round",
        texture: "smooth",
        rotation: 0,
        closed: geom.closed,
        points: geom.points,
      };
      isDrawingRef.current = true;
      drawStageRef.current();
      return;
    }

    if (brush.tool === "lassoFill") {
      const startPt = { x: pt.x, y: pt.y, pressure: 0.7 };
      pointerStabilizerRef.current.reset(startPt);
      liveStrokeRef.current = {
        id: createId("lasso"),
        kind: "shape",
        presetId: "lassoFill",
        color: brush.color,
        fillColor: brush.color,
        size: 0,
        opacity: brush.opacity,
        taper: 0,
        pressureSize: false,
        cap: "round",
        texture: "smooth",
        rotation: 0,
        closed: true,
        points: [startPt],
      };
      isDrawingRef.current = true;
      drawStageRef.current();
      return;
    }

    if (brush.tool === "eraser" && brush.eraserMode === "stroke") {
      isStrokeErasingRef.current = true;
      eraseVectorStrokesAt(pt.x, pt.y);
      return;
    }

    const pressure = resolvePointerPressure(e.nativeEvent, null, pt.x, pt.y);
    const startPt = { x: pt.x, y: pt.y, pressure };
    straightOriginRef.current = startPt;
    pointerStabilizerRef.current.reset(startPt);
    perspectiveAnchorRef.current = startPt;
    perspectiveRayRef.current = null;
    const isEraser = brush.tool === "eraser";
    liveStrokeRef.current = {
      id: createId("stroke"),
      kind: isEraser ? "eraser" : "brush",
      presetId: brush.presetId,
      color: brush.color,
      size: isEraser ? brush.eraserSize : brush.size,
      opacity: isEraser ? 1 : brush.opacity,
      taper: isEraser ? 0.15 : brush.taper,
      pressureSize: isEraser ? false : brush.pressureSize,
      cap: isEraser ? "round" : brush.cap,
      texture: isEraser ? "smooth" : brush.texture,
      points: [{ x: pt.x, y: pt.y, pressure }],
    };
    isDrawingRef.current = true;
    drawStageRef.current();
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = containerRef.current?.getBoundingClientRect();
    if (rect) {
      setCursorPos({ x: e.clientX - rect.left, y: e.clientY - rect.top });
    }

    if (rotateViewRef.current && rect) {
      const cx = rect.left + rect.width * 0.5 + viewport.panX;
      const cy = rect.top + rect.height * 0.5 + viewport.panY;
      const currAngle = Math.atan2(e.clientY - cy, e.clientX - cx);
      let deg =
        rotateViewRef.current.initialRotDeg +
        ((currAngle - rotateViewRef.current.startAngle) * 180) / Math.PI;
      if (e.shiftKey && brush.tool === "rotate") {
        deg = Math.round(deg / 15) * 15;
      }
      // Snap gently near 0°
      if (Math.abs(deg) < 2) deg = 0;
      setViewport((v) => ({ ...v, rotationDeg: Math.round(deg * 10) / 10 }));
      return;
    }

    if (isPanningRef.current) {
      const dx = e.clientX - panStartRef.current.x;
      const dy = e.clientY - panStartRef.current.y;
      setViewport((v) => ({
        ...v,
        panX: panStartRef.current.panX + dx,
        panY: panStartRef.current.panY + dy,
      }));
      return;
    }

    if (isEyedroppingRef.current) {
      sampleColorAtClient(e.clientX, e.clientY);
      return;
    }

    // ---- CAMERA DRAG (Default easing = linear!) ----
    if (cameraDragRef.current && activePanel) {
      const drag = cameraDragRef.current;
      const pt = screenToArtboard(e.clientX, e.clientY);
      const artW = project.resolution.width;
      const artH = project.resolution.height;
      const nextPose: CameraPose = { ...drag.initialPose };

      if (drag.mode === "pan") {
        let dx = pt.x - drag.startX;
        let dy = pt.y - drag.startY;
        if (e.shiftKey) {
          if (Math.abs(dx) >= Math.abs(dy)) dy = 0;
          else dx = 0;
        }
        nextPose.x = drag.initialPose.x + dx;
        nextPose.y = drag.initialPose.y + dy;
      } else if (drag.mode === "zoom") {
        const cx = artW * 0.5 + drag.initialPose.x;
        const cy = artH * 0.5 + drag.initialPose.y;
        const currDist = Math.max(10, Math.hypot(pt.x - cx, pt.y - cy));
        nextPose.zoom = Math.max(
          0.25,
          Math.min(4, drag.initialPose.zoom * (drag.startDist / currDist))
        );
      } else if (drag.mode === "rotate") {
        const cx = artW * 0.5 + drag.initialPose.x;
        const cy = artH * 0.5 + drag.initialPose.y;
        const angle = Math.atan2(pt.y - cy, pt.x - cx);
        let deg =
          drag.initialPose.rotationDeg +
          ((angle - drag.startAngle) * 180) / Math.PI;
        if (e.shiftKey) deg = Math.round(deg / 15) * 15;
        nextPose.rotationDeg = deg;
      }

      boardActions.upsertCameraKeyframe(
        activePanel.id,
        localFrame,
        nextPose,
        "linear",
        false
      );
      return;
    }

    // ---- SELECT & TRANSFORM DRAG ----
    if (selectDragRef.current) {
      const drag = selectDragRef.current;
      const pt = screenToArtboard(e.clientX, e.clientY);

      if (drag.mode === "marquee") {
        const x = Math.min(drag.startX, pt.x);
        const y = Math.min(drag.startY, pt.y);
        const width = Math.abs(pt.x - drag.startX);
        const height = Math.abs(pt.y - drag.startY);
        marqueeRectRef.current = { x, y, width, height };
        drawStageRef.current();
        return;
      }

      const box0 = drag.initialBox;

      if (drag.mode === "move") {
        let dx = pt.x - drag.startX;
        let dy = pt.y - drag.startY;
        if (e.shiftKey) {
          if (Math.abs(dx) >= Math.abs(dy)) dy = 0;
          else dx = 0;
        }
        const nextBox: OrientedSelectionBox = {
          ...box0,
          cx: box0.cx + dx,
          cy: box0.cy + dy,
        };
        if (orientedBoxRef.current) {
          orientedBoxRef.current.box = nextBox;
        }
        boardActions.transformSelectedStrokes((s) => {
          const orig = drag.initialStrokes.get(s.id) ?? s;
          return translateStroke(orig, dx, dy);
        }, false);
        if (orientedBoxRef.current) {
          orientedBoxRef.current.projectRef = boardActions.getState().project;
        }
        return;
      }

      if (drag.mode === "rotate") {
        const currAngle = Math.atan2(pt.y - box0.cy, pt.x - box0.cx);
        let delta = currAngle - drag.startAngle;
        let nextRotation = box0.rotation + delta;
        if (e.shiftKey) {
          const step = Math.PI / 12;
          nextRotation = Math.round(nextRotation / step) * step;
          delta = nextRotation - box0.rotation;
        }
        const nextBox: OrientedSelectionBox = {
          ...box0,
          rotation: nextRotation,
        };
        if (orientedBoxRef.current) {
          orientedBoxRef.current.box = nextBox;
        }
        boardActions.transformSelectedStrokes((s) => {
          const orig = drag.initialStrokes.get(s.id) ?? s;
          return rotateStrokeAround(orig, box0.cx, box0.cy, delta);
        }, false);
        if (orientedBoxRef.current) {
          orientedBoxRef.current.projectRef = boardActions.getState().project;
        }
        return;
      }

      // Scale along the oriented selection box's rotated local axes
      const cosM = Math.cos(-box0.rotation);
      const sinM = Math.sin(-box0.rotation);
      const vx = pt.x - box0.cx;
      const vy = pt.y - box0.cy;
      const lx = vx * cosM - vy * sinM;
      const ly = vx * sinM + vy * cosM;

      const hw = box0.width * 0.5;
      const hh = box0.height * 0.5;
      const minW = Math.max(8, box0.width);
      const minH = Math.max(8, box0.height);

      let localOriginX = 0;
      let localOriginY = 0;
      let scaleX = 1;
      let scaleY = 1;

      if (drag.mode.includes("e")) {
        localOriginX = -hw;
        scaleX = Math.max(0.08, (lx - localOriginX) / minW);
      } else if (drag.mode.includes("w")) {
        localOriginX = hw;
        scaleX = Math.max(0.08, (localOriginX - lx) / minW);
      }

      if (drag.mode.includes("s")) {
        localOriginY = -hh;
        scaleY = Math.max(0.08, (ly - localOriginY) / minH);
      } else if (drag.mode.includes("n")) {
        localOriginY = hh;
        scaleY = Math.max(0.08, (localOriginY - ly) / minH);
      }

      if (e.shiftKey && drag.mode.length === 2) {
        const uniform = Math.max(scaleX, scaleY);
        scaleX = uniform;
        scaleY = uniform;
      }

      const newLocalCx = localOriginX * (1 - scaleX);
      const newLocalCy = localOriginY * (1 - scaleY);
      const cosP = Math.cos(box0.rotation);
      const sinP = Math.sin(box0.rotation);
      const nextBox: OrientedSelectionBox = {
        cx: box0.cx + newLocalCx * cosP - newLocalCy * sinP,
        cy: box0.cy + newLocalCx * sinP + newLocalCy * cosP,
        width: box0.width * scaleX,
        height: box0.height * scaleY,
        rotation: box0.rotation,
      };

      if (orientedBoxRef.current) {
        orientedBoxRef.current.box = nextBox;
      }
      boardActions.transformSelectedStrokes((s) => {
        const orig = drag.initialStrokes.get(s.id) ?? s;
        return scaleStrokeInRotatedSpace(
          orig,
          box0.cx,
          box0.cy,
          box0.rotation,
          localOriginX,
          localOriginY,
          scaleX,
          scaleY
        );
      }, false);
      if (orientedBoxRef.current) {
        orientedBoxRef.current.projectRef = boardActions.getState().project;
      }
      return;
    }

    if (isStrokeErasingRef.current) {
      const pt = screenToArtboard(e.clientX, e.clientY);
      eraseVectorStrokesAt(pt.x, pt.y);
      return;
    }

    // ---- LIVE SHAPE & VECTOR BRUSH DRAWING ----
    if (!isDrawingRef.current || !liveStrokeRef.current) return;

    const stroke = liveStrokeRef.current;

    if (stroke.kind === "shape" && shapeOriginRef.current) {
      const o = shapeOriginRef.current;
      const pt = screenToArtboard(e.clientX, e.clientY);
      const geom = buildShapeGeometry(
        stroke.shapeType ?? shape.kind,
        o.x,
        o.y,
        pt.x,
        pt.y,
        e.shiftKey,
        e.altKey,
        shape.polygonSides ?? 5
      );
      stroke.points = geom.points;
      stroke.closed = geom.closed;
      drawStageRef.current();
      return;
    }

    if (stroke.presetId === "lassoFill") {
      const rawCoalesced =
        typeof e.nativeEvent.getCoalescedEvents === "function"
          ? e.nativeEvent.getCoalescedEvents()
          : [];
      const events = rawCoalesced.length > 0 ? rawCoalesced : [e.nativeEvent];
      const lassoSmooth = Math.max(brush.smoothing, 40);
      const stabAmount = brush.stabilizer ?? 0;
      const stabMode = brush.stabilizerMode ?? "weighted";
      let added = false;

      for (const ev of events) {
        const raw = screenToArtboard(ev.clientX, ev.clientY);
        const last = stroke.points[stroke.points.length - 1] ?? null;
        const nextPt =
          stabAmount > 0
            ? pointerStabilizerRef.current.step(
                { x: raw.x, y: raw.y, pressure: 0.7 },
                stabAmount,
                stabMode
              )
            : last
              ? stabilizePoint(last, raw.x, raw.y, 0.7, lassoSmooth)
              : { x: raw.x, y: raw.y, pressure: 0.7 };

        if (!last || Math.hypot(nextPt.x - last.x, nextPt.y - last.y) >= 2.5) {
          stroke.points.push(nextPt);
          added = true;
        }
      }
      if (added) {
        drawStageRef.current();
      }
      return;
    }

    if (e.shiftKey && straightOriginRef.current) {
      const o = straightOriginRef.current;
      const pt = screenToArtboard(e.clientX, e.clientY);
      const dx = pt.x - o.x;
      const dy = pt.y - o.y;
      const len = Math.hypot(dx, dy);
      const angle = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
      const endX = o.x + Math.cos(angle) * len;
      const endY = o.y + Math.sin(angle) * len;
      stroke.points = [
        { x: o.x, y: o.y, pressure: 0.65 },
        { x: (o.x + endX) * 0.5, y: (o.y + endY) * 0.5, pressure: 0.72 },
        { x: endX, y: endY, pressure: 0.65 },
      ];
      drawStageRef.current();
      return;
    }

    const rawCoalesced =
      typeof e.nativeEvent.getCoalescedEvents === "function"
        ? e.nativeEvent.getCoalescedEvents()
        : [];
    const events = rawCoalesced.length > 0 ? rawCoalesced : [e.nativeEvent];

    const smoothing = brush.tool === "eraser" ? 15 : brush.smoothing;
    const stabAmount = brush.tool === "eraser" ? 0 : brush.stabilizer ?? 0;
    const stabMode = brush.stabilizerMode ?? "weighted";
    const ruler = guides.perspectiveRuler;

    for (const ev of events) {
      const raw = screenToArtboard(ev.clientX, ev.clientY);
      const last = stroke.points[stroke.points.length - 1] ?? null;
      const rawPressure = resolvePointerPressure(ev, last, raw.x, raw.y);

      let nextPt =
        stabAmount > 0
          ? pointerStabilizerRef.current.step(
              { x: raw.x, y: raw.y, pressure: rawPressure },
              stabAmount,
              stabMode
            )
          : last
            ? stabilizePoint(last, raw.x, raw.y, rawPressure, smoothing)
            : { x: raw.x, y: raw.y, pressure: rawPressure };

      if (
        brush.tool === "brush" &&
        ruler?.enabled &&
        ruler.snapToRuler &&
        perspectiveAnchorRef.current
      ) {
        const snapped = snapPointToPerspective(
          perspectiveAnchorRef.current,
          nextPt,
          ruler,
          project.resolution.width,
          project.resolution.height,
          perspectiveRayRef.current
        );
        if (
          perspectiveRayRef.current === null &&
          Math.hypot(
            nextPt.x - perspectiveAnchorRef.current.x,
            nextPt.y - perspectiveAnchorRef.current.y
          ) >= 6
        ) {
          perspectiveRayRef.current = snapped.rayAngle;
        }
        nextPt = snapped.point;
      }

      if (last && Math.hypot(nextPt.x - last.x, nextPt.y - last.y) < 1.0) {
        continue;
      }
      stroke.points.push(nextPt);
    }

    drawStageRef.current();
  };

  const finishPointer = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (rotateViewRef.current) {
      rotateViewRef.current = null;
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
      return;
    }

    if (isPanningRef.current) {
      isPanningRef.current = false;
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
      return;
    }

    if (isEyedroppingRef.current) {
      isEyedroppingRef.current = false;
      setLoupe(null);
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
      return;
    }

    if (cameraDragRef.current) {
      const drag = cameraDragRef.current;
      cameraDragRef.current = null;
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
      const latestState = boardActions.getState();
      if (orientedBoxRef.current) {
        const latestPanel = flattenPanels(latestState.project).find(
          (f) => f.panel.id === latestState.activePanelId
        )?.panel;
        const latestLayer = latestPanel?.layers.find(
          (l) => l.id === latestState.activeLayerId
        );
        const selSet = new Set(latestState.selectedStrokeIds);
        const latestStrokes = latestLayer
          ? latestLayer.strokes.filter((s) => selSet.has(s.id))
          : [];
        const latestBounds = getCombinedBounds(latestStrokes);
        if (latestBounds) {
          orientedBoxRef.current.lastBounds = latestBounds;
          orientedBoxRef.current.projectRef = latestState.project;
        }
      }

      if (drag.beforeProject !== latestState.project) {
        boardActions.pushHistorySnapshot(drag.beforeProject);
      }
      drawStageRef.current();
      return;
    }

    if (selectDragRef.current) {
      const drag = selectDragRef.current;
      selectDragRef.current = null;
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }

      if (drag.mode === "marquee") {
        const m = marqueeRectRef.current;
        marqueeRectRef.current = null;
        if (m && m.width > 3 && m.height > 3 && activeLayer) {
          const hits = activeLayer.strokes
            .filter((s) => s.kind !== "eraser" && strokeIntersectsRect(s, m))
            .map((s) => s.id);
          boardActions.setSelectedStrokes(hits);
        }
        drawStageRef.current();
        return;
      }

      const latestState = boardActions.getState();
      if (orientedBoxRef.current) {
        const latestPanel = flattenPanels(latestState.project).find(
          (f) => f.panel.id === latestState.activePanelId
        )?.panel;
        const latestLayer = latestPanel?.layers.find(
          (l) => l.id === latestState.activeLayerId
        );
        const selSet = new Set(latestState.selectedStrokeIds);
        const latestStrokes = latestLayer
          ? latestLayer.strokes.filter((s) => selSet.has(s.id))
          : [];
        const latestBounds = getCombinedBounds(latestStrokes);
        if (latestBounds) {
          orientedBoxRef.current.lastBounds = latestBounds;
          orientedBoxRef.current.projectRef = latestState.project;
        }
      }

      if (drag.beforeProject !== latestState.project) {
        boardActions.pushHistorySnapshot(drag.beforeProject);
      }
      drawStageRef.current();
      return;
    }

    if (isStrokeErasingRef.current) {
      isStrokeErasingRef.current = false;
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
      return;
    }

    if (!isDrawingRef.current || !liveStrokeRef.current) return;
    isDrawingRef.current = false;
    straightOriginRef.current = null;
    const shapeOrigin = shapeOriginRef.current;
    shapeOriginRef.current = null;
    const rawFinished = liveStrokeRef.current;
    liveStrokeRef.current = null;

    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }

    if (activePanel && activeLayer && rawFinished.points.length > 0) {
      if (rawFinished.presetId === "lassoFill") {
        const flushed =
          (brush.stabilizer ?? 0) > 0 ? pointerStabilizerRef.current.flush() : [];
        const combined = flushed.length
          ? [...rawFinished.points, ...flushed]
          : rawFinished.points;
        const smoothPoints = finalizeClosedLassoPoints(
          combined,
          Math.max(brush.smoothing, 45)
        );
        if (smoothPoints.length >= 3) {
          boardActions.addStroke(activePanel.id, activeLayer.id, {
            ...rawFinished,
            points: smoothPoints,
          });
        }
      } else if (rawFinished.kind === "shape") {
        const pt = screenToArtboard(e.clientX, e.clientY);
        const draggedDist = shapeOrigin
          ? Math.hypot(pt.x - shapeOrigin.x, pt.y - shapeOrigin.y)
          : 10;
        if (draggedDist >= 3) {
          boardActions.addStroke(activePanel.id, activeLayer.id, rawFinished);
        }
      } else {
        const flushed =
          (brush.stabilizer ?? 0) > 0 && brush.tool === "brush"
            ? pointerStabilizerRef.current.flush()
            : [];
        const combined = flushed.length
          ? [...rawFinished.points, ...flushed]
          : rawFinished.points;
        const optimizedPoints = finalizeVectorPoints(
          combined,
          brush.tool === "eraser" ? 15 : brush.smoothing
        );
        boardActions.addStroke(activePanel.id, activeLayer.id, {
          ...rawFinished,
          points: optimizedPoints,
        });
      }
    }
    drawStageRef.current();
  };

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
    setViewport((prev) => {
      const nextZoom = Math.max(0.1, Math.min(6, prev.zoom * factor));
      const rect = containerRef.current?.getBoundingClientRect();
      if (!rect) return { ...prev, zoom: nextZoom };
      const mx = e.clientX - rect.left - rect.width * 0.5;
      const my = e.clientY - rect.top - rect.height * 0.5;
      const ratio = nextZoom / prev.zoom;
      return {
        ...prev,
        zoom: nextZoom,
        panX: mx - (mx - prev.panX) * ratio,
        panY: my - (my - prev.panY) * ratio,
      };
    });
  };

  // Build context-sensitive right-click menu entries for the Stage Canvas
  const canvasContextData = useMemo(() => {
    const entries: ContextMenuEntry[] = [];
    let headerContent: React.ReactNode = null;

    if (brush.tool === "select" && selectedStrokeIds.length > 0 && selectionBounds) {
      const cx = selectionBounds.x + selectionBounds.width * 0.5;
      const cy = selectionBounds.y + selectionBounds.height * 0.5;
      entries.push(
        { label: "Cut Strokes", shortcut: "Ctrl+X", onSelect: () => boardActions.cutSelectedStrokes() },
        { label: "Copy Strokes", shortcut: "Ctrl+C", onSelect: () => boardActions.copySelectedStrokes() },
        { label: "Duplicate", shortcut: "Ctrl+D", onSelect: () => boardActions.duplicateSelectedStrokes() },
        { type: "separator" },
        { label: "Bring to Front", onSelect: () => boardActions.reorderSelectedStrokes("front") },
        { label: "Send to Back", onSelect: () => boardActions.reorderSelectedStrokes("back") },
        { type: "separator" },
        {
          label: "Flip Horizontal",
          onSelect: () =>
            boardActions.transformSelectedStrokes((s) => flipStrokeAround(s, "horizontal", cx, cy), true),
        },
        {
          label: "Flip Vertical",
          onSelect: () =>
            boardActions.transformSelectedStrokes((s) => flipStrokeAround(s, "vertical", cx, cy), true),
        },
        { type: "separator" },
        { label: "Delete Selected", shortcut: "Del", danger: true, onSelect: () => boardActions.deleteSelectedStrokes() }
      );
      return { entries, headerContent };
    }

    if (brush.tool === "camera" && activePanel) {
      const easings: { id: CameraEasing; label: string }[] = [
        { id: "linear", label: "Linear (Default)" },
        { id: "easeInOut", label: "Ease In-Out" },
        { id: "easeIn", label: "Ease In" },
        { id: "easeOut", label: "Ease Out" },
        { id: "hold", label: "Hold" },
      ];
      entries.push(
        {
          label: exactKf ? `Remove Keyframe at f${localFrame}` : `Add Keyframe at f${localFrame}`,
          shortcut: "F6",
          onSelect: () => {
            if (exactKf) {
              boardActions.deleteCameraKeyframe(activePanel.id, exactKf.id);
            } else {
              boardActions.upsertCameraKeyframe(activePanel.id, localFrame, currentCamera, "linear", true);
            }
          },
        },
        {
          label: "Copy Camera Pose",
          onSelect: () => boardActions.copyCameraPose(currentCamera),
        },
        {
          label: "Paste Camera Pose Here",
          disabled: !clipboardCameraPose,
          onSelect: () => boardActions.pasteCameraPose(activePanel.id, localFrame),
        },
        { type: "separator" }
      );
      if (exactKf) {
        entries.push({ type: "label", text: `Keyframe f${localFrame} Easing` });
        for (const ez of easings) {
          entries.push({
            label: ez.label,
            checked: exactKf.easing === ez.id,
            onSelect: () => boardActions.updateCameraKeyframeEasing(activePanel.id, exactKf.id, ez.id),
          });
        }
        entries.push({ type: "separator" });
      }
      entries.push(
        {
          label: cameraViewMode === "camera" ? "Switch to Stage View" : "Preview Camera View",
          shortcut: "Tab",
          onSelect: () => boardActions.toggleCameraViewMode(),
        },
        {
          label: "Reset Panel Camera",
          danger: true,
          onSelect: () => boardActions.resetPanelCamera(activePanel.id),
        }
      );
      return { entries, headerContent };
    }

    // Brush / Eraser / Default Canvas Quick Menu (Photoshop + Krita style!)
    headerContent = (
      <div className="ctx-brush-quick">
        <div className="ctx-quick-swatches">
          {QUICK_CTX_SWATCHES.map((hex) => (
            <button
              key={hex}
              type="button"
              className={`cw-swatch ${brush.color.toLowerCase() === hex ? "is-active" : ""}`}
              style={{ backgroundColor: hex }}
              onClick={() => boardActions.setBrushColor(hex)}
            />
          ))}
        </div>
        <div className="ctx-quick-presets">
          {BRUSH_PRESETS.slice(0, 6).map((p) => (
            <button
              key={p.id}
              type="button"
              className={`ctx-preset-pill ${brush.presetId === p.id && brush.tool === "brush" ? "is-active" : ""}`}
              onClick={() => {
                boardActions.applyBrushPreset(p.id);
                setCtxMenu(null);
              }}
            >
              {p.name.replace("Storyboard ", "").replace("Graphite ", "")}
            </button>
          ))}
        </div>
      </div>
    );

    entries.push(
      {
        label: "Paste Strokes",
        shortcut: "Ctrl+V",
        disabled: clipboardCount === 0,
        onSelect: () => boardActions.pasteStrokes(0),
      },
      {
        label: "Select All on Layer",
        shortcut: "Ctrl+A",
        onSelect: () => boardActions.selectAllStrokesOnActiveLayer(),
      },
      { type: "separator" },
      {
        label: "Flip Canvas Horizontally",
        shortcut: "F",
        checked: viewport.flippedX,
        onSelect: () => setViewport((v) => ({ ...v, flippedX: !v.flippedX })),
      },
      {
        label: "Fit Artboard to Screen",
        shortcut: "Ctrl+0",
        onSelect: () => fitToView(containerSize.width, containerSize.height, false),
      },
      {
        label: "Reset View (Zoom / Rot / Flip)",
        shortcut: "Shift+0",
        onSelect: () => fitToView(containerSize.width, containerSize.height, true),
      },
      {
        label: "Export Active Panel (PNG/JPG)...",
        disabled: !activePanel,
        onSelect: () => activePanel && onExportPanel?.(activePanel.id),
      },
      { type: "separator" },
      {
        label: "Clear Active Layer",
        danger: true,
        disabled: !activePanel || !activeLayer || activeLayer.strokes.length === 0,
        onSelect: () =>
          activePanel &&
          activeLayer &&
          boardActions.clearLayer(activePanel.id, activeLayer.id),
      }
    );

    return { entries, headerContent };
  }, [
    brush.tool,
    brush.color,
    brush.presetId,
    selectedStrokeIds.length,
    selectionBounds,
    activePanel,
    activeLayer,
    exactKf,
    localFrame,
    currentCamera,
    clipboardCount,
    clipboardCameraPose,
    cameraViewMode,
    viewport.flippedX,
    fitToView,
    containerSize.width,
    containerSize.height,
    onExportPanel,
  ]);

  const isBrushOrEraser = brush.tool === "brush" || brush.tool === "eraser";
  const activeToolSize =
    brush.tool === "eraser" ? brush.eraserSize : brush.size;
  const effectiveZoom = effectiveCameraView
    ? viewport.zoom * currentCamera.zoom
    : viewport.zoom;
  const brushCursorDiameter = Math.max(5, activeToolSize * effectiveZoom);
  const showBrushCursor =
    cursorPos !== null &&
    isBrushOrEraser &&
    !isPanningRef.current &&
    !spacePanActive &&
    !isEyedroppingRef.current &&
    !ctxMenu;

  const stageCursorClass =
    spacePanActive || brush.tool === "hand"
      ? "cursor-grab"
      : brush.tool === "eyedropper" || brush.tool === "shape"
        ? "cursor-crosshair"
        : brush.tool === "rotate"
          ? "cursor-grab"
          : isBrushOrEraser
            ? "cursor-none"
            : brush.tool === "camera"
              ? "cursor-move"
              : "cursor-default";

  const handleStageDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    if (e.dataTransfer.types.includes("Files")) {
      e.preventDefault();
      e.dataTransfer.dropEffect = "copy";
    }
  };

  const handleStageDrop = async (e: React.DragEvent<HTMLDivElement>) => {
    const file = Array.from(e.dataTransfer.files).find((f) =>
      f.type.startsWith("image/")
    );
    if (!file) return;
    e.preventDefault();
    try {
      const meta = await loadImageFileToMeta(file);
      boardActions.insertImageStroke(meta);
      boardActions.notify(`Inserted ${file.name}`);
    } catch (err) {
      boardActions.notify(
        err instanceof Error ? err.message : "Failed to insert image."
      );
    }
  };

  return (
    <div
      ref={containerRef}
      className="stage-container"
      onWheel={handleWheel}
      onDragOver={handleStageDragOver}
      onDrop={handleStageDrop}
      onContextMenu={(e) => {
        e.preventDefault();
        setCtxMenu({ x: e.clientX, y: e.clientY });
      }}
    >
      <canvas
        ref={canvasRef}
        className={`stage-canvas ${stageCursorClass}`}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={finishPointer}
        onPointerCancel={finishPointer}
        onPointerLeave={() => {
          setCursorPos(null);
          if (!isEyedroppingRef.current) setLoupe(null);
        }}
      />

      {guides.perspectiveRuler?.enabled && (
        <PerspectiveRulerOverlay
          ruler={guides.perspectiveRuler}
          width={containerSize.width}
          height={containerSize.height}
          onChange={(next) => boardActions.setPerspectiveRuler(next)}
        />
      )}

      {showBrushCursor && (
        <div
          className={`brush-cursor ${brush.tool === "eraser" ? "is-eraser" : ""}`}
          style={{
            width: brushCursorDiameter,
            height: brushCursorDiameter,
            transform: `translate(${cursorPos.x - brushCursorDiameter / 2}px, ${cursorPos.y - brushCursorDiameter / 2}px)`,
            borderColor: brush.tool === "eraser" ? "#ef4444" : brush.color,
          }}
        />
      )}

      {/* Eyedropper Color Sampling Loupe */}
      {loupe && (
        <div
          className="eyedropper-loupe"
          style={{
            transform: `translate(${loupe.x - 24}px, ${loupe.y - 60}px)`,
          }}
        >
          <span
            className="loupe-swatch"
            style={{ backgroundColor: loupe.hex }}
          />
          <span className="loupe-hex">{loupe.hex}</span>
        </div>
      )}

      {/* Top-left scene switcher & panel HUD */}
      {activeEntry && (
        <div className="stage-hud-top">
          <select
            className="hud-scene-select"
            value={activeEntry.sceneId}
            title="Jump to Scene"
            onChange={(e) => boardActions.selectScene(e.target.value)}
          >
            {project.scenes.map((s) => (
              <option key={s.id} value={s.id}>
                SC {s.number} · {s.heading}
              </option>
            ))}
          </select>
          <span className="hud-badge">P{activeEntry.panel.name}</span>
          {effectiveCameraView && (
            <span className="hud-cam-pill">
              {isPlaying && cameraViewMode === "stage"
                ? `PREVIEW CAM ${Math.round(currentCamera.zoom * 100)}%`
                : `CAM ${Math.round(currentCamera.zoom * 100)}%`}
            </span>
          )}
          {viewport.flippedX && (
            <button
              type="button"
              className="hud-status-chip"
              title="Canvas Mirrored — Click to unflip (F)"
              onClick={() => setViewport((v) => ({ ...v, flippedX: false }))}
            >
              MIRRORED ×
            </button>
          )}
          {viewport.rotationDeg !== 0 && (
            <button
              type="button"
              className="hud-status-chip"
              title="Canvas Rotated — Click to reset to 0°"
              onClick={() => setViewport((v) => ({ ...v, rotationDeg: 0 }))}
            >
              {Math.round(viewport.rotationDeg)}° ×
            </button>
          )}
          {isBrushOrEraser && !canDrawOnActiveLayer && (
            <span className="hud-warn">
              {videoTrackLocked
                ? "V1 Track Locked"
                : !activeLayer?.visible
                  ? "Layer Hidden"
                  : "Layer Locked"}
            </span>
          )}
        </div>
      )}

      {/* Bottom-left mini transport + Reopen Timeline pill when Timeline is hidden */}
      {!showTimeline && (
        <div className="stage-hud-bottom-left">
          <button
            type="button"
            className="hud-cam-toggle"
            title="Show Timeline (Shift+T)"
            onClick={() => boardActions.togglePanelVisibility("showTimeline")}
          >
            <PanelBottomOpen size={13} />
            <span>Timeline</span>
          </button>
          <div className="hud-sep" />
          <button
            type="button"
            className="hud-btn"
            title="Previous Panel (,)"
            onClick={() => boardActions.stepPanel(-1)}
          >
            <ChevronLeft size={13} />
          </button>
          <button
            type="button"
            className={`hud-btn ${isPlaying ? "is-active-hud" : ""}`}
            title="Play / Pause (Space)"
            onClick={() => boardActions.togglePlaying()}
          >
            {isPlaying ? <Pause size={12} /> : <Play size={12} />}
          </button>
          <button
            type="button"
            className="hud-btn"
            title="Next Panel (.)"
            onClick={() => boardActions.stepPanel(1)}
          >
            <ChevronRight size={13} />
          </button>
        </div>
      )}

      {/* Bottom-right Compact Camera View + Guides + Flip + Zoom HUD */}
      <div className="stage-hud-bottom">
        <button
          type="button"
          className={`hud-btn ${cameraViewMode === "camera" ? "is-active-hud" : ""}`}
          title={
            cameraViewMode === "camera"
              ? "Camera View Active — Click or press Tab for Stage View"
              : "Preview Camera Framing (Tab)"
          }
          onClick={() => boardActions.toggleCameraViewMode()}
        >
          <Video size={13} />
        </button>

        <div ref={guidesPopoverRef} className="opt-popover-anchor">
          <button
            type="button"
            className={`hud-btn ${guidesOpen || guides.safeFrames || guides.ruleOfThirds ? "is-active-hud" : ""}`}
            title="Canvas Guides (Safe Frames, Rule of Thirds, Camera Overlay)"
            onClick={() => setGuidesOpen((o) => !o)}
          >
            <Grid3x3 size={13} />
          </button>

          {guidesOpen && (
            <div className="floating-popover stage-guides-popover">
              <div className="popover-header">
                <span>Stage Guides</span>
              </div>
              <div className="popover-body">
                <label className="pop-check-row">
                  <input
                    type="checkbox"
                    checked={guides.safeFrames}
                    onChange={() => boardActions.toggleGuide("safeFrames")}
                  />
                  <span>Action / Title Safe (G)</span>
                </label>
                <label className="pop-check-row">
                  <input
                    type="checkbox"
                    checked={guides.ruleOfThirds}
                    onChange={() => boardActions.toggleGuide("ruleOfThirds")}
                  />
                  <span>Rule of Thirds (Shift+G)</span>
                </label>
                <label className="pop-check-row">
                  <input
                    type="checkbox"
                    checked={guides.cameraOverlay}
                    onChange={() => boardActions.toggleGuide("cameraOverlay")}
                  />
                  <span>Camera Frame Overlay</span>
                </label>
                <label className="pop-check-row">
                  <input
                    type="checkbox"
                    checked={Boolean(guides.perspectiveRuler?.enabled)}
                    onChange={() => boardActions.togglePerspectiveRuler()}
                  />
                  <span>Perspective Ruler</span>
                </label>
                {guides.perspectiveRuler?.enabled && (
                  <div style={{ paddingLeft: 18, display: "flex", flexDirection: "column", gap: 6 }}>
                    <div style={{ display: "flex", gap: 4 }}>
                      {(["1pt", "2pt", "3pt"] as const).map((m) => (
                        <button
                          key={m}
                          type="button"
                          className={`hud-btn ${guides.perspectiveRuler?.mode === m ? "is-active-hud" : ""}`}
                          onClick={() =>
                            boardActions.setPerspectiveRuler({
                              ...guides.perspectiveRuler!,
                              mode: m,
                            })
                          }
                        >
                          {m.toUpperCase()}
                        </button>
                      ))}
                    </div>
                    <label className="pop-check-row">
                      <input
                        type="checkbox"
                        checked={guides.perspectiveRuler.snapToRuler}
                        onChange={(e) =>
                          boardActions.setPerspectiveRuler({
                            ...guides.perspectiveRuler!,
                            snapToRuler: e.target.checked,
                          })
                        }
                      />
                      <span>Snap Strokes</span>
                    </label>
                    <label className="pop-check-row">
                      <input
                        type="checkbox"
                        checked={guides.perspectiveRuler.editHandles}
                        onChange={(e) =>
                          boardActions.setPerspectiveRuler({
                            ...guides.perspectiveRuler!,
                            editHandles: e.target.checked,
                          })
                        }
                      />
                      <span>Edit Vanishing Points</span>
                    </label>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        <button
          type="button"
          className={`hud-btn ${viewport.flippedX ? "is-active-hud" : ""}`}
          title="Flip / Mirror View Horizontally (F)"
          onClick={() => setViewport((v) => ({ ...v, flippedX: !v.flippedX }))}
        >
          <FlipHorizontal2 size={13} />
        </button>
        {viewport.rotationDeg !== 0 && (
          <button
            type="button"
            className="hud-btn is-active-hud"
            title="Reset Canvas Rotation"
            onClick={() => setViewport((v) => ({ ...v, rotationDeg: 0 }))}
          >
            <RotateCcw size={12} />
          </button>
        )}

        <div className="hud-sep" />

        <button
          type="button"
          className="hud-btn"
          title="Zoom Out (Ctrl+-)"
          onClick={() =>
            setViewport((v) => ({ ...v, zoom: Math.max(0.1, v.zoom / 1.2) }))
          }
        >
          <ZoomOut size={13} />
        </button>
        <span className="hud-zoom-val">{Math.round(viewport.zoom * 100)}%</span>
        <button
          type="button"
          className="hud-btn"
          title="Zoom In (Ctrl+=)"
          onClick={() =>
            setViewport((v) => ({ ...v, zoom: Math.min(6, v.zoom * 1.2) }))
          }
        >
          <ZoomIn size={13} />
        </button>
        <button
          type="button"
          className="hud-btn"
          title="Fit to View (Ctrl+0)"
          onClick={() => fitToView(containerSize.width, containerSize.height, false)}
        >
          <Maximize2 size={13} />
        </button>
      </div>

      {ctxMenu && (
        <ContextMenu
          x={ctxMenu.x}
          y={ctxMenu.y}
          headerContent={canvasContextData.headerContent}
          entries={canvasContextData.entries}
          onClose={() => setCtxMenu(null)}
        />
      )}
    </div>
  );
}
