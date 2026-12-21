import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import { baseKeymap } from "prosemirror-commands";
import { history, redo, undo } from "prosemirror-history";
import { keymap } from "prosemirror-keymap";
import { EditorState } from "prosemirror-state";
import { EditorView } from "prosemirror-view";
import { AutocompletePopup } from "../../components/AutocompletePopup";
import { PanelScriptDoc, PaperSize } from "../../types/luminis";
import {
  AutocompletePopupState,
  CLOSED_AUTOCOMPLETE_STATE,
} from "../shared/autocompletePlugin";
import {
  buildCommonEditorHandle,
  CommonEditorHandle,
  EditorFormatState,
  getEditorFormatState,
} from "../shared/editorHandle";
import { createEnterGuardPlugin } from "../shared/enterGuardPlugin";
import { createFocusPlugin } from "../shared/focusPlugin";
import { createSearchPlugin, searchPluginKey } from "../shared/searchPlugin";
import { createSmartTypographyPlugin } from "../shared/smartTypography";
import { createTypewriterPlugin } from "../shared/typewriterPlugin";
import {
  applyPanelAutocompleteItem,
  createPanelAutocompletePlugin,
} from "./autocompletePlugin";
import { panelDocToPM, PanelDocMeta, pmToPanelDoc } from "./convert";
import { buildPanelRunningHeader } from "./formatters";
import {
  createPanelInputRules,
  createPanelKeymap,
  setCurrentPanelBlockType,
} from "./keymap";
import { createPanelNumberingPlugin } from "./numberingPlugin";
import { createPanelPaginationPlugin, PanelPaginationMeta } from "./paginationPlugin";
import { PanelElementType, panelSchema } from "./schema";

export interface PanelScriptEditorHandle extends CommonEditorHandle {
  setElementType: (t: PanelElementType) => void;
}

interface PanelScriptEditorProps {
  tabId: string;
  doc: PanelScriptDoc;
  version: number;
  paperSize: PaperSize;
  spellCheck?: boolean;
  focusMode: boolean;
  typewriterMode: boolean;
  onDocChange: (next: PanelScriptDoc) => void;
  onActiveElementChange: (el: PanelElementType) => void;
  onFormatStateChange?: (state: EditorFormatState) => void;
  onPaginationChange: (totalPages: number, activePage: number) => void;
  onSearchCountsChange?: (count: number, activeIndex: number) => void;
}

export const PanelScriptEditor = forwardRef<PanelScriptEditorHandle, PanelScriptEditorProps>(
  function PanelScriptEditor(
    {
      tabId,
      doc,
      version,
      paperSize,
      spellCheck = true,
      focusMode,
      typewriterMode,
      onDocChange,
      onActiveElementChange,
      onFormatStateChange,
      onPaginationChange,
      onSearchCountsChange,
    },
    ref
  ) {
    const mountRef = useRef<HTMLDivElement | null>(null);
    const viewRef = useRef<EditorView | null>(null);

    const runningHeader = buildPanelRunningHeader(doc);
    const runningHeaderRef = useRef(runningHeader);
    runningHeaderRef.current = runningHeader;

    const metaRef = useRef<PanelDocMeta>({
      format: doc.format,
      title: doc.title,
      author: doc.author,
      issue_or_episode: doc.issue_or_episode,
    });
    metaRef.current = {
      format: doc.format,
      title: doc.title,
      author: doc.author,
      issue_or_episode: doc.issue_or_episode,
    };

    const paperRef = useRef(paperSize);
    paperRef.current = paperSize;
    const typewriterRef = useRef(typewriterMode);
    typewriterRef.current = typewriterMode;
    const spellCheckRef = useRef(spellCheck);
    spellCheckRef.current = spellCheck;
    const paginationMetaRef = useRef<PanelPaginationMeta>({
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
    const onSearchCountRef = useRef(onSearchCountsChange);
    onSearchCountRef.current = onSearchCountsChange;

    const [acState, setAcState] = useState<AutocompletePopupState>(CLOSED_AUTOCOMPLETE_STATE);

    useEffect(() => {
      if (!mountRef.current) return;

      const pmDoc = panelDocToPM(doc);
      const state = EditorState.create({
        schema: panelSchema,
        doc: pmDoc,
        plugins: [
          history(),
          createEnterGuardPlugin(),
          createPanelInputRules(),
          createSmartTypographyPlugin(false),
          createPanelAutocompletePlugin((nextAc) => setAcState(nextAc)),
          createPanelKeymap(() => metaRef.current.format),
          keymap({
            "Mod-z": undo,
            "Mod-y": redo,
            "Mod-Shift-z": redo,
            ...baseKeymap,
          }),
          createPanelNumberingPlugin(() => metaRef.current.format),
          createFocusPlugin(),
          createSearchPlugin(),
          createTypewriterPlugin(() => typewriterRef.current),
          createPanelPaginationPlugin(
            () => paperRef.current,
            () => runningHeaderRef.current,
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
        dispatchTransaction(tr) {
          const nextState = view.state.apply(tr);
          view.updateState(nextState);

          if (tr.docChanged) {
            onDocChangeRef.current(pmToPanelDoc(nextState.doc, metaRef.current));
          }

          const { $from } = nextState.selection;
          const parentName = $from.parent.type.name as PanelElementType;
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
      const initialEl = view.state.selection.$from.parent.type.name as PanelElementType;
      onActiveElRef.current(initialEl);
      onFormatStateRef.current?.(getEditorFormatState(view.state));

      return () => {
        view.destroy();
        viewRef.current = null;
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [tabId, version]);

    useEffect(() => {
      const view = viewRef.current;
      if (!view) return;
      view.dispatch(view.state.tr.setMeta("luminis-repaginate", true));
    }, [paperSize, doc.format, runningHeader]);

    useEffect(() => {
      const view = viewRef.current;
      if (!view) return;
      view.dom.setAttribute("spellcheck", spellCheck ? "true" : "false");
    }, [spellCheck]);

    useImperativeHandle(ref, () => ({
      ...buildCommonEditorHandle(viewRef),
      setElementType(t) {
        const view = viewRef.current;
        if (!view) return;
        setCurrentPanelBlockType(t)(view.state, view.dispatch);
        view.focus();
      },
    }));

    return (
      <>
        <div
          className={`screenplay-sheet panel-sheet ${
            paperSize === "a4" ? "paper-a4" : ""
          } ${focusMode ? "focus-mode-active" : ""}`}
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              viewRef.current?.focus();
            }
          }}
        >
          <div className="pn-running-header" aria-hidden="true">
            <span>{runningHeader}</span>
            <span>1</span>
          </div>
          <div ref={mountRef} />
        </div>
        <AutocompletePopup
          state={acState}
          onPick={(item) => {
            if (viewRef.current) applyPanelAutocompleteItem(viewRef.current, item);
          }}
        />
      </>
    );
  }
);
