import {
  isNativeNotFoundError,
  isTauriRuntime,
  pickBoardDirectoryPath,
  pickOpenBoardFilePath,
  pickSaveBoardFilePath,
  prepareNativeSaveDir,
  readNativeFileBytes,
  readNativeOptionalFileBytes,
  resolveNativeProjectDir,
  writeNativeFileBytes,
} from "../bridge/tauriBridge";
import { isSafeImageSrc, preloadProjectImages } from "../canvas/imageCache";
import { sanitizeFilename } from "../export/frameRenderer";
import { saveExportBytes } from "../export/saveFile";
import {
  buildZipArchiveCompressed,
  readZipArchive,
  type ZipEntry,
} from "../export/zipStore";
import {
  parseLayerSvgMetadata,
  serializeLayerToSvg,
  serializePanelToSvg,
} from "./panelSvg";
import {
  ensureHandlePermission,
  loadRecentHandle,
  saveRecentHandle,
  type PersistableHandle,
} from "./recentHandlesDb";
import type {
  AudioClip,
  AudioTrack,
  BoardProject,
  BoardProjectSourceKind,
  DrawingLayer,
  Panel,
  RecentBoardProject,
  Scene,
  Stroke,
} from "../types/board";

interface DirHandle extends PersistableHandle {
  name: string;
  kind: "directory";
  getDirectoryHandle(
    name: string,
    options?: { create?: boolean }
  ): Promise<DirHandle>;
  getFileHandle(
    name: string,
    options?: { create?: boolean }
  ): Promise<FileHandle>;
  values(): AsyncIterable<DirHandle | FileHandle>;
}

interface FileHandle extends PersistableHandle {
  name: string;
  kind: "file";
  getFile(): Promise<File>;
  createWritable(): Promise<{
    write(data: Blob | Uint8Array | string): Promise<void>;
    close(): Promise<void>;
  }>;
}

type WindowWithPickers = Window & {
  showDirectoryPicker?: (options?: {
    mode?: "read" | "readwrite";
  }) => Promise<DirHandle>;
  showSaveFilePicker?: (options?: {
    suggestedName?: string;
    types?: { description?: string; accept: Record<string, string[]> }[];
  }) => Promise<FileHandle>;
  showOpenFilePicker?: (options?: {
    multiple?: boolean;
    types?: { description?: string; accept: Record<string, string[]> }[];
  }) => Promise<FileHandle[]>;
};

const ENC = new TextEncoder();

let activeProjectFileHandle: FileHandle | null = null;
let activeProjectDirHandle: DirHandle | null = null;
let activeProjectFilePath: string | null = null;
let activeProjectDirPath: string | null = null;

export function clearActiveProjectHandles() {
  activeProjectFileHandle = null;
  activeProjectDirHandle = null;
  activeProjectFilePath = null;
  activeProjectDirPath = null;
}

function basenameFromPath(fullPath: string): string {
  const trimmed = fullPath.replace(/[\\/]+$/, "");
  const parts = trimmed.split(/[\\/]/);
  return parts[parts.length - 1] || trimmed;
}

function rationalTime(value: number, rate: number) {
  return {
    OTIO_SCHEMA: "RationalTime.1",
    value,
    rate,
  };
}

function timeRange(startValue: number, durationValue: number, rate: number) {
  return {
    OTIO_SCHEMA: "TimeRange.1",
    start_time: rationalTime(startValue, rate),
    duration: rationalTime(durationValue, rate),
  };
}

function guessImageExt(src: string, name?: string): string {
  const fromName = name?.match(/\.([a-z0-9]+)$/i)?.[1]?.toLowerCase();
  if (fromName && ["png", "jpg", "jpeg", "webp", "gif"].includes(fromName)) {
    return fromName === "jpeg" ? "jpg" : fromName;
  }
  if (src.startsWith("data:image/jpeg")) return "jpg";
  if (src.startsWith("data:image/webp")) return "webp";
  if (src.startsWith("data:image/gif")) return "gif";
  return "png";
}

async function srcToBytes(src: string): Promise<Uint8Array | null> {
  if (!isSafeImageSrc(src)) {
    return null;
  }
  try {
    const resp = await fetch(src);
    const buf = await resp.arrayBuffer();
    return new Uint8Array(buf);
  } catch {
    return null;
  }
}

