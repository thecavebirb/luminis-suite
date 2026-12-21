import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import { history, redo, undo } from "prosemirror-history";
import { keymap } from "prosemirror-keymap";
import { baseKeymap } from "prosemirror-commands";
import { EditorState } from "prosemirror-state";
import { EditorView } from "prosemirror-view";
import { PaperSize, RevisionState, ScreenplayDoc, ScriptFormat } from "../../types/luminis";
import { CLOSED_AUTOCOMPLETE_STATE } from "../shared/autocompletePlugin";
import {
  buildCommonEditorHandle,
  CommonEditorHandle,
  EditorFormatState,
  getEditorFormatState,
} from "../shared/editorHandle";
import { createEnterGuardPlugin } from "../shared/enterGuardPlugin";
import { createFocusPlugin } from "../shared/focusPlugin";
import { createSmartTypographyPlugin } from "../shared/smartTypography";
import { createSearchPlugin, searchPluginKey } from "../shared/searchPlugin";
import { createTypewriterPlugin } from "../shared/typewriterPlugin";
import {
  AutocompletePopupState,
  applyAutocompleteItem,
  createAutocompletePlugin,
} from "./autocompletePlugin";
import {
  createGhostSuggestionPlugin,
  ghostSuggestionKey,
} from "./ghostSuggestionPlugin";
import {
  extractScreenplayMeta,
  pmToScreenplayDoc,
  screenplayDocToPM,
  ScreenplayMetaAnchors,
} from "./convert";
import {
  createScreenplayInputRules,
  createScreenplayKeymap,
  insertInlineNoteCommand,
  setCurrentBlockType,
  toggleDualDialogueCommand,
} from "./keymap";
import {
  createScreenplayPaginationPlugin,
  ScreenplayPaginationMeta,
} from "./paginationPlugin";
import { createRevisionPlugin } from "./revisionPlugin";
import { ScreenplayElementType, screenplaySchema } from "./schema";
import { AutocompletePopup } from "../../components/AutocompletePopup";

export interface ScreenplayEditorHandle extends CommonEditorHandle {
  setElementType: (t: ScreenplayElementType) => void;
  toggleDualDialogue: () => void;
  insertNote: (text: string) => void;
}

interface ScreenplayEditorProps {
  tabId: string;
  doc: ScreenplayDoc;
  version: number;
  paperSize: PaperSize;
  scriptFormat?: ScriptFormat;
  showSceneNumbers: boolean;
  ghostSuggestions?: boolean;
  spellCheck?: boolean;
  focusMode: boolean;
  typewriterMode: boolean;
  revisionState: RevisionState;
  onDocChange: (next: ScreenplayDoc) => void;
  onBlockEdited?: (blockId: string) => void;
  onActiveElementChange: (el: ScreenplayElementType) => void;
  onFormatStateChange?: (state: EditorFormatState) => void;
  onPaginationChange: (totalPages: number, activePage: number) => void;
  onNoteClick?: (blockId: string, noteText: string) => void;
  onSearchCountsChange?: (count: number, activeIndex: number) => void;
}

