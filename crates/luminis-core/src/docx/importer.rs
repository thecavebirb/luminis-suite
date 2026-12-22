use std::io::{Cursor, Read};

use chrono::Utc;
use quick_xml::events::{BytesStart, Event};
use quick_xml::{Reader, XmlVersion};
use zip::ZipArchive;

use crate::model::{
    DocumentKind, DocumentPayload, DualColumnBlock, InlineRun, NovelBlock, NovelDoc,
    NovelMetadata, ScreenplayBlock, ScreenplayDoc, TitlePageEntry,
};

struct IdGen(usize);
impl IdGen {
    fn next(&mut self, prefix: &str) -> String {
        self.0 += 1;
        format!("{prefix}-{}", self.0)
    }
}

#[derive(Debug, Clone)]
struct ParsedPara {
    style: Option<String>,
    align: Option<String>,
    left_indent: u32,
    page_break_before: bool,
    has_page_break: bool,
    is_courier: bool,
    runs: Vec<InlineRun>,
}

#[derive(Debug, Clone)]
enum DocxElement {
    Paragraph(ParsedPara),
    Table(Vec<Vec<Vec<ParsedPara>>>), // rows -> cells -> paragraphs
}

#[derive(Debug, Default)]
struct CoreMeta {
    title: String,
    author: String,
}

pub fn import_docx(bytes: &[u8]) -> Result<(DocumentKind, DocumentPayload), String> {
    let mut archive = ZipArchive::new(Cursor::new(bytes))
        .map_err(|e| format!("Invalid .docx archive: {e}"))?;

    let doc_xml = {
        let mut file = archive
            .by_name("word/document.xml")
            .map_err(|e| format!("Missing word/document.xml in .docx: {e}"))?;
        let mut s = String::new();
        file.read_to_string(&mut s)
            .map_err(|e| format!("Failed to read word/document.xml: {e}"))?;
        s
    };

    let core_meta = if let Ok(mut file) = archive.by_name("docProps/core.xml") {
        let mut s = String::new();
        if file.read_to_string(&mut s).is_ok() {
            parse_core_xml(&s)
        } else {
            CoreMeta::default()
        }
    } else {
        CoreMeta::default()
    };

    let elements = parse_document_xml(&doc_xml)?;

    if looks_like_screenplay(&elements) {
        let doc = build_screenplay_doc(&elements, &core_meta);
        Ok((DocumentKind::Screenplay, DocumentPayload::Screenplay(doc)))
    } else {
        let doc = build_novel_doc(&elements, &core_meta);
        Ok((DocumentKind::Novel, DocumentPayload::Novel(doc)))
    }
}

fn parse_core_xml(xml: &str) -> CoreMeta {
    let mut reader = Reader::from_str(xml);
    let mut meta = CoreMeta::default();
    let mut current: Option<&'static str> = None;

    loop {
        match reader.read_event() {
            Ok(Event::Start(e)) => {
                let qname = e.name();
                let local = local_name(qname.as_ref());
                current = match local {
                    "title" => Some("title"),
                    "creator" => Some("creator"),
                    _ => None,
                };
            }
            Ok(Event::Text(e)) => {
                if let Some(field) = current {
                    let raw = e.xml_content(XmlVersion::Implicit1_0);
                    if let Ok(decoded) = quick_xml::escape::unescape(&raw) {
                        match field {
                            "title" => meta.title.push_str(&decoded),
                            "creator" => meta.author.push_str(&decoded),
                            _ => {}
                        }
                    }
                }
            }
            Ok(Event::End(_)) => {
                current = None;
            }
            Ok(Event::Eof) | Err(_) => break,
            _ => {}
        }
    }
    meta.title = meta.title.trim().to_string();
    meta.author = meta.author.trim().to_string();
    meta
}

