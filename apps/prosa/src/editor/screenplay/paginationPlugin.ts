import { Node as PMNode } from "prosemirror-model";
import { Plugin, PluginKey } from "prosemirror-state";
import { Decoration, DecorationSet } from "prosemirror-view";
import { PaperSize } from "../../types/luminis";

export interface ScreenplayPaginationMeta {
  totalPages: number;
  blockPages: Map<string, number>;
}

export const screenplayPaginationKey = new PluginKey<{
  decos: DecorationSet;
  meta: ScreenplayPaginationMeta;
}>("luminis-screenplay-pagination");

function wrapCols(type: string): number {
  switch (type) {
    case "scene_heading":
    case "action":
      return 60;
    case "character":
      return 38;
    case "parenthetical":
      return 25;
    case "dialogue":
    case "lyric":
      return 35;
    case "transition":
      return 20;
    default:
      return 58;
  }
}

function estimateLines(text: string, cols: number): number {
  if (!text.trim()) return 1;
  const hardLines = text.split("\n");
  let total = 0;
  for (const h of hardLines) {
    if (!h.trim()) {
      total += 1;
      continue;
    }
    const words = h.split(/\s+/);
    let col = 0;
    let lines = 1;
    for (const w of words) {
      if (col === 0) {
        col = w.length;
      } else if (col + 1 + w.length <= cols) {
        col += 1 + w.length;
      } else {
        lines += 1;
        col = w.length;
      }
    }
    total += lines;
  }
  return Math.max(1, total);
}

function spaceBefore(type: string, isFirst: boolean): number {
  if (isFirst) return 0;
  switch (type) {
    case "scene_heading":
      return 2;
    case "parenthetical":
    case "dialogue":
      return 0;
    case "section":
    case "synopsis":
    case "boneyard":
    case "page_break":
      return 0;
    default:
      return 1;
  }
}

function makePageBreakDom(
  nextPageNum: number,
  moreText?: string,
  contdCharacter?: string
): HTMLElement {
  const wrap = document.createElement("div");
  wrap.className = "luminis-page-break";
  wrap.contentEditable = "false";

  if (moreText) {
    const more = document.createElement("div");
    more.className = "luminis-page-break-more";
    more.textContent = moreText;
    wrap.appendChild(more);
  }

  const footer = document.createElement("div");
  footer.className = "luminis-page-break-footer";
  wrap.appendChild(footer);

  const gap = document.createElement("div");
  gap.className = "luminis-page-break-gap";
  wrap.appendChild(gap);

  const header = document.createElement("div");
  header.className = "luminis-page-break-header";
  header.textContent = `${nextPageNum}.`;
  wrap.appendChild(header);

  if (contdCharacter) {
    const contd = document.createElement("div");
    contd.className = "luminis-page-break-contd";
    contd.textContent = contdCharacter;
    wrap.appendChild(contd);
  }

  return wrap;
}