function bytesToDataUrl(bytes: Uint8Array, mime: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const safe = new Uint8Array(bytes.byteLength);
    safe.set(bytes);
    const blob = new Blob([safe.buffer], { type: mime });
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

function mimeFromExt(name: string): string {
  const ext = name.split(".").pop()?.toLowerCase() ?? "";
  switch (ext) {
    case "jpg":
    case "jpeg":
      return "image/jpeg";
    case "webp":
      return "image/webp";
    case "gif":
      return "image/gif";
    case "mp3":
      return "audio/mpeg";
    case "wav":
      return "audio/wav";
    case "ogg":
      return "audio/ogg";
    case "m4a":
      return "audio/mp4";
    default:
      return "image/png";
  }
}

interface SerializedLayerFile {
  schemaVersion: number;
  id: string;
  name: string;
  visible: boolean;
  locked: boolean;
  opacity: number;
  assetPath: string | null;
  strokes: Stroke[];
}

interface SerializedPanelManifest {
  schemaVersion: number;
  id: string;
  name: string;
  durationFrames: number;
  dialogue: string;
  actionNotes: string;
  cameraNotes: string;
  cameraKeyframes: Panel["cameraKeyframes"];
  compositeFile: string;
  layers: { id: string; file: string }[];
}

interface SerializedProjectManifest {
  schemaVersion: number;
  format: "luminis-board-otio-folder";
  id: string;
  title: string;
  fps: number;
  resolution: BoardProject["resolution"];
  timelineFile: "timeline.otio";
  scenes: {
    id: string;
    number: string;
    heading: string;
    panels: { id: string; dir: string }[];
  }[];
  audioTracks: {
    id: string;
    name: string;
    muted: boolean;
    solo: boolean;
    locked: boolean;
    volume: number;
    clips: Omit<AudioClip, "objectUrl">[];
  }[];
  markers: BoardProject["markers"];
}

/**
 * Generates an OpenTimelineIO Timeline.1 document alongside the slim SVG-based project file map:
 * - project.json
 * - timeline.otio (references ./panels/<dir>/panel.svg)
 * - panels/<SC##_P##_id>/panel.json
 * - panels/<SC##_P##_id>/panel.svg (multi-layer composite SVG)
 * - panels/<SC##_P##_id>/layers/00_<layerId>.svg (standalone layer SVG + lossless metadata)
 * - assets/images/*
 * - assets/audio/*
 */
async function buildProjectFolderFiles(
  project: BoardProject
): Promise<Map<string, Uint8Array>> {
  const files = new Map<string, Uint8Array>();
  const fps = Math.max(1, project.fps);
  const artW = project.resolution.width;
  const artH = project.resolution.height;

  // Deduplicate image & audio assets
  const imageSrcToPath = new Map<string, string>();
  let imgCounter = 1;
  const audioUrlToPath = new Map<string, string>();
  let audioCounter = 1;

  const otioVideoClips: unknown[] = [];
  const sceneManifests: SerializedProjectManifest["scenes"] = [];

  for (const scene of project.scenes) {
    const scSafe = sanitizeFilename(scene.number, "01");
    const panelRefs: { id: string; dir: string }[] = [];

    for (const panel of scene.panels) {
      const pnSafe = sanitizeFilename(panel.name, "01");
      const panelDirName = `SC${scSafe}_P${pnSafe}_${sanitizeFilename(panel.id, "panel")}`;
      const panelRelDir = `panels/${panelDirName}`;
      panelRefs.push({ id: panel.id, dir: panelRelDir });

      // 1. Serialize each layer as a standalone SVG with lossless vector metadata
      const layerRefs: { id: string; file: string }[] = [];
      const layersWithAssetRefs: DrawingLayer[] = [];

      for (let li = 0; li < panel.layers.length; li++) {
        const layer = panel.layers[li];
        const serializedStrokes: Stroke[] = [];

        for (const stroke of layer.strokes) {
          if (stroke.kind === "image" && stroke.image?.src) {
            let assetRel = imageSrcToPath.get(stroke.image.src);
            if (!assetRel) {
              const ext = guessImageExt(stroke.image.src, stroke.image.name);
              const base = sanitizeFilename(
                stroke.image.name?.replace(/\.[^.]+$/, "") ||
                  `image_${String(imgCounter).padStart(3, "0")}`,
                `image_${imgCounter}`
              );
              assetRel = `assets/images/${String(imgCounter).padStart(3, "0")}_${base}.${ext}`;
              imgCounter += 1;
              const imgBytes = await srcToBytes(stroke.image.src);
              if (imgBytes) {
                files.set(assetRel, imgBytes);
                imageSrcToPath.set(stroke.image.src, assetRel);
              }
            }
            serializedStrokes.push({
              ...stroke,
              image: {
                ...stroke.image,
                assetFile: assetRel,
                src: assetRel ? "" : stroke.image.src,
              },
            });
          } else {
            serializedStrokes.push(stroke);
          }
        }

        const layerFileName = `${String(li).padStart(2, "0")}_${sanitizeFilename(layer.id, `layer_${li}`)}.svg`;
        const layerRelPath = `layers/${layerFileName}`;
        layerRefs.push({ id: layer.id, file: layerRelPath });
        layersWithAssetRefs.push({ ...layer, strokes: serializedStrokes });

        const layerSvg = serializeLayerToSvg(
          layer,
          serializedStrokes,
          artW,
          artH
        );
        files.set(`${panelRelDir}/${layerRelPath}`, ENC.encode(layerSvg));
      }

      // 2. Serialize slim multi-layer composite panel.svg (replaces heavy composite.png)
      const panelSvg = serializePanelToSvg(
        panel,
        layersWithAssetRefs,
        artW,
        artH
      );
      files.set(`${panelRelDir}/panel.svg`, ENC.encode(panelSvg));

      // 3. Write compact panel.json manifest inside panel folder
      const panelManifest: SerializedPanelManifest = {
        schemaVersion: 2,
        id: panel.id,
        name: panel.name,
        durationFrames: panel.durationFrames,
        dialogue: panel.dialogue,
        actionNotes: panel.actionNotes,
        cameraNotes: panel.cameraNotes,
        cameraKeyframes: panel.cameraKeyframes,
        compositeFile: "panel.svg",
        layers: layerRefs,
      };
      files.set(
        `${panelRelDir}/panel.json`,
        ENC.encode(JSON.stringify(panelManifest))
      );

      // 4. Add OpenTimelineIO Clip.2 entry to Video Track V1
      otioVideoClips.push({
        OTIO_SCHEMA: "Clip.2",
        name: `SC${scene.number}_P${panel.name}`,
        source_range: timeRange(0, panel.durationFrames, fps),
        media_reference: {
          OTIO_SCHEMA: "ExternalReference.1",
          target_url: `./${panelRelDir}/panel.svg`,
          available_range: timeRange(0, panel.durationFrames, fps),
          metadata: {
            luminis: {
              panelDir: panelRelDir,
              panelManifest: `${panelRelDir}/panel.json`,
              layerCount: panel.layers.length,
            },
          },
        },
        effects: [],
        markers: [],
        metadata: {
          luminis: {
            sceneId: scene.id,
            sceneNumber: scene.number,
            sceneHeading: scene.heading,
            panelId: panel.id,
            panelName: panel.name,
            dialogue: panel.dialogue,
            actionNotes: panel.actionNotes,
            cameraNotes: panel.cameraNotes,
            cameraKeyframes: panel.cameraKeyframes,
          },
        },
      });
    }

    sceneManifests.push({
      id: scene.id,
      number: scene.number,
      heading: scene.heading,
      panels: panelRefs,
    });
  }

  // ---- Audio Tracks (Assets + OTIO Audio Tracks) ----
  const serializedAudioTracks: SerializedProjectManifest["audioTracks"] = [];
  const otioAudioTracks: unknown[] = [];

  for (const track of project.audioTracks) {
    const serializedClips: Omit<AudioClip, "objectUrl">[] = [];
    const sortedClips = [...track.clips].sort(
      (a, b) => a.startFrame - b.startFrame
    );
    const otioAudioChildren: unknown[] = [];
    let cursorFrame = 0;

    for (const clip of sortedClips) {
      let assetRel = clip.assetPath;
      if (clip.objectUrl) {
        const existing = audioUrlToPath.get(clip.objectUrl);
        if (existing) {
          assetRel = existing;
        } else {
          const safeName = sanitizeFilename(
            clip.name,
            `audio_${audioCounter}.wav`
          );
          const hasExt = /\.[a-z0-9]{2,5}$/i.test(safeName);
          assetRel = `assets/audio/${String(audioCounter).padStart(3, "0")}_${hasExt ? safeName : `${safeName}.wav`}`;
          audioCounter += 1;
          const audioBytes = await srcToBytes(clip.objectUrl);
          if (audioBytes) {
            files.set(assetRel, audioBytes);
            audioUrlToPath.set(clip.objectUrl, assetRel);
          }
        }
      }

      const { objectUrl: _drop, ...clipMeta } = clip;
      void _drop;
      serializedClips.push({ ...clipMeta, assetPath: assetRel });

      if (clip.startFrame > cursorFrame) {
        otioAudioChildren.push({
          OTIO_SCHEMA: "Gap.1",
          name: "",
          source_range: timeRange(0, clip.startFrame - cursorFrame, fps),
          effects: [],
          markers: [],
          metadata: {},
        });
      }
      otioAudioChildren.push({
        OTIO_SCHEMA: "Clip.2",
        name: clip.name,
        source_range: timeRange(clip.sourceInFrame, clip.durationFrames, fps),
        media_reference: {
          OTIO_SCHEMA: "ExternalReference.1",
          target_url: assetRel ? `./${assetRel}` : "",
          metadata: {},
        },
        effects: [],
        markers: [],
        metadata: {
          luminis: {
            clipId: clip.id,
            gain: clip.gain,
            startFrame: clip.startFrame,
            playbackRate: clip.playbackRate ?? 1,
          },
        },
      });
      cursorFrame = Math.max(cursorFrame, clip.startFrame + clip.durationFrames);
    }

    serializedAudioTracks.push({
      id: track.id,
      name: track.name,
      muted: track.muted,
      solo: track.solo,
      locked: track.locked,
      volume: track.volume,
      clips: serializedClips,
    });

    otioAudioTracks.push({
      OTIO_SCHEMA: "Track.1",
      name: track.name,
      kind: "Audio",
      children: otioAudioChildren,
      effects: [],
      markers: [],
      metadata: {
        luminis: {
          trackId: track.id,
          muted: track.muted,
          solo: track.solo,
          locked: track.locked,
          volume: track.volume,
        },
      },
    });
  }

  // ---- OpenTimelineIO Timeline.1 Document ----
  const otioTimeline = {
    OTIO_SCHEMA: "Timeline.1",
    name: project.title || "Untitled Storyboard",
    global_start_time: rationalTime(0, fps),
    tracks: {
      OTIO_SCHEMA: "Stack.1",
      name: "tracks",
      children: [
        {
          OTIO_SCHEMA: "Track.1",
          name: "V1 - Storyboard",
          kind: "Video",
          children: otioVideoClips,
          effects: [],
          markers: project.markers.map((m) => ({
            OTIO_SCHEMA: "Marker.2",
            name: m.label,
            color: "ORANGE",
            marked_range: timeRange(m.frame, 1, fps),
            metadata: { luminis: { id: m.id, hexColor: m.color } },
          })),
          metadata: {},
        },
        ...otioAudioTracks,
      ],
      effects: [],
      markers: [],
      metadata: {},
    },
    metadata: {
      luminis: {
        schemaVersion: project.schemaVersion,
        projectId: project.id,
        resolution: project.resolution,
        fps: project.fps,
      },
    },
  };

  files.set("timeline.otio", ENC.encode(JSON.stringify(otioTimeline, null, 2)));

  // ---- Project Manifest (project.json) ----
  const projectManifest: SerializedProjectManifest = {
    schemaVersion: 2,
    format: "luminis-board-otio-folder",
    id: project.id,
    title: project.title,
    fps: project.fps,
    resolution: project.resolution,
    timelineFile: "timeline.otio",
    scenes: sceneManifests,
    audioTracks: serializedAudioTracks,
    markers: project.markers,
  };
  files.set("project.json", ENC.encode(JSON.stringify(projectManifest)));

  return files;
}

async function writeFileAtRelPath(
  rootDir: DirHandle,
  relPath: string,
  bytes: Uint8Array
): Promise<void> {
  const parts = relPath.split("/").filter(Boolean);
  let curr = rootDir;
  for (let i = 0; i < parts.length - 1; i++) {
    curr = await curr.getDirectoryHandle(parts[i], { create: true });
  }
  const fileHandle = await curr.getFileHandle(parts[parts.length - 1], {
    create: true,
  });
  const writable = await fileHandle.createWritable();
  const safeCopy = new Uint8Array(bytes.byteLength);
  safeCopy.set(bytes);
  await writable.write(safeCopy);
  await writable.close();
}

async function readFileAtRelPath(
  rootDir: DirHandle,
  relPath: string
): Promise<Uint8Array | null> {
  try {
    const parts = relPath.split("/").filter(Boolean);
    let curr = rootDir;
    for (let i = 0; i < parts.length - 1; i++) {
      curr = await curr.getDirectoryHandle(parts[i]);
    }
    const fh = await curr.getFileHandle(parts[parts.length - 1]);
    const file = await fh.getFile();
    return new Uint8Array(await file.arrayBuffer());
  } catch {
    return null;
  }
}

export interface SaveProjectFileResult {
  saved: boolean;
  filename: string;
  filePath?: string;
  handleKey?: string;
  sourceKind?: "file";
  fileCount: number;
  byteSize: number;
}

/**
 * Saves the entire project (timeline.otio, project.json, panels/<id>/panel.json +
 * panel.svg + layers/*.svg, and assets/) inside ONE Deflate-compressed `.lboard` file.
 */
export async function saveProjectFile(
  project: BoardProject,
  saveAs = false
): Promise<SaveProjectFileResult> {
  const safeName = `${sanitizeFilename(project.title, "Storyboard")}.lboard`;
  const files = await buildProjectFolderFiles(project);
  const zipEntries: ZipEntry[] = [];
  for (const [relPath, data] of files.entries()) {
    zipEntries.push({ name: relPath, data });
  }
  const archiveBytes = await buildZipArchiveCompressed(zipEntries);

  if (isTauriRuntime()) {
    let targetPath: string | null = saveAs ? null : activeProjectFilePath;
    if (!targetPath) {
      targetPath = await pickSaveBoardFilePath(safeName);
      if (!targetPath) {
        return { saved: false, filename: "", fileCount: 0, byteSize: 0 };
      }
    }
    await writeNativeFileBytes(targetPath, archiveBytes);
    activeProjectFilePath = targetPath;
    activeProjectDirPath = null;
    activeProjectFileHandle = null;
    activeProjectDirHandle = null;
    return {
      saved: true,
      filename: basenameFromPath(targetPath) || safeName,
      filePath: targetPath,
      sourceKind: "file",
      fileCount: files.size,
      byteSize: archiveBytes.byteLength,
    };
  }

  const win = window as WindowWithPickers;

  let handle: FileHandle | null = saveAs ? null : activeProjectFileHandle;

  if (!handle && typeof win.showSaveFilePicker === "function") {
    try {
      handle = await win.showSaveFilePicker({
        suggestedName: safeName,
        types: [
          {
            description: "Luminis Board Project (.lboard)",
            accept: { "application/x-luminis-board": [".lboard"] },
          },
        ],
      });
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        return { saved: false, filename: "", fileCount: 0, byteSize: 0 };
      }
      handle = null;
    }
  }

  if (handle) {
    const writable = await handle.createWritable();
    const safeCopy = new Uint8Array(archiveBytes.byteLength);
    safeCopy.set(archiveBytes);
    await writable.write(safeCopy);
    await writable.close();
    activeProjectFileHandle = handle;
    activeProjectDirHandle = null;
    activeProjectFilePath = null;
    activeProjectDirPath = null;
    const filename = handle.name || safeName;
    const candidateKey = `file:${project.id}:${filename}`;
    const persisted = await saveRecentHandle(candidateKey, handle);
    return {
      saved: true,
      filename,
      handleKey: persisted ? candidateKey : undefined,
      sourceKind: "file",
      fileCount: files.size,
      byteSize: archiveBytes.byteLength,
    };
  }

  const res = await saveExportBytes(archiveBytes, {
    filename: safeName,
    mimeType: "application/x-luminis-board",
    description: "Luminis Board Project (.lboard)",
    extension: ".lboard",
  });
  return {
    saved: res.saved,
    filename: res.filename,
    sourceKind: "file",
    fileCount: files.size,
    byteSize: archiveBytes.byteLength,
  };
}

