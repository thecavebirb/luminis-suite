use std::io::{Cursor, Read};

use luminis_core::export::{
    export_novel_docx, export_novel_epub, export_novel_pdf, export_novel_pdf_with_options,
    export_panel_pdf, export_panel_pdf_with_options, export_screenplay_docx,
    export_screenplay_pdf, export_screenplay_pdf_with_options, NovelPdfOptions, PanelPdfOptions,
    ScreenplayPdfOptions,
};
use luminis_core::fdx::{export_fdx, import_fdx};
use luminis_core::fountain::{parse_fountain, serialize_fountain};
use luminis_core::markdown::{parse_novel_markdown, serialize_novel_markdown};
use luminis_core::model::{NovelLayout, PanelFormat, PaperSize};
use luminis_core::pagination::{paginate_novel, paginate_screenplay};
use luminis_core::panel::{
    is_panel_script_markdown, parse_panel_markdown, serialize_panel_markdown,
    serialize_panel_plain_script,
};
use luminis_core::reports::{build_novel_reports, build_screenplay_reports};
use zip::ZipArchive;

const SAMPLE_FOUNTAIN: &str = r#"Title: THE LIGHTHOUSE KEEPER
Credit: Written by
Author: Elena Vance
Contact: elena@vance-studio.example
Draft date: December 2026

# Act I

= Mara keeps the lighthouse running through the storm of the century.

INT. LANTERN ROOM - NIGHT #1#

Gale-force wind rattles the curved Fresnel glass. **MARA** (40s) cranks the brass clockwork. [[Verify lighthouse mechanism weight]]

MARA
(under her breath)
Keep turning. Sixteen seconds.

EXT. HARBOR WALL - NIGHT #2#

@CAPTAIN REED
I can't hold the rudder!

MARA (V.O.) ^
Follow the double flash!

CUT TO:

INT. RADIO SHACK - CONTINUOUS #3#

Static cracks across the speaker.
"#;

const SAMPLE_NOVEL: &str = r#"---
title: Glass Harbor
subtitle: A Novel of the Outer Sound
author: Clara Lin
surname: LIN
draft_date: 2026-12-06
target_words: 80000
---

# Chapter 1: Low Tide
<!-- synopsis: Mara discovers the brass compass in the mudflats. -->

The harbor smelled of salt and cold iron. <!-- note: Expand sensory opening -->

> "Never trust a quiet tide," her father used to say.

***

## The Boathouse
<!-- synopsis: Julian arrives with the storm warning. -->

She pushed open the **heavy** *oak* door and stepped onto the wet planks.
"#;

#[test]
fn screenplay_pdf_fdx_docx_and_reports_work_end_to_end() {
    let doc = parse_fountain(SAMPLE_FOUNTAIN);
    let paginated = paginate_screenplay(&doc, PaperSize::UsLetter, true);
    let reports = build_screenplay_reports(&doc, &paginated);

    assert_eq!(reports.scene_count, 3);
    assert!(reports.characters.len() >= 2);
    assert_eq!(reports.notes.len(), 1);

    // PDF
    let pdf_bytes = export_screenplay_pdf(&doc, PaperSize::UsLetter, true, true)
        .expect("screenplay PDF should build");
    assert!(pdf_bytes.starts_with(b"%PDF-"));
    assert!(pdf_bytes.len() > 2000);

    // FDX round-trip
    let fdx_xml = export_fdx(&doc);
    assert!(fdx_xml.contains("<FinalDraft"));
    assert!(fdx_xml.contains("<DualDialogue>"));
    let reimported = import_fdx(&fdx_xml).expect("FDX import should succeed");
    assert!(reimported.blocks.len() >= 5);

    // DOCX
    let docx_bytes = export_screenplay_docx(&doc, PaperSize::UsLetter)
        .expect("screenplay DOCX should build");
    let mut archive = ZipArchive::new(Cursor::new(docx_bytes)).expect("valid DOCX zip");
    let mut doc_xml = String::new();
    archive
        .by_name("word/document.xml")
        .expect("word/document.xml exists")
        .read_to_string(&mut doc_xml)
        .unwrap();
    assert!(doc_xml.contains("LANTERN ROOM"));
    assert!(doc_xml.contains("<w:tbl>"));

    // Fountain serialize round-trip
    let fountain_out = serialize_fountain(&doc);
    let doc2 = parse_fountain(&fountain_out);
    assert_eq!(doc.blocks.len(), doc2.blocks.len());
}

