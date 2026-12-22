import {
  DocumentKind,
  DocumentPayload,
  DualColumnBlock,
  InlineRun,
  NovelBlock,
  NovelDoc,
  ScreenplayBlock,
  ScreenplayDoc,
  TitlePageEntry,
} from "../types/luminis";

let dSeq = 1;
function nextDocxId(prefix = "docx"): string {
  dSeq += 1;
  return `${prefix}-${Date.now().toString(36)}-${dSeq}`;
}

interface ParsedPara {
  style: string | null;
  align: string | null;
  leftIndent: number;
  pageBreakBefore: boolean;
  hasPageBreak: boolean;
  isCourier: boolean;
  runs: InlineRun[];
}

type DocxElement =
  | { kind: "p"; para: ParsedPara }
  | { kind: "tbl"; rows: ParsedPara[][][] };

async function inflateRaw(compressed: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === "undefined") {
    throw new Error("This browser does not support DecompressionStream for .docx files.");
  }
  const copy = new Uint8Array(compressed.byteLength);
  copy.set(compressed);
  const ds = new DecompressionStream("deflate-raw");
  const stream = new Blob([copy]).stream().pipeThrough(ds);
  const ab = await new Response(stream).arrayBuffer();
  return new Uint8Array(ab);
}

async function extractZipTextEntries(
  buffer: ArrayBuffer,
  targets: string[]
): Promise<Map<string, string>> {
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);
  const decoder = new TextDecoder("utf-8");
  const targetSet = new Set(targets);
  const found = new Map<string, string>();

  // Locate End of Central Directory (EOCD)
  let eocdOffset = -1;
  const minOffset = Math.max(0, bytes.length - 65557);
  for (let i = bytes.length - 22; i >= minOffset; i -= 1) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) {
    throw new Error("Invalid .docx file (not a valid ZIP archive).");
  }

  const totalEntries = view.getUint16(eocdOffset + 10, true);
  let cdOffset = view.getUint32(eocdOffset + 16, true);

  for (let idx = 0; idx < totalEntries; idx += 1) {
    if (cdOffset + 46 > bytes.length || view.getUint32(cdOffset, true) !== 0x02014b50) {
      break;
    }
    const compressionMethod = view.getUint16(cdOffset + 10, true);
    const compressedSize = view.getUint32(cdOffset + 20, true);
    const nameLen = view.getUint16(cdOffset + 28, true);
    const extraLen = view.getUint16(cdOffset + 30, true);
    const commentLen = view.getUint16(cdOffset + 32, true);
    const localHeaderOffset = view.getUint32(cdOffset + 42, true);

    const name = decoder.decode(bytes.subarray(cdOffset + 46, cdOffset + 46 + nameLen));
    cdOffset += 46 + nameLen + extraLen + commentLen;

    if (!targetSet.has(name)) continue;

    if (
      localHeaderOffset + 30 > bytes.length ||
      view.getUint32(localHeaderOffset, true) !== 0x04034b50
    ) {
      continue;
    }
    const lhNameLen = view.getUint16(localHeaderOffset + 26, true);
    const lhExtraLen = view.getUint16(localHeaderOffset + 28, true);
    const dataStart = localHeaderOffset + 30 + lhNameLen + lhExtraLen;
    const slice = bytes.subarray(dataStart, dataStart + compressedSize);

    let outBytes: Uint8Array;
    if (compressionMethod === 0) {
      outBytes = slice;
    } else if (compressionMethod === 8) {
      outBytes = await inflateRaw(slice);
    } else {
      throw new Error(`Unsupported ZIP compression method (${compressionMethod}) in .docx.`);
    }
    found.set(name, decoder.decode(outBytes));
  }

  return found;
}

function getWAttr(el: Element, local: string): string | null {
  for (const attr of Array.from(el.attributes)) {
    if (attr.localName === local) return attr.value;
  }
  return null;
}

function isExplicitFalse(el: Element): boolean {
  const val = getWAttr(el, "val");
  if (!val) return false;
  const lower = val.toLowerCase();
  return lower === "0" || lower === "false" || lower === "off";
}

