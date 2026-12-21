export interface Resolution {
  width: number;
  height: number;
}

export type CanvasTool =
  | "select"
  | "brush"
  | "shape"
  | "lassoFill"
  | "eraser"
  | "eyedropper"
  | "camera"
  | "hand"
  | "rotate";
export type ShapeKind =
  | "rect"
  | "roundedRect"
  | "ellipse"
  | "line"
  | "arrow"
  | "triangle"
  | "polygon"
  | "star";
export type EraserMode = "mask" | "stroke";
export type BrushCap = "round" | "flat";
export type BrushTexture = "smooth" | "pencil" | "charcoal" | "airbrush";
export type CameraEasing = "linear" | "easeInOut" | "easeIn" | "easeOut" | "hold";
export type CameraViewMode = "stage" | "camera";
export type BoardWorkspaceView = "timeline" | "wall";

export interface BrushPreset {
  id: string;
  name: string;
  size: number;
  opacity: number;
  smoothing: number; // 0..100
  stabilizer?: number; // 0..100
  stabilizerMode?: "weighted" | "string";
  taper: number; // 0..1
  pressureSize: boolean;
  cap: BrushCap;
  texture: BrushTexture;
  defaultColor?: string;
}

export interface StrokePoint {
  x: number;
  y: number;
  pressure: number;
}

export interface ImageStrokeMeta {
  src: string;
  assetFile?: string;
  naturalWidth: number;
  naturalHeight: number;
  name?: string;
}

export interface Stroke {
  id: string;
  kind: "brush" | "eraser" | "shape" | "image";
  presetId: string;
  color: string;
  size: number;
  opacity: number;
  taper: number;
  pressureSize: boolean;
  cap: BrushCap;
  texture: BrushTexture;
  points: StrokePoint[];
  /** Persistent orientation in radians so re-selecting restores the exact rotated selection box */
  rotation?: number;
  /** Shape vector metadata (when kind === "shape") */
  shapeType?: ShapeKind;
  fillColor?: string | null;
  closed?: boolean;
  /** Raster image metadata (when kind === "image"; points holds [TL, TR, BR, BL]) */
  image?: ImageStrokeMeta;
}

export interface DrawingLayer {
  id: string;
  name: string;
  visible: boolean;
  locked: boolean;
  opacity: number;
  strokes: Stroke[];
  assetPath: string | null;
}

export interface CameraKeyframe {
  id: string;
  /** Local frame offset from start of panel (0 .. durationFrames - 1) */
  frame: number;
  /** Center offset X in artboard pixels (0 = centered) */
  x: number;
  /** Center offset Y in artboard pixels (0 = centered) */
  y: number;
  /** 1.0 = full artboard frame; >1 = zoomed in; <1 = zoomed out */
  zoom: number;
  rotationDeg: number;
  easing: CameraEasing;
}

export interface CameraPose {
  x: number;
  y: number;
  zoom: number;
  rotationDeg: number;
}

export interface Panel {
  id: string;
  name: string;
  durationFrames: number;
  dialogue: string;
  actionNotes: string;
  cameraNotes: string;
  layers: DrawingLayer[];
  cameraKeyframes: CameraKeyframe[];
}

export interface Scene {
  id: string;
  number: string;
  heading: string;
  panels: Panel[];
}

export interface AudioClip {
  id: string;
  name: string;
  assetPath: string;
  objectUrl?: string;
  peaks: number[];
  startFrame: number;
  durationFrames: number;
  sourceInFrame: number;
  /** Original un-trimmed source duration in frames so trimmed edges can be extended back out */
  sourceDurationFrames?: number;
  /** Playback speed multiplier (0.25 .. 4.0, default 1.0) */
  playbackRate?: number;
  gain: number;
}

export interface AudioTrack {
  id: string;
  name: string;
  muted: boolean;
  solo: boolean;
  locked: boolean;
  volume: number;
  clips: AudioClip[];
}

export interface TimelineMarker {
  id: string;
  frame: number;
  label: string;
  color: string;
}

export interface BoardProject {
  schemaVersion: number;
  id: string;
  title: string;
  fps: number;
  resolution: Resolution;
  scenes: Scene[];
  audioTracks: AudioTrack[];
  markers: TimelineMarker[];
}

export interface FlattenedPanel {
  sceneId: string;
  sceneNumber: string;
  sceneHeading: string;
  panel: Panel;
  startFrame: number;
  endFrame: number;
  index: number;
}

export interface ShapeToolSettings {
  kind: ShapeKind;
  fillEnabled: boolean;
  fillColor: string;
  polygonSides?: number;
}

export type BoardProjectSourceKind = "file" | "folder";

export interface RecentBoardProject {
  id: string;
  title: string;
  resolution: Resolution;
  fps: number;
  panelCount: number;
  savedAt: string;
  folderName?: string;
  filePath?: string;
  sourceKind?: BoardProjectSourceKind;
  handleKey?: string;
}

export interface BrushSettings {
  tool: CanvasTool;
  presetId: string;
  color: string;
  size: number;
  opacity: number;
  smoothing: number; // 0..100
  stabilizer?: number; // 0..100
  stabilizerMode?: "weighted" | "string";
  taper: number; // 0..1
  pressureSize: boolean;
  cap: BrushCap;
  texture: BrushTexture;
  eraserSize: number;
  eraserMode: EraserMode;
}

export interface OnionSkinSettings {
  enabled: boolean;
  prevCount: number; // 0..5
  nextCount: number; // 0..5
  opacity: number; // 0.05..0.85
  falloff: boolean;
  prevColor: string;
  nextColor: string;
  mode: "tint" | "original";
  drawInFront: boolean;
}

export interface PerspectiveRulerSettings {
  enabled: boolean;
  mode: "1pt" | "2pt" | "3pt";
  horizonY: number; // normalized 0..1 of stage height
  vanishingPoints: { x: number; y: number }[]; // normalized 0..1 of stage
  snapToRuler: boolean;
  editHandles: boolean;
  opacity: number;
}

export interface StageGuides {
  safeFrames: boolean;
  ruleOfThirds: boolean;
  cameraOverlay: boolean;
  perspectiveRuler?: PerspectiveRulerSettings;
}
