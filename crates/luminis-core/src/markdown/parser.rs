use crate::model::{InlineRun, NovelBlock, NovelDoc, NovelMetadata};

struct IdGen(usize);
impl IdGen {
    fn next(&mut self) -> String {
        self.0 += 1;
        format!("nb-{}", self.0)
    }
}

pub fn parse_novel_markdown(input: &str) -> NovelDoc {
    let normalized = input.replace("\r\n", "\n").replace('\r', "\n");
    let mut ids = IdGen(0);

    let (metadata, body) = parse_frontmatter(&normalized);
    let mut blocks: Vec<NovelBlock> = Vec::new();
    let lines: Vec<&str> = body.split('\n').collect();
    let mut i = 0;

    while i < lines.len() {
        let line = lines[i];
        let trimmed = line.trim();

        if trimmed.is_empty() {
            i += 1;
            continue;
        }

        // Boneyard block: <!-- boneyard ... -->
        if trimmed.starts_with("<!-- boneyard") {
            let mut body_lines: Vec<String> = Vec::new();
            if let Some(after) = trimmed.strip_prefix("<!-- boneyard") {
                if let Some(inline_end) = after.find("-->") {
                    let text = after[..inline_end].trim().trim_start_matches(':').trim();
                    blocks.push(NovelBlock::Boneyard {
                        id: ids.next(),
                        text: text.to_string(),
                    });
                    i += 1;
                    continue;
                }
                let first_rest = after.trim().trim_start_matches(':').trim();
                if !first_rest.is_empty() {
                    body_lines.push(first_rest.to_string());
                }
            }
            i += 1;
            while i < lines.len() {
                let l = lines[i];
                if let Some(end_idx) = l.find("-->") {
                    let before = l[..end_idx].trim_end();
                    if !before.trim().is_empty() {
                        body_lines.push(before.to_string());
                    }
                    i += 1;
                    break;
                }
                body_lines.push(l.trim_end().to_string());
                i += 1;
            }
            blocks.push(NovelBlock::Boneyard {
                id: ids.next(),
                text: body_lines.join("\n").trim().to_string(),
            });
            continue;
        }

        // Synopsis comment attached to preceding ChapterHeading or SceneHeading
        if let Some(syn) = parse_synopsis_comment(trimmed) {
            if let Some(last) = blocks.last_mut() {
                match last {
                    NovelBlock::ChapterHeading { synopsis, .. }
                    | NovelBlock::SceneHeading { synopsis, .. } => {
                        *synopsis = Some(syn);
                        i += 1;
                        continue;
                    }
                    _ => {}
                }
            }
        }

        // Scene Break: ***, ---, * * *, # (standalone hash in Shunn/Markdown)
        if is_scene_break(trimmed) {
            blocks.push(NovelBlock::SceneBreak { id: ids.next() });
            i += 1;
            continue;
        }

        // Chapter Heading: `# Title`
        if let Some(rest) = trimmed.strip_prefix("# ") {
            blocks.push(NovelBlock::ChapterHeading {
                id: ids.next(),
                text: rest.trim().to_string(),
                synopsis: None,
            });
            i += 1;
            continue;
        }

        // Scene Heading: `## Title` (or `### Title`)
        if let Some(rest) = trimmed.strip_prefix("## ") {
            blocks.push(NovelBlock::SceneHeading {
                id: ids.next(),
                text: rest.trim().to_string(),
                synopsis: None,
            });
            i += 1;
            continue;
        }

        // BlockQuote: `> ...`
        if trimmed.starts_with('>') {
            let mut quote_lines = Vec::new();
            while i < lines.len() {
                let qt = lines[i].trim();
                if let Some(rest) = qt.strip_prefix('>') {
                    quote_lines.push(rest.trim_start());
                    i += 1;
                } else {
                    break;
                }
            }
            let joined = quote_lines.join(" ");
            blocks.push(NovelBlock::BlockQuote {
                id: ids.next(),
                runs: parse_md_inline_runs(&joined),
            });
            continue;
        }

        // Standard Paragraph (collect consecutive non-blank lines)
        let mut para_lines = Vec::new();
        while i < lines.len() {
            let lt = lines[i].trim();
            if lt.is_empty()
                || lt.starts_with("# ")
                || lt.starts_with("## ")
                || lt.starts_with('>')
                || is_scene_break(lt)
                || lt.starts_with("<!-- boneyard")
                || parse_synopsis_comment(lt).is_some()
            {
                break;
            }
            para_lines.push(lines[i].trim_end());
            i += 1;
        }
        let joined = para_lines.join(" ");
        blocks.push(NovelBlock::Paragraph {
            id: ids.next(),
            runs: parse_md_inline_runs(&joined),
        });
    }

    NovelDoc { metadata, blocks }
}