fn parse_document_xml(xml: &str) -> Result<Vec<DocxElement>, String> {
    let mut reader = Reader::from_str(xml);
    reader.config_mut().trim_text(false);

    let mut elements: Vec<DocxElement> = Vec::new();

    let mut in_body = false;
    let mut in_tbl = false;
    let mut cur_table: Vec<Vec<Vec<ParsedPara>>> = Vec::new();
    let mut cur_row: Vec<Vec<ParsedPara>> = Vec::new();
    let mut cur_cell: Vec<ParsedPara> = Vec::new();

    let mut in_para = false;
    let mut cur_para = empty_para();

    let mut in_run = false;
    let mut in_rpr = false;
    let mut in_text = false;
    let mut del_depth: usize = 0;

    let mut run_bold = false;
    let mut run_italic = false;
    let mut run_underline = false;
    let mut run_strike = false;
    let mut run_text = String::new();

    loop {
        match reader.read_event() {
            Ok(Event::Start(e)) => {
                let qname = e.name();
                let lname = local_name(qname.as_ref());
                if del_depth > 0 {
                    if lname == "del" {
                        del_depth += 1;
                    }
                    continue;
                }
                match lname {
                    "body" => in_body = true,
                    "del" => del_depth = 1,
                    "tbl" if in_body && !in_tbl => {
                        in_tbl = true;
                        cur_table.clear();
                    }
                    "tr" if in_tbl => cur_row.clear(),
                    "tc" if in_tbl => cur_cell.clear(),
                    "p" if in_body => {
                        in_para = true;
                        cur_para = empty_para();
                    }
                    "pStyle" if in_para => {
                        if let Some(v) = get_attr(&e, "val") {
                            cur_para.style = Some(v);
                        }
                    }
                    "jc" if in_para => {
                        if let Some(v) = get_attr(&e, "val") {
                            cur_para.align = Some(v);
                        }
                    }
                    "ind" if in_para => {
                        if let Some(v) = get_attr(&e, "left").or_else(|| get_attr(&e, "start")) {
                            if let Ok(n) = v.parse::<u32>() {
                                cur_para.left_indent = n;
                            }
                        }
                    }
                    "pageBreakBefore" if in_para => {
                        if !is_explicit_false(&e) {
                            cur_para.page_break_before = true;
                        }
                    }
                    "r" if in_para => {
                        in_run = true;
                        run_bold = false;
                        run_italic = false;
                        run_underline = false;
                        run_strike = false;
                        run_text.clear();
                    }
                    "rPr" if in_run => in_rpr = true,
                    "b" if in_rpr => {
                        if !is_explicit_false(&e) {
                            run_bold = true;
                        }
                    }
                    "i" if in_rpr => {
                        if !is_explicit_false(&e) {
                            run_italic = true;
                        }
                    }
                    "u" if in_rpr => {
                        let val = get_attr(&e, "val").unwrap_or_else(|| "single".to_string());
                        if !val.eq_ignore_ascii_case("none") && val != "0" && val != "false" {
                            run_underline = true;
                        }
                    }
                    "strike" | "dstrike" if in_rpr => {
                        if !is_explicit_false(&e) {
                            run_strike = true;
                        }
                    }
                    "rFonts" if in_rpr => {
                        if is_courier_font(&e) {
                            cur_para.is_courier = true;
                        }
                    }
                    "t" if in_run => in_text = true,
                    "br" if in_run => {
                        if let Some(t) = get_attr(&e, "type") {
                            if t.eq_ignore_ascii_case("page") {
                                cur_para.has_page_break = true;
                                continue;
                            }
                        }
                        run_text.push('\n');
                    }
                    "tab" if in_run => run_text.push('\t'),
                    _ => {}
                }
            }
            Ok(Event::Empty(e)) => {
                if del_depth > 0 {
                    continue;
                }
                let qname = e.name();
                let lname = local_name(qname.as_ref());
                match lname {
                    "p" if in_body => {
                        let p = empty_para();
                        if in_tbl {
                            cur_cell.push(p);
                        } else {
                            elements.push(DocxElement::Paragraph(p));
                        }
                    }
                    "pStyle" if in_para => {
                        if let Some(v) = get_attr(&e, "val") {
                            cur_para.style = Some(v);
                        }
                    }
                    "jc" if in_para => {
                        if let Some(v) = get_attr(&e, "val") {
                            cur_para.align = Some(v);
                        }
                    }
                    "ind" if in_para => {
                        if let Some(v) = get_attr(&e, "left").or_else(|| get_attr(&e, "start")) {
                            if let Ok(n) = v.parse::<u32>() {
                                cur_para.left_indent = n;
                            }
                        }
                    }
                    "pageBreakBefore" if in_para => {
                        if !is_explicit_false(&e) {
                            cur_para.page_break_before = true;
                        }
                    }
                    "b" if in_rpr => {
                        if !is_explicit_false(&e) {
                            run_bold = true;
                        }
                    }
                    "i" if in_rpr => {
                        if !is_explicit_false(&e) {
                            run_italic = true;
                        }
                    }
                    "u" if in_rpr => {
                        let val = get_attr(&e, "val").unwrap_or_else(|| "single".to_string());
                        if !val.eq_ignore_ascii_case("none") && val != "0" && val != "false" {
                            run_underline = true;
                        }
                    }
                    "strike" | "dstrike" if in_rpr => {
                        if !is_explicit_false(&e) {
                            run_strike = true;
                        }
                    }
                    "rFonts" if in_rpr => {
                        if is_courier_font(&e) {
                            cur_para.is_courier = true;
                        }
                    }
                    "br" if in_run => {
                        if let Some(t) = get_attr(&e, "type") {
                            if t.eq_ignore_ascii_case("page") {
                                cur_para.has_page_break = true;
                                continue;
                            }
                        }
                        run_text.push('\n');
                    }
                    "tab" if in_run => run_text.push('\t'),
                    _ => {}
                }
            }
            Ok(Event::Text(e)) => {
                if del_depth > 0 || !in_text {
                    continue;
                }
                let raw = e.xml_content(XmlVersion::Implicit1_0);
                let decoded = quick_xml::escape::unescape(&raw)
                    .map_err(|err| format!("DOCX XML text decode error: {err}"))?;
                run_text.push_str(&decoded);
            }
            Ok(Event::End(e)) => {
                let qname = e.name();
                let lname = local_name(qname.as_ref());
                if del_depth > 0 {
                    if lname == "del" {
                        del_depth -= 1;
                    }
                    continue;
                }
                match lname {
                    "t" => in_text = false,
                    "rPr" => in_rpr = false,
                    "r" if in_run => {
                        if !run_text.is_empty() {
                            push_run(
                                &mut cur_para.runs,
                                std::mem::take(&mut run_text),
                                run_bold,
                                run_italic,
                                run_underline,
                                run_strike,
                            );
                        }
                        in_run = false;
                        in_rpr = false;
                        in_text = false;
                    }
                    "p" if in_para => {
                        let finished = std::mem::replace(&mut cur_para, empty_para());
                        if in_tbl {
                            cur_cell.push(finished);
                        } else {
                            elements.push(DocxElement::Paragraph(finished));
                        }
                        in_para = false;
                    }
                    "tc" if in_tbl => {
                        cur_row.push(std::mem::take(&mut cur_cell));
                    }
                    "tr" if in_tbl => {
                        cur_table.push(std::mem::take(&mut cur_row));
                    }
                    "tbl" if in_tbl => {
                        elements.push(DocxElement::Table(std::mem::take(&mut cur_table)));
                        in_tbl = false;
                    }
                    "body" => in_body = false,
                    _ => {}
                }
            }
            Ok(Event::Eof) => break,
            Err(err) => return Err(format!("DOCX XML parse error: {err}")),
            _ => {}
        }
    }

    Ok(elements)
}

