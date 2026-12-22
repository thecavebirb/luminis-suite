import { invoke } from "@tauri-apps/api/core";
import { open as dialogOpen, save as dialogSave } from "@tauri-apps/plugin-dialog";
import {
  parseFdxBrowser,
  parseFountainBrowser,
  parseNovelMarkdownBrowser,
} from "./browserParsers";
import { parseDocxBrowser } from "./docxImporter";
import {
  isPanelScriptMarkdown,
  parsePanelMarkdown,
  serializePanelMarkdown,
  serializePanelPlainScript,
} from "../editor/panel/panelSerializer";
import {
  BinderFileEntry,
  DocumentKind,
  DocumentPayload,
  EchoFinding,
  InlineRun,
  LuminisSidecar,
  NovelDoc,
  NovelLayout,
  NovelReports,
  PaperSize,
  ProjectFolderResult,
  RecentFileEntry,
  RedlineDiff,
  RedlineParagraph,
  RedlineSegment,
  ScreenplayDoc,
  ScreenplayReports,
  SnapshotInfo,
} from "../types/luminis";

export function isTauriEnv(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export interface OpenFileResult {
  path: string | null;
  kind: DocumentKind;
  title: string;
  document: DocumentPayload;
}

function browserPickFile(
  accept: string
): Promise<{ name: string; file: File } | null> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = accept;
    input.onchange = () => {
      const file = input.files?.[0];
      if (!file) {
        resolve(null);
        return;
      }
      resolve({ name: file.name, file });
    };
    input.click();
  });
}

function browserPickTextFile(accept: string): Promise<{ name: string; text: string } | null> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = accept;
    input.onchange = () => {
      const file = input.files?.[0];
      if (!file) {
        resolve(null);
        return;
      }
      const reader = new FileReader();
      reader.onload = () => resolve({ name: file.name, text: String(reader.result || "") });
      reader.onerror = () => resolve(null);
      reader.readAsText(file);
    };
    input.click();
  });
}

const MAX_COVER_IMAGE_BYTES = 16 * 1024 * 1024;

function browserPickImageDataUrl(): Promise<string | null> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "image/png,image/jpeg,image/webp";
    input.onchange = () => {
      const file = input.files?.[0];
      if (!file || file.size > MAX_COVER_IMAGE_BYTES) {
        resolve(null);
        return;
      }
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ""));
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(file);
    };
    input.click();
  });
}

export async function pickCoverImage(): Promise<string | null> {
  return browserPickImageDataUrl();
}

export async function pickAndImportFdx(): Promise<OpenFileResult | null> {
  if (!isTauriEnv()) {
    const picked = await browserPickTextFile(".fdx");
    if (!picked) return null;
    const doc = parseFdxBrowser(picked.text);
    const title =
      doc.title_page.find((e) => e.key.toLowerCase() === "title")?.values[0] ||
      picked.name.replace(/\.fdx$/i, "");
    return {
      path: null,
      kind: "screenplay",
      title,
      document: { kind: "screenplay", doc },
    };
  }
  const selected = await dialogOpen({
    multiple: false,
    filters: [{ name: "Final Draft", extensions: ["fdx"] }],
  });
  if (!selected || typeof selected !== "string") {
    return null;
  }
  return invoke<OpenFileResult>("open_file", { path: selected });
}

export async function pickAndImportDocx(): Promise<OpenFileResult | null> {
  if (!isTauriEnv()) {
    const picked = await browserPickFile(".docx");
    if (!picked) return null;
    const buffer = await picked.file.arrayBuffer();
    const parsed = await parseDocxBrowser(buffer, picked.name);
    return {
      path: null,
      kind: parsed.kind,
      title: parsed.title,
      document: parsed.document,
    };
  }
  const selected = await dialogOpen({
    multiple: false,
    filters: [{ name: "Microsoft Word", extensions: ["docx"] }],
  });
  if (!selected || typeof selected !== "string") {
    return null;
  }
  return invoke<OpenFileResult>("open_file", { path: selected });
}

export interface ExportRequest {
  kind: DocumentKind;
  format: "pdf" | "fdx" | "epub" | "docx" | "fountain" | "markdown" | "txt";
  outputPath: string;
  document: DocumentPayload;
  paperSize: PaperSize;
  novelLayout: NovelLayout;
  showSceneNumbers: boolean;
  autoContd: boolean;
  showMoreContd: boolean;
  includeTitlePage: boolean;
  pageBreakPerComicPage?: boolean;
  watermark?: string;
}

