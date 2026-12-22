use crate::model::{
    PanelContainer, PanelFormat, PanelHeight, PanelItem, PanelLine, PanelLineKind, PanelScriptDoc,
};

pub fn is_panel_script_markdown(raw: &str) -> bool {
    let normalized = raw.replace("\r\n", "\n");
    let Some(rest) = normalized.strip_prefix("---\n") else {
        return false;
    };
    let Some(end) = rest.find("\n---") else {
        return false;
    };
    let fm = &rest[..end];
    fm.lines().any(|line| {
        let Some((k, v)) = line.split_once(':') else {
            return false;
        };
        k.trim().eq_ignore_ascii_case("format")
            && matches!(v.trim().to_ascii_lowercase().as_str(), "comic" | "webtoon")
    })
}

pub fn parse_panel_markdown(raw: &str) -> PanelScriptDoc {
    let normalized = raw.replace("\r\n", "\n");
    let mut format = PanelFormat::Comic;
    let mut title = "Untitled Script".to_string();
    let mut author = String::new();
    let mut issue = "1".to_string();
    let mut body = normalized.as_str();

    if let Some(rest) = normalized.strip_prefix("---\n") {
        if let Some(end) = rest.find("\n---") {
            let fm = &rest[..end];
            let after = &rest[end + 4..];
            body = after.strip_prefix('\n').unwrap_or(after);
            for line in fm.lines() {
                let Some((k, v)) = line.split_once(':') else {
                    continue;
                };
                let key = k.trim().to_ascii_lowercase();
                let val = v.trim();
                match key.as_str() {
                    "format" => {
                        if val.eq_ignore_ascii_case("webtoon") {
                            format = PanelFormat::Webtoon;
                        } else if val.eq_ignore_ascii_case("comic") {
                            format = PanelFormat::Comic;
                        }
                    }
                    "title" => title = val.to_string(),
                    "author" => author = val.to_string(),
                    "issue" => issue = val.to_string(),
                    _ => {}
                }
            }
        }
    }

    let mut containers: Vec<PanelContainer> = Vec::new();
    let mut seq: usize = 0;
    let mut next_id = |prefix: &str| {
        seq += 1;
        format!("{prefix}-{seq}")
    };

    for raw_line in body.lines() {
        let t = raw_line.trim();
        if t.is_empty() {
            continue;
        }

        if let Some(heading) = t.strip_prefix("# ") {
            containers.push(PanelContainer {
                id: next_id("pg"),
                title: heading.trim().to_string(),
                hook: Some(String::new()),
                panels: Vec::new(),
            });
            continue;
        }

        if let Some(inner) = t
            .strip_prefix("<!--")
            .and_then(|s| s.strip_suffix("-->"))
            .map(str::trim)
        {
            if let Some(hook) = inner.strip_prefix("hook:") {
                if let Some(c) = containers.last_mut() {
                    c.hook = Some(hook.trim().to_string());
                }
                continue;
            }
        }

        if t.starts_with("## ") {
            if containers.is_empty() {
                containers.push(PanelContainer {
                    id: next_id("pg"),
                    title: if format == PanelFormat::Comic {
                        "PAGE 1".to_string()
                    } else {
                        "EPISODE 1".to_string()
                    },
                    hook: Some(String::new()),
                    panels: Vec::new(),
                });
            }
            let mut shot = "Medium".to_string();
            let mut height = PanelHeight::Standard;
            if let (Some(lb), Some(rb)) = (t.find('['), t.rfind(']')) {
                if rb > lb {
                    let meta = &t[lb + 1..rb];
                    let parts: Vec<&str> = meta.split('|').map(|s| s.trim()).collect();
                    if let Some(s) = parts.first() {
                        if !s.is_empty() {
                            shot = (*s).to_string();
                        }
                    }
                    if let Some(h) = parts.get(1) {
                        height = match h.to_ascii_lowercase().as_str() {
                            "tight" => PanelHeight::Tight,
                            "tall" => PanelHeight::Tall,
                            _ => PanelHeight::Standard,
                        };
                    }
                }
            }
            if let Some(c) = containers.last_mut() {
                c.panels.push(PanelItem {
                    id: next_id("pn"),
                    shot,
                    height,
                    visual: String::new(),
                    lines: Vec::new(),
                    scroll_gap_after: None,
                });
            }
            continue;
        }

        let Some(panel) = containers.last_mut().and_then(|c| c.panels.last_mut()) else {
            continue;
        };

        if let Some(vis) = t.strip_prefix("@visual:") {
            panel.visual = vis.trim().to_string();
        } else if let Some(rest) = t.strip_prefix("@dialogue ") {
            let (character, text) = match rest.split_once(':') {
                Some((ch, tx)) => (ch.trim().to_string(), tx.trim().to_string()),
                None => ("CHARACTER".to_string(), rest.trim().to_string()),
            };
            panel.lines.push(PanelLine {
                id: next_id("ln"),
                kind: PanelLineKind::Dialogue,
                character: Some(character),
                text,
            });
        } else if let Some(cap) = t.strip_prefix("@caption:") {
            panel.lines.push(PanelLine {
                id: next_id("ln"),
                kind: PanelLineKind::Caption,
                character: None,
                text: cap.trim().to_string(),
            });
        } else if let Some(sfx) = t.strip_prefix("@sfx:") {
            panel.lines.push(PanelLine {
                id: next_id("ln"),
                kind: PanelLineKind::Sfx,
                character: None,
                text: sfx.trim().to_string(),
            });
        } else if let Some(inner) = t
            .strip_prefix("---scroll:")
            .and_then(|s| s.strip_suffix("---"))
        {
            panel.scroll_gap_after = Some(inner.trim().to_string());
        }
    }

    if containers.is_empty() {
        containers.push(PanelContainer {
            id: next_id("pg"),
            title: if format == PanelFormat::Comic {
                "PAGE 1".to_string()
            } else {
                "EPISODE 1".to_string()
            },
            hook: Some(String::new()),
            panels: vec![PanelItem {
                id: next_id("pn"),
                shot: "Wide".to_string(),
                height: PanelHeight::Standard,
                visual: String::new(),
                lines: Vec::new(),
                scroll_gap_after: None,
            }],
        });
    }

    PanelScriptDoc {
        format,
        title,
        author,
        issue_or_episode: issue,
        containers,
    }
}