fn empty_para() -> ParsedPara {
    ParsedPara {
        style: None,
        align: None,
        left_indent: 0,
        page_break_before: false,
        has_page_break: false,
        is_courier: false,
        runs: Vec::new(),
    }
}

fn local_name(full: &str) -> &str {
    match full.rfind(':') {
        Some(idx) => &full[idx + 1..],
        None => full,
    }
}

fn get_attr(e: &BytesStart<'_>, target_local: &str) -> Option<String> {
    for attr in e.attributes().flatten() {
        if local_name(attr.key.as_ref()) == target_local {
            if let Ok(v) = attr.normalized_value(XmlVersion::Implicit1_0) {
                return Some(v.to_string());
            }
        }
    }
    None
}

fn is_explicit_false(e: &BytesStart<'_>) -> bool {
    if let Some(v) = get_attr(e, "val") {
        let lower = v.to_ascii_lowercase();
        return lower == "0" || lower == "false" || lower == "off";
    }
    false
}

fn is_courier_font(e: &BytesStart<'_>) -> bool {
    for key in ["ascii", "hAnsi", "cs"] {
        if let Some(f) = get_attr(e, key) {
            let lower = f.to_ascii_lowercase();
            if lower.contains("courier") || lower.contains("consolas") || lower.contains("mono") {
                return true;
            }
        }
    }
    false
}