export async function pickAndOpenFile(): Promise<OpenFileResult | null> {
  if (!isTauriEnv()) {
    const picked = await browserPickFile(".fountain,.md,.markdown,.fdx,.docx");
    if (!picked) return null;
    const lower = picked.name.toLowerCase();
    if (lower.endsWith(".docx")) {
      const buffer = await picked.file.arrayBuffer();
      const parsed = await parseDocxBrowser(buffer, picked.name);
      return {
        path: null,
        kind: parsed.kind,
        title: parsed.title,
        document: parsed.document,
      };
    }
    const text = await picked.file.text();
    if (lower.endsWith(".fdx")) {
      const doc = parseFdxBrowser(text);
      const title =
        doc.title_page.find((e) => e.key.toLowerCase() === "title")?.values[0] ||
        picked.name.replace(/\.fdx$/i, "");
      return { path: null, kind: "screenplay", title, document: { kind: "screenplay", doc } };
    }
    if (lower.endsWith(".md") || lower.endsWith(".markdown")) {
      if (isPanelScriptMarkdown(text)) {
        const doc = parsePanelMarkdown(text);
        const title = doc.title.trim() || picked.name.replace(/\.(md|markdown)$/i, "");
        return { path: picked.name, kind: "panel", title, document: { kind: "panel", doc } };
      }
      const doc = parseNovelMarkdownBrowser(text);
      const title =
        doc.metadata.title.trim() || picked.name.replace(/\.(md|markdown)$/i, "");
      return { path: picked.name, kind: "novel", title, document: { kind: "novel", doc } };
    }
    const doc = parseFountainBrowser(text);
    const title =
      doc.title_page.find((e) => e.key.toLowerCase() === "title")?.values[0] ||
      picked.name.replace(/\.fountain$/i, "");
    return {
      path: picked.name,
      kind: "screenplay",
      title,
      document: { kind: "screenplay", doc },
    };
  }
  const selected = await dialogOpen({
    multiple: false,
    filters: [
      {
        name: "Screenplays & Novels",
        extensions: ["fountain", "md", "markdown", "fdx", "docx"],
      },
    ],
  });
  if (!selected || typeof selected !== "string") {
    return null;
  }
  return invoke<OpenFileResult>("open_file", { path: selected });
}

export async function openFileByPath(path: string): Promise<OpenFileResult> {
  return invoke<OpenFileResult>("open_file", { path });
}

export async function saveDocumentToPath(
  path: string | null,
  kind: DocumentKind,
  document: DocumentPayload,
  suggestedTitle: string
): Promise<{ path: string; savedAt: string } | null> {
  if (!isTauriEnv() || document.kind === "panel") {
    const ext = kind === "screenplay" ? "fountain" : "md";
    const text =
      document.kind === "screenplay"
        ? serializeFountainBrowser(document.doc)
        : document.kind === "panel"
        ? serializePanelMarkdown(document.doc)
        : serializeNovelBrowser(document.doc);
    if (isTauriEnv() && document.kind === "panel") {
      let targetPath = path;
      if (!targetPath) {
        const chosen = await dialogSave({
          defaultPath: `${slugify(suggestedTitle)}.md`,
          filters: [{ name: "Panel Script Markdown", extensions: ["md"] }],
        });
        if (!chosen) return null;
        targetPath = chosen;
      }
      const savedAt = await invoke<string>("save_binder_files", {
        files: [{ path: targetPath, name: `${slugify(suggestedTitle)}.md`, kind: "novel", content: text }],
      });
      return { path: targetPath, savedAt };
    }
    downloadBlob(
      new Blob([text], { type: "text/plain;charset=utf-8" }),
      `${slugify(suggestedTitle)}.${ext}`
    );
    return {
      path: path ?? `${slugify(suggestedTitle)}.${ext}`,
      savedAt: new Date().toISOString(),
    };
  }

  let targetPath = path;
  if (!targetPath) {
    const ext = kind === "screenplay" ? "fountain" : "md";
    const chosen = await dialogSave({
      defaultPath: `${slugify(suggestedTitle)}.${ext}`,
      filters: [
        {
          name: kind === "screenplay" ? "Fountain Screenplay" : "Markdown Novel",
          extensions: [ext],
        },
      ],
    });
    if (!chosen) return null;
    targetPath = chosen;
  }

  const savedAt = await invoke<string>("save_file", {
    path: targetPath,
    kind,
    document,
  });
  return { path: targetPath, savedAt };
}

export interface ExportDocumentOptions {
  format: ExportRequest["format"];
  kind: DocumentKind;
  document: DocumentPayload;
  suggestedTitle: string;
  paperSize: PaperSize;
  novelLayout: NovelLayout;
  showSceneNumbers: boolean;
  autoContd: boolean;
  showMoreContd?: boolean;
  includeTitlePage?: boolean;
  watermark?: string;
  excludedSceneIds?: string[];
  omittedSceneIds?: string[];
  pageBreakPerComicPage?: boolean;
}

function bytesToBlob(bytes: Uint8Array, type: string): Blob {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return new Blob([copy], { type });
}