async function hydrateProjectFromReader(
  readFile: (relPath: string) => Promise<Uint8Array | null>,
  fallbackTitle: string
): Promise<BoardProject> {
  const projBytes = await readFile("project.json");
  if (!projBytes) {
    throw new Error("Project package is missing project.json.");
  }

  const decoder = new TextDecoder();
  const manifest = JSON.parse(
    decoder.decode(projBytes)
  ) as SerializedProjectManifest;

  const imageAssetCache = new Map<string, string>();
  const scenes: Scene[] = [];

  for (const scMeta of manifest.scenes) {
    const panels: Panel[] = [];
    for (const pRef of scMeta.panels) {
      const panelJsonBytes = await readFile(`${pRef.dir}/panel.json`);
      if (!panelJsonBytes) continue;
      const pManifest = JSON.parse(
        decoder.decode(panelJsonBytes)
      ) as SerializedPanelManifest;

      const layers: DrawingLayer[] = [];
      for (const lRef of pManifest.layers) {
        const layerBytes = await readFile(`${pRef.dir}/${lRef.file}`);
        if (!layerBytes) continue;
        const layerText = decoder.decode(layerBytes);
        const lDoc: SerializedLayerFile | null = lRef.file
          .toLowerCase()
          .endsWith(".svg")
          ? parseLayerSvgMetadata(layerText)
          : (JSON.parse(layerText) as SerializedLayerFile);
        if (!lDoc) continue;

        const hydratedStrokes: Stroke[] = [];
        for (const stroke of lDoc.strokes) {
          if (stroke.kind === "image" && stroke.image?.assetFile) {
            let dataUrl = imageAssetCache.get(stroke.image.assetFile);
            if (!dataUrl) {
              const imgBytes = await readFile(stroke.image.assetFile);
              if (imgBytes) {
                dataUrl = await bytesToDataUrl(
                  imgBytes,
                  mimeFromExt(stroke.image.assetFile)
                );
                imageAssetCache.set(stroke.image.assetFile, dataUrl);
              }
            }
            const fallbackSrc =
              stroke.image.src && isSafeImageSrc(stroke.image.src)
                ? stroke.image.src
                : "";
            hydratedStrokes.push({
              ...stroke,
              image: {
                ...stroke.image,
                src: dataUrl || fallbackSrc,
              },
            });
          } else if (stroke.kind === "image" && stroke.image) {
            hydratedStrokes.push({
              ...stroke,
              image: {
                ...stroke.image,
                src: isSafeImageSrc(stroke.image.src) ? stroke.image.src : "",
              },
            });
          } else {
            hydratedStrokes.push(stroke);
          }
        }

        layers.push({
          id: lDoc.id,
          name: lDoc.name,
          visible: lDoc.visible,
          locked: lDoc.locked,
          opacity: lDoc.opacity,
          assetPath: lDoc.assetPath,
          strokes: hydratedStrokes,
        });
      }

      panels.push({
        id: pManifest.id,
        name: pManifest.name,
        durationFrames: pManifest.durationFrames,
        dialogue: pManifest.dialogue ?? "",
        actionNotes: pManifest.actionNotes ?? "",
        cameraNotes: pManifest.cameraNotes ?? "",
        cameraKeyframes: pManifest.cameraKeyframes ?? [],
        layers,
      });
    }

    scenes.push({
      id: scMeta.id,
      number: scMeta.number,
      heading: scMeta.heading,
      panels,
    });
  }

  const audioTracks: AudioTrack[] = [];
  for (const t of manifest.audioTracks ?? []) {
    const clips: AudioClip[] = [];
    for (const c of t.clips ?? []) {
      let objectUrl: string | undefined;
      if (c.assetPath) {
        const audioBytes = await readFile(c.assetPath);
        if (audioBytes) {
          const safeCopy = new Uint8Array(audioBytes.byteLength);
          safeCopy.set(audioBytes);
          const blob = new Blob([safeCopy.buffer], {
            type: mimeFromExt(c.assetPath),
          });
          objectUrl = URL.createObjectURL(blob);
        }
      }
      clips.push({ ...c, objectUrl });
    }
    audioTracks.push({
      id: t.id,
      name: t.name,
      muted: t.muted,
      solo: t.solo,
      locked: t.locked,
      volume: t.volume,
      clips,
    });
  }

  const loadedProject: BoardProject = {
    schemaVersion: manifest.schemaVersion ?? 2,
    id: manifest.id,
    title: manifest.title || fallbackTitle,
    fps: manifest.fps || 24,
    resolution: manifest.resolution || { width: 1920, height: 1080 },
    scenes,
    audioTracks,
    markers: manifest.markers ?? [],
  };

  await preloadProjectImages(loadedProject);
  return loadedProject;
}

