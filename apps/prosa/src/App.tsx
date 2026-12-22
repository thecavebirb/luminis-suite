import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { CommandPalette, PaletteCommand } from "./components/CommandPalette";
import { FindReplaceBar } from "./components/FindReplaceBar";
import { FormattingToolbar } from "./components/FormattingToolbar";
import { HeaderBar } from "./components/HeaderBar";
import { IndexCardsView } from "./components/IndexCardsView";
import { InspectorSidebar } from "./components/InspectorSidebar";
import { NavigatorSidebar } from "./components/NavigatorSidebar";
import { NewFileModal } from "./components/NewFileModal";
import { PanelEditor } from "./components/PanelEditor";
import { SplitReferencePane } from "./components/SplitReferencePane";
import { StatusBar } from "./components/StatusBar";
import type { StudioSettingsSection } from "./components/StudioSettingsModal";
import { UpdateBanner } from "./components/UpdateBanner";
import { WelcomeView } from "./components/WelcomeView";
import { useAppUpdater } from "./hooks/useAppUpdater";

const CharacterIsolationModal = lazy(() =>
  import("./components/CharacterIsolationModal").then((m) => ({
    default: m.CharacterIsolationModal,
  }))
);
const CoverEditorView = lazy(() =>
  import("./components/CoverEditorView").then((m) => ({
    default: m.CoverEditorView,
  }))
);
const ExportModal = lazy(() =>
  import("./components/ExportModal").then((m) => ({ default: m.ExportModal }))
);
const InsightsModal = lazy(() =>
  import("./components/InsightsModal").then((m) => ({ default: m.InsightsModal }))
);
const RedlineModal = lazy(() =>
  import("./components/RedlineModal").then((m) => ({ default: m.RedlineModal }))
);
const StudioSettingsModal = lazy(() =>
  import("./components/StudioSettingsModal").then((m) => ({
    default: m.StudioSettingsModal,
  }))
);
import { isTauriEnv } from "./bridge/tauriBridge";
import {
  CommonEditorHandle,
  EditorFormatState,
  EMPTY_FORMAT_STATE,
} from "./editor/shared/editorHandle";
import { NovelEditor, NovelEditorHandle } from "./editor/novel/NovelEditor";
import { NovelElementType } from "./editor/novel/schema";
import {
  PanelScriptEditor,
  PanelScriptEditorHandle,
} from "./editor/panel/PanelScriptEditor";
import { PanelElementType } from "./editor/panel/schema";
import {
  ScreenplayEditor,
  ScreenplayEditorHandle,
} from "./editor/screenplay/ScreenplayEditor";
import { ScreenplayElementType } from "./editor/screenplay/schema";
import { useWorkspaceStore } from "./store/useWorkspaceStore";
import {
  getScriptFormatFromDoc,
  setScriptFormatOnDoc,
} from "./samples/formatTemplates";
import { NovelDoc, PanelScriptDoc, ScreenplayDoc } from "./types/luminis";