#[test]
fn novel_pdf_epub_docx_and_reports_work_end_to_end() {
    let doc = parse_novel_markdown(SAMPLE_NOVEL);
    let reports = build_novel_reports(&doc);
    assert_eq!(reports.chapter_count, 1);
    assert_eq!(reports.scene_count, 1);
    assert_eq!(reports.notes.len(), 1);
    assert!(reports.total_words > 20);

    let book_paginated = paginate_novel(&doc, NovelLayout::Book);
    assert!(book_paginated.total_pages >= 1);

    let book_pdf = export_novel_pdf(&doc, NovelLayout::Book).expect("book PDF builds");
    assert!(book_pdf.starts_with(b"%PDF-"));

    let shunn_pdf = export_novel_pdf(&doc, NovelLayout::Shunn).expect("shunn PDF builds");
    assert!(shunn_pdf.starts_with(b"%PDF-"));

    let epub_bytes = export_novel_epub(&doc).expect("EPUB builds");
    let mut epub_zip = ZipArchive::new(Cursor::new(epub_bytes)).expect("valid EPUB zip");
    let mut mime = String::new();
    epub_zip
        .by_name("mimetype")
        .expect("mimetype entry")
        .read_to_string(&mut mime)
        .unwrap();
    assert_eq!(mime, "application/epub+zip");
    assert!(epub_zip.by_name("OEBPS/content.opf").is_ok());
    assert!(epub_zip.by_name("OEBPS/chapter-001.xhtml").is_ok());

    let docx_bytes = export_novel_docx(&doc, NovelLayout::Shunn).expect("novel DOCX builds");
    let mut docx_zip = ZipArchive::new(Cursor::new(docx_bytes)).expect("valid DOCX zip");
    let mut doc_xml = String::new();
    docx_zip
        .by_name("word/document.xml")
        .expect("word/document.xml")
        .read_to_string(&mut doc_xml)
        .unwrap();
    assert!(doc_xml.contains("harbor smelled of salt"));

    let md_out = serialize_novel_markdown(&doc);
    let doc2 = parse_novel_markdown(&md_out);
    assert_eq!(doc.metadata, doc2.metadata);
}

#[test]
fn cover_image_watermark_and_export_options_work() {
    let mut nv = parse_novel_markdown(SAMPLE_NOVEL);
    nv.metadata.cover_style = "framed".to_string();
    nv.metadata.cover_bg = "#1D242B".to_string();
    nv.metadata.cover_text = "#F7F4EC".to_string();
    nv.metadata.cover_accent = "#C79A5B".to_string();
    // Valid 1x1 transparent PNG
    nv.metadata.cover_image = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=".to_string();

    let md = serialize_novel_markdown(&nv);
    let reparsed = parse_novel_markdown(&md);
    assert_eq!(reparsed.metadata.cover_style, "framed");
    assert_eq!(reparsed.metadata.cover_bg, "#1D242B");
    assert_eq!(reparsed.metadata.cover_image, nv.metadata.cover_image);

    let pdf_bytes = export_novel_pdf_with_options(
        &reparsed,
        &NovelPdfOptions {
            layout: NovelLayout::Book,
            include_cover_page: true,
            watermark: Some("CONFIDENTIAL".to_string()),
        },
    )
    .expect("novel PDF with cover image + watermark builds");
    assert!(pdf_bytes.starts_with(b"%PDF-"));

    let epub_bytes = export_novel_epub(&reparsed).expect("EPUB with cover image builds");
    let mut epub_zip = ZipArchive::new(Cursor::new(epub_bytes)).expect("valid EPUB zip");
    assert!(epub_zip.by_name("OEBPS/cover.png").is_ok());
    let mut opf = String::new();
    epub_zip
        .by_name("OEBPS/content.opf")
        .unwrap()
        .read_to_string(&mut opf)
        .unwrap();
    assert!(opf.contains("cover-image"));

    let sp = parse_fountain(SAMPLE_FOUNTAIN);
    let sp_pdf = export_screenplay_pdf_with_options(
        &sp,
        &ScreenplayPdfOptions {
            paper: PaperSize::UsLetter,
            show_scene_numbers: false,
            auto_contd: false,
            show_more_contd: false,
            include_title_page: false,
            watermark: Some("FIRST DRAFT".to_string()),
        },
    )
    .expect("screenplay PDF with watermark builds");
    assert!(sp_pdf.starts_with(b"%PDF-"));
}