export interface OpenProjectFileResult {
  opened: boolean;
  project?: BoardProject;
  filename?: string;
  filePath?: string;
  handleKey?: string;
  sourceKind?: "file";
}

async function parseProjectBytes(
  bytes: Uint8Array,
  displayName: string
): Promise<{ project: BoardProject; isZip: boolean }> {
  const isZip =
    bytes.length >= 4 &&
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    bytes[2] === 0x03 &&
    bytes[3] === 0x04;

  if (isZip) {
    const archiveMap = await readZipArchive(bytes);
    // Support both root-level project.json and archives wrapped in a single top folder
    let prefix = "";
    if (!archiveMap.has("project.json")) {
      for (const key of archiveMap.keys()) {
        if (key.endsWith("/project.json")) {
          prefix = key.slice(0, key.length - "project.json".length);
          break;
        }
      }
    }

    const loaded = await hydrateProjectFromReader(
      async (relPath) => archiveMap.get(`${prefix}${relPath}`) ?? null,
      displayName.replace(/\.lboard$/i, "")
    );
    return { project: loaded, isZip: true };
  }

  // Fallback: single-file JSON backup
  const parsed = JSON.parse(new TextDecoder().decode(bytes)) as BoardProject;
  if (!parsed || !Array.isArray(parsed.scenes)) {
    throw new Error(
      "Unsupported file format. Expected a .lboard project file."
    );
  }
  await preloadProjectImages(parsed);
  return { project: parsed, isZip: false };
}

