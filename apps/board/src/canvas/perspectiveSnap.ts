import type { PerspectiveRulerSettings, StrokePoint } from "../types/board";

/**
 * Snaps a stroke point along the nearest perspective ray (or horizontal/vertical)
 * based on the initial stroke direction from `anchor`.
 */
export function snapPointToPerspective(
  anchor: StrokePoint,
  target: StrokePoint,
  ruler: PerspectiveRulerSettings,
  stageWidth: number,
  stageHeight: number,
  lockedRayAngle?: number | null
): { point: StrokePoint; rayAngle: number } {
  const dx = target.x - anchor.x;
  const dy = target.y - anchor.y;
  const dist = Math.hypot(dx, dy);
  if (dist < 1) {
    return { point: target, rayAngle: lockedRayAngle ?? 0 };
  }

  let bestAngle = lockedRayAngle ?? null;

  if (bestAngle === null) {
    const candidates: number[] = [0, Math.PI / 2]; // horizontal & vertical
    const vps = ruler.vanishingPoints;
    const count = ruler.mode === "1pt" ? 1 : ruler.mode === "2pt" ? 2 : 3;
    for (let i = 0; i < Math.min(count, vps.length); i++) {
      const vx = vps[i].x * stageWidth;
      const vy = vps[i].y * stageHeight;
      candidates.push(Math.atan2(vy - anchor.y, vx - anchor.x));
    }

    const rawAngle = Math.atan2(dy, dx);
    let minDiff = Infinity;
    for (const c of candidates) {
      // Compare undirected line angle (mod PI)
      let diff = Math.abs(((rawAngle - c) % Math.PI + Math.PI) % Math.PI);
      if (diff > Math.PI / 2) diff = Math.PI - diff;
      if (diff < minDiff) {
        minDiff = diff;
        bestAngle = c;
      }
    }
  }

  const angle = bestAngle ?? 0;
  const ux = Math.cos(angle);
  const uy = Math.sin(angle);
  const proj = dx * ux + dy * uy;

  return {
    point: {
      x: anchor.x + ux * proj,
      y: anchor.y + uy * proj,
      pressure: target.pressure,
    },
    rayAngle: angle,
  };
}
