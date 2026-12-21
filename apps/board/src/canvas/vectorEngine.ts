import type { ShapeKind, Stroke, StrokePoint } from "../types/board";

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

const ribbonCache = new WeakMap<Stroke, Path2D>();

/**
 * Real-time input stabilizer (lazy-mouse smoothing) while drawing.
 */
export function stabilizePoint(
  prev: StrokePoint,
  rawX: number,
  rawY: number,
  rawPressure: number,
  smoothingPercent: number
): StrokePoint {
  const s = Math.max(0, Math.min(100, smoothingPercent)) / 100;
  // alpha = 1 means zero lag; alpha = 0.22 means strong silky smoothing
  const alpha = 1 - s * 0.78;
  return {
    x: prev.x + (rawX - prev.x) * alpha,
    y: prev.y + (rawY - prev.y) * alpha,
    pressure: prev.pressure + (rawPressure - prev.pressure) * 0.45,
  };
}

/**
 * Ramer-Douglas-Peucker simplification + gentle smoothing for crisp Toon Boom-style
 * vector control points on stroke completion.
 */
export function finalizeVectorPoints(
  points: StrokePoint[],
  smoothingPercent: number
): StrokePoint[] {
  if (points.length <= 3) return points;

  const s = Math.max(0, Math.min(100, smoothingPercent)) / 100;
  const epsilon = 0.45 + s * 2.2;
  const simplified = rdpSimplify(points, epsilon);
  if (simplified.length <= 2) return simplified;

  // One light Laplacian relaxation pass on interior nodes to eliminate micro-kinks
  const relaxed: StrokePoint[] = [simplified[0]];
  const relaxWeight = 0.14 + s * 0.22;
  for (let i = 1; i < simplified.length - 1; i++) {
    const prev = simplified[i - 1];
    const curr = simplified[i];
    const next = simplified[i + 1];
    relaxed.push({
      x: curr.x * (1 - relaxWeight) + ((prev.x + next.x) * 0.5) * relaxWeight,
      y: curr.y * (1 - relaxWeight) + ((prev.y + next.y) * 0.5) * relaxWeight,
      pressure:
        curr.pressure * 0.6 + ((prev.pressure + next.pressure) * 0.5) * 0.4,
    });
  }
  relaxed.push(simplified[simplified.length - 1]);
  return relaxed;
}

/**
 * Simplifies and relaxes a closed freehand lasso polygon so it renders as a
 * smooth, organic contour without jagged mouse/stylus micro-steps or a sharp
 * seam where the start and end points meet.
 */
export function finalizeClosedLassoPoints(
  points: StrokePoint[],
  smoothingPercent: number
): StrokePoint[] {
  if (points.length <= 3) return points;

  const s = Math.max(0, Math.min(100, smoothingPercent)) / 100;
  // Drop trailing point if it sits right on top of the start point
  let cleaned = points;
  const first = points[0];
  const last = points[points.length - 1];
  if (Math.hypot(last.x - first.x, last.y - first.y) < 3) {
    cleaned = points.slice(0, -1);
  }
  if (cleaned.length <= 3) return cleaned;

  // Simplify with RDP (preserve enough control points for smooth curves)
  const epsilon = 1.0 + s * 2.6;
  let pts = rdpSimplify([...cleaned, cleaned[0]], epsilon);
  if (pts.length > 3) {
    // Remove duplicated closing vertex
    pts = pts.slice(0, -1);
  }
  if (pts.length <= 3) return pts;

  // Two closed-loop Laplacian relaxation passes to remove micro-kinks everywhere,
  // including across the closing seam
  const weight = 0.22 + s * 0.24;
  for (let pass = 0; pass < 2; pass++) {
    const n = pts.length;
    const nextPts: StrokePoint[] = new Array(n);
    for (let i = 0; i < n; i++) {
      const prev = pts[(i - 1 + n) % n];
      const curr = pts[i];
      const next = pts[(i + 1) % n];
      nextPts[i] = {
        x: curr.x * (1 - weight) + ((prev.x + next.x) * 0.5) * weight,
        y: curr.y * (1 - weight) + ((prev.y + next.y) * 0.5) * weight,
        pressure: curr.pressure,
      };
    }
    pts = nextPts;
  }

  return pts;
}

