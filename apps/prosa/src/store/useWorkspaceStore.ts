import { useCallback, useEffect, useRef, useState } from "react";
import {
  compareSnapshot,
  computeNovelReports,
  computeScreenplayReports,
  createSnapshot,
  getRecentFiles,
  isTauriEnv,
  listSnapshots,
  loadSidecar,
  openFileByPath,
  pickAndImportDocx,
  pickAndImportFdx,
  pickAndOpenFile,
  pickAndOpenProjectFolder,
  restoreSnapshot,
  saveDocumentToPath,
  saveSidecar,
} from "../bridge/tauriBridge";
import { parseFountainBrowser, parseNovelMarkdownBrowser } from "../bridge/browserParsers";
import { countPanelScriptStats } from "../editor/panel/panelSerializer";
import { SAMPLE_NOVEL_DOC, SAMPLE_SCREENPLAY_DOC } from "../samples/defaultSamples";
import {
  makePanelTemplate,
  makeProseTemplate,
  makeScriptTemplate,
  ManuscriptTemplateId,
} from "../samples/formatTemplates";
import {
  BinderFileEntry,
  CodexEntry,
  createDefaultSidecar,
  DocumentKind,
  DocumentPayload,
  formatThemePref,
  InspectorTab,
  LuminisSidecar,
  NovelBlock,
  NovelDoc,
  NovelLayout,
  NovelReports,
  OpenDocumentTab,
  PanelScriptDoc,
  PaperSize,
  parseThemePref,
  RecentFileEntry,
  RedlineDiff,
  ScreenplayBlock,
  ScreenplayDoc,
  ScreenplayReports,
  SnapshotInfo,
  SplitContentMode,
  SplitMode,
  ThemeMode,
  ViewMode,
} from "../types/luminis";

let tabCounter = 1;
function nextTabId(): string {
  tabCounter += 1;
  return `tab-${tabCounter}`;
}

function makeBlankScreenplay(): ScreenplayDoc {
  return {
    title_page: [
      { key: "Title", values: ["UNTITLED SCREENPLAY"] },
      { key: "Credit", values: ["Written by"] },
      { key: "Author", values: [""] },
    ],
    blocks: [
      {
        type: "scene_heading",
        id: "sb-1",
        runs: [{ kind: "text", text: "INT. LOCATION - DAY" }],
        scene_number: "1",
      },
      {
        type: "action",
        id: "sb-2",
        runs: [{ kind: "text", text: "" }],
      },
    ],
  };
}

function makeBlankNovel(): NovelDoc {
  return {
    metadata: {
      title: "Untitled Novel",
      subtitle: "",
      author: "",
      surname: "",
      draft_date: new Date().toISOString().slice(0, 10),
      target_words: 80000,
      extra: [],
    },
    blocks: [
      {
        type: "chapter_heading",
        id: "nb-1",
        text: "Chapter 1",
        synopsis: "",
      },
      {
        type: "paragraph",
        id: "nb-2",
        runs: [{ kind: "text", text: "" }],
      },
    ],
  };
}

function deriveTitle(
  kind: DocumentKind,
  doc: ScreenplayDoc | NovelDoc | PanelScriptDoc,
  fallback: string
): string {
  if (kind === "screenplay") {
    const sp = doc as ScreenplayDoc;
    const t = sp.title_page.find((e) => e.key.toLowerCase() === "title")?.values[0]?.trim();
    if (t) return t;
  } else if (kind === "panel") {
    const pn = doc as PanelScriptDoc;
    if (pn.title.trim()) return pn.title.trim();
  } else {
    const nv = doc as NovelDoc;
    if (nv.metadata.title.trim()) return nv.metadata.title.trim();
  }
  return fallback;
}

const BROWSER_STORAGE_KEY = "luminis_browser_workspace_v1";

interface PersistedBrowserWorkspace {
  tabs: OpenDocumentTab[];
  activeTabId: string | null;
}

