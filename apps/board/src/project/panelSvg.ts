import { buildStrokeRibbonSvgPath } from "../canvas/vectorEngine";
import type { DrawingLayer, Panel, Stroke } from "../types/board";

function xmlAttrEsc(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function fmt(n: number): string {
  const r = Math.round(n * 100) / 100;
  return Number.isInteger(r) ? String(r) : String(r);
}

function roundStrokeForStorage(stroke: Stroke): Stroke {
  return {
    ...stroke,
    size: Math.round(stroke.size * 10) / 10,
    opacity: Math.round(stroke.opacity * 1000) / 1000,
    rotation:
      stroke.rotation && Math.abs(stroke.rotation) > 1e-5
        ? Math.round(stroke.rotation * 10000) / 10000
        : undefined,
    points: stroke.points.map((pt) => ({
      x: Math.round(pt.x * 100) / 100,
      y: Math.round(pt.y * 100) / 100,
      pressure: Math.round(pt.pressure * 1000) / 1000,
    })),
  };
}

function renderSingleStrokeSvg(
  stroke: Stroke,
  imageRelPrefix: string
): string | null {
  const pts = stroke.points;
  if (pts.length === 0) return null;

  const opAttr =
    stroke.opacity < 0.999 ? ` opacity="${fmt(stroke.opacity)}"` : "";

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
    if (w < 0.5 || h < 0.5) return null;

    const href = stroke.image.assetFile
      ? `${imageRelPrefix}${stroke.image.assetFile}`
      : stroke.image.src;
    if (!href) return null;

    const a = fmt(ux / w);
    const b = fmt(uy / w);
    const c = fmt(vx / h);
    const d = fmt(vy / h);
    const e = fmt(tl.x);
    const f = fmt(tl.y);
    return `<image href="${xmlAttrEsc(href)}" width="${fmt(w)}" height="${fmt(h)}" transform="matrix(${a} ${b} ${c} ${d} ${e} ${f})" preserveAspectRatio="none"${opAttr}/>`;
  }

  if (stroke.kind === "shape") {
    const strokeAttr =
      stroke.size > 0
        ? ` stroke="${xmlAttrEsc(stroke.color)}" stroke-width="${fmt(stroke.size)}" stroke-linecap="round" stroke-linejoin="${stroke.shapeType === "rect" || stroke.shapeType === "triangle" ? "miter" : "round"}"`
        : ` stroke="none"`;

    if (stroke.shapeType === "arrow" && pts.length >= 4) {
      const shaft = `<line x1="${fmt(pts[0].x)}" y1="${fmt(pts[0].y)}" x2="${fmt(pts[1].x)}" y2="${fmt(pts[1].y)}"${strokeAttr}/>`;
      const headPts = `${fmt(pts[2].x)},${fmt(pts[2].y)} ${fmt(pts[1].x)},${fmt(pts[1].y)} ${fmt(pts[3].x)},${fmt(pts[3].y)}`;
      const head = stroke.fillColor
        ? `<polygon points="${headPts}" fill="${xmlAttrEsc(stroke.fillColor)}"${strokeAttr}/>`
        : `<polyline points="${headPts}" fill="none"${strokeAttr}/>`;
      return `<g${opAttr}>${shaft}${head}</g>`;
    }

    if (stroke.presetId === "lassoFill" && stroke.closed && pts.length >= 3) {
      const fillAttr = stroke.fillColor
        ? ` fill="${xmlAttrEsc(stroke.fillColor)}"`
        : ` fill="none"`;
      const last = pts[pts.length - 1];
      const first = pts[0];
      const segs: string[] = [
        `M${fmt((last.x + first.x) * 0.5)} ${fmt((last.y + first.y) * 0.5)}`,
      ];
      for (let i = 0; i < pts.length; i++) {
        const curr = pts[i];
        const next = pts[(i + 1) % pts.length];
        segs.push(
          `Q${fmt(curr.x)} ${fmt(curr.y)} ${fmt((curr.x + next.x) * 0.5)} ${fmt((curr.y + next.y) * 0.5)}`
        );
      }
      segs.push("Z");
      return `<path d="${segs.join("")}"${fillAttr} stroke="none"${opAttr}/>`;
    }

    const ptList = pts.map((p) => `${fmt(p.x)},${fmt(p.y)}`).join(" ");
    if (stroke.closed) {
      const fillAttr = stroke.fillColor
        ? ` fill="${xmlAttrEsc(stroke.fillColor)}"`
        : ` fill="none"`;
      return `<polygon points="${ptList}"${fillAttr}${strokeAttr}${opAttr}/>`;
    }
    return `<polyline points="${ptList}" fill="none"${strokeAttr}${opAttr}/>`;
  }

  // Vector brush ribbon
  const d = buildStrokeRibbonSvgPath(stroke);
  if (!d) return null;
  const fillOp =
    stroke.opacity < 0.999 ? ` fill-opacity="${fmt(stroke.opacity)}"` : "";
  return `<path d="${d}" fill="${xmlAttrEsc(stroke.color)}"${fillOp}/>`;
}