export async function exportDocument(
  options: ExportDocumentOptions
): Promise<string | null> {
  const {
    format,
    kind,
    document,
    suggestedTitle,
    paperSize,
    novelLayout,
    showSceneNumbers,
    autoContd,
    showMoreContd = true,
    includeTitlePage = true,
    watermark = "",
    excludedSceneIds = [],
    omittedSceneIds = [],
    pageBreakPerComicPage = true,
  } = options;

  if (!isTauriEnv()) {
    const exporters = await import("./browserExporters");
    const base = slugify(suggestedTitle);
    const ext = format === "markdown" ? "md" : format;
    const filename = `${base}.${ext}`;
    let blob: Blob;

    if (document.kind === "panel") {
      const filteredPanel =
        excludedSceneIds.length > 0
          ? {
              ...document.doc,
              containers: document.doc.containers.filter(
                (c) => !excludedSceneIds.includes(c.id)
              ),
            }
          : document.doc;
      if (format === "pdf") {
        const bytes = exporters.generatePanelPdfBytes(
          filteredPanel,
          paperSize,
          includeTitlePage,
          pageBreakPerComicPage,
          watermark
        );
        blob = bytesToBlob(bytes, "application/pdf");
      } else {
        const text =
          format === "txt"
            ? serializePanelPlainScript(filteredPanel)
            : serializePanelMarkdown(filteredPanel);
        blob = new Blob([text], { type: "text/plain;charset=utf-8" });
      }
      downloadBlob(blob, filename);
      return filename;
    }

    if (format === "pdf") {
      const bytes =
        document.kind === "screenplay"
          ? exporters.generateScreenplayPdfBytes(
              document.doc,
              paperSize,
              showSceneNumbers,
              autoContd,
              showMoreContd,
              includeTitlePage,
              watermark
            )
          : exporters.generateNovelPdfBytes(
              document.doc,
              novelLayout,
              includeTitlePage,
              watermark
            );
      blob = bytesToBlob(bytes, "application/pdf");
    } else if (format === "fdx" && document.kind === "screenplay") {
      blob = new Blob([exporters.generateFdxXml(document.doc)], {
        type: "application/xml;charset=utf-8",
      });
    } else if (format === "epub" && document.kind === "novel") {
      blob = bytesToBlob(
        exporters.generateNovelEpubBytes(document.doc),
        "application/epub+zip"
      );
    } else if (format === "docx") {
      const bytes = exporters.generateDocxBytes(
        document.kind === "screenplay" ? "screenplay" : "novel",
        document.doc,
        paperSize
      );
      blob = bytesToBlob(
        bytes,
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
      );
    } else {
      const text =
        document.kind === "screenplay"
          ? serializeFountainBrowser(document.doc)
          : serializeNovelBrowser(document.doc);
      blob = new Blob([text], { type: "text/plain;charset=utf-8" });
    }

    downloadBlob(blob, filename);
    return filename;
  }

  const ext = format === "markdown" ? "md" : format;
  const outputPath = await dialogSave({
    defaultPath: `${slugify(suggestedTitle)}.${ext}`,
    filters: [{ name: format.toUpperCase(), extensions: [ext] }],
  });
  if (!outputPath) return null;

  await invoke("export_document", {
    req: {
      kind,
      format,
      outputPath,
      document,
      paperSize,
      novelLayout,
      showSceneNumbers,
      autoContd,
      showMoreContd,
      includeTitlePage,
      pageBreakPerComicPage,
      watermark: watermark.trim() || null,
      excludedSceneIds,
      omittedSceneIds,
    },
  });
  return outputPath;
}

export async function loadSidecar(path: string | null): Promise<LuminisSidecar | null> {
  if (!path) return null;
  if (!isTauriEnv()) {
    try {
      const raw = localStorage.getItem(`luminis_sidecar_v1::${path}`);
      return raw ? (JSON.parse(raw) as LuminisSidecar) : null;
    } catch {
      return null;
    }
  }
  return invoke<LuminisSidecar | null>("load_sidecar", { path });
}

export async function saveSidecar(
  path: string | null,
  data: LuminisSidecar
): Promise<string | null> {
  if (!path) return null;
  if (!isTauriEnv()) {
    try {
      localStorage.setItem(`luminis_sidecar_v1::${path}`, JSON.stringify(data));
      return path;
    } catch {
      return null;
    }
  }
  return invoke<string | null>("save_sidecar", { path, data });
}

export async function pickAndOpenProjectFolder(): Promise<ProjectFolderResult | null> {
  if (!isTauriEnv()) return null;
  const selected = await dialogOpen({
    directory: true,
    multiple: false,
    title: "Open Project Folder (Binder / Scrivenings)",
  });
  if (!selected || typeof selected !== "string") return null;
  return invoke<ProjectFolderResult>("open_project_folder", { folderPath: selected });
}

export async function saveBinderFiles(files: BinderFileEntry[]): Promise<string | null> {
  if (!isTauriEnv()) return null;
  return invoke<string>("save_binder_files", { files });
}

export async function computeScreenplayReports(
  doc: ScreenplayDoc,
  paperSize: PaperSize,
  autoContd: boolean
): Promise<ScreenplayReports> {
  if (isTauriEnv()) {
    return invoke<ScreenplayReports>("compute_screenplay_reports", {
      doc,
      paperSize,
      autoContd,
    });
  }
  return computeScreenplayReportsLocal(doc, paperSize);
}