function pushRun(
  runs: InlineRun[],
  text: string,
  bold: boolean,
  italic: boolean,
  underline: boolean,
  strike: boolean
) {
  if (!text) return;
  const prev = runs[runs.length - 1];
  if (
    prev &&
    prev.kind === "text" &&
    Boolean(prev.bold) === bold &&
    Boolean(prev.italic) === italic &&
    Boolean(prev.underline) === underline &&
    Boolean(prev.strike) === strike
  ) {
    prev.text += text;
  } else {
    runs.push({ kind: "text", text, bold, italic, underline, strike });
  }
}

function parseParagraphEl(pEl: Element): ParsedPara {
  const para: ParsedPara = {
    style: null,
    align: null,
    leftIndent: 0,
    pageBreakBefore: false,
    hasPageBreak: false,
    isCourier: false,
    runs: [],
  };

  for (const child of Array.from(pEl.children)) {
    if (child.localName === "pPr") {
      for (const prop of Array.from(child.children)) {
        if (prop.localName === "pStyle") {
          para.style = getWAttr(prop, "val");
        } else if (prop.localName === "jc") {
          para.align = getWAttr(prop, "val");
        } else if (prop.localName === "ind") {
          const left = getWAttr(prop, "left") ?? getWAttr(prop, "start");
          if (left) {
            const parsed = Number.parseInt(left, 10);
            if (!Number.isNaN(parsed)) para.leftIndent = parsed;
          }
        } else if (prop.localName === "pageBreakBefore" && !isExplicitFalse(prop)) {
          para.pageBreakBefore = true;
        }
      }
    }
  }

  const walkRuns = (container: Element) => {
    for (const child of Array.from(container.children)) {
      if (child.localName === "del") continue;
      if (child.localName === "hyperlink" || child.localName === "ins" || child.localName === "smartTag") {
        walkRuns(child);
        continue;
      }
      if (child.localName !== "r") continue;

      let bold = false;
      let italic = false;
      let underline = false;
      let strike = false;
      let text = "";

      for (const rc of Array.from(child.children)) {
        if (rc.localName === "rPr") {
          for (const rp of Array.from(rc.children)) {
            if (rp.localName === "b" && !isExplicitFalse(rp)) bold = true;
            else if (rp.localName === "i" && !isExplicitFalse(rp)) italic = true;
            else if (rp.localName === "u") {
              const v = (getWAttr(rp, "val") || "single").toLowerCase();
              if (v !== "none" && v !== "0" && v !== "false") underline = true;
            } else if ((rp.localName === "strike" || rp.localName === "dstrike") && !isExplicitFalse(rp)) {
              strike = true;
            } else if (rp.localName === "rFonts") {
              const font = (
                getWAttr(rp, "ascii") ||
                getWAttr(rp, "hAnsi") ||
                getWAttr(rp, "cs") ||
                ""
              ).toLowerCase();
              if (font.includes("courier") || font.includes("consolas") || font.includes("mono")) {
                para.isCourier = true;
              }
            }
          }
        } else if (rc.localName === "t") {
          text += rc.textContent || "";
        } else if (rc.localName === "tab") {
          text += "\t";
        } else if (rc.localName === "br") {
          if ((getWAttr(rc, "type") || "").toLowerCase() === "page") {
            para.hasPageBreak = true;
          } else {
            text += "\n";
          }
        }
      }

      if (text) {
        pushRun(para.runs, text, bold, italic, underline, strike);
      }
    }
  };

  walkRuns(pEl);
  return para;
}

function paraPlain(p: ParsedPara): string {
  return p.runs
    .filter((r): r is Extract<InlineRun, { kind: "text" }> => r.kind === "text")
    .map((r) => r.text)
    .join("");
}

function isStandardSlug(trimmed: string): boolean {
  const up = trimmed.toUpperCase();
  return [
    "INT./EXT.",
    "INT/EXT.",
    "I/E.",
    "INT.",
    "EXT.",
    "EST.",
    "INT ",
    "EXT ",
    "INT./EXT ",
    "INT/EXT ",
    "I/E ",
  ].some((p) => up.startsWith(p));
}