/// Extracts any custom suffix after a leading `PAGE N` / `PAGE N (X Panels)` prefix.
pub fn strip_comic_page_prefix(raw: &str) -> &str {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return "";
    }
    let upper = trimmed.to_ascii_uppercase();
    if !upper.starts_with("PAGE ") {
        return trimmed;
    }
    let after_page = trimmed[5..].trim_start();
    let num_end = after_page
        .find(|c: char| !c.is_ascii_digit())
        .unwrap_or(after_page.len());
    if num_end == 0 {
        return trimmed;
    }
    let rest = after_page[num_end..].trim_start();
    if let Some(after_open) = rest.strip_prefix('(') {
        if let Some(close) = after_open.find(')') {
            let inside = after_open[..close].to_ascii_lowercase();
            if inside.contains("panel") {
                return after_open[close + 1..].trim();
            }
        }
    }
    rest
}

pub fn serialize_panel_markdown(doc: &PanelScriptDoc) -> String {
    let title = if doc.title.trim().is_empty() {
        "Untitled"
    } else {
        doc.title.trim()
    };
    let issue = if doc.issue_or_episode.trim().is_empty() {
        "1"
    } else {
        doc.issue_or_episode.trim()
    };
    let fmt = match doc.format {
        PanelFormat::Comic => "comic",
        PanelFormat::Webtoon => "webtoon",
    };

    let mut out = vec![
        "---".to_string(),
        format!("title: {title}"),
        format!("author: {}", doc.author.trim()),
        format!("format: {fmt}"),
        format!("issue: {issue}"),
        "---".to_string(),
        String::new(),
    ];

    let mut continuous_idx = 0usize;
    for (c_idx, c) in doc.containers.iter().enumerate() {
        let label = match doc.format {
            PanelFormat::Comic => {
                let base = format!(
                    "PAGE {} ({} {})",
                    c_idx + 1,
                    c.panels.len(),
                    if c.panels.len() == 1 { "Panel" } else { "Panels" }
                );
                let suffix = strip_comic_page_prefix(&c.title);
                if suffix.is_empty() {
                    base
                } else {
                    format!("{base} {suffix}")
                }
            }
            PanelFormat::Webtoon => {
                if c.title.trim().is_empty() {
                    format!("EPISODE {}", c_idx + 1)
                } else {
                    c.title.trim().to_string()
                }
            }
        };
        out.push(format!("# {label}"));
        if let Some(hook) = c.hook.as_deref() {
            if !hook.trim().is_empty() {
                out.push(format!("<!-- hook: {} -->", hook.trim()));
            }
        }
        out.push(String::new());

        for (p_idx, p) in c.panels.iter().enumerate() {
            continuous_idx += 1;
            let p_num = match doc.format {
                PanelFormat::Comic => p_idx + 1,
                PanelFormat::Webtoon => continuous_idx,
            };
            let num_str = match doc.format {
                PanelFormat::Webtoon => format!("{p_num:02}"),
                PanelFormat::Comic => p_num.to_string(),
            };
            let shot = if p.shot.trim().is_empty() {
                "Medium"
            } else {
                p.shot.trim()
            };
            let h = match p.height {
                PanelHeight::Tight => "tight",
                PanelHeight::Standard => "standard",
                PanelHeight::Tall => "tall",
            };
            out.push(format!("## PANEL {num_str} [{shot} | {h}]"));
            if !p.visual.trim().is_empty() {
                out.push(format!(
                    "@visual: {}",
                    p.visual.trim().replace('\n', " ")
                ));
            }
            for l in &p.lines {
                match l.kind {
                    PanelLineKind::Dialogue => {
                        let raw = l
                            .character
                            .as_deref()
                            .filter(|s| !s.trim().is_empty())
                            .unwrap_or("CHARACTER")
                            .trim();
                        let cleaned = match raw.split_once(':') {
                            Some((a, b)) if !b.trim().is_empty() => format!("{} {}", a.trim(), b.trim()),
                            Some((a, _)) => a.trim().to_string(),
                            None => raw.to_string(),
                        };
                        let ch = match cleaned.split_once('(') {
                            Some((a, b)) if !a.trim().is_empty() => {
                                format!("{} ({}", a.trim().to_ascii_uppercase(), b.trim())
                            }
                            _ => cleaned.to_ascii_uppercase(),
                        };
                        out.push(format!("@dialogue {ch}: {}", l.text));
                    }
                    PanelLineKind::Caption => out.push(format!("@caption: {}", l.text)),
                    PanelLineKind::Sfx => out.push(format!("@sfx: {}", l.text)),
                }
            }
            if let Some(gap) = p.scroll_gap_after.as_deref() {
                if !gap.trim().is_empty() {
                    out.push(format!("---scroll: {}---", gap.trim()));
                }
            }
            out.push(String::new());
        }
    }

    out.join("\n")
}