fn parse_frontmatter(input: &str) -> (NovelMetadata, &str) {
    let mut meta = NovelMetadata::default();
    if !input.starts_with("---\n") {
        return (meta, input);
    }
    let after_open = &input[4..];
    if let Some(close_idx) = after_open.find("\n---") {
        let yaml_block = &after_open[..close_idx];
        for line in yaml_block.lines() {
            let trimmed = line.trim();
            if trimmed.is_empty() || trimmed.starts_with('#') {
                continue;
            }
            if let Some(colon) = trimmed.find(':') {
                let key = trimmed[..colon].trim();
                let raw_val = trimmed[colon + 1..].trim();
                let val = unquote_yaml(raw_val);
                match key.to_ascii_lowercase().as_str() {
                    "title" => meta.title = val,
                    "subtitle" => meta.subtitle = val,
                    "author" => meta.author = val,
                    "surname" => meta.surname = val,
                    "draft_date" | "date" => meta.draft_date = val,
                    "target_words" => meta.target_words = val.parse::<u32>().ok(),
                    "cover_style" => meta.cover_style = val,
                    "cover_bg" => meta.cover_bg = val,
                    "cover_text" => meta.cover_text = val,
                    "cover_accent" => meta.cover_accent = val,
                    "cover_image" => meta.cover_image = val,
                    _ => meta.extra.push((key.to_string(), val)),
                }
            }
        }
        let mut rest_start = 4 + close_idx + 4;
        if rest_start < input.len() && input.as_bytes()[rest_start] == b'\n' {
            rest_start += 1;
        }
        return (meta, &input[rest_start..]);
    }
    (meta, input)
}

fn unquote_yaml(s: &str) -> String {
    if (s.starts_with('"') && s.ends_with('"') && s.len() >= 2)
        || (s.starts_with('\'') && s.ends_with('\'') && s.len() >= 2)
    {
        s[1..s.len() - 1].replace("\\\"", "\"")
    } else {
        s.to_string()
    }
}

fn parse_synopsis_comment(trimmed: &str) -> Option<String> {
    let inner = trimmed
        .strip_prefix("<!--")
        .and_then(|s| s.strip_suffix("-->"))?
        .trim();
    inner.strip_prefix("synopsis:").map(|rest| rest.trim().to_string())
}

fn is_scene_break(trimmed: &str) -> bool {
    trimmed == "***" || trimmed == "* * *" || trimmed == "---" || trimmed == "* * * *"
}

/// Parses inline Markdown runs (`***`, `**`, `*`, `<u>...</u>`, `~~...~~`, `<!-- note: ... -->`).
pub fn parse_md_inline_runs(input: &str) -> Vec<InlineRun> {
    let mut runs: Vec<InlineRun> = Vec::new();
    let mut buf = String::new();
    let mut bold = false;
    let mut italic = false;
    let mut underline = false;
    let mut strike = false;

    let flush = |buf: &mut String,
                 runs: &mut Vec<InlineRun>,
                 bold: bool,
                 italic: bool,
                 underline: bool,
                 strike: bool| {
        if !buf.is_empty() {
            let text = std::mem::take(buf);
            if let Some(InlineRun::Text {
                text: prev,
                bold: pb,
                italic: pi,
                underline: pu,
                strike: ps,
            }) = runs.last_mut()
            {
                if *pb == bold && *pi == italic && *pu == underline && *ps == strike {
                    prev.push_str(&text);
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
    };

    let bytes = input.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'\\' && i + 1 < bytes.len() {
            let next = bytes[i + 1];
            if matches!(next, b'*' | b'_' | b'~' | b'\\' | b'<') {
                buf.push(next as char);
                i += 2;
                continue;
            }
        }

        // Inline editorial note: <!-- note: ... -->
        if input[i..].starts_with("<!--") {
            if let Some(close_rel) = input[i + 4..].find("-->") {
                let inner = input[i + 4..i + 4 + close_rel].trim();
                if let Some(note_body) = inner.strip_prefix("note:") {
                    flush(&mut buf, &mut runs, bold, italic, underline, strike);
                    runs.push(InlineRun::Note {
                        text: note_body.trim().to_string(),
                    });
                    i += 4 + close_rel + 3;
                    continue;
                }
            }
        }

        // <u> and </u>
        if input[i..].starts_with("<u>") && !underline && has_closing(&input[i + 3..], "</u>") {
            flush(&mut buf, &mut runs, bold, italic, underline, strike);
            underline = true;
            i += 3;
            continue;
        }
        if input[i..].starts_with("</u>") && underline {
            flush(&mut buf, &mut runs, bold, italic, underline, strike);
            underline = false;
            i += 4;
            continue;
        }

        // ~~ strikethrough
        if input[i..].starts_with("~~") && (strike || has_closing(&input[i + 2..], "~~")) {
            flush(&mut buf, &mut runs, bold, italic, underline, strike);
            strike = !strike;
            i += 2;
            continue;
        }

        // *** bold+italic
        if input[i..].starts_with("***") && ((bold && italic) || has_closing(&input[i + 3..], "***")) {
            flush(&mut buf, &mut runs, bold, italic, underline, strike);
            bold = !bold;
            italic = !italic;
            i += 3;
            continue;
        }

        // ** bold
        if input[i..].starts_with("**") && (bold || has_closing(&input[i + 2..], "**")) {
            flush(&mut buf, &mut runs, bold, italic, underline, strike);
            bold = !bold;
            i += 2;
            continue;
        }

        // * italic
        if bytes[i] == b'*' && (italic || has_closing(&input[i + 1..], "*")) {
            flush(&mut buf, &mut runs, bold, italic, underline, strike);
            italic = !italic;
            i += 1;
            continue;
        }

        let ch = input[i..].chars().next().unwrap();
        buf.push(ch);
        i += ch.len_utf8();
    }

    flush(&mut buf, &mut runs, bold, italic, underline, strike);
    if runs.is_empty() {
        runs.push(InlineRun::plain(""));
    }
    runs
}

fn has_closing(haystack: &str, marker: &str) -> bool {
    haystack.contains(marker)
}