export function App() {
  const store = useWorkspaceStore();
  const screenplayRef = useRef<ScreenplayEditorHandle | null>(null);
  const novelRef = useRef<NovelEditorHandle | null>(null);
  const panelRef = useRef<PanelScriptEditorHandle | null>(null);

  const [activeSpEl, setActiveSpEl] = useState<ScreenplayElementType>("action");
  const [activeNvEl, setActiveNvEl] = useState<NovelElementType>("paragraph");
  const [activePnEl, setActivePnEl] = useState<PanelElementType>("panel");
  const [formatState, setFormatState] = useState<EditorFormatState>(EMPTY_FORMAT_STATE);
  const [activePage, setActivePage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [searchCount, setSearchCount] = useState(0);
  const [searchIdx, setSearchIdx] = useState(-1);
  const [newFileModalOpen, setNewFileModalOpen] = useState(false);
  const [insightsOpen, setInsightsOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsSection, setSettingsSection] = useState<StudioSettingsSection>("writing");
  const [sprintRunning, setSprintRunning] = useState(false);
  const [sprintSeconds, setSprintSeconds] = useState(15 * 60);

  const updater = useAppUpdater({
    appId: "prosa",
    appName: "Luminis Prosa",
    fallbackVersion: "0.2.2",
  });

  const getActiveEditor = (): CommonEditorHandle | null => {
    if (!activeTab) return null;
    if (activeTab.kind === "screenplay") return screenplayRef.current;
    if (activeTab.kind === "panel") return panelRef.current;
    return novelRef.current;
  };

  useEffect(() => {
    if (!sprintRunning) return;
    const timer = window.setInterval(() => {
      setSprintSeconds((prev) => {
        if (prev <= 1) {
          setSprintRunning(false);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [sprintRunning]);

  const openSettingsAt = (sec: StudioSettingsSection) => {
    setSettingsSection(sec);
    setSettingsOpen(true);
  };

  const handleCheckUpdates = () => {
    openSettingsAt("updates");
    void updater.checkNow({ silent: false, showBanner: false });
  };

  const activeTab = store.activeTab;

  // Global keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      if (!mod) return;
      const key = e.key.toLowerCase();
      if (key === "k") {
        e.preventDefault();
        store.setPaletteOpen((v) => !v);
      } else if (key === ",") {
        e.preventDefault();
        openSettingsAt("writing");
      } else if (key === "f") {
        if (activeTab) {
          e.preventDefault();
          store.setFindOpen(true);
        }
      } else if (key === "s") {
        if (activeTab) {
          e.preventDefault();
          store.saveActiveDoc();
        }
      } else if (key === "o") {
        e.preventDefault();
        store.openFromDisk();
      } else if (key === "\\") {
        if (activeTab) {
          e.preventDefault();
          store.toggleSplitMode();
        }
      } else if (key === "x" && e.shiftKey) {
        if (activeTab && store.viewMode === "page") {
          const cut = getActiveEditor()?.cutSelectionToText();
          if (cut) {
            e.preventDefault();
            store.addBoneyardItem(cut);
            store.setRightSidebarOpen(true);
            store.setInspectorTab("boneyard");
          }
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activeTab, store]);

  const handleOpenNote = (blockId: string, noteText: string) => {
    store.setRightSidebarOpen(true);
    store.setInspectorTab("notes");
    store.setSelectedNoteKey(`${blockId}::${noteText}`);
  };

  const jumpToBlock = (blockId: string) => {
    const runJump = () => {
      getActiveEditor()?.jumpToBlockId(blockId);
      const el = document.querySelector(`[data-block-id="${CSS.escape(blockId)}"]`);
      el?.scrollIntoView({ block: "center", behavior: "auto" });
    };

    if (store.viewMode !== "page") {
      store.setViewMode("page");
      setTimeout(runJump, 80);
      return;
    }
    runJump();
  };

  const paletteCommands: PaletteCommand[] = useMemo(() => {
    const base: PaletteCommand[] = [
      {
        id: "new-script",
        label: "New Screenplay (.fountain)",
        run: () => store.openNewDoc("screenplay"),
      },
      {
        id: "new-novel",
        label: "New Novel (.md)",
        run: () => store.openNewDoc("novel"),
      },
      {
        id: "sample-script",
        label: "Open Sample Screenplay (The Lighthouse Keeper)",
        run: () => store.openSampleDoc("screenplay"),
      },
      {
        id: "sample-novel",
        label: "Open Sample Novel (Glass Harbor)",
        run: () => store.openSampleDoc("novel"),
      },
      {
        id: "open-file",
        label: "Open File (.fountain / .md / .fdx / .docx)",
        shortcut: "Ctrl+O",
        run: () => store.openFromDisk(),
      },
      {
        id: "import-docx",
        label: "Import Word Document (.docx)",
        run: () => store.importDocxFromDisk(),
      },
      {
        id: "open-folder-binder",
        label: "Open Project Folder (Binder / Scrivenings)",
        run: () => store.openProjectFolder(),
      },
      {
        id: "theme-daylight",
        label: "Theme: Default Light",
        run: () => store.setTheme("default:light"),
      },
      {
        id: "theme-sepia",
        label: "Theme: Sepia Ink",
        run: () => store.setTheme("sepia-ink:light"),
      },
      {
        id: "theme-dark",
        label: "Theme: Default Dark",
        run: () => store.setTheme("default:dark"),
      },
      {
        id: "check-updates",
        label: "Check for Updates (GitHub Releases)",
        run: () => handleCheckUpdates(),
      },
    ];

    if (activeTab) {
      base.push(
        {
          id: "save",
          label: "Save Document",
          shortcut: "Ctrl+S",
          run: () => store.saveActiveDoc(),
        },
        {
          id: "export",
          label: "Export (PDF / FDX / EPUB / DOCX)...",
          run: () => store.setExportOpen(true),
        },
        {
          id: "view-toggle",
          label:
            store.viewMode === "page"
              ? "Switch to Index Cards View"
              : "Switch to Page View",
          run: () =>
            store.setViewMode(store.viewMode === "page" ? "cards" : "page"),
        },
        {
          id: "view-cover",
          label:
            activeTab.kind === "screenplay"
              ? "Switch to Title Page Editor"
              : "Switch to Cover Designer",
          run: () => store.setViewMode("cover"),
        },
        {
          id: "toggle-typewriter",
          label: "Toggle Typewriter Mode",
          run: () => store.setTypewriterMode((v) => !v),
        },
        {
          id: "toggle-focus",
          label: "Toggle Focus Mode",
          run: () => store.setFocusMode((v) => !v),
        },
        {
          id: "toggle-white-pages",
          label: store.whitePages
            ? "White Pages: Off (Match Theme)"
            : "Keep Pages White (Paper Sheet)",
          run: () => store.setWhitePages((v) => !v),
        },
        {
          id: "open-insights",
          label: "Open Manuscript Insights (Reports, Pacing & Echoes)",
          run: () => setInsightsOpen(true),
        },
        {
          id: "open-studio-settings",
          label: "Open Studio & Document Controls",
          run: () => openSettingsAt("writing"),
        },
        {
          id: "toggle-split",
          label:
            store.splitMode === "none"
              ? "Open Split Editor Pane"
              : "Close Split Editor Pane",
          shortcut: "Ctrl+\\",
          run: () => store.toggleSplitMode(),
        },
        {
          id: "cut-to-boneyard",
          label: "Cut Selection to Boneyard",
          shortcut: "Ctrl+Shift+X",
          run: () => {
            const cut =
              activeTab.kind === "screenplay"
                ? screenplayRef.current?.cutSelectionToText()
                : novelRef.current?.cutSelectionToText();
            if (cut) {
              store.addBoneyardItem(cut);
              store.setRightSidebarOpen(true);
              store.setInspectorTab("boneyard");
            } else {
              store.notify("Select text in the editor first to send it to the Boneyard.");
            }
          },
        },
        {
          id: "find",
          label: "Find & Replace",
          shortcut: "Ctrl+F",
          run: () => store.setFindOpen(true),
        }
      );

      if (activeTab.kind === "screenplay") {
        base.push(
          {
            id: "dual-dialogue",
            label: "Toggle Dual Dialogue",
            shortcut: "Ctrl+Shift+D",
            run: () => screenplayRef.current?.toggleDualDialogue(),
          },
          {
            id: "toggle-revision-mode",
            label: activeTab.sidecar.revision.enabled
              ? "Disable Revision Mode"
              : "Enable Revision Mode (Change Bars)",
            run: () => store.toggleRevisionMode(),
          },
          {
            id: "paper-toggle",
            label: "Switch Paper Size (US Letter / A4)",
            run: () =>
              store.setPaperSize((p) => (p === "us_letter" ? "a4" : "us_letter")),
          }
        );
      } else {
        base.push(
          {
            id: "layout-book",
            label: "Novel Layout: Trade Book (6×9)",
            run: () => store.setNovelLayout("book"),
          },
          {
            id: "layout-shunn",
            label: "Novel Layout: Shunn Standard Manuscript",
            run: () => store.setNovelLayout("shunn"),
          },
          {
            id: "layout-flow",
            label: "Novel Layout: Pageless Flow",
            run: () => store.setNovelLayout("flow"),
          },
          {
            id: "insert-break",
            label: "Insert Scene Break (* * *)",
            shortcut: "Ctrl+Shift+B",
            run: () => novelRef.current?.insertSceneBreak(),
          }
        );
      }
    }

    return base;
  }, [activeTab, store]);

  return (
    <div className="app-shell">
      <HeaderBar
        tabs={store.tabs}
        activeTab={activeTab}
        viewMode={store.viewMode}
        splitActive={store.splitMode !== "none"}
        leftSidebarOpen={store.leftSidebarOpen}
        rightSidebarOpen={store.rightSidebarOpen}
        updateAvailable={updater.status === "available"}
        onSelectTab={store.setActiveTabId}
        onCloseTab={store.closeTab}
        onOpenNewModal={() => setNewFileModalOpen(true)}
        onViewModeChange={store.setViewMode}
        onToggleSplit={store.toggleSplitMode}
        onOpenInsights={() => setInsightsOpen(true)}
        onOpenSettings={() =>
          openSettingsAt(updater.status === "available" && !activeTab ? "updates" : "writing")
        }
        onToggleLeftSidebar={() => store.setLeftSidebarOpen((v) => !v)}
        onToggleRightSidebar={() => store.setRightSidebarOpen((v) => !v)}
        onOpenExport={() => store.setExportOpen(true)}
      />

      {!activeTab ? (
        <WelcomeView
          recentFiles={store.recentFiles}
          onNewDoc={store.openNewDoc}
          onOpenAllFormats={() => setNewFileModalOpen(true)}
          onOpenSample={store.openSampleDoc}
          onOpenFile={store.openFromDisk}
          onOpenFolder={store.openProjectFolder}
          onImportFdx={store.importFdxFromDisk}
          onImportDocx={store.importDocxFromDisk}
          onOpenRecent={store.openRecent}
        />
      ) : (
        <>
          <div className="workspace-body">
            {store.leftSidebarOpen && (
              <NavigatorSidebar
                kind={activeTab.kind}
                screenplayReports={store.screenplayReports}
                novelReports={store.novelReports}
                panelDoc={
                  activeTab.kind === "panel" ? (activeTab.doc as PanelScriptDoc) : null
                }
                binderFolder={activeTab.binderFolder}
                binderFiles={activeTab.binderFiles}
                selectedBinderPaths={activeTab.selectedBinderPaths}
                onOpenProjectFolder={store.openProjectFolder}
                onToggleBinderFile={store.toggleBinderFile}
                onSelectAllBinderFiles={store.selectAllBinderFiles}
                onJumpToBlock={jumpToBlock}
                onReorderScreenplayScene={store.reorderScreenplayScene}
                onReorderNovelSection={store.reorderNovelSection}
              />
            )}

            <main
              className={`editor-stage ${
                store.splitMode !== "none" ? `split-${store.splitMode}` : ""
              }`}
            >
              <div className="editor-primary-pane">
              {store.viewMode === "page" && (
                <FormattingToolbar
                  kind={activeTab.kind}
                  panelDoc={
                    activeTab.kind === "panel" ? (activeTab.doc as PanelScriptDoc) : null
                  }
                  activeScreenplayElement={activeSpEl}
                  activeNovelElement={activeNvEl}
                  activePanelElement={activePnEl}
                  formatState={formatState}
                  findOpen={store.findOpen}
                  onUndo={() => getActiveEditor()?.undo()}
                  onRedo={() => getActiveEditor()?.redo()}
                  onToggleMark={(mark) => getActiveEditor()?.toggleInlineMark(mark)}
                  onSelectScreenplayElement={(t) =>
                    screenplayRef.current?.setElementType(t)
                  }
                  onSelectNovelElement={(t) => novelRef.current?.setElementType(t)}
                  onSelectPanelElement={(t) => panelRef.current?.setElementType(t)}
                  onToggleDualDialogue={() =>
                    screenplayRef.current?.toggleDualDialogue()
                  }
                  onInsertSceneBreak={() => novelRef.current?.insertSceneBreak()}
                  onCutToBoneyard={() => {
                    const cut = getActiveEditor()?.cutSelectionToText();
                    if (cut) {
                      store.addBoneyardItem(cut);
                      store.setRightSidebarOpen(true);
                      store.setInspectorTab("boneyard");
                    } else {
                      store.notify(
                        "Select text in the editor first to send it to the Boneyard."
                      );
                    }
                  }}
                  onToggleFind={() => store.setFindOpen((v) => !v)}
                />
              )}

              <FindReplaceBar
                open={store.findOpen}
                matchCount={searchCount}
                activeMatchIndex={searchIdx}
                onSearch={(q, cs) => getActiveEditor()?.setSearch(q, cs)}
                onStep={(d) => getActiveEditor()?.stepSearch(d)}
                onReplaceOne={(rep) => getActiveEditor()?.replaceOne(rep)}
                onReplaceAll={(rep) => getActiveEditor()?.replaceAll(rep)}
                onClose={() => store.setFindOpen(false)}
              />

              {store.viewMode === "cover" ? (
                <Suspense fallback={null}>
                  <CoverEditorView
                    kind={activeTab.kind}
                    doc={activeTab.doc}
                    paperSize={store.paperSize}
                    onUpdateScreenplayTitlePage={(entries) => {
                      const sp = activeTab.doc as ScreenplayDoc;
                      store.replaceActiveDocExternally({
                        ...sp,
                        title_page: entries,
                      });
                    }}
                    onUpdateNovelMetadata={(meta) => {
                      const nv = activeTab.doc as NovelDoc;
                      store.replaceActiveDocExternally({
                        ...nv,
                        metadata: meta,
                      });
                    }}
                    onUpdatePanelDoc={(nextPanel) => {
                      store.replaceActiveDocExternally(nextPanel);
                    }}
                    onNotify={store.notify}
                  />
                </Suspense>
              ) : store.viewMode === "cards" && activeTab.kind === "panel" ? (
                <div className="editor-scroll">
                  <PanelEditor
                    doc={activeTab.doc as PanelScriptDoc}
                    onDocChange={store.replaceActiveDocExternally}
                  />
                </div>
              ) : store.viewMode === "cards" ? (
                <IndexCardsView
                  kind={activeTab.kind}
                  screenplayReports={store.screenplayReports}
                  novelReports={store.novelReports}
                  plotLanes={activeTab.sidecar.plot_lanes}
                  cardLanes={activeTab.sidecar.card_lanes}
                  omittedSceneIds={activeTab.sidecar.revision.omitted_scene_ids}
                  onAddPlotLane={store.addPlotLane}
                  onToggleCardLane={store.toggleCardLane}
                  onToggleOmitScene={store.toggleOmitScene}
                  onUpdateSynopsis={(id, text) => {
                    if (activeTab.kind === "screenplay") {
                      store.updateScreenplaySynopsis(id, text);
                    } else {
                      store.updateNovelSynopsis(id, text);
                    }
                  }}
                  onUpdateScreenplayHeading={store.updateScreenplaySceneHeading}
                  onUpdateNovelTitle={store.updateNovelHeadingTitle}
                  onAddScreenplayScene={store.addScreenplaySceneCard}
                  onDeleteScreenplayScene={store.deleteScreenplaySceneCard}
                  onRenumberScreenplayScenes={store.renumberScreenplayScenes}
                  onAddNovelCard={store.addNovelCard}
                  onDeleteNovelCard={store.deleteNovelCard}
                  onReorderScreenplayScene={store.reorderScreenplayScene}
                  onReorderNovelSection={store.reorderNovelSection}
                  onOpenCardInPage={jumpToBlock}
                />
              ) : (
                <div className="editor-scroll">
                  {activeTab.kind === "screenplay" ? (
                    <ScreenplayEditor
                      ref={screenplayRef}
                      tabId={activeTab.tabId}
                      doc={activeTab.doc as ScreenplayDoc}
                      version={activeTab.version}
                      paperSize={store.paperSize}
                      scriptFormat={getScriptFormatFromDoc(activeTab.doc as ScreenplayDoc)}
                      showSceneNumbers={store.showSceneNumbers}
                      ghostSuggestions={store.ghostSuggestions}
                      spellCheck={store.spellCheck}
                      focusMode={store.focusMode}
                      typewriterMode={store.typewriterMode}
                      revisionState={activeTab.sidecar.revision}
                      onDocChange={store.updateActiveDocFromEditor}
                      onBlockEdited={store.markBlockRevised}
                      onActiveElementChange={setActiveSpEl}
                      onFormatStateChange={setFormatState}
                      onPaginationChange={(total, active) => {
                        setTotalPages(total);
                        setActivePage(active);
                      }}
                      onNoteClick={handleOpenNote}
                      onSearchCountsChange={(c, idx) => {
                        setSearchCount(c);
                        setSearchIdx(idx);
                      }}
                    />
                  ) : activeTab.kind === "panel" ? (
                    <PanelScriptEditor
                      ref={panelRef}
                      tabId={activeTab.tabId}
                      doc={activeTab.doc as PanelScriptDoc}
                      version={activeTab.version}
                      paperSize={store.paperSize}
                      spellCheck={store.spellCheck}
                      focusMode={store.focusMode}
                      typewriterMode={store.typewriterMode}
                      onDocChange={store.updateActiveDocFromEditor}
                      onActiveElementChange={setActivePnEl}
                      onFormatStateChange={setFormatState}
                      onPaginationChange={(total, active) => {
                        setTotalPages(total);
                        setActivePage(active);
                      }}
                      onSearchCountsChange={(c, idx) => {
                        setSearchCount(c);
                        setSearchIdx(idx);
                      }}
                    />
                  ) : (
                    <NovelEditor
                      ref={novelRef}
                      tabId={activeTab.tabId}
                      doc={activeTab.doc as NovelDoc}
                      version={activeTab.version}
                      layout={store.novelLayout}
                      dropCaps={store.dropCaps}
                      spellCheck={store.spellCheck}
                      focusMode={store.focusMode}
                      typewriterMode={store.typewriterMode}
                      onDocChange={store.updateActiveDocFromEditor}
                      onActiveElementChange={setActiveNvEl}
                      onFormatStateChange={setFormatState}
                      onTotalPagesChange={(total) => {
                        setTotalPages(total);
                        setActivePage(1);
                      }}
                      onNoteClick={handleOpenNote}
                      onSearchCountsChange={(c, idx) => {
                        setSearchCount(c);
                        setSearchIdx(idx);
                      }}
                    />
                  )}
                </div>
              )}
              </div>

              {store.splitMode !== "none" && (
                <SplitReferencePane
                  splitMode={store.splitMode}
                  contentMode={store.splitContentMode}
                  splitTabId={store.splitTabId}
                  activeTab={activeTab}
                  tabs={store.tabs}
                  screenplayReports={store.screenplayReports}
                  novelReports={store.novelReports}
                  onChangeContentMode={store.setSplitContentMode}
                  onChangeSplitTabId={store.setSplitTabId}
                  onToggleOrientation={store.toggleSplitOrientation}
                  onClose={() => store.setSplitMode("none")}
                  onJumpToBlock={jumpToBlock}
                  onSwitchToTab={store.setActiveTabId}
                  onUpdateSynopsis={(id, text) => {
                    if (activeTab.kind === "screenplay") {
                      store.updateScreenplaySynopsis(id, text);
                    } else {
                      store.updateNovelSynopsis(id, text);
                    }
                  }}
                  onUpdateScreenplayHeading={store.updateScreenplaySceneHeading}
                  onUpdateNovelTitle={store.updateNovelHeadingTitle}
                  onAddScreenplayScene={store.addScreenplaySceneCard}
                  onDeleteScreenplayScene={store.deleteScreenplaySceneCard}
                  onRenumberScreenplayScenes={store.renumberScreenplayScenes}
                  onAddNovelCard={store.addNovelCard}
                  onDeleteNovelCard={store.deleteNovelCard}
                  onReorderScreenplayScene={store.reorderScreenplayScene}
                  onReorderNovelSection={store.reorderNovelSection}
                />
              )}
            </main>

            {store.rightSidebarOpen && (
              <InspectorSidebar
                kind={activeTab.kind}
                tab={store.inspectorTab}
                doc={activeTab.doc}
                hasDiskPath={Boolean(activeTab.path) || !isTauriEnv()}
                screenplayReports={store.screenplayReports}
                novelReports={store.novelReports}
                snapshots={store.snapshots}
                selectedNoteKey={store.selectedNoteKey}
                onTabChange={store.setInspectorTab}
                onUpdateScreenplayTitlePage={(entries) => {
                  const sp = activeTab.doc as ScreenplayDoc;
                  store.replaceActiveDocExternally({
                    ...sp,
                    title_page: entries,
                  });
                }}
                onUpdateNovelMetadata={(meta) => {
                  const nv = activeTab.doc as NovelDoc;
                  store.replaceActiveDocExternally({
                    ...nv,
                    metadata: meta,
                  });
                }}
                onUpdatePanelDoc={(nextPanel) => {
                  store.replaceActiveDocExternally(nextPanel);
                }}
                onJumpToBlock={jumpToBlock}
                onInsertNote={(text) => {
                  if (activeTab.kind === "screenplay") {
                    screenplayRef.current?.insertNote(text);
                  } else {
                    novelRef.current?.insertNote(text);
                  }
                }}
                onUpdateNote={store.updateInlineNote}
                onDeleteNote={store.deleteInlineNote}
                onCutSelectionToBoneyard={() => {
                  const cut = getActiveEditor()?.cutSelectionToText();
                  if (cut) {
                    store.addBoneyardItem(cut);
                  } else {
                    store.notify("Select text in the editor first to send it to the Boneyard.");
                  }
                }}
                onAddBoneyardItem={store.addBoneyardItem}
                onUpdateBoneyardItem={store.updateBoneyardItem}
                onDeleteBoneyardItem={store.deleteBoneyardItem}
                onInsertBoneyardToEditor={(text) => {
                  if (store.viewMode !== "page") store.setViewMode("page");
                  setTimeout(() => {
                    getActiveEditor()?.insertPlainText(text);
                  }, 30);
                }}
                codexEntries={activeTab.sidecar.codex}
                onAddCodexEntry={store.addCodexEntry}
                onUpdateCodexEntry={store.updateCodexEntry}
                onDeleteCodexEntry={store.deleteCodexEntry}
                onIsolateCharacter={(name) => store.setIsolatedCharacter(name)}
                onCreateSnapshot={store.takeManualSnapshot}
                onRestoreSnapshot={store.restoreTabSnapshot}
                onCompareSnapshot={store.openSnapshotRedline}
              />
            )}
          </div>

          <StatusBar
            kind={activeTab.kind}
            panelDoc={
              activeTab.kind === "panel" ? (activeTab.doc as PanelScriptDoc) : null
            }
            viewMode={store.viewMode}
            activeScreenplayElement={activeSpEl}
            activeNovelElement={activeNvEl}
            activePanelElement={activePnEl}
            activePage={activePage}
            totalPages={totalPages}
            dirty={activeTab.dirty}
            lastSavedAt={activeTab.lastSavedAt}
            screenplayReports={store.screenplayReports}
            novelReports={store.novelReports}
            sessionWordsDelta={store.sessionWordsDelta}
            sessionTargetWords={activeTab.sidecar.session_target_words ?? 1000}
            sprintRunning={sprintRunning}
            sprintSeconds={sprintSeconds}
            typewriterMode={store.typewriterMode}
            focusMode={store.focusMode}
            spellCheck={store.spellCheck}
            revisionState={activeTab.sidecar.revision}
            onSelectScreenplayElement={(t) =>
              screenplayRef.current?.setElementType(t)
            }
            onSelectNovelElement={(t) => novelRef.current?.setElementType(t)}
            onSelectPanelElement={(t) => panelRef.current?.setElementType(t)}
            onToggleTypewriter={() => store.setTypewriterMode((v) => !v)}
            onToggleFocus={() => store.setFocusMode((v) => !v)}
            onToggleSpellCheck={() => store.setSpellCheck((v) => !v)}
            onOpenWritingSettings={() => openSettingsAt("writing")}
            onOpenRevisionSettings={() => openSettingsAt("revisions")}
          />
        </>
      )}

      <CommandPalette
        open={store.paletteOpen}
        commands={paletteCommands}
        onClose={() => store.setPaletteOpen(false)}
      />

      <Suspense fallback={null}>
        {activeTab && store.exportOpen && (
          <ExportModal
            open={store.exportOpen}
            kind={activeTab.kind}
            title={activeTab.title}
            doc={activeTab.doc}
            screenplayReports={store.screenplayReports}
            novelReports={store.novelReports}
            excludedSceneIds={activeTab.sidecar.excluded_scene_ids}
            omittedSceneIds={activeTab.sidecar.revision.omitted_scene_ids}
            onToggleExcludeScene={store.toggleExcludeScene}
            paperSize={store.paperSize}
            novelLayout={store.novelLayout}
            showSceneNumbers={store.showSceneNumbers}
            autoContd={store.autoContd}
            onClose={() => store.setExportOpen(false)}
            onNotify={store.notify}
          />
        )}

        {store.isolatedCharacter && (
          <CharacterIsolationModal
            characterName={store.isolatedCharacter}
            doc={activeTab?.kind === "screenplay" ? (activeTab.doc as ScreenplayDoc) : null}
            onClose={() => store.setIsolatedCharacter(null)}
            onJumpToBlock={jumpToBlock}
          />
        )}

        {activeTab && insightsOpen && (
          <InsightsModal
            open={insightsOpen}
            kind={activeTab.kind}
            title={activeTab.title}
            screenplayReports={store.screenplayReports}
            novelReports={store.novelReports}
            onClose={() => setInsightsOpen(false)}
            onJumpToBlock={jumpToBlock}
            onIsolateCharacter={(name) => store.setIsolatedCharacter(name)}
          />
        )}

        {settingsOpen && (
          <StudioSettingsModal
            open={settingsOpen}
            initialSection={settingsSection}
            kind={activeTab?.kind ?? null}
            doc={activeTab?.doc ?? null}
            scriptFormat={
              activeTab?.kind === "screenplay"
                ? getScriptFormatFromDoc(activeTab.doc as ScreenplayDoc)
                : "screenplay"
            }
            theme={store.theme}
            whitePages={store.whitePages}
            focusMode={store.focusMode}
            typewriterMode={store.typewriterMode}
            spellCheck={store.spellCheck}
            novelLayout={store.novelLayout}
            dropCaps={store.dropCaps}
            paperSize={store.paperSize}
            showSceneNumbers={store.showSceneNumbers}
            autoContd={store.autoContd}
            ghostSuggestions={store.ghostSuggestions}
            revisionState={activeTab?.sidecar.revision ?? null}
            sessionWordsDelta={store.sessionWordsDelta}
            sessionTargetWords={activeTab?.sidecar.session_target_words ?? 1000}
            sprintRunning={sprintRunning}
            sprintSeconds={sprintSeconds}
            updater={updater}
            onClose={() => setSettingsOpen(false)}
            onSetTheme={store.setTheme}
            onToggleWhitePages={() => store.setWhitePages((v) => !v)}
            onToggleFocus={() => store.setFocusMode((v) => !v)}
            onToggleTypewriter={() => store.setTypewriterMode((v) => !v)}
            onToggleSpellCheck={() => store.setSpellCheck((v) => !v)}
            onSetNovelLayout={store.setNovelLayout}
            onSetScriptFormat={(fmt) => {
              if (!activeTab || activeTab.kind !== "screenplay") return;
              const next = setScriptFormatOnDoc(activeTab.doc as ScreenplayDoc, fmt);
              store.replaceActiveDocExternally(next);
            }}
            onSetPanelFormat={(fmt) => {
              if (!activeTab || activeTab.kind !== "panel") return;
              const pn = activeTab.doc as PanelScriptDoc;
              store.replaceActiveDocExternally({ ...pn, format: fmt });
            }}
            onToggleDropCaps={() => store.setDropCaps((v) => !v)}
            onTogglePaperSize={() =>
              store.setPaperSize((p) => (p === "us_letter" ? "a4" : "us_letter"))
            }
            onToggleSceneNumbers={() => store.setShowSceneNumbers((v) => !v)}
            onToggleAutoContd={() => store.setAutoContd((v) => !v)}
            onToggleGhostSuggestions={() => store.setGhostSuggestions((v) => !v)}
            onToggleDualDialogue={() => screenplayRef.current?.toggleDualDialogue()}
            onToggleRevisionMode={store.toggleRevisionMode}
            onSelectRevisionSet={store.selectRevisionSet}
            onToggleLockPages={store.toggleLockPages}
            onUpdateSessionTarget={store.updateSessionTarget}
            onToggleSprint={() => {
              if (sprintSeconds === 0) setSprintSeconds(15 * 60);
              setSprintRunning((v) => !v);
            }}
            onSetSprintMinutes={(m) => {
              setSprintRunning(false);
              setSprintSeconds(m * 60);
            }}
            onUpdateScreenplayTitlePage={(entries) => {
              if (!activeTab || activeTab.kind !== "screenplay") return;
              const sp = activeTab.doc as ScreenplayDoc;
              store.replaceActiveDocExternally({ ...sp, title_page: entries });
            }}
            onUpdateNovelMetadata={(meta) => {
              if (!activeTab || activeTab.kind !== "novel") return;
              const nv = activeTab.doc as NovelDoc;
              store.replaceActiveDocExternally({ ...nv, metadata: meta });
            }}
          />
        )}

        {store.redlineSnapshot && (
          <RedlineModal
            open={Boolean(store.redlineSnapshot)}
            snapshot={store.redlineSnapshot}
            diff={store.redlineDiff}
            loading={store.redlineLoading}
            onClose={store.closeSnapshotRedline}
            onRestore={store.restoreTabSnapshot}
          />
        )}
      </Suspense>

      <NewFileModal
        open={newFileModalOpen}
        onClose={() => setNewFileModalOpen(false)}
        onNewTemplate={store.openNewTemplate}
        onOpenFile={store.openFromDisk}
        onOpenFolder={store.openProjectFolder}
        onImportFdx={store.importFdxFromDisk}
          onImportDocx={store.importDocxFromDisk}
      />

      <UpdateBanner
        updater={updater}
        onOpenDetails={() => {
          openSettingsAt("updates");
          updater.dismissBanner();
        }}
      />

      {store.toast && (
        <div role="status" aria-live="polite" className="toast">
          {store.toast}
        </div>
      )}
    </div>
  );
}
export default App;