/**
 * Opens a `.lboard` (or `.json`) project directly from a known native filesystem path (Tauri).
 */
export async function openProjectFileAtPath(
  filePath: string
): Promise<OpenProjectFileResult> {
  const bytes = await readNativeFileBytes(filePath);
  const filename = basenameFromPath(filePath);
  const { project, isZip } = await parseProjectBytes(bytes, filename);

  if (isZip && filename.toLowerCase().endsWith(".lboard")) {
    activeProjectFilePath = filePath;
    activeProjectDirPath = null;
    activeProjectFileHandle = null;
    activeProjectDirHandle = null;
  } else {
    clearActiveProjectHandles();
  }

  return {
    opened: true,
    project,
    filename,
    filePath,
    sourceKind: "file",
  };
}

/**
 * Opens a single-file `.lboard` package (or legacy `.lboard.json` backup).
 */
export async function openProjectFile(): Promise<OpenProjectFileResult> {
  if (isTauriRuntime()) {
    const selectedPath = await pickOpenBoardFilePath();
    if (!selectedPath) return { opened: false };
    return openProjectFileAtPath(selectedPath);
  }

  const win = window as WindowWithPickers;
  let file: File | null = null;
  let pickedHandle: FileHandle | null = null;

  if (typeof win.showOpenFilePicker === "function") {
    try {
      const [fh] = await win.showOpenFilePicker({
        multiple: false,
        types: [
          {
            description: "Luminis Board Project (.lboard, .json)",
            accept: {
              "application/x-luminis-board": [".lboard"],
              "application/json": [".json"],
            },
          },
        ],
      });
      if (!fh) return { opened: false };
      pickedHandle = fh;
      file = await fh.getFile();
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        return { opened: false };
      }
      pickedHandle = null;
    }
  }

  if (!file) {
    file = await new Promise<File | null>((resolve) => {
      const input = document.createElement("input");
      input.type = "file";
      input.accept = ".lboard,.json,.lboard.json";
      input.onchange = () => resolve(input.files?.[0] ?? null);
      input.click();
    });
  }

  if (!file) return { opened: false };

  const bytes = new Uint8Array(await file.arrayBuffer());
  const { project, isZip } = await parseProjectBytes(bytes, file.name);

  if (isZip && file.name.toLowerCase().endsWith(".lboard")) {
    activeProjectFileHandle = pickedHandle;
    activeProjectDirHandle = null;
    activeProjectFilePath = null;
    activeProjectDirPath = null;
  } else {
    clearActiveProjectHandles();
  }

  let handleKey: string | undefined;
  if (pickedHandle) {
    const candidateKey = `file:${project.id}:${file.name}`;
    const persisted = await saveRecentHandle(candidateKey, pickedHandle);
    if (persisted) handleKey = candidateKey;
  }

  return {
    opened: true,
    project,
    filename: file.name,
    handleKey,
    sourceKind: "file",
  };
}