export async function computeNovelReports(doc: NovelDoc): Promise<NovelReports> {
  if (isTauriEnv()) {
    return invoke<NovelReports>("compute_novel_reports", { doc });
  }
  return computeNovelReportsLocal(doc);
}

const BROWSER_SNAP_PREFIX = "luminis_snaps_v1::";

interface BrowserSnapRecord {
  info: SnapshotInfo;
  text: string;
}

function loadBrowserSnaps(key: string): BrowserSnapRecord[] {
  if (typeof localStorage === "undefined") return [];
  try {
    const raw = localStorage.getItem(`${BROWSER_SNAP_PREFIX}${key}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveBrowserSnaps(key: string, records: BrowserSnapRecord[]) {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(`${BROWSER_SNAP_PREFIX}${key}`, JSON.stringify(records.slice(0, 20)));
  } catch {
    // Ignore quota errors
  }
}

export async function listSnapshots(
  path: string | null,
  docId?: string
): Promise<SnapshotInfo[]> {
  if (!path) return [];
  if (!isTauriEnv()) {
    return loadBrowserSnaps(docId || path).map((r) => r.info);
  }
  return invoke<SnapshotInfo[]>("list_snapshots", { path, docId: docId ?? null });
}

export async function createSnapshot(
  path: string | null,
  kind: DocumentKind,
  document: DocumentPayload,
  label?: string,
  docId?: string
): Promise<SnapshotInfo | null> {
  if (!path) return null;
  if (!isTauriEnv()) {
    const text =
      document.kind === "screenplay"
        ? serializeFountainBrowser(document.doc)
        : document.kind === "panel"
        ? serializePanelMarkdown(document.doc)
        : serializeNovelBrowser(document.doc);
    const now = new Date();
    const info: SnapshotInfo = {
      id: `snap-${now.getTime()}`,
      created_at: now.toISOString(),
      label: label ?? "Manual snapshot",
      bytes: text.length,
    };
    const key = docId || path;
    const existing = loadBrowserSnaps(key);
    saveBrowserSnaps(key, [{ info, text }, ...existing]);
    return info;
  }
  return invoke<SnapshotInfo>("create_snapshot", {
    path,
    kind,
    document,
    label: label ?? null,
    docId: docId ?? null,
  });
}

export async function restoreSnapshot(
  path: string,
  snapshotId: string,
  kind: DocumentKind,
  docId?: string
): Promise<DocumentPayload> {
  if (!isTauriEnv()) {
    const rec =
      loadBrowserSnaps(docId || path).find((r) => r.info.id === snapshotId) ||
      loadBrowserSnaps(path).find((r) => r.info.id === snapshotId);
    if (!rec) throw new Error("Snapshot not found");
    return kind === "screenplay"
      ? { kind: "screenplay", doc: parseFountainBrowser(rec.text) }
      : kind === "panel"
      ? { kind: "panel", doc: parsePanelMarkdown(rec.text) }
      : { kind: "novel", doc: parseNovelMarkdownBrowser(rec.text) };
  }
  return invoke<DocumentPayload>("restore_snapshot", {
    path,
    snapshotId,
    kind,
    docId: docId ?? null,
  });
}

export async function compareSnapshot(
  path: string,
  snapshotId: string,
  document: DocumentPayload,
  docId?: string
): Promise<RedlineDiff> {
  if (!isTauriEnv()) {
    const rec =
      loadBrowserSnaps(docId || path).find((r) => r.info.id === snapshotId) ||
      loadBrowserSnaps(path).find((r) => r.info.id === snapshotId);
    if (!rec) throw new Error("Snapshot not found");
    const currentText =
      document.kind === "screenplay"
        ? serializeFountainBrowser(document.doc)
        : document.kind === "panel"
        ? serializePanelMarkdown(document.doc)
        : serializeNovelBrowser(document.doc);
    return diffTextRedlineBrowser(rec.text, currentText);
  }
  return invoke<RedlineDiff>("compare_snapshot", {
    path,
    snapshotId,
    document,
    docId: docId ?? null,
  });
}

export async function getRecentFiles(): Promise<RecentFileEntry[]> {
  if (!isTauriEnv()) return [];
  return invoke<RecentFileEntry[]>("get_recent_files");
}

// ---------- Browser-mode local helpers ----------

function slugify(s: string): string {
  const cleaned = s
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  return cleaned || "untitled";
}

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function runsPlain(runs: InlineRun[]): string {
  return runs
    .filter((r): r is Extract<InlineRun, { kind: "text" }> => r.kind === "text")
    .map((r) => r.text)
    .join("");
}

function countWords(runs: InlineRun[]): number {
  const t = runsPlain(runs).trim();
  return t ? t.split(/\s+/).length : 0;
}

export function computeScreenplayReportsLocal(
  doc: ScreenplayDoc,
  paperSize: PaperSize
): ScreenplayReports {
  const maxLines = paperSize === "a4" ? 58 : 54;
  let totalLines = 0;
  let totalWords = 0;
  let totalDialogueWords = 0;
  const outline: ScreenplayReports["outline"] = [];
  const cards: ScreenplayReports["cards"] = [];
  const notes: ScreenplayReports["notes"] = [];
  const charMap = new Map<string, { blocks: number; words: number; scenes: Set<number> }>();
  const locMap = new Map<string, { scenes: number; int: number; ext: number }>();
  const todMap = new Map<string, number>();

  let curSceneIdx = -1;
  let curSpeaker: string | null = null;
  let pendingSynopsis = "";

  const pushNotes = (runs: InlineRun[], blockId: string, ctx: string) => {
    for (const r of runs) {
      if (r.kind === "note") {
        notes.push({ block_id: blockId, context: ctx.slice(0, 48), text: r.text });
      }
    }
  };

  for (let i = 0; i < doc.blocks.length; i++) {
    const b = doc.blocks[i];
    const page = Math.floor(totalLines / maxLines) + 1;

    if (b.type === "section") {
      outline.push({
        block_id: b.id,
        kind: "section",
        depth: b.depth,
        title: b.text,
        page,
        eighths: "",
      });
    } else if (b.type === "synopsis") {
      if (curSceneIdx >= 0 && i > 0 && doc.blocks[i - 1].type === "scene_heading" && !cards[curSceneIdx].synopsis) {
        cards[curSceneIdx].synopsis = b.text;
      } else {
        pendingSynopsis = b.text;
      }
    } else if (b.type === "scene_heading") {
      const heading = runsPlain(b.runs).trim().toUpperCase();
      const w = countWords(b.runs);
      totalWords += w;
      totalLines += 3;
      const m = /^(INT\.\/EXT\.|INT\/EXT\.|I\/E\.|INT\.|EXT\.|EST\.)\s*(.*)$/.exec(heading);
      const intExt = m ? m[1].replace(/\.$/, "") : "OTHER";
      const rest = m ? m[2] : heading;
      const dashIdx = rest.lastIndexOf(" - ");
      const loc = dashIdx >= 0 ? rest.slice(0, dashIdx).trim() : rest.trim();
      const tod = dashIdx >= 0 ? rest.slice(dashIdx + 3).trim() || "UNSPECIFIED" : "UNSPECIFIED";
      if (loc) {
        const le = locMap.get(loc) ?? { scenes: 0, int: 0, ext: 0 };
        le.scenes += 1;
        if (intExt.includes("INT")) le.int += 1;
        if (intExt.includes("EXT")) le.ext += 1;
        locMap.set(loc, le);
      }
      todMap.set(tod, (todMap.get(tod) ?? 0) + 1);
      curSceneIdx = cards.length;
      cards.push({
        block_id: b.id,
        scene_number: b.scene_number,
        heading,
        synopsis: pendingSynopsis,
        page,
        word_count: w,
        int_ext: intExt,
        time_of_day: tod,
      });
      pendingSynopsis = "";
      outline.push({
        block_id: b.id,
        kind: "scene",
        depth: 0,
        title: heading,
        scene_number: b.scene_number,
        page,
        eighths: "2/8",
      });
      pushNotes(b.runs, b.id, heading);
    } else if (b.type === "character") {
      curSpeaker = b.name.trim().toUpperCase();
      const ce = charMap.get(curSpeaker) ?? { blocks: 0, words: 0, scenes: new Set() };
      ce.blocks += 1;
      if (curSceneIdx >= 0) ce.scenes.add(curSceneIdx);
      charMap.set(curSpeaker, ce);
      totalLines += 2;
      totalWords += curSpeaker.split(/\s+/).length;
    } else if (b.type === "dialogue") {
      const w = countWords(b.runs);
      totalWords += w;
      totalDialogueWords += w;
      const lines = Math.max(1, Math.ceil(runsPlain(b.runs).length / 35));
      totalLines += lines;
      if (curSceneIdx >= 0) cards[curSceneIdx].word_count += w;
      if (curSpeaker) {
        const ce = charMap.get(curSpeaker);
        if (ce) ce.words += w;
      }
      pushNotes(b.runs, b.id, runsPlain(b.runs));
    } else if (b.type === "dual_dialogue") {
      totalLines += 4;
      for (const col of [b.left, b.right]) {
        let sp: string | null = null;
        for (const cb of col) {
          if (cb.type === "character") {
            sp = cb.name.trim().toUpperCase();
            const ce = charMap.get(sp) ?? { blocks: 0, words: 0, scenes: new Set() };
            ce.blocks += 1;
            if (curSceneIdx >= 0) ce.scenes.add(curSceneIdx);
            charMap.set(sp, ce);
          } else if (cb.type === "dialogue") {
            const w = countWords(cb.runs);
            totalWords += w;
            totalDialogueWords += w;
            if (curSceneIdx >= 0) cards[curSceneIdx].word_count += w;
            if (sp) {
              const ce = charMap.get(sp);
              if (ce) ce.words += w;
            }
            pushNotes(cb.runs, b.id, runsPlain(cb.runs));
          }
        }
      }
    } else if ("runs" in b) {
      const w = countWords(b.runs);
      totalWords += w;
      totalLines += Math.max(1, Math.ceil(runsPlain(b.runs).length / 58)) + 1;
      if (curSceneIdx >= 0) cards[curSceneIdx].word_count += w;
      pushNotes(b.runs, b.id, runsPlain(b.runs));
    }
  }

  const totalPages = Math.max(1, Math.ceil(totalLines / maxLines));
  const dialogueRatioPct =
    totalWords > 0 ? Math.round((totalDialogueWords / totalWords) * 1000) / 10 : 0;
  const spChunks: Array<[string, string]> = [];
  for (const b of doc.blocks) {
    if (b.type === "action" || b.type === "dialogue") {
      spChunks.push([b.id, runsPlain(b.runs)]);
    }
  }
  return {
    total_pages: totalPages,
    est_runtime_minutes: totalPages,
    total_words: totalWords,
    scene_count: cards.length,
    dialogue_ratio_pct: dialogueRatioPct,
    outline,
    cards,
    characters: Array.from(charMap.entries())
      .map(([name, v]) => ({
        name,
        dialogue_blocks: v.blocks,
        word_count: v.words,
        scene_count: v.scenes.size,
        percentage:
          totalDialogueWords > 0
            ? Math.round((v.words / totalDialogueWords) * 1000) / 10
            : 0,
      }))
      .sort((a, b) => b.word_count - a.word_count),
    locations: Array.from(locMap.entries())
      .map(([location, v]) => ({
        location,
        scene_count: v.scenes,
        int_count: v.int,
        ext_count: v.ext,
      }))
      .sort((a, b) => b.scene_count - a.scene_count),
    day_night: Array.from(todMap.entries())
      .map(([label, count]) => ({ label, count }))
      .sort((a, b) => b.count - a.count),
    notes,
    echoes: detectEchoesLocal(spChunks),
  };
}

export function computeNovelReportsLocal(doc: NovelDoc): NovelReports {
  const outline: NovelReports["outline"] = [];
  const cards: NovelReports["cards"] = [];
  const notes: NovelReports["notes"] = [];
  let totalWords = 0;
  let chapterCount = 0;
  let sceneCount = 0;
  let activeChapIdx = -1;
  let activeSceneIdx = -1;
  let activeCardIdx = -1;

  for (const b of doc.blocks) {
    if (b.type === "chapter_heading") {
      chapterCount += 1;
      totalWords += b.text.trim() ? b.text.trim().split(/\s+/).length : 0;
      activeChapIdx = outline.length;
      outline.push({ block_id: b.id, kind: "chapter", title: b.text, word_count: 0 });
      activeSceneIdx = -1;
      activeCardIdx = cards.length;
      cards.push({
        block_id: b.id,
        kind: "chapter",
        title: b.text,
        synopsis: b.synopsis ?? "",
        preview: "",
        word_count: 0,
      });
    } else if (b.type === "scene_heading") {
      sceneCount += 1;
      totalWords += b.text.trim() ? b.text.trim().split(/\s+/).length : 0;
      activeSceneIdx = outline.length;
      outline.push({ block_id: b.id, kind: "scene", title: b.text, word_count: 0 });
      activeCardIdx = cards.length;
      cards.push({
        block_id: b.id,
        kind: "scene",
        title: b.text,
        synopsis: b.synopsis ?? "",
        preview: "",
        word_count: 0,
      });
    } else if (b.type === "paragraph" || b.type === "block_quote") {
      const w = countWords(b.runs);
      totalWords += w;
      if (activeChapIdx >= 0) outline[activeChapIdx].word_count += w;
      if (activeSceneIdx >= 0) outline[activeSceneIdx].word_count += w;
      if (activeCardIdx >= 0) {
        cards[activeCardIdx].word_count += w;
        if (!cards[activeCardIdx].preview) {
          cards[activeCardIdx].preview = runsPlain(b.runs).slice(0, 120);
        }
      }
      for (const r of b.runs) {
        if (r.kind === "note") {
          notes.push({
            block_id: b.id,
            context: runsPlain(b.runs).slice(0, 48),
            text: r.text,
          });
        }
      }
    }
  }

  const nvChunks: Array<[string, string]> = [];
  for (const b of doc.blocks) {
    if (b.type === "paragraph" || b.type === "block_quote") {
      nvChunks.push([b.id, runsPlain(b.runs)]);
    }
  }
  const target = doc.metadata.target_words ?? null;
  return {
    total_words: totalWords,
    est_reading_minutes: Math.ceil(totalWords / 250),
    chapter_count: chapterCount,
    scene_count: sceneCount,
    target_words: target,
    target_progress_pct:
      target && target > 0 ? Math.round((totalWords / target) * 1000) / 10 : null,
    outline,
    cards,
    notes,
    echoes: detectEchoesLocal(nvChunks),
  };
}

const STOPWORDS = new Set([
  "about", "above", "after", "again", "against", "could", "every", "first", "found",
  "great", "house", "other", "place", "right", "should", "since", "small", "still",
  "their", "there", "these", "thing", "think", "those", "three", "through", "under",
  "until", "water", "where", "which", "while", "world", "would", "before", "between",
  "never", "around", "because", "being", "cannot", "going", "having", "might",
  "nothing", "really", "something", "without",
]);

function detectEchoesLocal(chunks: Array<[string, string]>): EchoFinding[] {
  const lastSeen = new Map<string, number>();
  const findings: EchoFinding[] = [];
  let pos = 0;
  for (const [blockId, text] of chunks) {
    const snippet = text.slice(0, 64);
    for (const raw of text.split(/\s+/)) {
      const cleaned = raw.replace(/[^a-zA-Z]/g, "").toLowerCase();
      if (cleaned.length >= 5 && !STOPWORDS.has(cleaned)) {
        const prev = lastSeen.get(cleaned);
        if (prev !== undefined && pos - prev > 0 && pos - prev <= 45) {
          findings.push({
            word: cleaned,
            block_id: blockId,
            distance_words: pos - prev,
            snippet,
          });
          if (findings.length >= 30) return findings;
        }
        lastSeen.set(cleaned, pos);
      }
      pos += 1;
    }
  }
  return findings;
}

function serializeFountainBrowser(doc: ScreenplayDoc): string {
  const lines: string[] = [];
  if (doc.title_page.length > 0) {
    for (const e of doc.title_page) {
      lines.push(`${e.key}: ${e.values.join(" ")}`);
    }
    lines.push("");
  }
  for (const b of doc.blocks) {
    if (b.type === "section") lines.push(`${"#".repeat(b.depth)} ${b.text}`, "");
    else if (b.type === "synopsis") lines.push(`= ${b.text}`, "");
    else if (b.type === "scene_heading")
      lines.push(
        `${runsPlain(b.runs)}${b.scene_number ? ` #${b.scene_number}#` : ""}`,
        ""
      );
    else if (b.type === "character")
      lines.push(`${b.name}${b.extension ? ` (${b.extension})` : ""}`);
    else if (b.type === "parenthetical") lines.push(runsPlain(b.runs));
    else if (b.type === "dialogue") lines.push(runsPlain(b.runs), "");
    else if (b.type === "transition") lines.push(`> ${runsPlain(b.runs)}`, "");
    else if (b.type === "centered") lines.push(`> ${runsPlain(b.runs)} <`, "");
    else if (b.type === "boneyard") lines.push(`/*\n${b.text}\n*/`, "");
    else if (b.type === "action") lines.push(runsPlain(b.runs), "");
  }
  return lines.join("\n");
}

function serializeNovelBrowser(doc: NovelDoc): string {
  const out: string[] = ["---"];
  if (doc.metadata.title) out.push(`title: ${doc.metadata.title}`);
  if (doc.metadata.subtitle) out.push(`subtitle: ${doc.metadata.subtitle}`);
  if (doc.metadata.author) out.push(`author: ${doc.metadata.author}`);
  if (doc.metadata.surname) out.push(`surname: ${doc.metadata.surname}`);
  if (doc.metadata.target_words) out.push(`target_words: ${doc.metadata.target_words}`);
  if (doc.metadata.cover_style) out.push(`cover_style: ${doc.metadata.cover_style}`);
  if (doc.metadata.cover_bg) out.push(`cover_bg: ${doc.metadata.cover_bg}`);
  if (doc.metadata.cover_text) out.push(`cover_text: ${doc.metadata.cover_text}`);
  if (doc.metadata.cover_accent) out.push(`cover_accent: ${doc.metadata.cover_accent}`);
  if (doc.metadata.cover_image) out.push(`cover_image: ${doc.metadata.cover_image}`);
  out.push("---", "");
  for (const b of doc.blocks) {
    if (b.type === "chapter_heading") {
      out.push(`# ${b.text}`);
      if (b.synopsis) out.push(`<!-- synopsis: ${b.synopsis} -->`);
      out.push("");
    } else if (b.type === "scene_heading") {
      out.push(`## ${b.text}`);
      if (b.synopsis) out.push(`<!-- synopsis: ${b.synopsis} -->`);
      out.push("");
    } else if (b.type === "scene_break") {
      out.push("***", "");
    } else if (b.type === "block_quote") {
      out.push(`> ${runsPlain(b.runs)}`, "");
    } else if (b.type === "boneyard") {
      out.push(`<!-- boneyard\n${b.text}\n-->`, "");
    } else {
      out.push(runsPlain(b.runs), "");
    }
  }
  return out.join("\n");
}