const SAMPLE_COMIC: &str = r#"---
title: Night Harbor
author: Elena Vance
format: comic
issue: 1
---

# PAGE 1 (2 Panels)

## PANEL 1 [Wide | standard]
@visual: Rain-soaked dockyard at dusk. A lone trench-coated figure waits beside a rusted cargo crane.
@caption: PORT HARBOR. 11:42 PM.

## PANEL 2 [Close-Up | standard]
@visual: The figure turns as twin headlights sweep across the wet concrete.
@dialogue VANCE: You brought the ledger?
@sfx: KRA-THOOM!

# PAGE 2 (1 Panel)

## PANEL 1 [Full Bleed | tall]
@visual: Splash page reveal of the armored ferry pulling into the fog-shrouded slip.
@dialogue CAPTAIN REED (OFF): Nobody leaves the Sound tonight!
"#;

const SAMPLE_WEBTOON: &str = r#"---
title: Neon Seawall
author: Clara Lin
format: webtoon
issue: 1
---

# EPISODE 1: THE SIGNAL
<!-- hook: Mara spots an impossible crimson flare rising from the sunken district. -->

## PANEL 01 [Establishing | tall]
@visual: Vertical pan down a rain-slick neon tower overlooking a flooded street.
@caption: Three nights since the seawall went dark.
---scroll: SCROLL PAUSE---

## PANEL 02 [Close-Up | standard]
@visual: Mara's eyes widen as a crimson flare reflects off her visor.
@dialogue MARA: No one's supposed to be out there.
@sfx: FSHHHHH!
"#;