export interface SaveProjectFolderResult {
  saved: boolean;
  folderName: string;
  filePath?: string;
  handleKey?: string;
  sourceKind?: BoardProjectSourceKind;
  fileCount: number;
  usedZipFallback?: boolean;
}

/**
 * Optional unpacked folder save (writes timeline.otio, project.json, panels/, assets/ directly to disk).
 */
export async function saveProjectToFolder(
  project: BoardProject,
  saveAs = false
): Promise<SaveProjectFolderResult> {
  const safeFolder = `${sanitizeFilename(project.title, "Storyboard")}.lboard`;

  if (isTauriRuntime()) {
    let targetDir: string | null = saveAs ? null : activeProjectDirPath;
    if (!targetDir) {
      const picked = await pickBoardDirectoryPath(
        "Select Folder for Unpacked Storyboard"
      );
      if (!picked) {
        return { saved: false, folderName: "", fileCount: 0 };
      }
      targetDir = await prepareNativeSaveDir(picked, safeFolder);
    }

    const files = await buildProjectFolderFiles(project);
    for (const [relPath, bytes] of files.entries()) {
      await writeNativeFileBytes(targetDir, bytes, relPath);
    }
    activeProjectDirPath = targetDir;
    activeProjectFilePath = null;
    activeProjectFileHandle = null;
    activeProjectDirHandle = null;
    return {
      saved: true,
      folderName: basenameFromPath(targetDir) || safeFolder,
      filePath: targetDir,
      sourceKind: "folder",
      fileCount: files.size,
    };
  }

  const win = window as WindowWithPickers;

  if (typeof win.showDirectoryPicker === "function") {
    let targetDir: DirHandle | null = saveAs ? null : activeProjectDirHandle;

    if (!targetDir) {
      try {
        const picked = await win.showDirectoryPicker({ mode: "readwrite" });
        const existingProjectJson = await readFileAtRelPath(
          picked,
          "project.json"
        );
        if (picked.name.endsWith(".lboard") || existingProjectJson) {
          targetDir = picked;
        } else {
          targetDir = await picked.getDirectoryHandle(safeFolder, {
            create: true,
          });
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") {
          return { saved: false, folderName: "", fileCount: 0 };
        }
        targetDir = null;
      }
    }

    if (targetDir) {
      const files = await buildProjectFolderFiles(project);
      for (const [relPath, bytes] of files.entries()) {
        await writeFileAtRelPath(targetDir, relPath, bytes);
      }
      activeProjectDirHandle = targetDir;
      activeProjectFileHandle = null;
      activeProjectFilePath = null;
      activeProjectDirPath = null;
      const candidateKey = `folder:${project.id}:${targetDir.name}`;
      const persisted = await saveRecentHandle(candidateKey, targetDir);
      return {
        saved: true,
        folderName: targetDir.name,
        handleKey: persisted ? candidateKey : undefined,
        sourceKind: "folder",
        fileCount: files.size,
      };
    }
  }

  // Fallback to single .lboard file when directory picker is unavailable
  const singleRes = await saveProjectFile(project, true);
  return {
    saved: singleRes.saved,
    folderName: singleRes.filename,
    filePath: singleRes.filePath,
    handleKey: singleRes.handleKey,
    sourceKind: "file",
    fileCount: singleRes.fileCount,
    usedZipFallback: true,
  };
}