fn push_run(
    runs: &mut Vec<InlineRun>,
    text: String,
    bold: bool,
    italic: bool,
    underline: bool,
    strike: bool,
) {
    if let Some(InlineRun::Text {
        text: prev_text,
        bold: pb,
        italic: pi,
        underline: pu,
        strike: ps,
    }) = runs.last_mut()
    {
        if *pb == bold && *pi == italic && *pu == underline && *ps == strike {
            prev_text.push_str(&text);
            return;
        }
    }
    runs.push(InlineRun::Text {
        text,
        bold,
        italic,
        underline,
        strike,
    });
}

fn para_plain(p: &ParsedPara) -> String {
    let mut out = String::new();
    for r in &p.runs {
        if let InlineRun::Text { text, .. } = r {
            out.push_str(text);
        }
    }
    out
}

fn is_standard_slug(trimmed: &str) -> bool {
    let up = trimmed.to_ascii_uppercase();
    [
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
    ]
    .iter()
    .any(|p| up.starts_with(p))
}

fn looks_like_screenplay(elements: &[DocxElement]) -> bool {
    let mut non_empty_paras = 0usize;
    let mut courier_paras = 0usize;
    let mut slug_count = 0usize;
    let mut indented_script_paras = 0usize;
    let mut transition_count = 0usize;

    for el in elements {
        if let DocxElement::Paragraph(p) = el {
            let trimmed = para_plain(p).trim().to_string();
            if trimmed.is_empty() {
                continue;
            }
            non_empty_paras += 1;
            if p.is_courier {
                courier_paras += 1;
            }
            if is_standard_slug(&trimmed) {
                slug_count += 1;
            }
            if p.left_indent >= 1200 {
                indented_script_paras += 1;
            }
            if trimmed.ends_with("TO:") && !trimmed.chars().any(|c| c.is_lowercase()) {
                transition_count += 1;
            }
        }
    }

    if slug_count == 0 || non_empty_paras == 0 {
        return false;
    }
    let courier_ratio = courier_paras as f64 / non_empty_paras as f64;
    slug_count >= 2 || courier_ratio >= 0.35 || indented_script_paras >= 2 || transition_count >= 1
}