/**
 * Renders one DrawingLayer's visual SVG markup + any `<mask>` defs required for eraser strokes,
 * preserving exact painter's order (strokes drawn after an eraser are not masked by it).
 */
function renderLayerGroupSvg(
  layer: DrawingLayer,
  width: number,
  height: number,
  imageRelPrefix: string,
  maskPrefix: string
): { defs: string[]; markup: string } {
  const defs: string[] = [];
  let accMarkup = "";
  let maskIdx = 0;

  for (const stroke of layer.strokes) {
    if (stroke.kind === "eraser") {
      if (!accMarkup) continue;
      const d = buildStrokeRibbonSvgPath(stroke);
      if (!d) continue;
      const maskId = `${maskPrefix}-m${maskIdx++}`;
      defs.push(
        `<mask id="${maskId}"><rect width="${width}" height="${height}" fill="#fff"/><path d="${d}" fill="#000"/></mask>`
      );
      accMarkup = `<g mask="url(#${maskId})">${accMarkup}</g>`;
      continue;
    }

    const elem = renderSingleStrokeSvg(stroke, imageRelPrefix);
    if (elem) accMarkup += elem;
  }

  const attrs: string[] = [`id="${xmlAttrEsc(layer.id)}"`];
  if (layer.name) attrs.push(`data-name="${xmlAttrEsc(layer.name)}"`);
  if (!layer.visible) attrs.push(`display="none"`);
  if (layer.opacity < 0.999) attrs.push(`opacity="${fmt(layer.opacity)}"`);

  return {
    defs,
    markup: `<g ${attrs.join(" ")}>${accMarkup}</g>`,
  };
}

export interface SerializedLayerSvgPayload {
  schemaVersion: number;
  id: string;
  name: string;
  visible: boolean;
  locked: boolean;
  opacity: number;
  assetPath: string | null;
  strokes: Stroke[];
}

/**
 * Serializes a single layer into a standalone SVG file containing both crisp vector artwork
 * and compact lossless round-trip metadata inside `<metadata data-luminis-layer="2">`.
 */
export function serializeLayerToSvg(
  layer: DrawingLayer,
  serializedStrokes: Stroke[],
  width: number,
  height: number
): string {
  const compactStrokes = serializedStrokes.map(roundStrokeForStorage);
  const renderLayer: DrawingLayer = { ...layer, strokes: compactStrokes };
  const { defs, markup } = renderLayerGroupSvg(
    renderLayer,
    width,
    height,
    "../../../",
    "l"
  );

  const payload: SerializedLayerSvgPayload = {
    schemaVersion: 2,
    id: layer.id,
    name: layer.name,
    visible: layer.visible,
    locked: layer.locked,
    opacity: Math.round(layer.opacity * 1000) / 1000,
    assetPath: layer.assetPath,
    strokes: compactStrokes,
  };
  const safeJson = JSON.stringify(payload).replace(/]]>/g, "]]]]><![CDATA[>");
  const defsTag = defs.length > 0 ? `<defs>${defs.join("")}</defs>` : "";

  return `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}"><metadata data-luminis-layer="2"><![CDATA[${safeJson}]]></metadata>${defsTag}${markup}</svg>`;
}

/**
 * Serializes a full multi-layer storyboard panel into a slim composite `panel.svg`
 * (replaces bulky composite PNGs and opens cleanly in browsers & vector editors).
 */
export function serializePanelToSvg(
  panel: Panel,
  layersWithAssetRefs: DrawingLayer[],
  width: number,
  height: number
): string {
  const allDefs: string[] = [];
  const groups: string[] = [];

  layersWithAssetRefs.forEach((layer, idx) => {
    if (!layer.visible || layer.opacity <= 0) return;
    const { defs, markup } = renderLayerGroupSvg(
      layer,
      width,
      height,
      "../../",
      `p${idx}`
    );
    allDefs.push(...defs);
    groups.push(markup);
  });

  const defsTag = allDefs.length > 0 ? `<defs>${allDefs.join("")}</defs>` : "";
  return `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" data-panel-id="${xmlAttrEsc(panel.id)}" data-panel-name="${xmlAttrEsc(panel.name)}">${defsTag}<rect width="${width}" height="${height}" fill="#faf8f3"/>${groups.join("")}</svg>`;
}

/**
 * Extracts lossless Luminis layer vector data from a saved `layers/*.svg` file.
 */
export function parseLayerSvgMetadata(
  svgText: string
): SerializedLayerSvgPayload | null {
  const cdataMatch = svgText.match(
    /<metadata\b[^>]*data-luminis-layer="[^"]*"[^>]*><!\[CDATA\[([\s\S]*?)\]\]><\/metadata>/
  );
  if (cdataMatch?.[1]) {
    const jsonText = cdataMatch[1].replace(/]]]]><!\[CDATA\[>/g, "]]>");
    return JSON.parse(jsonText) as SerializedLayerSvgPayload;
  }
  const plainMatch = svgText.match(
    /<metadata\b[^>]*data-luminis-layer="[^"]*"[^>]*>([\s\S]*?)<\/metadata>/
  );
  if (plainMatch?.[1]) {
    return JSON.parse(plainMatch[1].trim()) as SerializedLayerSvgPayload;
  }
  return null;
}
