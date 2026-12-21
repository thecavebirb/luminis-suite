import { forwardRef, useEffect, useImperativeHandle, useRef } from "react";
import { baseKeymap } from "prosemirror-commands";
import { history, redo, undo } from "prosemirror-history";
import { keymap } from "prosemirror-keymap";
import { EditorState } from "prosemirror-state";
import { EditorView } from "prosemirror-view";
import { NovelBlock, NovelDoc, NovelLayout } from "../../types/luminis";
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
import { novelDocToPM, pmToNovelDoc } from "./convert";
import {
  createNovelInputRules,
  createNovelKeymap,
  insertNovelInlineNote,
  insertNovelSceneBreak,
  setNovelBlockType,
} from "./keymap";
import { createNovelPaginationPlugin } from "./paginationPlugin";
import { NovelElementType, novelSchema } from "./schema";

export interface NovelEditorHandle extends CommonEditorHandle {
  setElementType: (t: NovelElementType) => void;
  insertSceneBreak: () => void;
  insertNote: (text: string) => void;
}

interface NovelEditorProps {
  tabId: string;
  doc: NovelDoc;
  version: number;
  layout: NovelLayout;
  dropCaps?: boolean;
  spellCheck?: boolean;
  focusMode: boolean;
  typewriterMode: boolean;
  onDocChange: (next: NovelDoc) => void;
  onActiveElementChange: (el: NovelElementType) => void;
  onFormatStateChange?: (state: EditorFormatState) => void;
  onTotalPagesChange: (pages: number) => void;
  onNoteClick?: (blockId: string, noteText: string) => void;
  onSearchCountsChange?: (count: number, activeIndex: number) => void;
}

export const NovelEditor = forwardRef<NovelEditorHandle, NovelEditorProps>(
  function NovelEditor(
    {
      tabId,
      doc,
      version,
      layout,
      dropCaps = true,
      spellCheck = true,
      focusMode,
      typewriterMode,
      onDocChange,
      onActiveElementChange,
      onFormatStateChange,
      onTotalPagesChange,
      onNoteClick,
      onSearchCountsChange,
    },
    ref
  ) {
    const mountRef = useRef<HTMLDivElement | null>(null);
    const viewRef = useRef<EditorView | null>(null);
    const metaRef = useRef(doc.metadata);
    metaRef.current = doc.metadata;
    const boneyardRef = useRef<Extract<NovelBlock, { type: "boneyard" }>[]>([]);
    boneyardRef.current = doc.blocks.filter(
      (b): b is Extract<NovelBlock, { type: "boneyard" }> => b.type === "boneyard"
    );
    const layoutRef = useRef(layout);
    layoutRef.current = layout;
    const typewriterRef = useRef(typewriterMode);
    typewriterRef.current = typewriterMode;
    const spellCheckRef = useRef(spellCheck);
    spellCheckRef.current = spellCheck;

    const onDocChangeRef = useRef(onDocChange);
    onDocChangeRef.current = onDocChange;
    const onActiveElRef = useRef(onActiveElementChange);
    onActiveElRef.current = onActiveElementChange;
    const onFormatStateRef = useRef(onFormatStateChange);
    onFormatStateRef.current = onFormatStateChange;
    const onPagesRef = useRef(onTotalPagesChange);
    onPagesRef.current = onTotalPagesChange;
    const onNoteClickRef = useRef(onNoteClick);
    onNoteClickRef.current = onNoteClick;
    const onSearchCountRef = useRef(onSearchCountsChange);
    onSearchCountRef.current = onSearchCountsChange;

    useEffect(() => {
      if (!mountRef.current) return;
      const pmDoc = novelDocToPM(doc);
      const state = EditorState.create({
        schema: novelSchema,
        doc: pmDoc,
        plugins: [
          history(),
          createEnterGuardPlugin(),
          createNovelInputRules(),
          createSmartTypographyPlugin(true),
          createNovelKeymap(),
          keymap({
            "Mod-z": undo,
            "Mod-y": redo,
            "Mod-Shift-z": redo,
            ...baseKeymap,
          }),
          createFocusPlugin(),
          createSearchPlugin(),
          createTypewriterPlugin(() => typewriterRef.current),
          createNovelPaginationPlugin(
            () => layoutRef.current,
            () => metaRef.current,
            (total) => onPagesRef.current(total)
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
            onDocChangeRef.current(
              pmToNovelDoc(nextState.doc, metaRef.current, boneyardRef.current)
            );
          }
          const parentName = nextState.selection.$from.parent.type.name as NovelElementType;
          onActiveElRef.current(parentName);
          onFormatStateRef.current?.(getEditorFormatState(nextState));

          const ss = searchPluginKey.getState(nextState);
          if (ss) {
            onSearchCountRef.current?.(ss.matches.length, ss.activeIndex);
          }
        },
      });
      viewRef.current = view;
      onActiveElRef.current(
        view.state.selection.$from.parent.type.name as NovelElementType
      );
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
      view.dispatch(view.state.tr.setMeta("luminis-novel-repaginate", true));
    }, [layout, doc.metadata]);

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
        setNovelBlockType(t)(view.state, view.dispatch);
        view.focus();
      },
      insertSceneBreak() {
        const view = viewRef.current;
        if (!view) return;
        insertNovelSceneBreak()(view.state, view.dispatch);
        view.focus();
      },
      insertNote(text) {
        const view = viewRef.current;
        if (!view) return;
        insertNovelInlineNote(text)(view.state, view.dispatch);
        view.focus();
      },
    }));

    const sheetClass =
      layout === "shunn"
        ? "novel-sheet-shunn"
        : layout === "short_story"
        ? "novel-sheet-short-story"
        : layout === "web_novel"
        ? "novel-sheet-web-novel"
        : layout === "flow"
        ? "novel-sheet-flow"
        : "novel-sheet-book";

    const totalWordsApprox = doc.blocks.reduce((acc, b) => {
      if (b.type === "paragraph" || b.type === "block_quote") {
        const txt = b.runs
          .filter((r): r is Extract<typeof r, { kind: "text" }> => r.kind === "text")
          .map((r) => r.text)
          .join("");
        return acc + (txt.trim() ? txt.trim().split(/\s+/).length : 0);
      }
      return acc;
    }, 0);
    const roundedHundred = Math.round(totalWordsApprox / 100) * 100;

    return (
      <div
        className={`${sheetClass} ${
          layout === "book" && dropCaps ? "drop-caps-on" : ""
        } ${focusMode ? "focus-mode-active" : ""}`}
      >
        {layout === "short_story" && (
          <div className="shunn-short-header" contentEditable={false}>
            <div className="shunn-short-top">
              <div>
                <div>{doc.metadata.author || "Author Name"}</div>
                <div style={{ opacity: 0.7 }}>{doc.metadata.draft_date || "Manuscript"}</div>
              </div>
              <div>About {roundedHundred.toLocaleString()} words</div>
            </div>
            <div className="shunn-short-titleblock">
              <div className="shunn-short-title">{(doc.metadata.title || "UNTITLED STORY").toUpperCase()}</div>
              <div>by {doc.metadata.author || "Author Name"}</div>
            </div>
          </div>
        )}
        <div ref={mountRef} />
      </div>
    );
  }
);