fn build_screenplay_doc(elements: &[DocxElement], core: &CoreMeta) -> ScreenplayDoc {
    let mut ids = IdGen(0);
    let mut title_page: Vec<TitlePageEntry> = Vec::new();
    let mut blocks: Vec<ScreenplayBlock> = Vec::new();

    // Check if leading centered paragraphs before the first page break form a title page
    let mut start_idx = 0usize;
    let mut leading_meta: Vec<String> = Vec::new();
    let mut saw_break = false;
    for (idx, el) in elements.iter().enumerate() {
        match el {
            DocxElement::Paragraph(p) => {
                let txt = para_plain(p).trim().to_string();
                if p.has_page_break && txt.is_empty() {
                    start_idx = idx + 1;
                    saw_break = true;
                    break;
                }
                if idx > 12 {
                    break;
                }
                if !txt.is_empty() {
                    if p.align.as_deref() == Some("center") || txt.contains(':') {
                        leading_meta.push(txt);
                    } else {
                        break;
                    }
                }
                if p.has_page_break {
                    start_idx = idx + 1;
                    saw_break = true;
                    break;
                }
            }
            DocxElement::Table(_) => break,
        }
    }

    if saw_break && !leading_meta.is_empty() {
        for line in &leading_meta {
            if let Some(colon) = line.find(':') {
                let k = line[..colon].trim();
                let v = line[colon + 1..].trim();
                if !k.is_empty() && k.len() <= 24 && !is_standard_slug(line) {
                    let values = v
                        .split(" / ")
                        .map(|s| s.trim().to_string())
                        .filter(|s| !s.is_empty())
                        .collect::<Vec<_>>();
                    title_page.push(TitlePageEntry {
                        key: k.to_string(),
                        values,
                    });
                    continue;
                }
            }
            if title_page.is_empty() {
                title_page.push(TitlePageEntry {
                    key: "Title".to_string(),
                    values: vec![line.clone()],
                });
            } else {
                title_page.push(TitlePageEntry {
                    key: "Author".to_string(),
                    values: vec![line.clone()],
                });
            }
        }
    } else {
        start_idx = 0;
        if !core.title.is_empty() {
            title_page.push(TitlePageEntry {
                key: "Title".to_string(),
                values: vec![core.title.clone()],
            });
        }
        if !core.author.is_empty() {
            title_page.push(TitlePageEntry {
                key: "Author".to_string(),
                values: vec![core.author.clone()],
            });
        }
    }

    let mut in_dialogue = false;

    for el in &elements[start_idx..] {
        match el {
            DocxElement::Table(rows) => {
                // 2-column table -> dual dialogue
                if let Some(first_row) = rows.first() {
                    if first_row.len() == 2 {
                        let left = parse_dual_column(&mut ids, &first_row[0]);
                        let right = parse_dual_column(&mut ids, &first_row[1]);
                        if !left.is_empty() || !right.is_empty() {
                            blocks.push(ScreenplayBlock::DualDialogue {
                                id: ids.next("docx"),
                                left,
                                right,
                            });
                            in_dialogue = false;
                            continue;
                        }
                    }
                }
                for row in rows {
                    for cell in row {
                        for p in cell {
                            push_screenplay_para(&mut ids, p, &mut in_dialogue, &mut blocks);
                        }
                    }
                }
            }
            DocxElement::Paragraph(p) => {
                push_screenplay_para(&mut ids, p, &mut in_dialogue, &mut blocks);
            }
        }
    }

    if blocks.is_empty() {
        blocks.push(ScreenplayBlock::Action {
            id: ids.next("docx"),
            runs: vec![InlineRun::plain("")],
            forced: false,
        });
    }

    ScreenplayDoc { title_page, blocks }
}

fn parse_dual_column(ids: &mut IdGen, paras: &[ParsedPara]) -> Vec<DualColumnBlock> {
    let mut out = Vec::new();
    for (idx, p) in paras.iter().enumerate() {
        let trimmed = para_plain(p).trim().to_string();
        if trimmed.is_empty() {
            continue;
        }
        if idx == 0 && !trimmed.chars().any(|c| c.is_lowercase()) {
            let (name, extension) = split_character_ext(&trimmed);
            out.push(DualColumnBlock::Character {
                id: ids.next("dc"),
                name,
                extension,
                forced: false,
            });
        } else if trimmed.starts_with('(') && trimmed.ends_with(')') {
            out.push(DualColumnBlock::Parenthetical {
                id: ids.next("dp"),
                runs: p.runs.clone(),
            });
        } else {
            out.push(DualColumnBlock::Dialogue {
                id: ids.next("dd"),
                runs: p.runs.clone(),
            });
        }
    }
    out
}

fn split_character_ext(raw: &str) -> (String, Option<String>) {
    if let Some(open) = raw.find('(') {
        if raw.ends_with(')') && open > 0 {
            let name = raw[..open].trim().to_string();
            let ext = raw[open + 1..raw.len() - 1].trim().to_string();
            return (name, if ext.is_empty() { None } else { Some(ext) });
        }
    }
    (raw.trim().to_string(), None)
}

