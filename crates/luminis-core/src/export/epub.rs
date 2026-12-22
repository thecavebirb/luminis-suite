use std::io::{Cursor, Write};

use uuid::Uuid;
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipWriter};

use crate::export::fonts::{load_cover_image, sanitize_css_hex_color, CoverImageKind};
use crate::model::{InlineRun, NovelBlock, NovelDoc};

pub fn export_novel_epub(doc: &NovelDoc) -> Result<Vec<u8>, String> {
    let mut buf = Cursor::new(Vec::new());
    let mut zip = ZipWriter::new(&mut buf);

    let stored = SimpleFileOptions::default().compression_method(CompressionMethod::Stored);
    let deflated = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);

    // 1. mimetype MUST be first & uncompressed per EPUB 3 spec
    zip.start_file("mimetype", stored).map_err(err)?;
    zip.write_all(b"application/epub+zip").map_err(err)?;

    // 2. META-INF/container.xml
    zip.start_file("META-INF/container.xml", deflated)
        .map_err(err)?;
    zip.write_all(
        br#"<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>
"#,
    )
    .map_err(err)?;

    // 3. OEBPS/styles.css
    zip.start_file("OEBPS/styles.css", deflated).map_err(err)?;
    zip.write_all(
        br#"body {
  font-family: Georgia, "Times New Roman", serif;
  line-height: 1.55;
  margin: 1.2em;
  color: #1c1917;
}
.cover-wrap { text-align: center; padding: 2.2em 1.2em; border-radius: 6px; }
.cover-wrap img { max-width: 82%; max-height: 420px; margin: 1.2em auto; display: block; }
h1.title { text-align: center; margin-top: 1.2em; font-size: 2em; }
p.subtitle { text-align: center; font-style: italic; margin-top: 0.4em; text-indent: 0; }
p.author { text-align: center; margin-top: 1.8em; font-size: 1.1em; text-indent: 0; }
h1.chapter { margin-top: 2.5em; margin-bottom: 1.2em; font-size: 1.5em; text-align: center; page-break-before: always; }
h1.chapter + p.first::first-letter { float: left; font-size: 3.5em; line-height: 0.76; font-weight: normal; margin: -0.06em 0.085em 0 0; padding: 0; }
h2.scene { margin-top: 1.6em; margin-bottom: 0.6em; font-size: 1.1em; font-style: italic; font-weight: normal; }
p { margin: 0; text-indent: 1.4em; }
p.first { text-indent: 0; }
p.scenebreak { text-align: center; text-indent: 0; margin: 1.4em 0; letter-spacing: 0.35em; }
blockquote { margin: 1em 1.8em; font-style: italic; }
"#,
    )
    .map_err(err)?;

    let title = if doc.metadata.title.trim().is_empty() {
        "Untitled Novel"
    } else {
        doc.metadata.title.trim()
    };
    let author = if doc.metadata.author.trim().is_empty() {
        "Anonymous"
    } else {
        doc.metadata.author.trim()
    };

    // Optional cover image asset
    let cover_asset = load_cover_image(&doc.metadata.cover_image).map(|(bytes, kind)| {
        let (filename, mime) = match kind {
            CoverImageKind::Png => ("cover.png", "image/png"),
            CoverImageKind::Jpeg => ("cover.jpg", "image/jpeg"),
            CoverImageKind::Webp => ("cover.webp", "image/webp"),
        };
        (bytes, filename, mime)
    });

    if let Some((ref img_bytes, img_filename, _)) = cover_asset {
        zip.start_file(format!("OEBPS/{img_filename}"), deflated)
            .map_err(err)?;
        zip.write_all(img_bytes).map_err(err)?;
    }

    // Split blocks into chapters
    struct ChapterSection {
        id: String,
        filename: String,
        title: String,
        blocks: Vec<NovelBlock>,
    }

    let mut chapters: Vec<ChapterSection> = Vec::new();
    let mut current: Option<ChapterSection> = None;

    for block in &doc.blocks {
        match block {
            NovelBlock::ChapterHeading { text, .. } => {
                if let Some(prev) = current.take() {
                    chapters.push(prev);
                }
                let idx = chapters.len() + 1;
                current = Some(ChapterSection {
                    id: format!("chap-{idx:03}"),
                    filename: format!("chapter-{idx:03}.xhtml"),
                    title: text.trim().to_string(),
                    blocks: vec![block.clone()],
                });
            }
            _ => {
                if current.is_none() {
                    current = Some(ChapterSection {
                        id: "chap-001".to_string(),
                        filename: "chapter-001.xhtml".to_string(),
                        title: title.to_string(),
                        blocks: Vec::new(),
                    });
                }
                if let Some(ch) = current.as_mut() {
                    ch.blocks.push(block.clone());
                }
            }
        }
    }
    if let Some(last) = current.take() {
        chapters.push(last);
    }
    if chapters.is_empty() {
        chapters.push(ChapterSection {
            id: "chap-001".to_string(),
            filename: "chapter-001.xhtml".to_string(),
            title: title.to_string(),
            blocks: Vec::new(),
        });
    }

    // 4. Title / Cover page XHTML
    zip.start_file("OEBPS/title.xhtml", deflated).map_err(err)?;
    let subtitle_html = if doc.metadata.subtitle.trim().is_empty() {
        String::new()
    } else {
        format!("<p class=\"subtitle\">{}</p>\n", xml_esc(doc.metadata.subtitle.trim()))
    };
    let cover_img_html = if let Some((_, img_filename, _)) = cover_asset {
        format!(
            "  <img src=\"{}\" alt=\"Cover\"/>\n",
            xml_esc(img_filename)
        )
    } else {
        String::new()
    };
    let bg = sanitize_css_hex_color(&doc.metadata.cover_bg, "#faf7f0");
    let fg = sanitize_css_hex_color(&doc.metadata.cover_text, "#1e1c1a");
    let accent = sanitize_css_hex_color(&doc.metadata.cover_accent, "#8c4a1e");
    let border = if doc.metadata.cover_style == "framed" {
        format!("border: 2px solid {accent};")
    } else {
        String::new()
    };
    let title_xhtml = format!(
        r#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml">
<head>
  <title>{}</title>
  <link rel="stylesheet" type="text/css" href="styles.css"/>
</head>
<body>
  <div class="cover-wrap" style="background:{};color:{};{}">
    <h1 class="title">{}</h1>
    {}
{}    <p class="author">{}</p>
  </div>
</body>
</html>
"#,
        xml_esc(title),
        xml_esc(bg),
        xml_esc(fg),
        border,
        xml_esc(title),
        subtitle_html,
        cover_img_html,
        xml_esc(author)
    );
    zip.write_all(title_xhtml.as_bytes()).map_err(err)?;

    // 5. Chapters
    for ch in &chapters {
        let path = format!("OEBPS/{}", ch.filename);
        zip.start_file(path, deflated).map_err(err)?;
        let mut body = String::new();
        let mut first_para = true;
        for b in &ch.blocks {
            match b {
                NovelBlock::ChapterHeading { text, .. } => {
                    body.push_str(&format!("  <h1 class=\"chapter\">{}</h1>\n", xml_esc(text.trim())));
                    first_para = true;
                }
                NovelBlock::SceneHeading { text, .. } => {
                    body.push_str(&format!("  <h2 class=\"scene\">{}</h2>\n", xml_esc(text.trim())));
                    first_para = true;
                }
                NovelBlock::SceneBreak { .. } => {
                    body.push_str("  <p class=\"scenebreak\">* * *</p>\n");
                    first_para = true;
                }
                NovelBlock::Paragraph { runs, .. } => {
                    let cls = if first_para { " class=\"first\"" } else { "" };
                    first_para = false;
                    body.push_str(&format!("  <p{}>{}</p>\n", cls, runs_to_xhtml(runs)));
                }
                NovelBlock::BlockQuote { runs, .. } => {
                    body.push_str(&format!(
                        "  <blockquote><p class=\"first\">{}</p></blockquote>\n",
                        runs_to_xhtml(runs)
                    ));
                    first_para = true;
                }
                NovelBlock::Boneyard { .. } => {}
            }
        }

        let xhtml = format!(
            r#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml">
<head>
  <title>{}</title>
  <link rel="stylesheet" type="text/css" href="styles.css"/>
</head>
<body>
{}</body>
</html>
"#,
            xml_esc(&ch.title),
            body
        );
        zip.write_all(xhtml.as_bytes()).map_err(err)?;
    }

    // 6. OEBPS/nav.xhtml
    zip.start_file("OEBPS/nav.xhtml", deflated).map_err(err)?;
    let mut nav_items = String::from("      <li><a href=\"title.xhtml\">Title Page</a></li>\n");
    for ch in &chapters {
        nav_items.push_str(&format!(
            "      <li><a href=\"{}\">{}</a></li>\n",
            ch.filename,
            xml_esc(&ch.title)
        ));
    }
    let nav_xhtml = format!(
        r#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
<head><title>Table of Contents</title></head>
<body>
  <nav epub:type="toc" id="toc">
    <h1>Contents</h1>
    <ol>
{}    </ol>
  </nav>
</body>
</html>
"#,
        nav_items
    );
    zip.write_all(nav_xhtml.as_bytes()).map_err(err)?;

    // 7. OEBPS/content.opf
    zip.start_file("OEBPS/content.opf", deflated).map_err(err)?;
    let book_uuid = Uuid::new_v4().to_string();
    let modified = chrono::Utc::now().format("%Y-%m-%dT%H:%M:%SZ").to_string();

    let mut manifest_items = String::from(
        "    <item id=\"nav\" href=\"nav.xhtml\" media-type=\"application/xhtml+xml\" properties=\"nav\"/>\n    <item id=\"css\" href=\"styles.css\" media-type=\"text/css\"/>\n    <item id=\"titlepage\" href=\"title.xhtml\" media-type=\"application/xhtml+xml\"/>\n",
    );
    if let Some((_, img_filename, mime)) = cover_asset {
        manifest_items.push_str(&format!(
            "    <item id=\"cover-image\" href=\"{}\" media-type=\"{}\" properties=\"cover-image\"/>\n",
            img_filename, mime
        ));
    }
    let mut spine_items = String::from("    <itemref idref=\"titlepage\"/>\n");
    for ch in &chapters {
        manifest_items.push_str(&format!(
            "    <item id=\"{}\" href=\"{}\" media-type=\"application/xhtml+xml\"/>\n",
            ch.id, ch.filename
        ));
        spine_items.push_str(&format!("    <itemref idref=\"{}\"/>\n", ch.id));
    }

    let opf = format!(
        r#"<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" unique-identifier="bookid" version="3.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="bookid">urn:uuid:{}</dc:identifier>
    <dc:title>{}</dc:title>
    <dc:creator>{}</dc:creator>
    <dc:language>en</dc:language>
    <meta property="dcterms:modified">{}</meta>
  </metadata>
  <manifest>
{}  </manifest>
  <spine>
{}  </spine>
</package>
"#,
        book_uuid,
        xml_esc(title),
        xml_esc(author),
        modified,
        manifest_items,
        spine_items
    );
    zip.write_all(opf.as_bytes()).map_err(err)?;

    zip.finish().map_err(err)?;
    Ok(buf.into_inner())
}

fn runs_to_xhtml(runs: &[InlineRun]) -> String {
    let mut out = String::new();
    for r in runs {
        if let InlineRun::Text {
            text,
            bold,
            italic,
            underline,
            strike,
        } = r
        {
            if text.is_empty() {
                continue;
            }
            let mut chunk = xml_esc(text);
            if *underline {
                chunk = format!("<u>{chunk}</u>");
            }
            if *strike {
                chunk = format!("<s>{chunk}</s>");
            }
            if *italic {
                chunk = format!("<em>{chunk}</em>");
            }
            if *bold {
                chunk = format!("<strong>{chunk}</strong>");
            }
            out.push_str(&chunk);
        }
    }
    out
}

fn xml_esc(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&apos;")
}

fn err<E: std::fmt::Display>(e: E) -> String {
    format!("EPUB archive error: {e}")
}