function lcsOps(a: string[], b: string[]): Array<{ op: "eq" | "del" | "ins"; val: string }> {
  let prefix = 0;
  while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) prefix++;
  let suffix = 0;
  while (
    suffix < a.length - prefix &&
    suffix < b.length - prefix &&
    a[a.length - 1 - suffix] === b[b.length - 1 - suffix]
  ) {
    suffix++;
  }
  const aMid = a.slice(prefix, a.length - suffix);
  const bMid = b.slice(prefix, b.length - suffix);
  const out: Array<{ op: "eq" | "del" | "ins"; val: string }> = [];
  for (let i = 0; i < prefix; i++) out.push({ op: "eq", val: a[i] });

  const m = aMid.length;
  const n = bMid.length;
  if (m === 0) {
    for (const v of bMid) out.push({ op: "ins", val: v });
  } else if (n === 0) {
    for (const v of aMid) out.push({ op: "del", val: v });
  } else {
    const cols = n + 1;
    const dp = new Uint32Array((m + 1) * cols);
    for (let i = m - 1; i >= 0; i--) {
      for (let j = n - 1; j >= 0; j--) {
        if (aMid[i] === bMid[j]) {
          dp[i * cols + j] = dp[(i + 1) * cols + (j + 1)] + 1;
        } else {
          dp[i * cols + j] = Math.max(dp[(i + 1) * cols + j], dp[i * cols + (j + 1)]);
        }
      }
    }
    let i = 0;
    let j = 0;
    while (i < m && j < n) {
      if (aMid[i] === bMid[j]) {
        out.push({ op: "eq", val: aMid[i] });
        i++;
        j++;
      } else if (dp[(i + 1) * cols + j] >= dp[i * cols + (j + 1)]) {
        out.push({ op: "del", val: aMid[i] });
        i++;
      } else {
        out.push({ op: "ins", val: bMid[j] });
        j++;
      }
    }
    while (i < m) out.push({ op: "del", val: aMid[i++] });
    while (j < n) out.push({ op: "ins", val: bMid[j++] });
  }

  for (let i = a.length - suffix; i < a.length; i++) out.push({ op: "eq", val: a[i] });
  return out;
}