function looksLikeScreenplay(elements: DocxElement[]): boolean {
  let nonEmpty = 0;
  let courier = 0;
  let slugs = 0;
  let indented = 0;
  let transitions = 0;

  for (const el of elements) {
    if (el.kind !== "p") continue;
    const t = paraPlain(el.para).trim();
    if (!t) continue;
    nonEmpty += 1;
    if (el.para.isCourier) courier += 1;
    if (isStandardSlug(t)) slugs += 1;
    if (el.para.leftIndent >= 1200) indented += 1;
    if (t.endsWith("TO:") && !/[a-z]/.test(t)) transitions += 1;
  }

  if (slugs === 0 || nonEmpty === 0) return false;
  return slugs >= 2 || courier / nonEmpty >= 0.35 || indented >= 2 || transitions >= 1;
}

function splitCharExt(raw: string): { name: string; extension: string | null } {
  const open = raw.indexOf("(");
  if (open > 0 && raw.endsWith(")")) {
    const ext = raw.slice(open + 1, -1).trim();
    return { name: raw.slice(0, open).trim(), extension: ext || null };
  }
  return { name: raw.trim(), extension: null };
}

function buildScreenplayFromDocx(
  elements: DocxElement[],
  coreTitle: string,
  coreAuthor: string
): ScreenplayDoc {
  const titlePage: TitlePageEntry[] = [];
  const blocks: ScreenplayBlock[] = [];

  let startIdx = 0;
  const leading: string[] = [];
  let sawBreak = false;
  for (let i = 0; i < elements.length; i += 1) {
    const el = elements[i];
    if (el.kind !== "p") break;
    const t = paraPlain(el.para).trim();
    if (el.para.hasPageBreak && !t) {
      startIdx = i + 1;
      sawBreak = true;
      break;
    }
    if (i > 12) break;
    if (t) {
      if (el.para.align === "center" || t.includes(":")) {
        leading.push(t);
      } else {
        break;
      }
    }
    if (el.para.hasPageBreak) {
      startIdx = i + 1;
      sawBreak = true;
      break;
    }
  }

  if (sawBreak && leading.length > 0) {
    for (const line of leading) {
      const colon = line.indexOf(":");
      if (colon > 0 && colon <= 24 && !isStandardSlug(line)) {
        const k = line.slice(0, colon).trim();
        const vals = line
          .slice(colon + 1)
          .split(" / ")
          .map((s) => s.trim())
          .filter(Boolean);
        titlePage.push({ key: k, values: vals });
      } else {
        titlePage.push({
          key: titlePage.length === 0 ? "Title" : "Author",
          values: [line],
        });
      }
    }
  } else {
    startIdx = 0;
    if (coreTitle) titlePage.push({ key: "Title", values: [coreTitle] });
    if (coreAuthor) titlePage.push({ key: "Author", values: [coreAuthor] });
  }

  let inDialogue = false;
  const pushPara = (p: ParsedPara) => {
    const t = paraPlain(p).trim();
    if (!t) {
      if (p.hasPageBreak || p.pageBreakBefore) {
        blocks.push({ type: "page_break", id: nextDocxId() });
      }
      inDialogue = false;
      return;
    }
    if (p.pageBreakBefore) {
      blocks.push({ type: "page_break", id: nextDocxId() });
    }
    const runs: InlineRun[] = p.runs.length ? p.runs : [{ kind: "text", text: t }];

    if (isStandardSlug(t)) {
      inDialogue = false;
      const m = /^(.*?)\s*\[#([^#\]]+)#\]\s*$/.exec(t);
      blocks.push({
        type: "scene_heading",
        id: nextDocxId(),
        runs: m ? [{ kind: "text", text: m[1].trim() }] : runs,
        scene_number: m ? m[2].trim() : null,
      });
      return;
    }
    if (p.align === "right" || (t.endsWith("TO:") && !/[a-z]/.test(t))) {
      inDialogue = false;
      blocks.push({ type: "transition", id: nextDocxId(), runs });
      return;
    }
    if (p.align === "center") {
      inDialogue = false;
      blocks.push({ type: "centered", id: nextDocxId(), runs });
      return;
    }
    const isAllCaps = /[A-Z]/.test(t) && !/[a-z]/.test(t);
    if (p.leftIndent >= 2600 && isAllCaps) {
      const { name, extension } = splitCharExt(t);
      blocks.push({ type: "character", id: nextDocxId(), name, extension });
      inDialogue = true;
      return;
    }
    if ((p.leftIndent >= 1800 || inDialogue) && t.startsWith("(") && t.endsWith(")")) {
      blocks.push({ type: "parenthetical", id: nextDocxId(), runs });
      inDialogue = true;
      return;
    }
    if (p.leftIndent >= 1100) {
      blocks.push({ type: "dialogue", id: nextDocxId(), runs });
      return;
    }
    inDialogue = false;
    blocks.push({ type: "action", id: nextDocxId(), runs });
  };

  for (const el of elements.slice(startIdx)) {
    if (el.kind === "tbl") {
      if (el.rows.length > 0 && el.rows[0].length === 2) {
        const toCol = (paras: ParsedPara[]): DualColumnBlock[] => {
          const out: DualColumnBlock[] = [];
          paras.forEach((p, idx) => {
            const t = paraPlain(p).trim();
            if (!t) return;
            if (idx === 0 && !/[a-z]/.test(t)) {
              const { name, extension } = splitCharExt(t);
              out.push({ type: "character", id: nextDocxId("dc"), name, extension });
            } else if (t.startsWith("(") && t.endsWith(")")) {
              out.push({ type: "parenthetical", id: nextDocxId("dp"), runs: p.runs });
            } else {
              out.push({ type: "dialogue", id: nextDocxId("dd"), runs: p.runs });
            }
          });
          return out;
        };
        const left = toCol(el.rows[0][0]);
        const right = toCol(el.rows[0][1]);
        if (left.length || right.length) {
          blocks.push({ type: "dual_dialogue", id: nextDocxId("dual"), left, right });
          inDialogue = false;
          continue;
        }
      }
      for (const row of el.rows) {
        for (const cell of row) {
          for (const p of cell) pushPara(p);
        }
      }
    } else {
      pushPara(el.para);
    }
  }

  if (blocks.length === 0) {
    blocks.push({ type: "action", id: nextDocxId(), runs: [{ kind: "text", text: "" }] });
  }
  return { title_page: titlePage, blocks };
}

function buildNovelFromDocx(
  elements: DocxElement[],
  coreTitle: string,
  coreAuthor: string
): NovelDoc {
  const metadata = {
    title: coreTitle,
    subtitle: "",
    author: coreAuthor,
    surname: (coreAuthor.trim().split(/\s+/).pop() || "").toUpperCase(),
    draft_date: new Date().toISOString().slice(0, 10),
    target_words: null,
    cover_style: "",
    cover_bg: "",
    cover_text: "",
    cover_accent: "",
    cover_image: "",
    extra: [] as [string, string][],
  };

  const paras: ParsedPara[] = [];
  for (const el of elements) {
    if (el.kind === "p") {
      paras.push(el.para);
    } else {
      for (const row of el.rows) {
        for (const cell of row) {
          for (const p of cell) paras.push(p);
        }
      }
    }
  }

  let startIdx = 0;
  const breakPos = paras
    .slice(0, 6)
    .findIndex((p) => p.hasPageBreak && !paraPlain(p).trim());
  if (breakPos >= 0) {
    const lines = paras
      .slice(0, breakPos)
      .map((p) => paraPlain(p).trim())
      .filter(Boolean);
    if (lines.length > 0 && lines.length <= 3) {
      if (!metadata.title) metadata.title = lines[0];
      if (lines[1]) {
        const byMatch = /^by\s+(.+)$/i.exec(lines[1]);
        if (byMatch) {
          if (!metadata.author) {
            metadata.author = byMatch[1].trim();
            metadata.surname = (metadata.author.split(/\s+/).pop() || "").toUpperCase();
          }
        } else if (!metadata.subtitle) {
          metadata.subtitle = lines[1];
        }
      }
      startIdx = breakPos + 1;
    }
  }

  const blocks: NovelBlock[] = [];
  for (const p of paras.slice(startIdx)) {
    const t = paraPlain(p).trim();
    if (!t) continue;
    const style = (p.style || "").toLowerCase();

    if (blocks.length === 0 && style === "title") {
      if (!metadata.title) metadata.title = t;
      continue;
    }
    if (blocks.length === 0 && style === "subtitle") {
      if (!metadata.subtitle) metadata.subtitle = t;
      continue;
    }

    if (
      (t === "***" || t === "* * *" || t === "* * * *" || t === "#" || t === "---") &&
      (p.align === "center" || t !== "#")
    ) {
      blocks.push({ type: "scene_break", id: nextDocxId() });
      continue;
    }

    if (
      style === "heading1" ||
      style === "heading 1" ||
      style === "chapter" ||
      (p.pageBreakBefore && p.align === "center" && t.length <= 120)
    ) {
      blocks.push({ type: "chapter_heading", id: nextDocxId(), text: t, synopsis: null });
      continue;
    }

    if (
      style === "heading2" ||
      style === "heading 2" ||
      style === "heading3" ||
      style === "heading 3"
    ) {
      blocks.push({ type: "scene_heading", id: nextDocxId(), text: t, synopsis: null });
      continue;
    }

    if (style.includes("quote") || style === "blocktext") {
      blocks.push({ type: "block_quote", id: nextDocxId(), runs: p.runs });
      continue;
    }

    blocks.push({ type: "paragraph", id: nextDocxId(), runs: p.runs });
  }

  if (blocks.length === 0) {
    blocks.push({ type: "paragraph", id: nextDocxId(), runs: [{ kind: "text", text: "" }] });
  }

  return { metadata, blocks };
}

export async function parseDocxBrowser(
  buffer: ArrayBuffer,
  fallbackName: string
): Promise<{ kind: DocumentKind; title: string; document: DocumentPayload }> {
  const entries = await extractZipTextEntries(buffer, [
    "word/document.xml",
    "docProps/core.xml",
  ]);
  const docXmlStr = entries.get("word/document.xml");
  if (!docXmlStr) {
    throw new Error("Missing word/document.xml inside .docx archive.");
  }

  const parser = new DOMParser();
  const xmlDoc = parser.parseFromString(docXmlStr, "application/xml");
  const body = Array.from(xmlDoc.getElementsByTagName("*")).find(
    (el) => el.localName === "body"
  );
  if (!body) {
    throw new Error("Invalid Word document: missing document body.");
  }

  let coreTitle = "";
  let coreAuthor = "";
  const coreXmlStr = entries.get("docProps/core.xml");
  if (coreXmlStr) {
    const coreDoc = parser.parseFromString(coreXmlStr, "application/xml");
    for (const el of Array.from(coreDoc.getElementsByTagName("*"))) {
      if (el.localName === "title" && !coreTitle) coreTitle = (el.textContent || "").trim();
      if (el.localName === "creator" && !coreAuthor) coreAuthor = (el.textContent || "").trim();
    }
  }

  const elements: DocxElement[] = [];
  for (const child of Array.from(body.children)) {
    if (child.localName === "p") {
      elements.push({ kind: "p", para: parseParagraphEl(child) });
    } else if (child.localName === "tbl") {
      const rows: ParsedPara[][][] = [];
      for (const tr of Array.from(child.children)) {
        if (tr.localName !== "tr") continue;
        const cells: ParsedPara[][] = [];
        for (const tc of Array.from(tr.children)) {
          if (tc.localName !== "tc") continue;
          const cellParas: ParsedPara[] = [];
          for (const cp of Array.from(tc.children)) {
            if (cp.localName === "p") cellParas.push(parseParagraphEl(cp));
          }
          cells.push(cellParas);
        }
        rows.push(cells);
      }
      elements.push({ kind: "tbl", rows });
    }
  }

  const baseName = fallbackName.replace(/\.docx$/i, "");

  if (looksLikeScreenplay(elements)) {
    const doc = buildScreenplayFromDocx(elements, coreTitle, coreAuthor);
    const title =
      doc.title_page.find((e) => e.key.toLowerCase() === "title")?.values[0] || baseName;
    return { kind: "screenplay", title, document: { kind: "screenplay", doc } };
  }

  const doc = buildNovelFromDocx(elements, coreTitle, coreAuthor);
  const title = doc.metadata.title.trim() || baseName;
  return { kind: "novel", title, document: { kind: "novel", doc } };
}