export interface OpenProjectFolderResult {
  opened: boolean;
  project?: BoardProject;
  folderName?: string;
  filePath?: string;
  handleKey?: string;
  sourceKind?: "folder";
}

async function hydrateProjectFromDirHandle(
  pickedDir: DirHandle,
  writable: boolean
): Promise<{ project: BoardProject; resolvedDir: DirHandle }> {
  let rootDir = pickedDir;
  let projBytes = await readFileAtRelPath(rootDir, "project.json");
  if (!projBytes) {
    for await (const entry of rootDir.values()) {
      if (entry.kind === "directory" && entry.name.endsWith(".lboard")) {
        const inner = await readFileAtRelPath(entry, "project.json");
        if (inner) {
          rootDir = entry;
          projBytes = inner;
          break;
        }
      }
    }
  }

  if (!projBytes) {
    throw new Error(
      "Selected folder does not contain a Luminis Board project.json file."
    );
  }

  const loadedProject = await hydrateProjectFromReader(
    (relPath) => readFileAtRelPath(rootDir, relPath),
    rootDir.name.replace(/\.lboard$/i, "")
  );

  activeProjectDirHandle = writable ? rootDir : null;
  activeProjectFileHandle = null;
  activeProjectFilePath = null;
  activeProjectDirPath = null;

  return { project: loadedProject, resolvedDir: rootDir };
}

/**
 * Opens an unpacked Luminis Board OTIO folder directly from a native filesystem path (Tauri).
 */
export async function openProjectFolderAtPath(
  folderPath: string
): Promise<OpenProjectFolderResult> {
  const resolvedDir = await resolveNativeProjectDir(folderPath);
  const folderName = basenameFromPath(resolvedDir);
  const loadedProject = await hydrateProjectFromReader(
    (relPath) => readNativeOptionalFileBytes(resolvedDir, relPath),
    folderName.replace(/\.lboard$/i, "")
  );

  activeProjectDirPath = resolvedDir;
  activeProjectFilePath = null;
  activeProjectFileHandle = null;
  activeProjectDirHandle = null;

  return {
    opened: true,
    project: loadedProject,
    folderName,
    filePath: resolvedDir,
    sourceKind: "folder",
  };
}

