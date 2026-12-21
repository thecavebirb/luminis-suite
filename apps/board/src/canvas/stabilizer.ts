import type { StrokePoint } from "../types/board";

export type StabilizerMode = "weighted" | "string";

/**
 * Real-time pointer stabilizer supporting weighted moving average
 * and lazy-mouse ("string") tether modes.
 */
export class PointerStabilizer {
  private current: StrokePoint | null = null;
  private raw: StrokePoint | null = null;

  reset(initial?: StrokePoint) {
    this.current = initial ? { ...initial } : null;
    this.raw = initial ? { ...initial } : null;
  }

  step(
    point: StrokePoint,
    amount: number,
    mode: StabilizerMode = "weighted"
  ): StrokePoint {
    this.raw = { ...point };
    if (!this.current || amount <= 0) {
      this.current = { ...point };
      return this.current;
    }

    const clamped = Math.max(0, Math.min(100, amount));

    if (mode === "string") {
      const radius = clamped * 0.55;
      const dx = point.x - this.current.x;
      const dy = point.y - this.current.y;
      const dist = Math.hypot(dx, dy);
      if (dist <= radius) {
        return { ...this.current, pressure: point.pressure };
      }
      const pull = dist - radius;
      const nx = dx / dist;
      const ny = dy / dist;
      this.current = {
        x: this.current.x + nx * pull,
        y: this.current.y + ny * pull,
        pressure: point.pressure,
      };
      return { ...this.current };
    }

    // Weighted moving average: higher amount = smoother / slower catch-up
    const alpha = Math.max(0.08, 1 - (clamped / 100) * 0.88);
    this.current = {
      x: this.current.x + (point.x - this.current.x) * alpha,
      y: this.current.y + (point.y - this.current.y) * alpha,
      pressure:
        this.current.pressure + (point.pressure - this.current.pressure) * alpha,
    };
    return { ...this.current };
  }

  getTether(): { from: StrokePoint; to: StrokePoint } | null {
    if (!this.current || !this.raw) return null;
    return { from: this.current, to: this.raw };
  }

  flush(): StrokePoint[] {
    if (!this.current || !this.raw) return [];
    const dist = Math.hypot(
      this.raw.x - this.current.x,
      this.raw.y - this.current.y
    );
    if (dist < 1) return [];
    const steps = Math.min(8, Math.ceil(dist / 4));
    const out: StrokePoint[] = [];
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      out.push({
        x: this.current.x + (this.raw.x - this.current.x) * t,
        y: this.current.y + (this.raw.y - this.current.y) * t,
        pressure: this.raw.pressure,
      });
    }
    this.current = { ...this.raw };
    return out;
  }
}