function rdpSimplify(points: StrokePoint[], epsilon: number): StrokePoint[] {
  if (points.length <= 2) return points;
  let maxDist = 0;
  let index = 0;
  const first = points[0];
  const last = points[points.length - 1];

  for (let i = 1; i < points.length - 1; i++) {
    const d = pointToSegmentDistance(
      points[i].x,
      points[i].y,
      first.x,
      first.y,
      last.x,
      last.y
    );
    if (d > maxDist) {
      maxDist = d;
      index = i;
    }
  }

  if (maxDist > epsilon) {
    const left = rdpSimplify(points.slice(0, index + 1), epsilon);
    const right = rdpSimplify(points.slice(index), epsilon);
    return [...left.slice(0, -1), ...right];
  }
  return [first, last];
}

/**
 * Evaluates a smooth Catmull-Rom spline through control points into finely spaced samples.
 */
export function sampleCatmullRom(points: StrokePoint[]): StrokePoint[] {
  if (points.length <= 2) return points;

  const sampled: StrokePoint[] = [];
  const n = points.length;

  for (let i = 0; i < n - 1; i++) {
    const p0 = points[Math.max(0, i - 1)];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[Math.min(n - 1, i + 2)];

    const spanLen = Math.hypot(p2.x - p1.x, p2.y - p1.y);
    const steps = Math.max(2, Math.min(24, Math.ceil(spanLen / 3.5)));

    for (let s = 0; s < steps; s++) {
      const t = s / steps;
      const t2 = t * t;
      const t3 = t2 * t;

      const x =
        0.5 *
        (2 * p1.x +
          (-p0.x + p2.x) * t +
          (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 +
          (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3);
      const y =
        0.5 *
        (2 * p1.y +
          (-p0.y + p2.y) * t +
          (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * t2 +
          (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * t3);
      const pressure = p1.pressure + (p2.pressure - p1.pressure) * t;
      sampled.push({ x, y, pressure });
    }
  }

  sampled.push(points[n - 1]);
  return sampled;
}

/**
 * Generates a single unified closed vector outline Path2D (Toon Boom variable-width ribbon)
 * so translucent strokes never show overlapping stamp artifacts and zoom cleanly as vectors.
 */
export function getStrokeRibbonPath(
  stroke: Stroke,
  useCache = true
): Path2D {
  if (useCache) {
    const cached = ribbonCache.get(stroke);
    if (cached) return cached;
  }

  const path = buildVectorRibbonPath(stroke);
  if (useCache) {
    ribbonCache.set(stroke, path);
  }
  return path;
}

function buildVectorRibbonPath(stroke: Stroke): Path2D {
  const path = new Path2D();
  const rawPts = stroke.points;
  if (rawPts.length === 0) return path;

  // Single dot
  if (rawPts.length === 1) {
    const p = rawPts[0];
    const r = Math.max(0.6, computeRadius(stroke, p.pressure, 0.5, 0));
    path.arc(p.x, p.y, r, 0, Math.PI * 2);
    return path;
  }

  const pts = sampleCatmullRom(rawPts);
  const count = pts.length;

  // Compute cumulative arc length for smooth start/end taper
  const cumLen = new Float64Array(count);
  let totalLen = 0;
  for (let i = 1; i < count; i++) {
    totalLen += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
    cumLen[i] = totalLen;
  }

  if (totalLen < 0.25) {
    const p = pts[0];
    const r = Math.max(0.6, computeRadius(stroke, p.pressure, 0.5, 0));
    path.arc(p.x, p.y, r, 0, Math.PI * 2);
    return path;
  }

  const leftX = new Float64Array(count);
  const leftY = new Float64Array(count);
  const rightX = new Float64Array(count);
  const rightY = new Float64Array(count);
  const radii = new Float64Array(count);

  let lastTx = 1;
  let lastTy = 0;

  for (let i = 0; i < count; i++) {
    const pPrev = pts[Math.max(0, i - 1)];
    const pNext = pts[Math.min(count - 1, i + 1)];
    let dx = pNext.x - pPrev.x;
    let dy = pNext.y - pPrev.y;
    const len = Math.hypot(dx, dy);
    if (len > 1e-4) {
      dx /= len;
      dy /= len;
      lastTx = dx;
      lastTy = dy;
    } else {
      dx = lastTx;
      dy = lastTy;
    }

    // Perpendicular normal (left-hand)
    const nx = -dy;
    const ny = dx;

    const u = totalLen > 0 ? cumLen[i] / totalLen : 0.5;
    const r = computeRadius(stroke, pts[i].pressure, u, totalLen);
    radii[i] = r;

    leftX[i] = pts[i].x + nx * r;
    leftY[i] = pts[i].y + ny * r;
    rightX[i] = pts[i].x - nx * r;
    rightY[i] = pts[i].y - ny * r;
  }

  // Trace left contour forward
  path.moveTo(leftX[0], leftY[0]);
  for (let i = 1; i < count; i++) {
    path.lineTo(leftX[i], leftY[i]);
  }

  // End cap
  const endPt = pts[count - 1];
  const endR = radii[count - 1];
  if (stroke.cap === "round" && endR > 0.4) {
    const startAngle = Math.atan2(
      leftY[count - 1] - endPt.y,
      leftX[count - 1] - endPt.x
    );
    const endAngle = Math.atan2(
      rightY[count - 1] - endPt.y,
      rightX[count - 1] - endPt.x
    );
    path.arc(endPt.x, endPt.y, endR, startAngle, endAngle, false);
  } else {
    path.lineTo(rightX[count - 1], rightY[count - 1]);
  }

  // Trace right contour backward
  for (let i = count - 2; i >= 0; i--) {
    path.lineTo(rightX[i], rightY[i]);
  }

  // Start cap
  const startPt = pts[0];
  const startR = radii[0];
  if (stroke.cap === "round" && startR > 0.4) {
    const startAngle = Math.atan2(
      rightY[0] - startPt.y,
      rightX[0] - startPt.x
    );
    const endAngle = Math.atan2(leftY[0] - startPt.y, leftX[0] - startPt.x);
    path.arc(startPt.x, startPt.y, startR, startAngle, endAngle, false);
  }

  path.closePath();
  return path;
}

function fmtSvgNum(n: number): string {
  const rounded = Math.round(n * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

/**
 * Generates a compact, exact SVG `d` path string for a closed variable-width vector ribbon stroke.
 */
export function buildStrokeRibbonSvgPath(stroke: Stroke): string {
  const rawPts = stroke.points;
  if (rawPts.length === 0) return "";

  const dotCircle = (cx: number, cy: number, r: number) => {
    const rr = fmtSvgNum(r);
    return `M${fmtSvgNum(cx - r)} ${fmtSvgNum(cy)}a${rr} ${rr} 0 1 0 ${fmtSvgNum(r * 2)} 0a${rr} ${rr} 0 1 0 ${fmtSvgNum(-r * 2)} 0Z`;
  };

  if (rawPts.length === 1) {
    const p = rawPts[0];
    const r = Math.max(0.6, computeRadius(stroke, p.pressure, 0.5, 0));
    return dotCircle(p.x, p.y, r);
  }

  const pts = sampleCatmullRom(rawPts);
  const count = pts.length;
  const cumLen = new Float64Array(count);
  let totalLen = 0;
  for (let i = 1; i < count; i++) {
    totalLen += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
    cumLen[i] = totalLen;
  }

  if (totalLen < 0.25) {
    const p = pts[0];
    const r = Math.max(0.6, computeRadius(stroke, p.pressure, 0.5, 0));
    return dotCircle(p.x, p.y, r);
  }

  const leftX = new Float64Array(count);
  const leftY = new Float64Array(count);
  const rightX = new Float64Array(count);
  const rightY = new Float64Array(count);
  const radii = new Float64Array(count);

  let lastTx = 1;
  let lastTy = 0;
  for (let i = 0; i < count; i++) {
    const pPrev = pts[Math.max(0, i - 1)];
    const pNext = pts[Math.min(count - 1, i + 1)];
    let dx = pNext.x - pPrev.x;
    let dy = pNext.y - pPrev.y;
    const len = Math.hypot(dx, dy);
    if (len > 1e-4) {
      dx /= len;
      dy /= len;
      lastTx = dx;
      lastTy = dy;
    } else {
      dx = lastTx;
      dy = lastTy;
    }

    const nx = -dy;
    const ny = dx;
    const u = totalLen > 0 ? cumLen[i] / totalLen : 0.5;
    const r = computeRadius(stroke, pts[i].pressure, u, totalLen);
    radii[i] = r;
    leftX[i] = pts[i].x + nx * r;
    leftY[i] = pts[i].y + ny * r;
    rightX[i] = pts[i].x - nx * r;
    rightY[i] = pts[i].y - ny * r;
  }

  const segs: string[] = [`M${fmtSvgNum(leftX[0])} ${fmtSvgNum(leftY[0])}`];
  for (let i = 1; i < count; i++) {
    segs.push(`L${fmtSvgNum(leftX[i])} ${fmtSvgNum(leftY[i])}`);
  }

  const endR = radii[count - 1];
  if (stroke.cap === "round" && endR > 0.4) {
    const rr = fmtSvgNum(endR);
    segs.push(
      `A${rr} ${rr} 0 0 1 ${fmtSvgNum(rightX[count - 1])} ${fmtSvgNum(rightY[count - 1])}`
    );
  } else {
    segs.push(`L${fmtSvgNum(rightX[count - 1])} ${fmtSvgNum(rightY[count - 1])}`);
  }

  for (let i = count - 2; i >= 0; i--) {
    segs.push(`L${fmtSvgNum(rightX[i])} ${fmtSvgNum(rightY[i])}`);
  }

  const startR = radii[0];
  if (stroke.cap === "round" && startR > 0.4) {
    const rr = fmtSvgNum(startR);
    segs.push(
      `A${rr} ${rr} 0 0 1 ${fmtSvgNum(leftX[0])} ${fmtSvgNum(leftY[0])}`
    );
  }

  segs.push("Z");
  return segs.join("");
}

function computeRadius(
  stroke: Stroke,
  pressure: number,
  u: number,
  totalLen: number
): number {
  const baseRadius = stroke.size * 0.5;
  const p = Math.max(0.15, Math.min(1, pressure || 0.6));
  const pressureFactor = stroke.pressureSize ? 0.3 + p * 0.85 : 1;

  // Smooth tip tapering over the first/last 12% of stroke length
  let taperFactor = 1;
  if (stroke.taper > 0.01 && totalLen > 12) {
    const taperSpan = Math.min(0.18, 36 / Math.max(40, totalLen));
    const edgeDist = Math.min(u, 1 - u);
    if (edgeDist < taperSpan) {
      const k = edgeDist / taperSpan; // 0..1
      // Smoothstep easing for crisp calligraphic needle tips
      const smooth = k * k * (3 - 2 * k);
      taperFactor = (1 - stroke.taper * 0.88) + stroke.taper * 0.88 * smooth;
    }
  }

  return Math.max(0.4, baseRadius * pressureFactor * taperFactor);
}

// ============================================================================
// Vector Selection, Bounds, Hit-Testing & Affine Transforms
// ============================================================================

export function pointToSegmentDistance(
  px: number,
  py: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number
): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-6) return Math.hypot(px - x1, py - y1);
  let t = ((px - x1) * dx + (py - y1) * dy) / lenSq;
  t = Math.max(0, Math.min(1, t));
  const projX = x1 + t * dx;
  const projY = y1 + t * dy;
  return Math.hypot(px - projX, py - projY);
}

export interface OrientedRect {
  cx: number;
  cy: number;
  width: number;
  height: number;
  rotation: number;
}

function pointInPolygon(px: number, py: number, pts: StrokePoint[]): boolean {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const xi = pts[i].x;
    const yi = pts[i].y;
    const xj = pts[j].x;
    const yj = pts[j].y;
    const intersect =
      yi > py !== yj > py &&
      px < ((xj - xi) * (py - yi)) / (yj - yi || 1e-9) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export function getStrokeBounds(stroke: Stroke): Rect {
  if (stroke.points.length === 0) {
    return { x: 0, y: 0, width: 0, height: 0 };
  }
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const pt of stroke.points) {
    if (pt.x < minX) minX = pt.x;
    if (pt.y < minY) minY = pt.y;
    if (pt.x > maxX) maxX = pt.x;
    if (pt.y > maxY) maxY = pt.y;
  }
  const pad = stroke.kind === "image" ? 0 : Math.max(2, stroke.size * 0.55);
  return {
    x: minX - pad,
    y: minY - pad,
    width: Math.max(4, maxX - minX + pad * 2),
    height: Math.max(4, maxY - minY + pad * 2),
  };
}

export function getCombinedBounds(strokes: Stroke[]): Rect | null {
  if (strokes.length === 0) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const s of strokes) {
    const b = getStrokeBounds(s);
    if (b.x < minX) minX = b.x;
    if (b.y < minY) minY = b.y;
    if (b.x + b.width > maxX) maxX = b.x + b.width;
    if (b.y + b.height > maxY) maxY = b.y + b.height;
  }
  return {
    x: minX,
    y: minY,
    width: maxX - minX,
    height: maxY - minY,
  };
}

/**
 * Computes the tight oriented bounding box of `strokes` aligned to `rotationRad`.
 * Reconstructs the exact rotated selection box when re-selecting a previously rotated object.
 */
export function getOrientedBounds(
  strokes: Stroke[],
  rotationRad: number
): OrientedRect | null {
  if (strokes.length === 0) return null;
  if (Math.abs(rotationRad) < 1e-6) {
    const b = getCombinedBounds(strokes);
    if (!b) return null;
    return {
      cx: b.x + b.width * 0.5,
      cy: b.y + b.height * 0.5,
      width: b.width,
      height: b.height,
      rotation: 0,
    };
  }

  const cosM = Math.cos(-rotationRad);
  const sinM = Math.sin(-rotationRad);
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const s of strokes) {
    const pad = s.kind === "image" ? 0 : Math.max(2, s.size * 0.55);
    for (const pt of s.points) {
      const lx = pt.x * cosM - pt.y * sinM;
      const ly = pt.x * sinM + pt.y * cosM;
      if (lx - pad < minX) minX = lx - pad;
      if (ly - pad < minY) minY = ly - pad;
      if (lx + pad > maxX) maxX = lx + pad;
      if (ly + pad > maxY) maxY = ly + pad;
    }
  }

  if (!Number.isFinite(minX)) return null;

  const localCx = (minX + maxX) * 0.5;
  const localCy = (minY + maxY) * 0.5;
  const cosP = Math.cos(rotationRad);
  const sinP = Math.sin(rotationRad);

  return {
    cx: localCx * cosP - localCy * sinP,
    cy: localCx * sinP + localCy * cosP,
    width: Math.max(4, maxX - minX),
    height: Math.max(4, maxY - minY),
    rotation: rotationRad,
  };
}

/**
 * Resolves the shared persistent rotation for a selection.
 */
export function getSharedSelectionRotation(strokes: Stroke[]): number {
  if (strokes.length === 0) return 0;
  const first = strokes[0].rotation ?? 0;
  if (strokes.length === 1) return first;
  for (let i = 1; i < strokes.length; i++) {
    const r = strokes[i].rotation ?? 0;
    const diff = Math.abs(
      ((((r - first) % (Math.PI * 2)) + Math.PI * 3) % (Math.PI * 2)) - Math.PI
    );
    if (diff > 0.01) return 0;
  }
  return first;
}

/**
 * Builds clean vector geometry for Shape Tools (Rectangle, Ellipse, Line, Arrow, Triangle).
 */
export function buildShapeGeometry(
  shapeType: ShapeKind,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  shiftKey: boolean,
  altKey: boolean,
  polygonSides = 5
): { points: StrokePoint[]; closed: boolean } {
  let sx = x1;
  let sy = y1;
  let ex = x2;
  let ey = y2;

  if (shapeType === "line" || shapeType === "arrow") {
    if (shiftKey) {
      const dx = ex - sx;
      const dy = ey - sy;
      const len = Math.hypot(dx, dy);
      const angle =
        Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
      ex = sx + Math.cos(angle) * len;
      ey = sy + Math.sin(angle) * len;
    }
    if (altKey) {
      const dx = ex - sx;
      const dy = ey - sy;
      sx = x1 - dx;
      sy = y1 - dy;
    }

    if (shapeType === "line") {
      return {
        points: [
          { x: sx, y: sy, pressure: 0.7 },
          { x: ex, y: ey, pressure: 0.7 },
        ],
        closed: false,
      };
    }

    const dx = ex - sx;
    const dy = ey - sy;
    const len = Math.max(1, Math.hypot(dx, dy));
    const headLen = Math.min(len * 0.42, Math.max(18, len * 0.16));
    const angle = Math.atan2(dy, dx);
    const spread = Math.PI / 6.2;
    return {
      points: [
        { x: sx, y: sy, pressure: 0.7 },
        { x: ex, y: ey, pressure: 0.7 },
        {
          x: ex - headLen * Math.cos(angle - spread),
          y: ey - headLen * Math.sin(angle - spread),
          pressure: 0.7,
        },
        {
          x: ex - headLen * Math.cos(angle + spread),
          y: ey - headLen * Math.sin(angle + spread),
          pressure: 0.7,
        },
      ],
      closed: false,
    };
  }

  let dx = ex - sx;
  let dy = ey - sy;
  if (shiftKey) {
    const side = Math.max(Math.abs(dx), Math.abs(dy));
    dx = dx >= 0 ? side : -side;
    dy = dy >= 0 ? side : -side;
  }

  let minX: number;
  let maxX: number;
  let minY: number;
  let maxY: number;

  if (altKey) {
    minX = sx - Math.abs(dx);
    maxX = sx + Math.abs(dx);
    minY = sy - Math.abs(dy);
    maxY = sy + Math.abs(dy);
  } else {
    minX = Math.min(sx, sx + dx);
    maxX = Math.max(sx, sx + dx);
    minY = Math.min(sy, sy + dy);
    maxY = Math.max(sy, sy + dy);
  }

  if (shapeType === "rect") {
    return {
      points: [
        { x: minX, y: minY, pressure: 0.7 },
        { x: maxX, y: minY, pressure: 0.7 },
        { x: maxX, y: maxY, pressure: 0.7 },
        { x: minX, y: maxY, pressure: 0.7 },
      ],
      closed: true,
    };
  }

  if (shapeType === "roundedRect") {
    const w = maxX - minX;
    const h = maxY - minY;
    const r = Math.min(w, h) * 0.2;
    const pts: StrokePoint[] = [];
    const corners = [
      { cx: maxX - r, cy: minY + r, start: -Math.PI / 2, end: 0 },
      { cx: maxX - r, cy: maxY - r, start: 0, end: Math.PI / 2 },
      { cx: minX + r, cy: maxY - r, start: Math.PI / 2, end: Math.PI },
      { cx: minX + r, cy: minY + r, start: Math.PI, end: (Math.PI * 3) / 2 },
    ];
    for (const c of corners) {
      for (let i = 0; i <= 5; i++) {
        const a = c.start + ((c.end - c.start) * i) / 5;
        pts.push({
          x: c.cx + Math.cos(a) * r,
          y: c.cy + Math.sin(a) * r,
          pressure: 0.7,
        });
      }
    }
    return { points: pts, closed: true };
  }

  if (shapeType === "triangle") {
    const midX = (minX + maxX) * 0.5;
    return {
      points: [
        { x: midX, y: minY, pressure: 0.7 },
        { x: maxX, y: maxY, pressure: 0.7 },
        { x: minX, y: maxY, pressure: 0.7 },
      ],
      closed: true,
    };
  }

  const cx = (minX + maxX) * 0.5;
  const cy = (minY + maxY) * 0.5;
  const rx = Math.max(1, (maxX - minX) * 0.5);
  const ry = Math.max(1, (maxY - minY) * 0.5);

  if (shapeType === "polygon") {
    const sides = Math.max(3, Math.min(12, polygonSides));
    const pts: StrokePoint[] = [];
    for (let i = 0; i < sides; i++) {
      const a = -Math.PI / 2 + (i / sides) * Math.PI * 2;
      pts.push({
        x: cx + Math.cos(a) * rx,
        y: cy + Math.sin(a) * ry,
        pressure: 0.7,
      });
    }
    return { points: pts, closed: true };
  }

  if (shapeType === "star") {
    const pointsCount = Math.max(4, Math.min(12, polygonSides));
    const pts: StrokePoint[] = [];
    for (let i = 0; i < pointsCount * 2; i++) {
      const a = -Math.PI / 2 + (i / (pointsCount * 2)) * Math.PI * 2;
      const scale = i % 2 === 0 ? 1 : 0.44;
      pts.push({
        x: cx + Math.cos(a) * rx * scale,
        y: cy + Math.sin(a) * ry * scale,
        pressure: 0.7,
      });
    }
    return { points: pts, closed: true };
  }
  const segs = 64;
  const pts: StrokePoint[] = [];
  for (let i = 0; i < segs; i++) {
    const a = (i / segs) * Math.PI * 2;
    pts.push({
      x: cx + Math.cos(a) * rx,
      y: cy + Math.sin(a) * ry,
      pressure: 0.7,
    });
  }
  return { points: pts, closed: true };
}

export function hitTestStroke(
  stroke: Stroke,
  x: number,
  y: number,
  tolerance = 8
): boolean {
  const b = getStrokeBounds(stroke);
  if (
    x < b.x - tolerance ||
    x > b.x + b.width + tolerance ||
    y < b.y - tolerance ||
    y > b.y + b.height + tolerance
  ) {
    return false;
  }

  const pts = stroke.points;
  if (pts.length === 0) return false;

  if (
    stroke.kind === "image" ||
    (stroke.kind === "shape" && stroke.closed && stroke.fillColor)
  ) {
    if (pts.length >= 3 && pointInPolygon(x, y, pts)) {
      return true;
    }
  }

  const hitRadius =
    stroke.kind === "image"
      ? Math.max(6, tolerance)
      : Math.max(6, stroke.size * 0.55 + tolerance);

  if (
    stroke.kind === "shape" &&
    stroke.shapeType === "arrow" &&
    pts.length >= 4
  ) {
    if (
      pointToSegmentDistance(x, y, pts[0].x, pts[0].y, pts[1].x, pts[1].y) <=
      hitRadius
    ) {
      return true;
    }
    if (
      pointToSegmentDistance(x, y, pts[2].x, pts[2].y, pts[1].x, pts[1].y) <=
      hitRadius
    ) {
      return true;
    }
    if (
      pointToSegmentDistance(x, y, pts[3].x, pts[3].y, pts[1].x, pts[1].y) <=
      hitRadius
    ) {
      return true;
    }
    return false;
  }

  if (pts.length === 1) {
    return Math.hypot(x - pts[0].x, y - pts[0].y) <= hitRadius;
  }
  for (let i = 1; i < pts.length; i++) {
    const d = pointToSegmentDistance(
      x,
      y,
      pts[i - 1].x,
      pts[i - 1].y,
      pts[i].x,
      pts[i].y
    );
    if (d <= hitRadius) return true;
  }
  if (stroke.closed && pts.length >= 3) {
    const last = pts[pts.length - 1];
    if (
      pointToSegmentDistance(x, y, last.x, last.y, pts[0].x, pts[0].y) <=
      hitRadius
    ) {
      return true;
    }
  }
  return false;
}

export function strokeIntersectsRect(stroke: Stroke, rect: Rect): boolean {
  const rx2 = rect.x + rect.width;
  const ry2 = rect.y + rect.height;
  const b = getStrokeBounds(stroke);
  if (
    b.x > rx2 ||
    b.x + b.width < rect.x ||
    b.y > ry2 ||
    b.y + b.height < rect.y
  ) {
    return false;
  }
  if (
    stroke.kind === "image" ||
    (stroke.kind === "shape" && stroke.closed && stroke.fillColor)
  ) {
    if (
      stroke.points.length >= 3 &&
      pointInPolygon(
        rect.x + rect.width * 0.5,
        rect.y + rect.height * 0.5,
        stroke.points
      )
    ) {
      return true;
    }
  }
  for (const pt of stroke.points) {
    if (pt.x >= rect.x && pt.x <= rx2 && pt.y >= rect.y && pt.y <= ry2) {
      return true;
    }
  }
  return false;
}

export function translateStroke(stroke: Stroke, dx: number, dy: number): Stroke {
  return {
    ...stroke,
    points: stroke.points.map((pt) => ({
      ...pt,
      x: pt.x + dx,
      y: pt.y + dy,
    })),
  };
}

export function scaleStrokeAround(
  stroke: Stroke,
  originX: number,
  originY: number,
  scaleX: number,
  scaleY: number
): Stroke {
  const uniformSizeScale = Math.max(
    0.25,
    Math.min(4, (Math.abs(scaleX) + Math.abs(scaleY)) * 0.5)
  );
  return {
    ...stroke,
    size: Math.max(1, Math.round(stroke.size * uniformSizeScale * 10) / 10),
    points: stroke.points.map((pt) => ({
      ...pt,
      x: originX + (pt.x - originX) * scaleX,
      y: originY + (pt.y - originY) * scaleY,
    })),
  };
}

export function scaleStrokeInRotatedSpace(
  stroke: Stroke,
  boxCx: number,
  boxCy: number,
  boxRotationRad: number,
  localOriginX: number,
  localOriginY: number,
  scaleX: number,
  scaleY: number
): Stroke {
  const uniformSizeScale = Math.max(
    0.25,
    Math.min(4, (Math.abs(scaleX) + Math.abs(scaleY)) * 0.5)
  );
  const cosM = Math.cos(-boxRotationRad);
  const sinM = Math.sin(-boxRotationRad);
  const cosP = Math.cos(boxRotationRad);
  const sinP = Math.sin(boxRotationRad);

  return {
    ...stroke,
    size: Math.max(1, Math.round(stroke.size * uniformSizeScale * 10) / 10),
    points: stroke.points.map((pt) => {
      const vx = pt.x - boxCx;
      const vy = pt.y - boxCy;
      const lx = vx * cosM - vy * sinM;
      const ly = vx * sinM + vy * cosM;
      const slx = localOriginX + (lx - localOriginX) * scaleX;
      const sly = localOriginY + (ly - localOriginY) * scaleY;
      return {
        ...pt,
        x: boxCx + slx * cosP - sly * sinP,
        y: boxCy + slx * sinP + sly * cosP,
      };
    }),
  };
}

export function rotateStrokeAround(
  stroke: Stroke,
  centerX: number,
  centerY: number,
  angleRad: number
): Stroke {
  const cos = Math.cos(angleRad);
  const sin = Math.sin(angleRad);
  return {
    ...stroke,
    rotation: (stroke.rotation ?? 0) + angleRad,
    points: stroke.points.map((pt) => {
      const rx = pt.x - centerX;
      const ry = pt.y - centerY;
      return {
        ...pt,
        x: centerX + rx * cos - ry * sin,
        y: centerY + rx * sin + ry * cos,
      };
    }),
  };
}

export function flipStrokeAround(
  stroke: Stroke,
  axis: "horizontal" | "vertical",
  centerX: number,
  centerY: number
): Stroke {
  return {
    ...stroke,
    rotation: stroke.rotation ? -stroke.rotation : 0,
    points: stroke.points.map((pt) => ({
      ...pt,
      x: axis === "horizontal" ? centerX - (pt.x - centerX) : pt.x,
      y: axis === "vertical" ? centerY - (pt.y - centerY) : pt.y,
    })),
  };
}
