import { DualColumnBlock, PaperSize, ScreenplayDoc } from "../../types/luminis";
import { compilePdf, drawLineRuns, drawWatermarkOp, PdfPageSpec, wrapRunsCourier } from "./pdfCore";

export function generateScreenplayPdfBytes(
  doc: ScreenplayDoc,
  paperSize: PaperSize,
  showSceneNumbers: boolean,
  autoContd: boolean,
  showMoreContd = true,
  includeTitlePage = true,
  watermark?: string
): Uint8Array {
  const pageW = paperSize === "a4" ? 595.28 : 612;
  const pageH = paperSize === "a4" ? 841.89 : 792;
  const maxLines = paperSize === "a4" ? 58 : 54;
  const charW = 7.2;
  const fontSize = 12;
  const lineH = 12;
  const topMargin = 72;

  const pages: PdfPageSpec[] = [];

  if (includeTitlePage && doc.title_page.length > 0) {
    const ops: string[] = [];
    const find = (keys: string[]) =>
      doc.title_page.find((e) => keys.includes(e.key.trim().toLowerCase()))?.values ?? [];
    const titles = find(["title"]);
    const credits = find(["credit"]);
    const authors = find(["author", "authors"]);
    const sources = find(["source"]);
    const contacts = find(["contact"]);
    const drafts = [...find(["draft date", "date"]), ...find(["copyright"])];

    let y = pageH * 0.36;
    for (const t of titles) {
      const up = t.toUpperCase();
      const x = Math.max(72, (pageW - up.length * charW) * 0.5);
      drawLineRuns(ops, x, y, pageH, fontSize, charW, [{ text: up, bold: true }]);
      y += 14.4;
    }
    if (credits.length) {
      y += 20;
      for (const c of credits) {
        const x = Math.max(72, (pageW - c.length * charW) * 0.5);
        drawLineRuns(ops, x, y, pageH, fontSize, charW, [{ text: c }]);
        y += 14.4;
      }
    }
    if (authors.length) {
      y += 8;
      for (const a of authors) {
        const x = Math.max(72, (pageW - a.length * charW) * 0.5);
        drawLineRuns(ops, x, y, pageH, fontSize, charW, [{ text: a }]);
        y += 14.4;
      }
    }
    if (sources.length) {
      y += 16;
      for (const s of sources) {
        const x = Math.max(72, (pageW - s.length * charW) * 0.5);
        drawLineRuns(ops, x, y, pageH, fontSize, charW, [{ text: s }]);
        y += 14.4;
      }
    }

    let cY = pageH - 72 - Math.max(1, contacts.length) * 14.4;
    for (const c of contacts) {
      drawLineRuns(ops, 108, cY, pageH, fontSize, charW, [{ text: c }]);
      cY += 14.4;
    }
    let dY = pageH - 72 - Math.max(1, drafts.length) * 14.4;
    for (const d of drafts) {
      const x = Math.max(320, pageW - 72 - d.length * charW);
      drawLineRuns(ops, x, dY, pageH, fontSize, charW, [{ text: d }]);
      dY += 14.4;
    }
    drawWatermarkOp(ops, watermark, pageW, pageH);
    pages.push({ width: pageW, height: pageH, ops });
  }

  let scriptPageNum = 1;
  let lineIdx = 0;
  let ops: string[] = [];

  const flushScriptPage = () => {
    drawWatermarkOp(ops, watermark, pageW, pageH);
    pages.push({ width: pageW, height: pageH, ops });
    scriptPageNum += 1;
    lineIdx = 0;
    ops = [];
    const label = `${scriptPageNum}.`;
    drawLineRuns(
      ops,
      pageW - 72 - label.length * charW,
      46,
      pageH,
      fontSize,
      charW,
      [{ text: label }]
    );
  };

  let lastSpeaker: string | null = null;
  let intervened = false;
  let autoSceneCounter = 0;

  for (let i = 0; i < doc.blocks.length; i++) {
    const b = doc.blocks[i];
    if (b.type === "section" || b.type === "synopsis" || b.type === "boneyard") {
      continue;
    }
    if (b.type === "page_break") {
      if (lineIdx > 0) flushScriptPage();
      continue;
    }

    if (b.type === "dual_dialogue") {
      lastSpeaker = null;
      intervened = false;
      const buildCol = (col: DualColumnBlock[]) => {
        const rows: {
          kind: "character" | "parenthetical" | "dialogue";
          spans: { text: string; bold?: boolean; italic?: boolean; underline?: boolean }[];
        }[] = [];
        for (const cb of col) {
          if (cb.type === "character") {
            const label = cb.extension
              ? `${cb.name.toUpperCase()} (${cb.extension.toUpperCase()})`
              : cb.name.toUpperCase();
            for (const sp of wrapRunsCourier([{ kind: "text", text: label }], 20)) {
              rows.push({ kind: "character", spans: sp });
            }
          } else if (cb.type === "parenthetical") {
            for (const sp of wrapRunsCourier(cb.runs, 20)) {
              rows.push({ kind: "parenthetical", spans: sp });
            }
          } else {
            for (const sp of wrapRunsCourier(cb.runs, 25)) {
              rows.push({ kind: "dialogue", spans: sp });
            }
          }
        }
        return rows;
      };
      const leftRows = buildCol(b.left);
      const rightRows = buildCol(b.right);
      const h = Math.max(leftRows.length, rightRows.length);
      const sb = lineIdx > 0 ? 1 : 0;
      if (lineIdx > 0 && lineIdx + sb + h > maxLines) flushScriptPage();
      else lineIdx += sb;

      for (let r = 0; r < h; r++) {
        const y = topMargin + 10 + lineIdx * lineH;
        const lr = leftRows[r];
        if (lr) {
          const x = lr.kind === "character" ? 156 : lr.kind === "parenthetical" ? 134 : 108;
          drawLineRuns(ops, x, y, pageH, fontSize, charW, lr.spans);
        }
        const rr = rightRows[r];
        if (rr) {
          const x = rr.kind === "character" ? 380 : rr.kind === "parenthetical" ? 358 : 332;
          drawLineRuns(ops, x, y, pageH, fontSize, charW, rr.spans);
        }
        lineIdx += 1;
      }
      continue;
    }

    let x = 108;
    let cols = 60;
    let sb = lineIdx > 0 ? 1 : 0;
    let wrapped: { text: string; bold?: boolean; italic?: boolean; underline?: boolean }[][];
    let sceneNum: string | null = null;
    let rightAlign = false;
    let centerAlign = false;
    let keepExtra = 0;

    if (b.type === "scene_heading") {
      lastSpeaker = null;
      intervened = false;
      sb = lineIdx > 0 ? 2 : 0;
      keepExtra = 2;
      autoSceneCounter += 1;
      sceneNum = b.scene_number ?? String(autoSceneCounter);
      wrapped = wrapRunsCourier(b.runs, 60, true).map((row) =>
        row.map((sp) => ({ ...sp, bold: true }))
      );
    } else if (b.type === "action") {
      if (lastSpeaker) intervened = true;
      wrapped = wrapRunsCourier(b.runs, 60);
    } else if (b.type === "character") {
      const canon = b.name.trim().toUpperCase();
      const addContd =
        autoContd && !b.extension && intervened && lastSpeaker === canon;
      const label = b.extension
        ? `${canon} (${b.extension.toUpperCase()})`
        : addContd
        ? `${canon} (CONT'D)`
        : canon;
      lastSpeaker = canon;
      intervened = false;
      x = 266;
      cols = 38;
      keepExtra = 2;
      wrapped = wrapRunsCourier([{ kind: "text", text: label }], cols);
    } else if (b.type === "parenthetical") {
      x = 223;
      cols = 25;
      sb = 0;
      keepExtra = 1;
      wrapped = wrapRunsCourier(b.runs, cols);
    } else if (b.type === "dialogue" || b.type === "lyric") {
      x = 180;
      cols = 35;
      sb = 0;
      wrapped = wrapRunsCourier(b.runs, cols);
    } else if (b.type === "transition") {
      if (lastSpeaker) intervened = true;
      rightAlign = true;
      wrapped = wrapRunsCourier(b.runs, 20, true);
    } else {
      centerAlign = true;
      wrapped = wrapRunsCourier(b.runs, 58);
    }

    if (lineIdx > 0 && lineIdx + sb + wrapped.length + keepExtra > maxLines) {
      const isSpeechMid =
        showMoreContd &&
        (b.type === "dialogue" || b.type === "parenthetical") &&
        lastSpeaker;
      if (isSpeechMid) {
        const yMore = topMargin + 10 + Math.min(lineIdx, maxLines - 1) * lineH;
        drawLineRuns(ops, 295, yMore, pageH, fontSize, charW, [{ text: "(MORE)" }]);
      }
      flushScriptPage();
      if (isSpeechMid && lastSpeaker) {
        const yContd = topMargin + 10;
        drawLineRuns(ops, 266, yContd, pageH, fontSize, charW, [
          { text: `${lastSpeaker} (CONT'D)` },
        ]);
        lineIdx += 1;
      }
    } else {
      lineIdx += sb;
    }

    for (let li = 0; li < wrapped.length; li++) {
      if (lineIdx >= maxLines) flushScriptPage();
      const row = wrapped[li];
      const textLen = row.reduce((acc, s) => acc + s.text.length, 0);
      const drawX = rightAlign
        ? Math.max(360, pageW - 72 - textLen * charW)
        : centerAlign
        ? Math.max(108, (pageW - textLen * charW) * 0.5)
        : x;
      const y = topMargin + 10 + lineIdx * lineH;

      if (showSceneNumbers && sceneNum && li === 0) {
        drawLineRuns(ops, 64, y, pageH, fontSize, charW, [
          { text: sceneNum, bold: true },
        ]);
        drawLineRuns(
          ops,
          Math.max(520, pageW - 44 - sceneNum.length * charW),
          y,
          pageH,
          fontSize,
          charW,
          [{ text: sceneNum, bold: true }]
        );
      }

      drawLineRuns(ops, drawX, y, pageH, fontSize, charW, row);
      lineIdx += 1;
    }
  }

  drawWatermarkOp(ops, watermark, pageW, pageH);
  pages.push({ width: pageW, height: pageH, ops });
  return compilePdf(pages, "Courier");
}