fn push_screenplay_para(
    ids: &mut IdGen,
    p: &ParsedPara,
    in_dialogue: &mut bool,
    blocks: &mut Vec<ScreenplayBlock>,
) {
    let trimmed = para_plain(p).trim().to_string();
    if trimmed.is_empty() {
        if p.has_page_break || p.page_break_before {
            blocks.push(ScreenplayBlock::PageBreak {
                id: ids.next("docx"),
            });
        }
        *in_dialogue = false;
        return;
    }

    if p.page_break_before {
        blocks.push(ScreenplayBlock::PageBreak {
            id: ids.next("docx"),
        });
    }

    let runs = if p.runs.is_empty() {
        vec![InlineRun::plain(trimmed.clone())]
    } else {
        p.runs.clone()
    };

    if is_standard_slug(&trimmed) {
        *in_dialogue = false;
        let (clean_runs, scene_number) = extract_scene_number(&trimmed, runs);
        blocks.push(ScreenplayBlock::SceneHeading {
            id: ids.next("docx"),
            runs: clean_runs,
            scene_number,
            forced: false,
        });
        return;
    }

    if p.align.as_deref() == Some("right")
        || (trimmed.ends_with("TO:") && !trimmed.chars().any(|c| c.is_lowercase()))
    {
        *in_dialogue = false;
        blocks.push(ScreenplayBlock::Transition {
            id: ids.next("docx"),
            runs,
            forced: false,
        });
        return;
    }

    if p.align.as_deref() == Some("center") {
        *in_dialogue = false;
        blocks.push(ScreenplayBlock::Centered {
            id: ids.next("docx"),
            runs,
        });
        return;
    }

    // Character cue: heavily indented (>= 2600 twips) or ALL CAPS cue
    let is_all_caps =
        trimmed.chars().any(|c| c.is_ascii_uppercase()) && !trimmed.chars().any(|c| c.is_lowercase());
    if p.left_indent >= 2600 && is_all_caps {
        let (name, extension) = split_character_ext(&trimmed);
        blocks.push(ScreenplayBlock::Character {
            id: ids.next("docx"),
            name,
            extension,
            forced: false,
            dual: false,
        });
        *in_dialogue = true;
        return;
    }

    if (p.left_indent >= 1800 || *in_dialogue) && trimmed.starts_with('(') && trimmed.ends_with(')') {
        blocks.push(ScreenplayBlock::Parenthetical {
            id: ids.next("docx"),
            runs,
        });
        *in_dialogue = true;
        return;
    }

    if p.left_indent >= 1100 || *in_dialogue {
        if *in_dialogue && p.left_indent < 1100 {
            // Unindented paragraph after dialogue is action unless it's a continuation
            *in_dialogue = false;
            blocks.push(ScreenplayBlock::Action {
                id: ids.next("docx"),
                runs,
                forced: false,
            });
            return;
        }
        blocks.push(ScreenplayBlock::Dialogue {
            id: ids.next("docx"),
            runs,
        });
        return;
    }

    *in_dialogue = false;
    blocks.push(ScreenplayBlock::Action {
        id: ids.next("docx"),
        runs,
        forced: false,
    });
}

fn extract_scene_number(trimmed: &str, runs: Vec<InlineRun>) -> (Vec<InlineRun>, Option<String>) {
    // Handle Luminis DOCX export suffix `  [#1#]` or Fountain `#1#`
    if let Some(start) = trimmed.rfind("[#") {
        if let Some(end_rel) = trimmed[start + 2..].find("#]") {
            let num = trimmed[start + 2..start + 2 + end_rel].trim().to_string();
            let base = trimmed[..start].trim_end().to_string();
            if !num.is_empty() && !base.is_empty() {
                return (vec![InlineRun::plain(base)], Some(num));
            }
        }
    }
    (runs, None)
}

