import type { DrawingLayer, Panel, Stroke, StrokePoint } from "../types/board";
import { getCachedImage } from "./imageCache";
import { getStrokeRibbonPath } from "./vectorEngine";

let scratchCanvas: HTMLCanvasElement | null = null;
const grainPatterns = new Map<string, CanvasPattern | null>();

function getScratchCanvas(width: number, height: number): HTMLCanvasElement {
  if (!scratchCanvas) {
    scratchCanvas = document.createElement("canvas");
  }
  if (scratchCanvas.width !== width || scratchCanvas.height !== height) {
    scratchCanvas.width = width;
    scratchCanvas.height = height;
  }
  return scratchCanvas;
}

/**
 * Procedural subtle paper-tooth pattern for Graphite Pencil / Soft Charcoal vector fills
 * while preserving razor-sharp vector contour geometry.
 */
function getGrainPattern(
  ctx: CanvasRenderingContext2D,
  color: string,
  texture: "pencil" | "charcoal"
): CanvasPattern | null {
  const key = `${texture}:${color}`;
  if (grainPatterns.has(key)) {
    return grainPatterns.get(key) ?? null;
  }

  const size = 64;
  const tile = document.createElement("canvas");
  tile.width = size;
  tile.height = size;
  const tCtx = tile.getContext("2d");
  if (!tCtx) return null;

  tCtx.fillStyle = color;
  tCtx.fillRect(0, 0, size, size);

  // Deterministic pseudo-random grain cutouts for organic paper tooth
  const img = tCtx.getImageData(0, 0, size, size);
  const data = img.data;
  let seed = texture === "charcoal" ? 1337 : 4242;
  const density = texture === "charcoal" ? 0.52 : 0.34;
  for (let i = 0; i < data.length; i += 4) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    const r = (seed & 0xffff) / 0xffff;
    const alphaScale = r < density ? 0.35 + r * 0.7 : 0.92 + r * 0.08;
    data[i + 3] = Math.round(data[i + 3] * Math.min(1, alphaScale));
  }
  tCtx.putImageData(img, 0, 0);

  const pattern = ctx.createPattern(tile, "repeat");
  // Cap cache size to avoid memory bloat across many custom colors
  if (grainPatterns.size > 60) {
    grainPatterns.clear();
  }
  grainPatterns.set(key, pattern);
  return pattern;
}

/**
 * Draws a single vector stroke, vector shape, or inserted raster image onto `ctx`.
 */
export function drawStroke(
  ctx: CanvasRenderingContext2D,
  stroke: Stroke,
  isLive = false
): void {
  const pts = stroke.points;
  if (pts.length === 0) return;

  // ---- INSERTED RASTER IMAGE ----
  if (stroke.kind === "image" && stroke.image && pts.length >= 4) {
    const tl = pts[0];
    const tr = pts[1];
    const bl = pts[3];
    const ux = tr.x - tl.x;
    const uy = tr.y - tl.y;
    const vx = bl.x - tl.x;
    const vy = bl.y - tl.y;
    const w = Math.hypot(ux, uy);
    const h = Math.hypot(vx, vy);
    if (w < 0.5 || h < 0.5) return;

    const img = getCachedImage(stroke.image.src);
    ctx.save();
    ctx.globalCompositeOperation = "source-over";
    ctx.globalAlpha = stroke.opacity;
    ctx.transform(ux / w, uy / w, vx / h, vy / h, tl.x, tl.y);
    if (img) {
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(img, 0, 0, w, h);
    } else {
      ctx.fillStyle = "rgba(128, 128, 128, 0.14)";
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = "rgba(128, 128, 128, 0.4)";
      ctx.lineWidth = 2;
      ctx.strokeRect(0, 0, w, h);
    }
    ctx.restore();
    return;
  }

  // ---- VECTOR SHAPE ----
  if (stroke.kind === "shape") {
    ctx.save();
    ctx.globalCompositeOperation = "source-over";
    ctx.globalAlpha = stroke.opacity;
    ctx.strokeStyle = stroke.color;
    ctx.lineWidth = stroke.size;
    ctx.lineCap = "round";
    ctx.lineJoin =
      stroke.shapeType === "rect" || stroke.shapeType === "triangle"
        ? "miter"
        : "round";

    if (stroke.shapeType === "arrow" && pts.length >= 4) {
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      ctx.lineTo(pts[1].x, pts[1].y);
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(pts[2].x, pts[2].y);
      ctx.lineTo(pts[1].x, pts[1].y);
      ctx.lineTo(pts[3].x, pts[3].y);
      if (stroke.fillColor) {
        ctx.closePath();
        ctx.fillStyle = stroke.fillColor;
        ctx.fill();
      }
      ctx.stroke();
      ctx.restore();
      return;
    }

    if (stroke.presetId === "lassoFill" && stroke.closed && pts.length >= 3) {
      const last = pts[pts.length - 1];
      const first = pts[0];
      ctx.beginPath();
      ctx.moveTo((last.x + first.x) * 0.5, (last.y + first.y) * 0.5);
      for (let i = 0; i < pts.length; i++) {
        const curr = pts[i];
        const next = pts[(i + 1) % pts.length];
        ctx.quadraticCurveTo(
          curr.x,
          curr.y,
          (curr.x + next.x) * 0.5,
          (curr.y + next.y) * 0.5
        );
      }
      ctx.closePath();
      if (stroke.fillColor) {
        ctx.fillStyle = stroke.fillColor;
        ctx.fill();
      }
      ctx.restore();
      return;
    }

    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i++) {
      ctx.lineTo(pts[i].x, pts[i].y);
    }
    if (stroke.closed) {
      ctx.closePath();
      if (stroke.fillColor) {
        ctx.fillStyle = stroke.fillColor;
        ctx.fill();
      }
    }
    if (stroke.size > 0) {
      ctx.stroke();
    }
    ctx.restore();
    return;
  }

  const ribbon = getStrokeRibbonPath(stroke, !isLive);

  ctx.save();
  if (stroke.kind === "eraser") {
    ctx.globalCompositeOperation = "destination-out";
    ctx.fillStyle = "rgba(0,0,0,1)";
    ctx.globalAlpha = 1;
    ctx.fill(ribbon);
    ctx.restore();
    return;
  }

  if (stroke.texture === "airbrush") {
    ctx.globalCompositeOperation = "source-over";
    ctx.globalAlpha = stroke.opacity;
    const pts = stroke.points;
    const step = Math.max(2, stroke.size * 0.18);
    let accum = 0;
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      if (i > 0) {
        const prev = pts[i - 1];
        accum += Math.hypot(p.x - prev.x, p.y - prev.y);
        if (accum < step && i < pts.length - 1) continue;
        accum = 0;
      }
      const r = Math.max(
        2,
        (stroke.size * (stroke.pressureSize ? 0.35 + p.pressure * 0.85 : 1)) / 2
      );
      const grad = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, r);
      grad.addColorStop(0, stroke.color);
      grad.addColorStop(0.45, stroke.color + "55");
      grad.addColorStop(1, stroke.color + "00");
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
    return;
  }

  ctx.globalCompositeOperation = "source-over";
  ctx.globalAlpha = stroke.opacity;

  if (stroke.texture === "pencil" || stroke.texture === "charcoal") {
    const pattern = getGrainPattern(ctx, stroke.color, stroke.texture);
    ctx.fillStyle = pattern ?? stroke.color;
  } else {
    ctx.fillStyle = stroke.color;
  }

  ctx.fill(ribbon);
  ctx.restore();
}