function buildPagination(
  doc: PMNode,
  paperSize: PaperSize
): { decos: DecorationSet; meta: ScreenplayPaginationMeta } {
  const maxLines = paperSize === "a4" ? 58 : 54;
  const decorations: Decoration[] = [];
  const blockPages = new Map<string, number>();

  let currentPage = 1;
  let lineOnPage = 0;
  let pos = 0;
  let sceneCounter = 0;
  let lastCharacterName: string | null = null;
  let hasPrintedOnPage = false;

  for (let i = 0; i < doc.childCount; i++) {
    const node = doc.child(i);
    const nodeEnd = pos + node.nodeSize;
    const type = node.type.name;
    const blockId = String(node.attrs.id || "");

    if (type === "section" || type === "synopsis" || type === "boneyard") {
      if (blockId) blockPages.set(blockId, currentPage);
      pos = nodeEnd;
      continue;
    }

    if (type === "page_break") {
      if (blockId) blockPages.set(blockId, currentPage);
      if (hasPrintedOnPage) {
        currentPage += 1;
        lineOnPage = 0;
        hasPrintedOnPage = false;
        const pageNum = currentPage;
        decorations.push(
          Decoration.widget(nodeEnd, () => makePageBreakDom(pageNum), {
            side: -1,
            key: `pb-${pageNum}-${pos}`,
          })
        );
      }
      pos = nodeEnd;
      continue;
    }

    let linesNeeded = 1;
    if (type === "dual_dialogue") {
      let leftLines = 0;
      let rightLines = 0;
      if (node.childCount > 0) {
        node.child(0).forEach((c) => {
          leftLines += estimateLines(c.textContent, 24);
        });
      }
      if (node.childCount > 1) {
        node.child(1).forEach((c) => {
          rightLines += estimateLines(c.textContent, 24);
        });
      }
      linesNeeded = Math.max(2, leftLines, rightLines);
    } else {
      linesNeeded = estimateLines(node.textContent, wrapCols(type));
    }

    if (type === "scene_heading") {
      sceneCounter += 1;
      if (!node.attrs.sceneNumber) {
        decorations.push(
          Decoration.node(pos, nodeEnd, {
            "data-scene-number": String(sceneCounter),
          })
        );
      }
    }

    if (type === "character") {
      lastCharacterName = node.textContent
        .trim()
        .toUpperCase()
        .replace(/\s*\([^)]*\)\s*$/, "")
        .trim();
    } else if (type !== "dialogue" && type !== "parenthetical") {
      lastCharacterName = null;
    }

    const sb = spaceBefore(type, !hasPrintedOnPage);

    // Keep-with-next widow/orphan guard
    let keepExtra = 0;
    if (type === "scene_heading" && i + 1 < doc.childCount) {
      keepExtra = 2;
    } else if (type === "character" && i + 1 < doc.childCount) {
      keepExtra = 2;
    } else if (type === "parenthetical" && i + 1 < doc.childCount) {
      keepExtra = 1;
    }

    if (
      hasPrintedOnPage &&
      lineOnPage + sb + linesNeeded + keepExtra > maxLines
    ) {
      const splitSpeech =
        (type === "dialogue" || type === "parenthetical") && lastCharacterName;
      currentPage += 1;
      lineOnPage = 0;
      hasPrintedOnPage = false;
      const pageNum = currentPage;
      const moreTxt = splitSpeech ? "(MORE)" : undefined;
      const contdTxt = splitSpeech ? `${lastCharacterName} (CONT'D)` : undefined;
      decorations.push(
        Decoration.widget(
          pos,
          () => makePageBreakDom(pageNum, moreTxt, contdTxt),
          {
            side: -1,
            key: `pb-${pageNum}-${pos}`,
          }
        )
      );
    } else {
      lineOnPage += sb;
    }

    if (blockId) blockPages.set(blockId, currentPage);
    lineOnPage += linesNeeded;
    hasPrintedOnPage = true;

    // Handle multi-page very long single block overflow
    while (lineOnPage > maxLines) {
      lineOnPage -= maxLines;
      currentPage += 1;
    }

    pos = nodeEnd;
  }

  return {
    decos: DecorationSet.create(doc, decorations),
    meta: { totalPages: currentPage, blockPages },
  };
}

export function createScreenplayPaginationPlugin(
  getPaperSize: () => PaperSize,
  onPaginated?: (meta: ScreenplayPaginationMeta) => void
): Plugin {
  return new Plugin({
    key: screenplayPaginationKey,
    state: {
      init(_config, state) {
        const res = buildPagination(state.doc, getPaperSize());
        onPaginated?.(res.meta);
        return res;
      },
      apply(tr, prev) {
        if (!tr.docChanged && !tr.getMeta("luminis-repaginate")) {
          return prev;
        }
        const res = buildPagination(tr.doc, getPaperSize());
        onPaginated?.(res.meta);
        return res;
      },
    },
    props: {
      decorations(state) {
        return screenplayPaginationKey.getState(state)?.decos ?? DecorationSet.empty;
      },
    },
  });
}