pub fn serialize_panel_plain_script(doc: &PanelScriptDoc) -> String {
    let title = if doc.title.trim().is_empty() {
        "UNTITLED".to_string()
    } else {
        doc.title.trim().to_ascii_uppercase()
    };
    let issue = if doc.issue_or_episode.trim().is_empty() {
        "1"
    } else {
        doc.issue_or_episode.trim()
    };

    let mut out = vec![format!("{title} #{issue}")];
    if !doc.author.trim().is_empty() {
        out.push(format!("WRITTEN BY: {}", doc.author.trim()));
    }
    out.push("=".repeat(56));
    out.push(String::new());

    let mut continuous_idx = 0usize;
    for (c_idx, c) in doc.containers.iter().enumerate() {
        let header = match doc.format {
            PanelFormat::Comic => format!(
                "PAGE {} ({} {}) — {}",
                c_idx + 1,
                c.panels.len(),
                if c.panels.len() == 1 { "Panel" } else { "Panels" },
                if (c_idx + 1) % 2 == 1 {
                    "ODD / RIGHT-HAND"
                } else {
                    "EVEN / LEFT-HAND"
                }
            ),
            PanelFormat::Webtoon => {
                let name = if c.title.trim().is_empty() {
                    format!("EPISODE {}", c_idx + 1)
                } else {
                    c.title.trim().to_ascii_uppercase()
                };
                format!("{name} ({} Panels)", c.panels.len())
            }
        };
        out.push(header);
        if let Some(hook) = c.hook.as_deref() {
            if !hook.trim().is_empty() {
                out.push(format!("HOOK: {}", hook.trim()));
            }
        }
        out.push(String::new());

        for (p_idx, p) in c.panels.iter().enumerate() {
            continuous_idx += 1;
            let p_num = match doc.format {
                PanelFormat::Comic => p_idx + 1,
                PanelFormat::Webtoon => continuous_idx,
            };
            let num_str = match doc.format {
                PanelFormat::Webtoon => format!("{p_num:02}"),
                PanelFormat::Comic => p_num.to_string(),
            };
            let shot = if p.shot.trim().is_empty() {
                "Medium"
            } else {
                p.shot.trim()
            };
            let meta = match doc.format {
                PanelFormat::Webtoon => {
                    let h = match p.height {
                        PanelHeight::Tight => "TIGHT",
                        PanelHeight::Standard => "STANDARD",
                        PanelHeight::Tall => "TALL",
                    };
                    format!("{shot} · {h}")
                }
                PanelFormat::Comic => shot.to_string(),
            };
            out.push(format!("PANEL {num_str} [{meta}]"));
            if !p.visual.trim().is_empty() {
                out.push(p.visual.trim().to_string());
            }
            for (li, l) in p.lines.iter().enumerate() {
                match l.kind {
                    PanelLineKind::Dialogue => {
                        let ch = l
                            .character
                            .as_deref()
                            .filter(|s| !s.trim().is_empty())
                            .unwrap_or("CHARACTER")
                            .to_ascii_uppercase();
                        out.push(format!("  {}. {ch}: {}", li + 1, l.text));
                    }
                    PanelLineKind::Caption => {
                        out.push(format!("  {}. CAPTION: {}", li + 1, l.text));
                    }
                    PanelLineKind::Sfx => {
                        out.push(format!("  {}. SFX: {}", li + 1, l.text.to_ascii_uppercase()));
                    }
                }
            }
            if let Some(gap) = p.scroll_gap_after.as_deref() {
                if !gap.trim().is_empty() {
                    out.push(format!("  [ {} ]", gap.trim()));
                }
            }
            out.push(String::new());
        }
        out.push("-".repeat(56));
        out.push(String::new());
    }

    out.join("\n")
}
