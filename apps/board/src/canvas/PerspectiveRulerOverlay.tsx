import React, { useRef, useState } from "react";
import type { PerspectiveRulerSettings } from "../types/board";

interface PerspectiveRulerOverlayProps {
  ruler: PerspectiveRulerSettings;
  width: number;
  height: number;
  onChange: (next: PerspectiveRulerSettings) => void;
}

export const PerspectiveRulerOverlay: React.FC<PerspectiveRulerOverlayProps> = ({
  ruler,
  width,
  height,
  onChange,
}) => {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [draggingIdx, setDraggingIdx] = useState<number | "horizon" | null>(null);

  if (!ruler.enabled || width <= 0 || height <= 0) return null;

  const vpCount = ruler.mode === "1pt" ? 1 : ruler.mode === "2pt" ? 2 : 3;
  const vps = ruler.vanishingPoints.slice(0, vpCount);
  const horizonPx = ruler.horizonY * height;

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (draggingIdx === null || !svgRef.current) return;
    const rect = svgRef.current.getBoundingClientRect();
    const nx = Math.max(-0.5, Math.min(1.5, (e.clientX - rect.left) / rect.width));
    const ny = Math.max(-0.5, Math.min(1.5, (e.clientY - rect.top) / rect.height));

    if (draggingIdx === "horizon") {
      const nextVps = ruler.vanishingPoints.map((vp, idx) =>
        idx < 2 ? { ...vp, y: ny } : vp
      );
      onChange({ ...ruler, horizonY: ny, vanishingPoints: nextVps });
    } else {
      const nextVps = ruler.vanishingPoints.map((vp, idx) =>
        idx === draggingIdx ? { x: nx, y: idx < 2 ? ruler.horizonY : ny } : vp
      );
      onChange({ ...ruler, vanishingPoints: nextVps });
    }
  };

  const rayAngles = [-75, -55, -35, -18, 0, 18, 35, 55, 75, 105, 125, 145, 162, 180, -162, -145, -125, -105];
  const maxLen = Math.hypot(width, height) * 1.8;

  return (
    <svg
      ref={svgRef}
      viewBox={`0 0 ${width} ${height}`}
      style={{
        position: "absolute",
        inset: 0,
        width: "100%",
        height: "100%",
        pointerEvents: ruler.editHandles ? "auto" : "none",
        opacity: ruler.opacity,
        zIndex: 6,
      }}
      onPointerMove={handlePointerMove}
      onPointerUp={() => setDraggingIdx(null)}
      onPointerLeave={() => setDraggingIdx(null)}
    >
      {/* Horizon line */}
      <line
        x1={0}
        y1={horizonPx}
        x2={width}
        y2={horizonPx}
        stroke="#38bdf8"
        strokeWidth={1.5}
        strokeDasharray="6 4"
      />
      {ruler.editHandles && (
        <line
          x1={0}
          y1={horizonPx}
          x2={width}
          y2={horizonPx}
          stroke="transparent"
          strokeWidth={12}
          style={{ cursor: "ns-resize" }}
          onPointerDown={(e) => {
            e.stopPropagation();
            (e.currentTarget as SVGElement).setPointerCapture(e.pointerId);
            setDraggingIdx("horizon");
          }}
        />
      )}

      {/* Vanishing point rays & handles */}
      {vps.map((vp, idx) => {
        const vx = vp.x * width;
        const vy = vp.y * height;
        const color = idx === 0 ? "#38bdf8" : idx === 1 ? "#a78bfa" : "#f472b6";
        return (
          <g key={idx}>
            {rayAngles.map((deg) => {
              const rad = (deg * Math.PI) / 180;
              return (
                <line
                  key={deg}
                  x1={vx}
                  y1={vy}
                  x2={vx + Math.cos(rad) * maxLen}
                  y2={vy + Math.sin(rad) * maxLen}
                  stroke={color}
                  strokeWidth={0.75}
                  strokeOpacity={0.45}
                />
              );
            })}
            <circle
              cx={vx}
              cy={vy}
              r={ruler.editHandles ? 7 : 4}
              fill={color}
              stroke="#0f172a"
              strokeWidth={1.5}
              style={{ cursor: ruler.editHandles ? "grab" : "default" }}
              onPointerDown={(e) => {
                if (!ruler.editHandles) return;
                e.stopPropagation();
                (e.currentTarget as SVGElement).setPointerCapture(e.pointerId);
                setDraggingIdx(idx);
              }}
            />
          </g>
        );
      })}
    </svg>
  );
};