/**
 * Opens an unpacked Luminis Board OTIO folder (`project.json` + `timeline.otio` + `panels/` + `assets/`).
 */
export async function openProjectFromFolder(): Promise<OpenProjectFolderResult> {
  if (isTauriRuntime()) {
    const selectedDir = await pickBoardDirectoryPath(
      "Open Unpacked Luminis Board Folder"
    );
    if (!selectedDir) return { opened: false };
    return openProjectFolderAtPath(selectedDir);
  }

  const win = window as WindowWithPickers;
  if (typeof win.showDirectoryPicker !== "function") {
    throw new Error(
      "Folder picking is not supported in this browser. Open a .lboard file instead."
    );
  }

  let pickedDir: DirHandle;
  try {
    pickedDir = await win.showDirectoryPicker({ mode: "readwrite" });
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") {
      return { opened: false };
    }
    throw err;
  }

  const { project: loadedProject, resolvedDir } =
    await hydrateProjectFromDirHandle(pickedDir, true);

  const candidateKey = `folder:${loadedProject.id}:${resolvedDir.name}`;
  const persisted = await saveRecentHandle(candidateKey, resolvedDir);

  return {
    opened: true,
    project: loadedProject,
    folderName: resolvedDir.name,
    handleKey: persisted ? candidateKey : undefined,
    sourceKind: "folder",
  };
}

export interface OpenRecentProjectResult {
  opened: boolean;
  needsRelink?: boolean;
  notFound?: boolean;
  project?: BoardProject;
  filename?: string;
  filePath?: string;
  handleKey?: string;
  sourceKind?: BoardProjectSourceKind;
}

/**
 * Directly opens a recent project using its stored native path (Tauri) or IndexedDB
 * File System Access handle (browser). Returns `{ needsRelink: true }` for legacy
 * recent entries created before path/handle persistence existed.
 */
export async function openRecentProject(
  entry: RecentBoardProject
): Promise<OpenRecentProjectResult> {
  if (isTauriRuntime() && entry.filePath) {
    try {
      if (entry.sourceKind === "folder") {
        const res = await openProjectFolderAtPath(entry.filePath);
        return {
          opened: res.opened,
          project: res.project,
          filename: res.folderName,
          filePath: res.filePath,
          sourceKind: "folder",
        };
      }
      const res = await openProjectFileAtPath(entry.filePath);
      return {
        opened: res.opened,
        project: res.project,
        filename: res.filename,
        filePath: res.filePath,
        sourceKind: "file",
      };
    } catch (err) {
      if (isNativeNotFoundError(err)) {
        return { opened: false, notFound: true };
      }
      throw err;
    }
  }

  if (entry.handleKey) {
    const handle = await loadRecentHandle<FileHandle | DirHandle>(
      entry.handleKey
    );
    if (handle) {
      const granted = await ensureHandlePermission(handle, "readwrite");
      if (!granted) {
        throw new Error(
          `Permission denied to open ${entry.folderName ?? entry.title}.`
        );
      }

      if (handle.kind === "directory") {
        try {
          const { project, resolvedDir } = await hydrateProjectFromDirHandle(
            handle,
            granted === "readwrite"
          );
          return {
            opened: true,
            project,
            filename: resolvedDir.name,
            handleKey: entry.handleKey,
            sourceKind: "folder",
          };
        } catch (err) {
          if (err instanceof DOMException && err.name === "NotFoundError") {
            return { opened: false, notFound: true };
          }
          throw err;
        }
      }

      let file: File;
      try {
        file = await handle.getFile();
      } catch (err) {
        if (err instanceof DOMException && err.name === "NotFoundError") {
          return { opened: false, notFound: true };
        }
        throw err;
      }

      const bytes = new Uint8Array(await file.arrayBuffer());
      const { project, isZip } = await parseProjectBytes(bytes, file.name);
      if (
        isZip &&
        file.name.toLowerCase().endsWith(".lboard") &&
        granted === "readwrite"
      ) {
        activeProjectFileHandle = handle;
        activeProjectDirHandle = null;
        activeProjectFilePath = null;
        activeProjectDirPath = null;
      } else {
        clearActiveProjectHandles();
      }
      return {
        opened: true,
        project,
        filename: file.name,
        handleKey: entry.handleKey,
        sourceKind: "file",
      };
    }
  }

  return { opened: false, needsRelink: true };
}

/**
 * Opens a single-file `.lboard.json` project backup via file picker.
 */
export function openProjectJsonFile(): Promise<BoardProject | null> {
  return new Promise((resolve, reject) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".json,.lboard.json,application/json";
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) {
        resolve(null);
        return;
      }
      try {
        const text = await file.text();
        const parsed = JSON.parse(text) as BoardProject;
        if (!parsed || !Array.isArray(parsed.scenes)) {
          reject(new Error("Invalid Luminis Board JSON file."));
          return;
        }
        await preloadProjectImages(parsed);
        clearActiveProjectHandles();
        resolve(parsed);
      } catch (err) {
        reject(err);
      }
    };
    input.click();
  });
}