export const ScreenplayEditor = forwardRef<ScreenplayEditorHandle, ScreenplayEditorProps>(
  function ScreenplayEditor(
    {
      tabId,
      doc,
      version,
      paperSize,
      scriptFormat = "screenplay",
      showSceneNumbers,
      ghostSuggestions = true,
      spellCheck = true,
      focusMode,
      typewriterMode,
      revisionState,
      onDocChange,
      onBlockEdited,
      onActiveElementChange,
      onFormatStateChange,
      onPaginationChange,
      onNoteClick,
      onSearchCountsChange,
    },
    ref
  ) {
    const mountRef = useRef<HTMLDivElement | null>(null);
    const viewRef = useRef<EditorView | null>(null);
    const titlePageRef = useRef(doc.title_page);
    titlePageRef.current = doc.title_page;
    const metaAnchorsRef = useRef<ScreenplayMetaAnchors>({
      beforeBlock: {},
      trailing: [],
    });

    const paperRef = useRef(paperSize);
    paperRef.current = paperSize;
    const typewriterRef = useRef(typewriterMode);
    typewriterRef.current = typewriterMode;
    const ghostSuggestionsRef = useRef(ghostSuggestions);
    ghostSuggestionsRef.current = ghostSuggestions;
    const spellCheckRef = useRef(spellCheck);
    spellCheckRef.current = spellCheck;
    const revisionRef = useRef(revisionState);
    revisionRef.current = revisionState;
    const onBlockEditedRef = useRef(onBlockEdited);
    onBlockEditedRef.current = onBlockEdited;
    const paginationMetaRef = useRef<ScreenplayPaginationMeta>({
      totalPages: 1,
      blockPages: new Map(),
    });

    const onDocChangeRef = useRef(onDocChange);
    onDocChangeRef.current = onDocChange;
    const onActiveElRef = useRef(onActiveElementChange);
    onActiveElRef.current = onActiveElementChange;
    const onFormatStateRef = useRef(onFormatStateChange);
    onFormatStateRef.current = onFormatStateChange;
    const onPagChangeRef = useRef(onPaginationChange);
    onPagChangeRef.current = onPaginationChange;
    const onNoteClickRef = useRef(onNoteClick);
    onNoteClickRef.current = onNoteClick;
    const onSearchCountRef = useRef(onSearchCountsChange);
    onSearchCountRef.current = onSearchCountsChange;

    const [acState, setAcState] = useState<AutocompletePopupState>(CLOSED_AUTOCOMPLETE_STATE);

    useEffect(() => {
      if (!mountRef.current) return;

      metaAnchorsRef.current = extractScreenplayMeta(doc).anchors;
      const pmDoc = screenplayDocToPM(doc);
      const state = EditorState.create({
        schema: screenplaySchema,
        doc: pmDoc,
        plugins: [
          history(),
          createEnterGuardPlugin(),
          createScreenplayInputRules(),
          createSmartTypographyPlugin(false),
          createAutocompletePlugin((nextAc) => setAcState(nextAc)),
          createGhostSuggestionPlugin(() => ghostSuggestionsRef.current),
          createScreenplayKeymap(),
          keymap({
            "Mod-z": undo,
            "Mod-y": redo,
            "Mod-Shift-z": redo,
            ...baseKeymap,
          }),
          createFocusPlugin(),
          createSearchPlugin(),
          createTypewriterPlugin(() => typewriterRef.current),
          createRevisionPlugin(() => revisionRef.current),
          createScreenplayPaginationPlugin(
            () => paperRef.current,
            (meta) => {
              paginationMetaRef.current = meta;
            }
          ),
        ],
      });

      const view = new EditorView(mountRef.current, {
        state,
        attributes: {
          spellcheck: spellCheckRef.current ? "true" : "false",
        },
        handleDOMEvents: {
          mousedown(_v, event) {
            const target = event.target as HTMLElement | null;
            const noteBtn = target?.closest(".luminis-note-btn") as HTMLElement | null;
            if (!noteBtn) return false;
            event.preventDefault();
            const blockEl = noteBtn.closest("[data-block-id]") as HTMLElement | null;
            const blockId = blockEl?.getAttribute("data-block-id") || "";
            const noteText = noteBtn.getAttribute("data-note-text") || "";
            onNoteClickRef.current?.(blockId, noteText);
            return true;
          },
        },
        dispatchTransaction(tr) {
          const nextState = view.state.apply(tr);
          view.updateState(nextState);

          if (tr.docChanged) {
            const editedBlockId =
              nextState.selection.$from.depth >= 1
                ? String(nextState.selection.$from.node(1).attrs.id || "")
                : "";
            if (editedBlockId && revisionRef.current.enabled) {
              onBlockEditedRef.current?.(editedBlockId);
            }
            onDocChangeRef.current(
              pmToScreenplayDoc(
                nextState.doc,
                titlePageRef.current,
                metaAnchorsRef.current
              )
            );
          }

          const { $from } = nextState.selection;
          const parentName = $from.parent.type.name as ScreenplayElementType;
          onActiveElRef.current(parentName);
          onFormatStateRef.current?.(getEditorFormatState(nextState));

          const topBlockId =
            $from.depth >= 1 ? String($from.node(1).attrs.id || "") : "";
          const activePage =
            paginationMetaRef.current.blockPages.get(topBlockId) ?? 1;
          onPagChangeRef.current(paginationMetaRef.current.totalPages, activePage);

          const ss = searchPluginKey.getState(nextState);
          if (ss) {
            onSearchCountRef.current?.(ss.matches.length, ss.activeIndex);
          }
        },
      });

      viewRef.current = view;
      onPagChangeRef.current(paginationMetaRef.current.totalPages, 1);
      onActiveElRef.current(
        view.state.selection.$from.parent.type.name as ScreenplayElementType
      );
      onFormatStateRef.current?.(getEditorFormatState(view.state));

      return () => {
        view.destroy();
        viewRef.current = null;
      };
      // Re-mount only when switching tab or external doc replacement (version bump)
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [tabId, version]);

    // Trigger re-pagination when paperSize or revisionState changes
    useEffect(() => {
      const view = viewRef.current;
      if (!view) return;
      view.dispatch(view.state.tr.setMeta("luminis-repaginate", true));
    }, [paperSize, revisionState]);

    useEffect(() => {
      const view = viewRef.current;
      if (!view) return;
      view.dom.setAttribute("spellcheck", spellCheck ? "true" : "false");
    }, [spellCheck]);

    useEffect(() => {
      const view = viewRef.current;
      if (!view) return;
      view.dispatch(view.state.tr.setMeta(ghostSuggestionKey, {}));
    }, [ghostSuggestions]);

    useImperativeHandle(ref, () => ({
      ...buildCommonEditorHandle(viewRef),
      setElementType(t) {
        const view = viewRef.current;
        if (!view) return;
        setCurrentBlockType(t)(view.state, view.dispatch);
        view.focus();
      },
      toggleDualDialogue() {
        const view = viewRef.current;
        if (!view) return;
        toggleDualDialogueCommand()(view.state, view.dispatch);
        view.focus();
      },
      insertNote(text) {
        const view = viewRef.current;
        if (!view) return;
        insertInlineNoteCommand(text)(view.state, view.dispatch);
        view.focus();
      },
    }));

    return (
      <>
        <div
          className={`screenplay-sheet format-${scriptFormat} ${paperSize === "a4" ? "paper-a4" : ""} ${
            showSceneNumbers ? "show-scene-numbers" : ""
          } ${focusMode ? "focus-mode-active" : ""}`}
        >
          <div ref={mountRef} />
        </div>
        <AutocompletePopup
          state={acState}
          onPick={(item) => {
            if (viewRef.current) applyAutocompleteItem(viewRef.current, item);
          }}
        />
      </>
    );
  }
);