export interface RenderPanelOptions {
  activeLayerId?: string;
  liveStroke?: Stroke | null;
  tintColor?: string;
  globalOpacity?: number;
}

/**
 * Composites all visible layers of a panel onto `targetCtx` in logical artboard coordinates.
 * Each layer renders into an offscreen scratch canvas so erasers only affect that layer
 * and layer opacity applies cleanly as a single pass.
 */
export function renderPanelLayers(
  targetCtx: CanvasRenderingContext2D,
  panel: Panel,
  width: number,
  height: number,
  options: RenderPanelOptions = {}
): void {
  const scratch = getScratchCanvas(width, height);
  const sCtx = scratch.getContext("2d");
  if (!sCtx) return;

  const extraOpacity = options.globalOpacity ?? 1;

  for (const layer of panel.layers) {
    if (!layer.visible || layer.opacity <= 0) continue;

    const hasLive =
      options.liveStroke && options.activeLayerId === layer.id;
    if (layer.strokes.length === 0 && !hasLive) continue;

    renderLayerToScratch(
      sCtx,
      layer,
      width,
      height,
      hasLive ? options.liveStroke! : null
    );

    if (options.tintColor) {
      sCtx.save();
      sCtx.globalCompositeOperation = "source-in";
      sCtx.fillStyle = options.tintColor;
      sCtx.fillRect(0, 0, width, height);
      sCtx.restore();
    }

    targetCtx.save();
    targetCtx.globalAlpha = layer.opacity * extraOpacity;
    targetCtx.drawImage(scratch, 0, 0);
    targetCtx.restore();
  }
}

function renderLayerToScratch(
  sCtx: CanvasRenderingContext2D,
  layer: DrawingLayer,
  width: number,
  height: number,
  liveStroke: Stroke | null
): void {
  sCtx.clearRect(0, 0, width, height);
  for (const stroke of layer.strokes) {
    drawStroke(sCtx, stroke, false);
  }
  if (liveStroke) {
    drawStroke(sCtx, liveStroke, true);
  }
}

/**
 * Renders a crisp thumbnail of a panel into a small canvas element (for timeline clips).
 */
export function renderPanelThumbnail(
  canvas: HTMLCanvasElement,
  panel: Panel,
  projectWidth: number,
  projectHeight: number
): void {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const w = canvas.width;
  const h = canvas.height;

  ctx.save();
  ctx.fillStyle = "#faf8f3";
  ctx.fillRect(0, 0, w, h);
  ctx.scale(w / projectWidth, h / projectHeight);
  renderPanelLayers(ctx, panel, projectWidth, projectHeight);
  ctx.restore();
}

/**
 * Resolves pen pressure from stylus input or simulates natural velocity-based taper for mice.
 */
export function resolvePointerPressure(
  e: PointerEvent,
  lastPoint: StrokePoint | null,
  x: number,
  y: number
): number {
  if (e.pointerType === "pen" && e.pressure > 0) {
    return Math.max(0.1, Math.min(1, e.pressure));
  }
  if (!lastPoint) return 0.6;
  const dist = Math.hypot(x - lastPoint.x, y - lastPoint.y);
  const velocityFactor = Math.max(0.28, Math.min(0.92, 0.82 - dist * 0.006));
  return lastPoint.pressure * 0.72 + velocityFactor * 0.28;
}