function diffWordsBrowser(oldLine: string, newLine: string): {
  segments: RedlineSegment[];
  added: number;
  removed: number;
} {
  const a = oldLine.match(/\s+|\S+/g) ?? [];
  const b = newLine.match(/\s+|\S+/g) ?? [];
  const ops = lcsOps(a, b);
  const segments: RedlineSegment[] = [];
  let added = 0;
  let removed = 0;
  for (const item of ops) {
    const kind: RedlineSegment["kind"] =
      item.op === "eq" ? "equal" : item.op === "ins" ? "insert" : "delete";
    if (kind === "insert" && item.val.trim()) added++;
    if (kind === "delete" && item.val.trim()) removed++;
    const prev = segments[segments.length - 1];
    if (prev && prev.kind === kind) prev.text += item.val;
    else segments.push({ kind, text: item.val });
  }
  return { segments, added, removed };
}

function diffTextRedlineBrowser(oldText: string, newText: string): RedlineDiff {
  const oldLines = oldText
    .split(/\r?\n/)
    .map((l) => l.trimEnd())
    .filter((l) => l.trim().length > 0);
  const newLines = newText
    .split(/\r?\n/)
    .map((l) => l.trimEnd())
    .filter((l) => l.trim().length > 0);
  const ops = lcsOps(oldLines, newLines);
  const paragraphs: RedlineParagraph[] = [];
  let wordsAdded = 0;
  let wordsRemoved = 0;

  let i = 0;
  while (i < ops.length) {
    if (ops[i].op === "eq") {
      paragraphs.push({
        changed: false,
        segments: [{ kind: "equal", text: ops[i].val }],
      });
      i++;
      continue;
    }
    const dels: string[] = [];
    const ins: string[] = [];
    while (i < ops.length && ops[i].op !== "eq") {
      if (ops[i].op === "del") dels.push(ops[i].val);
      else ins.push(ops[i].val);
      i++;
    }
    const paired = Math.min(dels.length, ins.length);
    for (let p = 0; p < paired; p++) {
      const r = diffWordsBrowser(dels[p], ins[p]);
      wordsAdded += r.added;
      wordsRemoved += r.removed;
      paragraphs.push({ changed: true, segments: r.segments });
    }
    for (let d = paired; d < dels.length; d++) {
      wordsRemoved += dels[d].trim().split(/\s+/).filter(Boolean).length;
      paragraphs.push({
        changed: true,
        segments: [{ kind: "delete", text: dels[d] }],
      });
    }
    for (let k = paired; k < ins.length; k++) {
      wordsAdded += ins[k].trim().split(/\s+/).filter(Boolean).length;
      paragraphs.push({
        changed: true,
        segments: [{ kind: "insert", text: ins[k] }],
      });
    }
  }

  return {
    words_added: wordsAdded,
    words_removed: wordsRemoved,
    changed_paragraphs: paragraphs.filter((p) => p.changed).length,
    total_paragraphs: paragraphs.length,
    paragraphs,
  };
}