fn build_novel_doc(elements: &[DocxElement], core: &CoreMeta) -> NovelDoc {
    let mut ids = IdGen(0);
    let mut metadata = NovelMetadata {
        title: core.title.clone(),
        subtitle: String::new(),
        author: core.author.clone(),
        surname: core
            .author
            .split_whitespace()
            .last()
            .unwrap_or("")
            .to_ascii_uppercase(),
        draft_date: Utc::now().format("%Y-%m-%d").to_string(),
        target_words: None,
        cover_style: String::new(),
        cover_bg: String::new(),
        cover_text: String::new(),
        cover_accent: String::new(),
        cover_image: String::new(),
        extra: Vec::new(),
    };

    // Flatten tables into paragraphs for prose import
    let mut paras: Vec<&ParsedPara> = Vec::new();
    for el in elements {
        match el {
            DocxElement::Paragraph(p) => paras.push(p),
            DocxElement::Table(rows) => {
                for row in rows {
                    for cell in row {
                        for p in cell {
                            paras.push(p);
                        }
                    }
                }
            }
        }
    }

    let mut start_idx = 0usize;
    // Detect Luminis-style title page (centered title + optional "by Author" followed by page break)
    if let Some(break_pos) = paras.iter().take(6).position(|p| {
        p.has_page_break && para_plain(p).trim().is_empty()
    }) {
        let mut header_lines: Vec<String> = Vec::new();
        for p in &paras[..break_pos] {
            let t = para_plain(p).trim().to_string();
            if !t.is_empty() {
                header_lines.push(t);
            }
        }
        if !header_lines.is_empty() && header_lines.len() <= 3 {
            if metadata.title.is_empty() {
                metadata.title = header_lines[0].clone();
            }
            if let Some(second) = header_lines.get(1) {
                let stripped = second
                    .strip_prefix("by ")
                    .or_else(|| second.strip_prefix("By "))
                    .or_else(|| second.strip_prefix("BY "));
                if let Some(auth) = stripped {
                    if metadata.author.is_empty() {
                        metadata.author = auth.trim().to_string();
                        metadata.surname = metadata
                            .author
                            .split_whitespace()
                            .last()
                            .unwrap_or("")
                            .to_ascii_uppercase();
                    }
                } else if metadata.subtitle.is_empty() {
                    metadata.subtitle = second.clone();
                }
            }
            start_idx = break_pos + 1;
        }
    }

    let mut blocks: Vec<NovelBlock> = Vec::new();

    for p in &paras[start_idx..] {
        let trimmed = para_plain(p).trim().to_string();
        if trimmed.is_empty() {
            continue;
        }
        let style_lower = p
            .style
            .as_deref()
            .unwrap_or("")
            .to_ascii_lowercase();

        // Explicit Word Title / Subtitle at the top of the doc
        if blocks.is_empty() && style_lower == "title" {
            if metadata.title.is_empty() {
                metadata.title = trimmed;
            }
            continue;
        }
        if blocks.is_empty() && style_lower == "subtitle" {
            if metadata.subtitle.is_empty() {
                metadata.subtitle = trimmed;
            }
            continue;
        }

        // Scene breaks
        if matches!(trimmed.as_str(), "***" | "* * *" | "* * * *" | "#" | "---")
            && (p.align.as_deref() == Some("center") || trimmed != "#")
        {
            blocks.push(NovelBlock::SceneBreak {
                id: ids.next("docx"),
            });
            continue;
        }

        // Chapter headings
        let is_heading1 = style_lower == "heading1"
            || style_lower == "heading 1"
            || style_lower == "chapter"
            || (p.page_break_before && p.align.as_deref() == Some("center") && trimmed.len() <= 120);
        if is_heading1 {
            blocks.push(NovelBlock::ChapterHeading {
                id: ids.next("docx"),
                text: trimmed,
                synopsis: None,
            });
            continue;
        }

        // Scene headings
        let is_heading2 = style_lower == "heading2"
            || style_lower == "heading 2"
            || style_lower == "heading3"
            || style_lower == "heading 3";
        if is_heading2 {
            blocks.push(NovelBlock::SceneHeading {
                id: ids.next("docx"),
                text: trimmed,
                synopsis: None,
            });
            continue;
        }

        // Block quotes
        let is_quote = style_lower.contains("quote") || style_lower == "blocktext";
        if is_quote {
            blocks.push(NovelBlock::BlockQuote {
                id: ids.next("docx"),
                runs: p.runs.clone(),
            });
            continue;
        }

        blocks.push(NovelBlock::Paragraph {
            id: ids.next("docx"),
            runs: p.runs.clone(),
        });
    }

    if blocks.is_empty() {
        blocks.push(NovelBlock::Paragraph {
            id: ids.next("docx"),
            runs: vec![InlineRun::plain("")],
        });
    }

    NovelDoc { metadata, blocks }
}