#[test]
fn panel_script_comic_and_webtoon_pdf_export_work_end_to_end() {
    assert!(is_panel_script_markdown(SAMPLE_COMIC));
    assert!(is_panel_script_markdown(SAMPLE_WEBTOON));
    assert!(!is_panel_script_markdown(SAMPLE_NOVEL));

    // Print Comic round-trip & PDF (US Letter + page-break per comic page)
    let comic = parse_panel_markdown(SAMPLE_COMIC);
    assert_eq!(comic.format, PanelFormat::Comic);
    assert_eq!(comic.containers.len(), 2);
    let comic_md = serialize_panel_markdown(&comic);
    let comic_rt = parse_panel_markdown(&comic_md);
    assert_eq!(comic.containers.len(), comic_rt.containers.len());
    assert_eq!(comic.containers[0].panels.len(), 2);

    let plain = serialize_panel_plain_script(&comic);
    assert!(plain.contains("NIGHT HARBOR #1"));
    assert!(plain.contains("PANEL 1 [Wide]"));

    let comic_pdf = export_panel_pdf(&comic, PaperSize::UsLetter)
        .expect("comic panel script PDF should build");
    assert!(comic_pdf.starts_with(b"%PDF-"));
    assert!(comic_pdf.len() > 2000);

    // Continuous comic PDF + A4 + watermark + no title page
    let comic_cont_pdf = export_panel_pdf_with_options(
        &comic,
        &PanelPdfOptions {
            paper: PaperSize::A4,
            include_title_page: false,
            page_break_per_comic_page: false,
            watermark: Some("FIRST DRAFT".to_string()),
        },
    )
    .expect("continuous A4 comic PDF with watermark should build");
    assert!(comic_cont_pdf.starts_with(b"%PDF-"));
    assert!(comic_cont_pdf.len() > 1500);

    // Webtoon vertical scroll PDF + camelCase scrollGapAfter JSON compatibility
    let webtoon = parse_panel_markdown(SAMPLE_WEBTOON);
    assert_eq!(webtoon.format, PanelFormat::Webtoon);
    assert_eq!(
        webtoon.containers[0].panels[0].scroll_gap_after.as_deref(),
        Some("SCROLL PAUSE")
    );
    let json = serde_json::to_string(&webtoon).expect("panel doc serializes to JSON");
    assert!(json.contains("\"scrollGapAfter\":\"SCROLL PAUSE\""));
    let from_json: luminis_core::PanelScriptDoc =
        serde_json::from_str(&json).expect("panel doc deserializes from TS-shaped JSON");
    assert_eq!(
        from_json.containers[0].panels[0].scroll_gap_after.as_deref(),
        Some("SCROLL PAUSE")
    );

    let webtoon_pdf = export_panel_pdf_with_options(
        &from_json,
        &PanelPdfOptions {
            paper: PaperSize::UsLetter,
            include_title_page: true,
            page_break_per_comic_page: false,
            watermark: Some("CONFIDENTIAL".to_string()),
        },
    )
    .expect("webtoon panel script PDF should build");
    assert!(webtoon_pdf.starts_with(b"%PDF-"));
    assert!(webtoon_pdf.len() > 2000);
}

#[test]
fn security_regressions_parsers_and_exporters() {
    // 1. Overlapping HTML comment delimiters must not panic in novel or panel parsers
    let novel_with_short_comments = "---\ntitle: Edge\ncover_bg: 日本\ncover_text: ééé\ncover_accent: red;background-image:url(https://evil.example)\ncover_image: /etc/passwd\n---\n\n<!-->\n<!--->\nParagraph text.\n";
    let novel_doc = parse_novel_markdown(novel_with_short_comments);
    assert!(!novel_doc.blocks.is_empty());

    let panel_with_short_comments = "---\nformat: comic\ntitle: Edge\n---\n\n# PAGE 1\n<!-->\n<!--->\n## Panel 1 [Wide | Standard]\nVisual description.\n";
    let panel_doc = parse_panel_markdown(panel_with_short_comments);
    assert_eq!(panel_doc.containers.len(), 1);

    // 2. Non-ASCII 6-byte cover colors must not panic during PDF export
    let pdf_bytes = export_novel_pdf(&novel_doc, NovelLayout::Book)
        .expect("novel PDF should handle non-ASCII cover colors without panicking");
    assert!(pdf_bytes.starts_with(b"%PDF-"));

    // 3. EPUB export must reject filesystem cover_image paths and sanitize CSS colors
    let epub_bytes = export_novel_epub(&novel_doc).expect("EPUB should build safely");
    let mut zip = zip::ZipArchive::new(std::io::Cursor::new(epub_bytes)).expect("valid EPUB zip");
    assert!(zip.by_name("OEBPS/cover.png").is_err());
    assert!(zip.by_name("OEBPS/cover.jpg").is_err());

    let mut title_xhtml = String::new();
    zip.by_name("OEBPS/title.xhtml")
        .expect("title.xhtml exists")
        .read_to_string(&mut title_xhtml)
        .unwrap();
    assert!(!title_xhtml.contains("evil.example"));
    assert!(title_xhtml.contains("background:#faf7f0;color:#1e1c1a;"));
}