function loadBrowserWorkspace(): PersistedBrowserWorkspace | null {
  if (isTauriEnv() || typeof localStorage === "undefined") return null;
  try {
    const raw = localStorage.getItem(BROWSER_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PersistedBrowserWorkspace;
    if (!Array.isArray(parsed.tabs)) return null;
    for (const t of parsed.tabs) {
      const n = Number(String(t.tabId || "").replace(/^tab-/, ""));
      if (!Number.isNaN(n) && n >= tabCounter) tabCounter = n + 1;
      if (!t.sidecar) t.sidecar = createDefaultSidecar();
    }
    return parsed;
  } catch {
    return null;
  }
}

export function useWorkspaceStore() {
  const initialBrowser = useRef(loadBrowserWorkspace());
  const [tabs, setTabs] = useState<OpenDocumentTab[]>(
    () => initialBrowser.current?.tabs ?? []
  );
  const [activeTabId, setActiveTabId] = useState<string | null>(
    () => initialBrowser.current?.activeTabId ?? null
  );

  const [viewMode, setViewMode] = useState<ViewMode>("page");
  const [novelLayout, setNovelLayout] = useState<NovelLayout>("book");
  const [paperSize, setPaperSize] = useState<PaperSize>("us_letter");
  const [showSceneNumbers, setShowSceneNumbers] = useState<boolean>(true);
  const [autoContd, setAutoContd] = useState<boolean>(true);
  const [ghostSuggestions, setGhostSuggestions] = useState<boolean>(() => {
    try {
      const stored =
        typeof localStorage !== "undefined"
          ? localStorage.getItem("luminis_ghost_suggestions")
          : null;
      return stored === null ? true : stored === "true";
    } catch {
      return true;
    }
  });
  const [spellCheck, setSpellCheck] = useState<boolean>(() => {
    try {
      const stored =
        typeof localStorage !== "undefined"
          ? localStorage.getItem("luminis_spellcheck")
          : null;
      return stored === null ? true : stored === "true";
    } catch {
      return true;
    }
  });
  const [dropCaps, setDropCaps] = useState<boolean>(true);
  const [theme, setTheme] = useState<ThemeMode>(() => {
    const stored = typeof localStorage !== "undefined" ? localStorage.getItem("luminis_theme") : null;
    if (stored) {
      const parsed = parseThemePref(stored);
      return formatThemePref(parsed.palette, parsed.mode);
    }
    return "default:light";
  });

  const [typewriterMode, setTypewriterMode] = useState(false);
  const [focusMode, setFocusMode] = useState(false);
  const [whitePages, setWhitePages] = useState<boolean>(() => {
    try {
      return typeof localStorage !== "undefined" && localStorage.getItem("luminis_white_pages") === "true";
    } catch {
      return false;
    }
  });
  const [leftSidebarOpen, setLeftSidebarOpen] = useState(true);
  const [rightSidebarOpen, setRightSidebarOpen] = useState(true);
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>("notes");
  const [selectedNoteKey, setSelectedNoteKey] = useState<string | null>(null);

  const [findOpen, setFindOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [splitMode, setSplitMode] = useState<SplitMode>("none");
  const [splitContentMode, setSplitContentMode] = useState<SplitContentMode>("same_doc");
  const [splitTabId, setSplitTabId] = useState<string | null>(null);
  const [redlineSnapshot, setRedlineSnapshot] = useState<SnapshotInfo | null>(null);
  const [redlineDiff, setRedlineDiff] = useState<RedlineDiff | null>(null);
  const [redlineLoading, setRedlineLoading] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const [screenplayReports, setScreenplayReports] = useState<ScreenplayReports | null>(null);
  const [novelReports, setNovelReports] = useState<NovelReports | null>(null);
  const [snapshots, setSnapshots] = useState<SnapshotInfo[]>([]);
  const [recentFiles, setRecentFiles] = useState<RecentFileEntry[]>([]);
  const [isolatedCharacter, setIsolatedCharacter] = useState<string | null>(null);
  const sessionBaselineRef = useRef<Record<string, number>>({});

  const toastTimerRef = useRef<number | null>(null);
  const notify = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 3200);
  }, []);

  // Sync Holocene palette + light/dark/system scheme to <html>
  useEffect(() => {
    const apply = () => {
      const { palette, mode } = parseThemePref(theme);
      const prefersDark =
        typeof window !== "undefined" &&
        window.matchMedia("(prefers-color-scheme: dark)").matches;
      const effectiveScheme = mode === "system" ? (prefersDark ? "dark" : "light") : mode;
      document.documentElement.setAttribute("data-palette", palette);
      document.documentElement.setAttribute("data-color-scheme", effectiveScheme);
      document.documentElement.setAttribute("data-theme", effectiveScheme);
    };
    apply();
    try {
      localStorage.setItem("luminis_theme", theme);
    } catch {
      // ignore
    }
    const mq =
      typeof window !== "undefined"
        ? window.matchMedia("(prefers-color-scheme: dark)")
        : null;
    if (mq) {
      mq.addEventListener("change", apply);
      return () => mq.removeEventListener("change", apply);
    }
  }, [theme]);

  // Sync whitePages preference to <html data-white-pages="...">
  useEffect(() => {
    try {
      localStorage.setItem("luminis_ghost_suggestions", String(ghostSuggestions));
    } catch {
      // ignore
    }
  }, [ghostSuggestions]);

  useEffect(() => {
    try {
      localStorage.setItem("luminis_spellcheck", String(spellCheck));
    } catch {
      // ignore
    }
  }, [spellCheck]);

  useEffect(() => {
    if (whitePages) {
      document.documentElement.setAttribute("data-white-pages", "true");
    } else {
      document.documentElement.removeAttribute("data-white-pages");
    }
    try {
      localStorage.setItem("luminis_white_pages", String(whitePages));
    } catch {
      // ignore
    }
  }, [whitePages]);

  // Persist open tabs & active tab to localStorage in browser mode
  useEffect(() => {
    if (isTauriEnv() || typeof localStorage === "undefined") return;
    const timer = window.setTimeout(() => {
      try {
        if (tabs.length === 0) {
          localStorage.removeItem(BROWSER_STORAGE_KEY);
        } else {
          localStorage.setItem(
            BROWSER_STORAGE_KEY,
            JSON.stringify({ tabs, activeTabId })
          );
        }
      } catch {
        // Ignore QuotaExceededError gracefully
      }
    }, 350);
    return () => window.clearTimeout(timer);
  }, [tabs, activeTabId]);

  // Load recent files on startup
  useEffect(() => {
    getRecentFiles()
      .then(setRecentFiles)
      .catch(() => {});
  }, []);

  const activeTab = tabs.find((t) => t.tabId === activeTabId) ?? null;

  // Recompute reports whenever active doc changes
  useEffect(() => {
    if (!activeTab) {
      setScreenplayReports(null);
      setNovelReports(null);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      if (activeTab.kind === "screenplay") {
        computeScreenplayReports(activeTab.doc as ScreenplayDoc, paperSize, autoContd)
          .then((r) => {
            if (!cancelled) {
              setScreenplayReports(r);
              setNovelReports(null);
            }
          })
          .catch(() => {});
      } else if (activeTab.kind === "novel") {
        computeNovelReports(activeTab.doc as NovelDoc)
          .then((r) => {
            if (!cancelled) {
              setNovelReports(r);
              setScreenplayReports(null);
            }
          })
          .catch(() => {});
      } else {
        setScreenplayReports(null);
        setNovelReports(null);
      }
    }, 120);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [activeTab?.tabId, activeTab?.doc, activeTab?.kind, paperSize, autoContd]);

  // Refresh snapshots when active tab path changes (or tabId in browser mode)
  const snapshotKey = activeTab ? (isTauriEnv() ? activeTab.path : activeTab.path ?? activeTab.tabId) : null;
  const activeDocId = activeTab?.sidecar?.doc_id;
  useEffect(() => {
    if (!snapshotKey) {
      setSnapshots([]);
      return;
    }
    listSnapshots(snapshotKey, activeDocId)
      .then(setSnapshots)
      .catch(() => setSnapshots([]));
  }, [snapshotKey, activeDocId, activeTab?.lastSavedAt]);

  // Track session baseline word count per tab
  const currentTotalWords =
    activeTab?.kind === "screenplay"
      ? screenplayReports?.total_words ?? 0
      : activeTab?.kind === "panel"
      ? countPanelScriptStats(activeTab.doc as PanelScriptDoc).words
      : novelReports?.total_words ?? 0;
  useEffect(() => {
    if (!activeTab) return;
    if (sessionBaselineRef.current[activeTab.tabId] === undefined && currentTotalWords > 0) {
      sessionBaselineRef.current[activeTab.tabId] = currentTotalWords;
    }
  }, [activeTab?.tabId, currentTotalWords]);
  const sessionWordsDelta = activeTab
    ? currentTotalWords - (sessionBaselineRef.current[activeTab.tabId] ?? currentTotalWords)
    : 0;

  // Auto-save every 2s after edits when document already has a disk path in Tauri
  useEffect(() => {
    if (!isTauriEnv() || !activeTab || !activeTab.dirty || !activeTab.path) return;
    const targetTab = activeTab;
    const timer = window.setTimeout(async () => {
      try {
        const payload: DocumentPayload =
          targetTab.kind === "screenplay"
            ? { kind: "screenplay", doc: targetTab.doc as ScreenplayDoc }
            : targetTab.kind === "panel"
            ? { kind: "panel", doc: targetTab.doc as PanelScriptDoc }
            : { kind: "novel", doc: targetTab.doc as NovelDoc };
        const res = await saveDocumentToPath(
          targetTab.path,
          targetTab.kind,
          payload,
          targetTab.title
        );
        if (res) {
          setTabs((prev) =>
            prev.map((t) =>
              t.tabId === targetTab.tabId
                ? { ...t, dirty: false, lastSavedAt: res.savedAt }
                : t
            )
          );
        }
      } catch {
        // silent auto-save failure; dirty flag stays true
      }
    }, 2000);
    return () => window.clearTimeout(timer);
  }, [activeTab?.tabId, activeTab?.doc, activeTab?.dirty, activeTab?.path]);

  const openNewDoc = useCallback((kind: DocumentKind) => {
    const doc =
      kind === "screenplay"
        ? makeBlankScreenplay()
        : kind === "panel"
        ? makePanelTemplate("comic")
        : makeBlankNovel();
    const tab: OpenDocumentTab = {
      tabId: nextTabId(),
      path: null,
      title:
        kind === "screenplay"
          ? "Untitled Screenplay"
          : kind === "panel"
          ? "Untitled Comic"
          : "Untitled Novel",
      kind,
      doc,
      dirty: false,
      lastSavedAt: null,
      version: 1,
      sidecar: createDefaultSidecar(),
    };
    setTabs((prev) => [...prev, tab]);
    setActiveTabId(tab.tabId);
    setViewMode("page");
  }, []);

  const openNewTemplate = useCallback((template: ManuscriptTemplateId) => {
    let kind: DocumentKind = "screenplay";
    let doc: ScreenplayDoc | NovelDoc | PanelScriptDoc;
    let title = "Untitled";

    if (
      template === "screenplay" ||
      template === "single_cam" ||
      template === "stageplay" ||
      template === "multicam" ||
      template === "audio_drama"
    ) {
      kind = "screenplay";
      doc = makeScriptTemplate(template);
      title =
        template === "single_cam"
          ? "Untitled Teleplay"
          : template === "stageplay"
          ? "Untitled Stageplay"
          : template === "multicam"
          ? "Untitled Sitcom"
          : template === "audio_drama"
          ? "Untitled Audio Drama"
          : "Untitled Screenplay";
    } else if (template === "comic" || template === "webtoon") {
      kind = "panel";
      doc = makePanelTemplate(template);
      title = template === "webtoon" ? "Untitled Webtoon" : "Untitled Comic";
    } else {
      kind = "novel";
      const targetLayout: NovelLayout =
        template === "short_story"
          ? "short_story"
          : template === "web_novel"
          ? "web_novel"
          : "book";
      setNovelLayout(targetLayout);
      doc = makeProseTemplate(targetLayout);
      title =
        template === "short_story"
          ? "Untitled Short Story"
          : template === "web_novel"
          ? "Untitled Web Serial"
          : "Untitled Novel";
    }

    const tab: OpenDocumentTab = {
      tabId: nextTabId(),
      path: null,
      title,
      kind,
      doc,
      dirty: false,
      lastSavedAt: null,
      version: 1,
      sidecar: createDefaultSidecar(),
    };
    setTabs((prev) => [...prev, tab]);
    setActiveTabId(tab.tabId);
    setViewMode("page");
  }, []);

  const openSampleDoc = useCallback((kind: DocumentKind) => {
    const cloned = structuredClone(
      kind === "screenplay" ? SAMPLE_SCREENPLAY_DOC : SAMPLE_NOVEL_DOC
    );
    const title = deriveTitle(
      kind,
      cloned,
      kind === "screenplay" ? "The Lighthouse Keeper" : "Glass Harbor"
    );
    const tab: OpenDocumentTab = {
      tabId: nextTabId(),
      path: null,
      title,
      kind,
      doc: cloned,
      dirty: false,
      lastSavedAt: null,
      version: 1,
      sidecar: createDefaultSidecar(),
    };
    setTabs((prev) => [...prev, tab]);
    setActiveTabId(tab.tabId);
    setViewMode("page");
  }, []);

  const openFromDisk = useCallback(async () => {
    try {
      const res = await pickAndOpenFile();
      if (!res) return;
      const existing = res.path
        ? tabs.find((t) => t.path && t.path.toLowerCase() === res.path!.toLowerCase())
        : undefined;
      if (existing) {
        setActiveTabId(existing.tabId);
        return;
      }
      const loadedSidecar = res.path
        ? await loadSidecar(res.path).catch(() => null)
        : null;
      const tab: OpenDocumentTab = {
        tabId: nextTabId(),
        path: res.path,
        title: res.title,
        kind: res.kind,
        doc: res.document.doc,
        dirty: res.path === null,
        lastSavedAt: null,
        version: 1,
        sidecar: loadedSidecar ?? createDefaultSidecar(),
      };
      setTabs((prev) => [...prev, tab]);
      setActiveTabId(tab.tabId);
      setViewMode("page");
      getRecentFiles().then(setRecentFiles).catch(() => {});
    } catch (e) {
      notify(`Could not open file: ${String(e)}`);
    }
  }, [notify, tabs]);

  const importDocxFromDisk = useCallback(async () => {
    try {
      const res = await pickAndImportDocx();
      if (!res) return;
      const tab: OpenDocumentTab = {
        tabId: nextTabId(),
        path: null,
        title: `${res.title} (Imported)`,
        kind: res.kind,
        doc: res.document.doc,
        dirty: true,
        lastSavedAt: null,
        version: 1,
        sidecar: createDefaultSidecar(),
      };
      setTabs((prev) => [...prev, tab]);
      setActiveTabId(tab.tabId);
      setViewMode("page");
      notify(
        res.kind === "screenplay"
          ? "Imported Word (.docx) screenplay"
          : "Imported Word (.docx) document"
      );
    } catch (e) {
      notify(`Word (.docx) import failed: ${String(e)}`);
    }
  }, [notify]);

  const importFdxFromDisk = useCallback(async () => {
    try {
      const res = await pickAndImportFdx();
      if (!res) return;
      const tab: OpenDocumentTab = {
        tabId: nextTabId(),
        path: null,
        title: `${res.title} (Imported)`,
        kind: "screenplay",
        doc: res.document.doc,
        dirty: true,
        lastSavedAt: null,
        version: 1,
        sidecar: createDefaultSidecar(),
      };
      setTabs((prev) => [...prev, tab]);
      setActiveTabId(tab.tabId);
      notify("Imported Final Draft (.fdx) screenplay");
    } catch (e) {
      notify(`FDX import failed: ${String(e)}`);
    }
  }, [notify]);

  const openRecent = useCallback(
    async (path: string) => {
      const existing = tabs.find(
        (t) => t.path && t.path.toLowerCase() === path.toLowerCase()
      );
      if (existing) {
        setActiveTabId(existing.tabId);
        return;
      }
      try {
        const res = await openFileByPath(path);
        const loadedSidecar = res.path
          ? await loadSidecar(res.path).catch(() => null)
          : null;
        const tab: OpenDocumentTab = {
          tabId: nextTabId(),
          path: res.path,
          title: res.title,
          kind: res.kind,
          doc: res.document.doc,
          dirty: false,
          lastSavedAt: null,
          version: 1,
          sidecar: loadedSidecar ?? createDefaultSidecar(),
        };
        setTabs((prev) => [...prev, tab]);
        setActiveTabId(tab.tabId);
        setViewMode("page");
      } catch (e) {
        notify(`Could not open recent file: ${String(e)}`);
      }
    },
    [notify, tabs]
  );

  const saveActiveDoc = useCallback(async () => {
    if (!activeTab) return;
    try {
      const payload: DocumentPayload =
        activeTab.kind === "screenplay"
          ? { kind: "screenplay", doc: activeTab.doc as ScreenplayDoc }
          : activeTab.kind === "panel"
          ? { kind: "panel", doc: activeTab.doc as PanelScriptDoc }
          : { kind: "novel", doc: activeTab.doc as NovelDoc };
      const res = await saveDocumentToPath(
        activeTab.path,
        activeTab.kind,
        payload,
        activeTab.title
      );
      if (!res) return;
      if (res.path && activeTab.sidecar) {
        saveSidecar(res.path, activeTab.sidecar).catch(() => {});
      }
      setTabs((prev) =>
        prev.map((t) =>
          t.tabId === activeTab.tabId
            ? {
                ...t,
                path: res.path,
                dirty: false,
                lastSavedAt: res.savedAt,
              }
            : t
        )
      );
      notify(isTauriEnv() ? "Saved" : "Downloaded source file");
    } catch (e) {
      notify(`Save failed: ${String(e)}`);
    }
  }, [activeTab, notify]);

  const closeTab = useCallback(
    (tabId: string) => {
      setTabs((prev) => {
        const next = prev.filter((t) => t.tabId !== tabId);
        if (activeTabId === tabId) {
          setActiveTabId(next.length > 0 ? next[next.length - 1].tabId : null);
        }
        return next;
      });
    },
    [activeTabId]
  );

  const updateActiveDocFromEditor = useCallback(
    (doc: ScreenplayDoc | NovelDoc | PanelScriptDoc) => {
      if (!activeTabId) return;
      setTabs((prev) =>
        prev.map((t) =>
          t.tabId === activeTabId
            ? {
                ...t,
                doc,
                title: deriveTitle(t.kind, doc, t.title),
                dirty: true,
              }
            : t
        )
      );
    },
    [activeTabId]
  );

  const replaceActiveDocExternally = useCallback(
    (doc: ScreenplayDoc | NovelDoc | PanelScriptDoc) => {
      if (!activeTabId) return;
      setTabs((prev) =>
        prev.map((t) =>
          t.tabId === activeTabId
            ? {
                ...t,
                doc,
                title: deriveTitle(t.kind, doc, t.title),
                dirty: true,
                version: t.version + 1,
              }
            : t
        )
      );
    },
    [activeTabId]
  );

  const updateScreenplaySynopsis = useCallback(
    (sceneBlockId: string, synopsisText: string) => {
      if (!activeTab || activeTab.kind !== "screenplay") return;
      const sp = structuredClone(activeTab.doc as ScreenplayDoc);
      const idx = sp.blocks.findIndex((b) => b.id === sceneBlockId);
      if (idx < 0) return;
      if (idx > 0 && sp.blocks[idx - 1].type === "synopsis") {
        (sp.blocks[idx - 1] as Extract<ScreenplayBlock, { type: "synopsis" }>).text =
          synopsisText;
      } else if (synopsisText.trim().length > 0) {
        sp.blocks.splice(idx, 0, {
          type: "synopsis",
          id: `syn-${Date.now()}`,
          text: synopsisText,
        });
      }
      replaceActiveDocExternally(sp);
    },
    [activeTab, replaceActiveDocExternally]
  );

  const updateNovelSynopsis = useCallback(
    (headingBlockId: string, synopsisText: string) => {
      if (!activeTab || activeTab.kind !== "novel") return;
      const nv = structuredClone(activeTab.doc as NovelDoc);
      const block = nv.blocks.find((b) => b.id === headingBlockId);
      if (
        block &&
        (block.type === "chapter_heading" || block.type === "scene_heading")
      ) {
        block.synopsis = synopsisText;
        replaceActiveDocExternally(nv);
      }
    },
    [activeTab, replaceActiveDocExternally]
  );

  const reorderScreenplayScene = useCallback(
    (fromSceneId: string, toSceneId: string) => {
      if (!activeTab || activeTab.kind !== "screenplay" || fromSceneId === toSceneId) return;
      const sp = structuredClone(activeTab.doc as ScreenplayDoc);
      const blocks = sp.blocks;

      const sceneStarts: number[] = [];
      blocks.forEach((b, i) => {
        if (b.type === "scene_heading") sceneStarts.push(i);
      });
      const fromSceneIdx = sceneStarts.findIndex((pos) => blocks[pos].id === fromSceneId);
      const toSceneIdx = sceneStarts.findIndex((pos) => blocks[pos].id === toSceneId);
      if (fromSceneIdx < 0 || toSceneIdx < 0) return;

      const spanFor = (si: number): [number, number] => {
        let start = sceneStarts[si];
        if (start > 0 && blocks[start - 1].type === "synopsis") start -= 1;
        let end = si + 1 < sceneStarts.length ? sceneStarts[si + 1] : blocks.length;
        if (end < blocks.length && end > 0 && blocks[end - 1].type === "synopsis") {
          end -= 1;
        }
        return [start, end];
      };

      const [fStart, fEnd] = spanFor(fromSceneIdx);
      const slice = blocks.splice(fStart, fEnd - fStart);

      // Recompute target start after removal
      const newTargetIdx = blocks.findIndex((b) => b.id === toSceneId);
      if (newTargetIdx < 0) return;
      let insertAt = newTargetIdx;
      if (insertAt > 0 && blocks[insertAt - 1].type === "synopsis") insertAt -= 1;
      blocks.splice(insertAt, 0, ...slice);
      replaceActiveDocExternally(sp);
    },
    [activeTab, replaceActiveDocExternally]
  );

  const reorderNovelSection = useCallback(
    (fromId: string, toId: string) => {
      if (!activeTab || activeTab.kind !== "novel" || fromId === toId) return;
      const nv = structuredClone(activeTab.doc as NovelDoc);
      const blocks = nv.blocks;

      const fromIdx = blocks.findIndex((b) => b.id === fromId);
      const toIdx = blocks.findIndex((b) => b.id === toId);
      if (fromIdx < 0 || toIdx < 0) return;

      const isChapter = blocks[fromIdx].type === "chapter_heading";
      let endIdx = fromIdx + 1;
      while (endIdx < blocks.length) {
        const t = blocks[endIdx].type;
        if (isChapter && t === "chapter_heading") break;
        if (!isChapter && (t === "chapter_heading" || t === "scene_heading")) break;
        endIdx += 1;
      }
      const slice: NovelBlock[] = blocks.splice(fromIdx, endIdx - fromIdx);
      const insertAt = blocks.findIndex((b) => b.id === toId);
      if (insertAt < 0) return;
      blocks.splice(insertAt, 0, ...slice);
      replaceActiveDocExternally(nv);
    },
    [activeTab, replaceActiveDocExternally]
  );

  const takeManualSnapshot = useCallback(async () => {
    if (!activeTab) return;
    const key = isTauriEnv() ? activeTab.path : activeTab.path ?? activeTab.tabId;
    if (!key) {
      notify("Save the file to disk first to store local snapshots.");
      return;
    }
    const payload: DocumentPayload =
      activeTab.kind === "screenplay"
        ? { kind: "screenplay", doc: activeTab.doc as ScreenplayDoc }
        : { kind: "novel", doc: activeTab.doc as NovelDoc };
    const snap = await createSnapshot(
      key,
      activeTab.kind,
      payload,
      "Manual snapshot",
      activeTab.sidecar.doc_id
    );
    if (snap) {
      setSnapshots((prev) => [snap, ...prev]);
      notify("Snapshot saved");
    }
  }, [activeTab, notify]);

  const restoreTabSnapshot = useCallback(
    async (snapshotId: string) => {
      if (!activeTab) return;
      const key = isTauriEnv() ? activeTab.path : activeTab.path ?? activeTab.tabId;
      if (!key) return;
      try {
        const payload = await restoreSnapshot(
          key,
          snapshotId,
          activeTab.kind,
          activeTab.sidecar.doc_id
        );
        replaceActiveDocExternally(payload.doc);
        notify("Restored snapshot into editor");
      } catch (e) {
        notify(`Restore failed: ${String(e)}`);
      }
    },
    [activeTab, notify, replaceActiveDocExternally]
  );

  const openSnapshotRedline = useCallback(
    async (snapshot: SnapshotInfo) => {
      if (!activeTab) return;
      const key = isTauriEnv() ? activeTab.path : activeTab.path ?? activeTab.tabId;
      if (!key) return;
      setRedlineSnapshot(snapshot);
      setRedlineDiff(null);
      setRedlineLoading(true);
      try {
        const payload: DocumentPayload =
          activeTab.kind === "screenplay"
            ? { kind: "screenplay", doc: activeTab.doc as ScreenplayDoc }
            : { kind: "novel", doc: activeTab.doc as NovelDoc };
        const diff = await compareSnapshot(
          key,
          snapshot.id,
          payload,
          activeTab.sidecar.doc_id
        );
        setRedlineDiff(diff);
      } catch (e) {
        notify(`Redline compare failed: ${String(e)}`);
        setRedlineSnapshot(null);
      } finally {
        setRedlineLoading(false);
      }
    },
    [activeTab, notify]
  );

  const closeSnapshotRedline = useCallback(() => {
    setRedlineSnapshot(null);
    setRedlineDiff(null);
    setRedlineLoading(false);
  }, []);

  const addBoneyardItem = useCallback(
    (text: string) => {
      if (!activeTab) return;
      const trimmed = text.trim();
      if (!trimmed) return;
      const id = `by-${Date.now().toString(36)}-${Math.floor(Math.random() * 1000)}`;
      if (activeTab.kind === "screenplay") {
        const sp = structuredClone(activeTab.doc as ScreenplayDoc);
        sp.blocks.push({ type: "boneyard", id, text: trimmed });
        replaceActiveDocExternally(sp);
      } else {
        const nv = structuredClone(activeTab.doc as NovelDoc);
        nv.blocks.push({ type: "boneyard", id, text: trimmed });
        replaceActiveDocExternally(nv);
      }
      notify("Stashed in Boneyard");
    },
    [activeTab, notify, replaceActiveDocExternally]
  );

  const updateBoneyardItem = useCallback(
    (blockId: string, text: string) => {
      if (!activeTab) return;
      const trimmed = text.trim();
      if (!trimmed) return;
      if (activeTab.kind === "screenplay") {
        const sp = structuredClone(activeTab.doc as ScreenplayDoc);
        const found = sp.blocks.find((b) => b.id === blockId && b.type === "boneyard");
        if (found && found.type === "boneyard") {
          found.text = trimmed;
          replaceActiveDocExternally(sp);
        }
      } else {
        const nv = structuredClone(activeTab.doc as NovelDoc);
        const found = nv.blocks.find((b) => b.id === blockId && b.type === "boneyard");
        if (found && found.type === "boneyard") {
          found.text = trimmed;
          replaceActiveDocExternally(nv);
        }
      }
    },
    [activeTab, replaceActiveDocExternally]
  );

  const deleteBoneyardItem = useCallback(
    (blockId: string) => {
      if (!activeTab) return;
      if (activeTab.kind === "screenplay") {
        const sp = structuredClone(activeTab.doc as ScreenplayDoc);
        sp.blocks = sp.blocks.filter((b) => b.id !== blockId);
        replaceActiveDocExternally(sp);
      } else {
        const nv = structuredClone(activeTab.doc as NovelDoc);
        nv.blocks = nv.blocks.filter((b) => b.id !== blockId);
        replaceActiveDocExternally(nv);
      }
    },
    [activeTab, replaceActiveDocExternally]
  );

  const toggleSplitMode = useCallback(() => {
    setSplitMode((prev) => (prev === "none" ? "vertical" : "none"));
  }, []);

  const toggleSplitOrientation = useCallback(() => {
    setSplitMode((prev) => (prev === "vertical" ? "horizontal" : "vertical"));
  }, []);

  const updateActiveSidecar = useCallback(
    (updater: (prev: LuminisSidecar) => LuminisSidecar) => {
      if (!activeTabId) return;
      setTabs((prev) =>
        prev.map((t) => {
          if (t.tabId !== activeTabId) return t;
          const nextSidecar = updater(t.sidecar);
          if (t.path) {
            saveSidecar(t.path, nextSidecar).catch(() => {});
          }
          return { ...t, sidecar: nextSidecar };
        })
      );
    },
    [activeTabId]
  );

  const addCodexEntry = useCallback(
    (entry: Omit<CodexEntry, "id">) => {
      updateActiveSidecar((s) => ({
        ...s,
        codex: [
          ...s.codex,
          { ...entry, id: `cx-${Date.now().toString(36)}-${Math.floor(Math.random() * 1000)}` },
        ],
      }));
    },
    [updateActiveSidecar]
  );

  const updateCodexEntry = useCallback(
    (entry: CodexEntry) => {
      updateActiveSidecar((s) => ({
        ...s,
        codex: s.codex.map((e) => (e.id === entry.id ? entry : e)),
      }));
    },
    [updateActiveSidecar]
  );

  const deleteCodexEntry = useCallback(
    (id: string) => {
      updateActiveSidecar((s) => ({
        ...s,
        codex: s.codex.filter((e) => e.id !== id),
      }));
    },
    [updateActiveSidecar]
  );

  const addPlotLane = useCallback(
    (name: string) => {
      const palette = ["#f59e0b", "#ef4444", "#06b6d4", "#ec4899", "#84cc16"];
      updateActiveSidecar((s) => ({
        ...s,
        plot_lanes: [
          ...s.plot_lanes,
          {
            id: `lane-${Date.now().toString(36)}`,
            name,
            color: palette[s.plot_lanes.length % palette.length],
          },
        ],
      }));
    },
    [updateActiveSidecar]
  );

  const toggleCardLane = useCallback(
    (blockId: string, laneId: string) => {
      updateActiveSidecar((s) => {
        const cur = s.card_lanes[blockId] ?? [];
        const next = cur.includes(laneId)
          ? cur.filter((id) => id !== laneId)
          : [...cur, laneId];
        return {
          ...s,
          card_lanes: { ...s.card_lanes, [blockId]: next },
        };
      });
    },
    [updateActiveSidecar]
  );

  const toggleExcludeScene = useCallback(
    (blockId: string) => {
      updateActiveSidecar((s) => {
        const exists = s.excluded_scene_ids.includes(blockId);
        return {
          ...s,
          excluded_scene_ids: exists
            ? s.excluded_scene_ids.filter((id) => id !== blockId)
            : [...s.excluded_scene_ids, blockId],
        };
      });
    },
    [updateActiveSidecar]
  );

  const toggleRevisionMode = useCallback(() => {
    updateActiveSidecar((s) => ({
      ...s,
      revision: { ...s.revision, enabled: !s.revision.enabled },
    }));
  }, [updateActiveSidecar]);

  const selectRevisionSet = useCallback(
    (setId: string) => {
      updateActiveSidecar((s) => ({
        ...s,
        revision: { ...s.revision, active_set_id: setId },
      }));
    },
    [updateActiveSidecar]
  );

  const toggleLockPages = useCallback(() => {
    updateActiveSidecar((s) => ({
      ...s,
      revision: { ...s.revision, pages_locked: !s.revision.pages_locked },
    }));
  }, [updateActiveSidecar]);

  const markBlockRevised = useCallback(
    (blockId: string) => {
      updateActiveSidecar((s) => {
        if (!s.revision.enabled) return s;
        if (s.revision.revised_blocks[blockId] === s.revision.active_set_id) return s;
        return {
          ...s,
          revision: {
            ...s.revision,
            revised_blocks: {
              ...s.revision.revised_blocks,
              [blockId]: s.revision.active_set_id,
            },
          },
        };
      });
    },
    [updateActiveSidecar]
  );

  const toggleOmitScene = useCallback(
    (blockId: string) => {
      updateActiveSidecar((s) => {
        const exists = s.revision.omitted_scene_ids.includes(blockId);
        return {
          ...s,
          revision: {
            ...s.revision,
            omitted_scene_ids: exists
              ? s.revision.omitted_scene_ids.filter((id) => id !== blockId)
              : [...s.revision.omitted_scene_ids, blockId],
          },
        };
      });
    },
    [updateActiveSidecar]
  );

  const updateSessionTarget = useCallback(
    (words: number) => {
      updateActiveSidecar((s) => ({ ...s, session_target_words: words }));
    },
    [updateActiveSidecar]
  );

  const stitchBinderDoc = (
    kind: DocumentKind,
    files: BinderFileEntry[],
    selectedPaths: string[],
    folderName: string
  ): ScreenplayDoc | NovelDoc => {
    const activeFiles = files.filter((f) => selectedPaths.includes(f.path));
    if (kind === "screenplay") {
      const combined = activeFiles.map((f) => f.content).join("\n\n");
      const parsed = parseFountainBrowser(combined);
      if (parsed.title_page.length === 0) {
        parsed.title_page = [{ key: "Title", values: [folderName.toUpperCase()] }];
      }
      return parsed;
    }
    const combined = activeFiles.map((f) => f.content).join("\n\n***\n\n");
    const parsed = parseNovelMarkdownBrowser(combined);
    if (!parsed.metadata.title) parsed.metadata.title = folderName;
    return parsed;
  };

  const openProjectFolder = useCallback(async () => {
    try {
      const res = await pickAndOpenProjectFolder();
      if (!res) return;
      if (res.files.length === 0) {
        notify("No .fountain or .md files found in that folder.");
        return;
      }
      const selectedPaths = res.files.map((f) => f.path);
      const stitched = stitchBinderDoc(res.kind, res.files, selectedPaths, res.folderName);
      const tab: OpenDocumentTab = {
        tabId: nextTabId(),
        path: `${res.folderPath}\\${res.folderName}.${res.kind === "screenplay" ? "fountain" : "md"}`,
        title: `${res.folderName} (Binder)`,
        kind: res.kind,
        doc: stitched,
        dirty: false,
        lastSavedAt: null,
        version: 1,
        sidecar: createDefaultSidecar(),
        binderFolder: res.folderPath,
        binderFiles: res.files,
        selectedBinderPaths: selectedPaths,
      };
      setTabs((prev) => [...prev, tab]);
      setActiveTabId(tab.tabId);
      setViewMode("page");
      notify(`Opened Scrivenings binder (${res.files.length} files)`);
    } catch (e) {
      notify(`Could not open project folder: ${String(e)}`);
    }
  }, [notify]);

  const toggleBinderFile = useCallback(
    (filePath: string) => {
      if (!activeTab?.binderFiles) return;
      const cur = activeTab.selectedBinderPaths ?? [];
      const next = cur.includes(filePath)
        ? cur.length > 1
          ? cur.filter((p) => p !== filePath)
          : cur
        : [...cur, filePath];
      const stitched = stitchBinderDoc(
        activeTab.kind,
        activeTab.binderFiles,
        next,
        activeTab.title.replace(/ \(Binder\)$/, "")
      );
      setTabs((prev) =>
        prev.map((t) =>
          t.tabId === activeTab.tabId
            ? { ...t, selectedBinderPaths: next, doc: stitched, version: t.version + 1 }
            : t
        )
      );
    },
    [activeTab]
  );

  const selectAllBinderFiles = useCallback(() => {
    if (!activeTab?.binderFiles) return;
    const all = activeTab.binderFiles.map((f) => f.path);
    const stitched = stitchBinderDoc(
      activeTab.kind,
      activeTab.binderFiles,
      all,
      activeTab.title.replace(/ \(Binder\)$/, "")
    );
    setTabs((prev) =>
      prev.map((t) =>
        t.tabId === activeTab.tabId
          ? { ...t, selectedBinderPaths: all, doc: stitched, version: t.version + 1 }
          : t
      )
    );
  }, [activeTab]);

  const cycleTheme = useCallback(() => {
    setTheme((prev) => {
      const { palette, mode } = parseThemePref(prev);
      const nextMode = mode === "light" ? "dark" : "light";
      return formatThemePref(palette, nextMode);
    });
  }, []);

  const updateInlineNote = useCallback(
    (blockId: string, oldText: string, newText: string) => {
      if (!activeTab) return;
      const trimmed = newText.trim();
      if (!trimmed) return;
      if (activeTab.kind === "screenplay") {
        const sp = structuredClone(activeTab.doc as ScreenplayDoc);
        for (const b of sp.blocks) {
          if (b.id === blockId && "runs" in b) {
            const noteRun = b.runs.find((r) => r.kind === "note" && r.text === oldText);
            if (noteRun && noteRun.kind === "note") noteRun.text = trimmed;
          } else if (b.type === "dual_dialogue") {
            for (const col of [b.left, b.right]) {
              for (const cb of col) {
                if ((cb.id === blockId || b.id === blockId) && "runs" in cb) {
                  const nr = cb.runs.find((r) => r.kind === "note" && r.text === oldText);
                  if (nr && nr.kind === "note") nr.text = trimmed;
                }
              }
            }
          }
        }
        replaceActiveDocExternally(sp);
      } else {
        const nv = structuredClone(activeTab.doc as NovelDoc);
        for (const b of nv.blocks) {
          if (b.id === blockId && "runs" in b) {
            const nr = b.runs.find((r) => r.kind === "note" && r.text === oldText);
            if (nr && nr.kind === "note") nr.text = trimmed;
          }
        }
        replaceActiveDocExternally(nv);
      }
      setSelectedNoteKey(`${blockId}::${trimmed}`);
    },
    [activeTab, replaceActiveDocExternally]
  );

  const deleteInlineNote = useCallback(
    (blockId: string, noteText: string) => {
      if (!activeTab) return;
      if (activeTab.kind === "screenplay") {
        const sp = structuredClone(activeTab.doc as ScreenplayDoc);
        for (const b of sp.blocks) {
          if (b.id === blockId && "runs" in b) {
            const idx = b.runs.findIndex((r) => r.kind === "note" && r.text === noteText);
            if (idx >= 0) b.runs.splice(idx, 1);
          } else if (b.type === "dual_dialogue") {
            for (const col of [b.left, b.right]) {
              for (const cb of col) {
                if ((cb.id === blockId || b.id === blockId) && "runs" in cb) {
                  const idx = cb.runs.findIndex(
                    (r) => r.kind === "note" && r.text === noteText
                  );
                  if (idx >= 0) cb.runs.splice(idx, 1);
                }
              }
            }
          }
        }
        replaceActiveDocExternally(sp);
      } else {
        const nv = structuredClone(activeTab.doc as NovelDoc);
        for (const b of nv.blocks) {
          if (b.id === blockId && "runs" in b) {
            const idx = b.runs.findIndex((r) => r.kind === "note" && r.text === noteText);
            if (idx >= 0) b.runs.splice(idx, 1);
          }
        }
        replaceActiveDocExternally(nv);
      }
      setSelectedNoteKey(null);
    },
    [activeTab, replaceActiveDocExternally]
  );

  const addScreenplaySceneCard = useCallback(
    (afterSceneBlockId?: string): string | null => {
      if (!activeTab || activeTab.kind !== "screenplay") return null;
      const sp = structuredClone(activeTab.doc as ScreenplayDoc);
      const sceneCount = sp.blocks.filter((b) => b.type === "scene_heading").length;
      const newHeadingId = `sb-${Date.now().toString(36)}-h`;
      const newBlocks: ScreenplayBlock[] = [
        { type: "synopsis", id: `syn-${Date.now().toString(36)}`, text: "" },
        {
          type: "scene_heading",
          id: newHeadingId,
          runs: [{ kind: "text", text: "INT. NEW SCENE - DAY" }],
          scene_number: String(sceneCount + 1),
        },
        {
          type: "action",
          id: `sb-${Date.now().toString(36)}-a`,
          runs: [{ kind: "text", text: "" }],
        },
      ];

      if (afterSceneBlockId) {
        const idx = sp.blocks.findIndex((b) => b.id === afterSceneBlockId);
        if (idx >= 0) {
          let endIdx = idx + 1;
          while (
            endIdx < sp.blocks.length &&
            sp.blocks[endIdx].type !== "scene_heading" &&
            sp.blocks[endIdx].type !== "section"
          ) {
            endIdx += 1;
          }
          if (endIdx > 0 && sp.blocks[endIdx - 1].type === "synopsis") {
            endIdx -= 1;
          }
          sp.blocks.splice(endIdx, 0, ...newBlocks);
          replaceActiveDocExternally(sp);
          return newHeadingId;
        }
      }

      sp.blocks.push(...newBlocks);
      replaceActiveDocExternally(sp);
      return newHeadingId;
    },
    [activeTab, replaceActiveDocExternally]
  );

  const updateScreenplaySceneHeading = useCallback(
    (sceneBlockId: string, headingText: string) => {
      if (!activeTab || activeTab.kind !== "screenplay") return;
      const sp = structuredClone(activeTab.doc as ScreenplayDoc);
      const block = sp.blocks.find((b) => b.id === sceneBlockId);
      if (block && block.type === "scene_heading") {
        block.runs = [{ kind: "text", text: headingText.toUpperCase() }];
        replaceActiveDocExternally(sp);
      }
    },
    [activeTab, replaceActiveDocExternally]
  );

  const deleteScreenplaySceneCard = useCallback(
    (sceneBlockId: string) => {
      if (!activeTab || activeTab.kind !== "screenplay") return;
      const sp = structuredClone(activeTab.doc as ScreenplayDoc);
      const idx = sp.blocks.findIndex((b) => b.id === sceneBlockId);
      if (idx < 0) return;
      let start = idx;
      if (start > 0 && sp.blocks[start - 1].type === "synopsis") start -= 1;
      let end = idx + 1;
      while (
        end < sp.blocks.length &&
        sp.blocks[end].type !== "scene_heading" &&
        sp.blocks[end].type !== "section"
      ) {
        end += 1;
      }
      if (end < sp.blocks.length && end > start && sp.blocks[end - 1].type === "synopsis") {
        end -= 1;
      }
      sp.blocks.splice(start, end - start);
      if (sp.blocks.length === 0) {
        sp.blocks.push({
          type: "action",
          id: `sb-${Date.now().toString(36)}`,
          runs: [{ kind: "text", text: "" }],
        });
      }
      replaceActiveDocExternally(sp);
    },
    [activeTab, replaceActiveDocExternally]
  );

  const renumberScreenplayScenes = useCallback(() => {
    if (!activeTab || activeTab.kind !== "screenplay") return;
    const sp = structuredClone(activeTab.doc as ScreenplayDoc);
    let num = 1;
    for (const b of sp.blocks) {
      if (b.type === "scene_heading") {
        b.scene_number = String(num);
        num += 1;
      }
    }
    replaceActiveDocExternally(sp);
    notify(`Renumbered ${num - 1} scenes`);
  }, [activeTab, notify, replaceActiveDocExternally]);

  const addNovelCard = useCallback(
    (cardKind: "chapter" | "scene", afterBlockId?: string): string | null => {
      if (!activeTab || activeTab.kind !== "novel") return null;
      const nv = structuredClone(activeTab.doc as NovelDoc);
      const count = nv.blocks.filter((b) =>
        cardKind === "chapter"
          ? b.type === "chapter_heading"
          : b.type === "scene_heading"
      ).length;
      const newId = `nb-${Date.now().toString(36)}-h`;
      const heading: NovelBlock =
        cardKind === "chapter"
          ? {
              type: "chapter_heading",
              id: newId,
              text: `Chapter ${count + 1}`,
              synopsis: "",
            }
          : {
              type: "scene_heading",
              id: newId,
              text: `Scene ${count + 1}`,
              synopsis: "",
            };
      const blankPara: NovelBlock = {
        type: "paragraph",
        id: `nb-${Date.now().toString(36)}-p`,
        runs: [{ kind: "text", text: "" }],
      };

      if (afterBlockId) {
        const idx = nv.blocks.findIndex((b) => b.id === afterBlockId);
        if (idx >= 0) {
          const isChap = nv.blocks[idx].type === "chapter_heading";
          let endIdx = idx + 1;
          while (endIdx < nv.blocks.length) {
            const t = nv.blocks[endIdx].type;
            if (cardKind === "chapter" && isChap && t === "chapter_heading") break;
            if (
              (cardKind === "scene" || !isChap) &&
              (t === "chapter_heading" || t === "scene_heading")
            ) {
              break;
            }
            endIdx += 1;
          }
          nv.blocks.splice(endIdx, 0, heading, blankPara);
          replaceActiveDocExternally(nv);
          return newId;
        }
      }

      nv.blocks.push(heading, blankPara);
      replaceActiveDocExternally(nv);
      return newId;
    },
    [activeTab, replaceActiveDocExternally]
  );

  const updateNovelHeadingTitle = useCallback(
    (blockId: string, title: string) => {
      if (!activeTab || activeTab.kind !== "novel") return;
      const nv = structuredClone(activeTab.doc as NovelDoc);
      const block = nv.blocks.find((b) => b.id === blockId);
      if (
        block &&
        (block.type === "chapter_heading" || block.type === "scene_heading")
      ) {
        block.text = title;
        replaceActiveDocExternally(nv);
      }
    },
    [activeTab, replaceActiveDocExternally]
  );

  const deleteNovelCard = useCallback(
    (blockId: string) => {
      if (!activeTab || activeTab.kind !== "novel") return;
      const nv = structuredClone(activeTab.doc as NovelDoc);
      const idx = nv.blocks.findIndex((b) => b.id === blockId);
      if (idx < 0) return;
      const isChapter = nv.blocks[idx].type === "chapter_heading";
      let endIdx = idx + 1;
      while (endIdx < nv.blocks.length) {
        const t = nv.blocks[endIdx].type;
        if (isChapter && t === "chapter_heading") break;
        if (!isChapter && (t === "chapter_heading" || t === "scene_heading")) break;
        endIdx += 1;
      }
      nv.blocks.splice(idx, endIdx - idx);
      if (nv.blocks.length === 0) {
        nv.blocks.push({
          type: "paragraph",
          id: `nb-${Date.now().toString(36)}`,
          runs: [{ kind: "text", text: "" }],
        });
      }
      replaceActiveDocExternally(nv);
    },
    [activeTab, replaceActiveDocExternally]
  );

  return {
    tabs,
    activeTab,
    activeTabId,
    setActiveTabId,
    viewMode,
    setViewMode,
    novelLayout,
    setNovelLayout,
    paperSize,
    setPaperSize,
    showSceneNumbers,
    setShowSceneNumbers,
    autoContd,
    setAutoContd,
    ghostSuggestions,
    setGhostSuggestions,
    spellCheck,
    setSpellCheck,
    dropCaps,
    setDropCaps,
    theme,
    setTheme,
    cycleTheme,
    typewriterMode,
    setTypewriterMode,
    focusMode,
    setFocusMode,
    whitePages,
    setWhitePages,
    leftSidebarOpen,
    setLeftSidebarOpen,
    rightSidebarOpen,
    setRightSidebarOpen,
    inspectorTab,
    setInspectorTab,
    selectedNoteKey,
    setSelectedNoteKey,
    findOpen,
    setFindOpen,
    paletteOpen,
    setPaletteOpen,
    exportOpen,
    setExportOpen,
    splitMode,
    setSplitMode,
    toggleSplitMode,
    toggleSplitOrientation,
    splitContentMode,
    setSplitContentMode,
    splitTabId,
    setSplitTabId,
    redlineSnapshot,
    redlineDiff,
    redlineLoading,
    openSnapshotRedline,
    closeSnapshotRedline,
    isolatedCharacter,
    setIsolatedCharacter,
    sessionWordsDelta,
    addCodexEntry,
    updateCodexEntry,
    deleteCodexEntry,
    addPlotLane,
    toggleCardLane,
    toggleExcludeScene,
    toggleRevisionMode,
    selectRevisionSet,
    toggleLockPages,
    markBlockRevised,
    toggleOmitScene,
    updateSessionTarget,
    openProjectFolder,
    toggleBinderFile,
    selectAllBinderFiles,
    toast,
    notify,
    screenplayReports,
    novelReports,
    snapshots,
    recentFiles,
    openNewDoc,
    openNewTemplate,
    openSampleDoc,
    openFromDisk,
    importDocxFromDisk,
    importFdxFromDisk,
    openRecent,
    saveActiveDoc,
    closeTab,
    updateActiveDocFromEditor,
    replaceActiveDocExternally,
    updateScreenplaySynopsis,
    updateNovelSynopsis,
    reorderScreenplayScene,
    reorderNovelSection,
    takeManualSnapshot,
    restoreTabSnapshot,
    addBoneyardItem,
    updateBoneyardItem,
    deleteBoneyardItem,
    updateInlineNote,
    deleteInlineNote,
    addScreenplaySceneCard,
    updateScreenplaySceneHeading,
    deleteScreenplaySceneCard,
    renumberScreenplayScenes,
    addNovelCard,
    updateNovelHeadingTitle,
    deleteNovelCard,
  };
}
