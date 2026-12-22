export type DocumentKind = "screenplay" | "novel" | "panel";
export type ScriptFormat = "screenplay" | "single_cam" | "stageplay" | "multicam" | "audio_drama";
export type PanelFormat = "comic" | "webtoon";
export type PaperSize = "us_letter" | "a4";
export type NovelLayout = "book" | "shunn" | "flow" | "short_story" | "web_novel";
export {
  THEME_PALETTES,
  applyThemeToDocument,
  formatThemePref,
  parseThemePref,
  type ThemeColorScheme,
  type ThemeMode,
  type ThemePaletteId,
  type ThemePaletteMeta,
} from "@luminis/ui-tokens/themes";
export type ViewMode = "page" | "cards" | "cover";
export type InspectorTab = "meta" | "notes" | "boneyard" | "codex" | "reports" | "snapshots";
export type SplitMode = "none" | "vertical" | "horizontal";
export type SplitContentMode = "same_doc" | "cards" | "tab";

export type InlineRun =
  | {
      kind: "text";
      text: string;
      bold?: boolean;
      italic?: boolean;
      underline?: boolean;
      strike?: boolean;
    }
  | {
      kind: "note";
      text: string;
    };

export interface TitlePageEntry {
  key: string;
  values: string[];
}

export type DualColumnBlock =
  | {
      type: "character";
      id: string;
      name: string;
      extension?: string | null;
      forced?: boolean;
    }
  | {
      type: "parenthetical";
      id: string;
      runs: InlineRun[];
    }
  | {
      type: "dialogue";
      id: string;
      runs: InlineRun[];
    };

export type ScreenplayBlock =
  | {
      type: "scene_heading";
      id: string;
      runs: InlineRun[];
      scene_number?: string | null;
      forced?: boolean;
    }
  | {
      type: "action";
      id: string;
      runs: InlineRun[];
      forced?: boolean;
    }
  | {
      type: "character";
      id: string;
      name: string;
      extension?: string | null;
      forced?: boolean;
      dual?: boolean;
    }
  | {
      type: "parenthetical";
      id: string;
      runs: InlineRun[];
    }
  | {
      type: "dialogue";
      id: string;
      runs: InlineRun[];
    }
  | {
      type: "dual_dialogue";
      id: string;
      left: DualColumnBlock[];
      right: DualColumnBlock[];
    }
  | {
      type: "transition";
      id: string;
      runs: InlineRun[];
      forced?: boolean;
    }
  | {
      type: "centered";
      id: string;
      runs: InlineRun[];
    }
  | {
      type: "lyric";
      id: string;
      runs: InlineRun[];
    }
  | {
      type: "section";
      id: string;
      depth: number;
      text: string;
    }
  | {
      type: "synopsis";
      id: string;
      text: string;
    }
  | {
      type: "page_break";
      id: string;
    }
  | {
      type: "boneyard";
      id: string;
      text: string;
    };

export interface ScreenplayDoc {
  title_page: TitlePageEntry[];
  blocks: ScreenplayBlock[];
}

export interface NovelMetadata {
  title: string;
  subtitle: string;
  author: string;
  surname: string;
  draft_date: string;
  target_words?: number | null;
  cover_style?: string;
  cover_bg?: string;
  cover_text?: string;
  cover_accent?: string;
  cover_image?: string;
  extra: [string, string][];
}

export type NovelBlock =
  | {
      type: "chapter_heading";
      id: string;
      text: string;
      synopsis?: string | null;
    }
  | {
      type: "scene_heading";
      id: string;
      text: string;
      synopsis?: string | null;
    }
  | {
      type: "scene_break";
      id: string;
    }
  | {
      type: "paragraph";
      id: string;
      runs: InlineRun[];
    }
  | {
      type: "block_quote";
      id: string;
      runs: InlineRun[];
    }
  | {
      type: "boneyard";
      id: string;
      text: string;
    };

export interface NovelDoc {
  metadata: NovelMetadata;
  blocks: NovelBlock[];
}

export type PanelLineKind = "dialogue" | "caption" | "sfx";

export interface PanelLine {
  id: string;
  kind: PanelLineKind;
  character?: string;
  text: string;
}

export type PanelHeight = "tight" | "standard" | "tall";

export interface PanelItem {
  id: string;
  shot: string;
  height: PanelHeight;
  visual: string;
  lines: PanelLine[];
  scrollGapAfter?: string | null; // e.g. "SCROLL PAUSE" | "BELOW-THE-FOLD REVEAL"
}

export interface PanelContainer {
  id: string;
  title: string;
  hook?: string;
  panels: PanelItem[];
}

export interface PanelScriptDoc {
  format: PanelFormat;
  title: string;
  author: string;
  issue_or_episode: string;
  containers: PanelContainer[];
}

export type DocumentPayload =
  | { kind: "screenplay"; doc: ScreenplayDoc }
  | { kind: "novel"; doc: NovelDoc }
  | { kind: "panel"; doc: PanelScriptDoc };

export interface ScreenplayOutlineItem {
  block_id: string;
  kind: "section" | "scene";
  depth: number;
  title: string;
  scene_number?: string | null;
  page: number;
  eighths: string;
}

export interface ScreenplayCard {
  block_id: string;
  scene_number?: string | null;
  heading: string;
  synopsis: string;
  page: number;
  word_count: number;
  int_ext: string;
  time_of_day: string;
}

export interface CharacterStat {
  name: string;
  dialogue_blocks: number;
  word_count: number;
  scene_count: number;
  percentage: number;
}

export interface LocationStat {
  location: string;
  scene_count: number;
  int_count: number;
  ext_count: number;
}

export interface DayNightStat {
  label: string;
  count: number;
}

export interface NoteRef {
  block_id: string;
  context: string;
  text: string;
}

export interface EchoFinding {
  word: string;
  block_id: string;
  distance_words: number;
  snippet: string;
}

export interface ScreenplayReports {
  total_pages: number;
  est_runtime_minutes: number;
  total_words: number;
  scene_count: number;
  dialogue_ratio_pct: number;
  outline: ScreenplayOutlineItem[];
  cards: ScreenplayCard[];
  characters: CharacterStat[];
  locations: LocationStat[];
  day_night: DayNightStat[];
  notes: NoteRef[];
  echoes: EchoFinding[];
}

export interface NovelOutlineItem {
  block_id: string;
  kind: "chapter" | "scene";
  title: string;
  word_count: number;
}

export interface NovelCard {
  block_id: string;
  kind: "chapter" | "scene";
  title: string;
  synopsis: string;
  preview: string;
  word_count: number;
}

export interface NovelReports {
  total_words: number;
  est_reading_minutes: number;
  chapter_count: number;
  scene_count: number;
  target_words?: number | null;
  target_progress_pct?: number | null;
  outline: NovelOutlineItem[];
  cards: NovelCard[];
  notes: NoteRef[];
  echoes: EchoFinding[];
}

export interface SnapshotInfo {
  id: string;
  created_at: string;
  label?: string | null;
  bytes: number;
}

export interface RedlineSegment {
  kind: "equal" | "insert" | "delete";
  text: string;
}

export interface RedlineParagraph {
  changed: boolean;
  segments: RedlineSegment[];
}

export interface RedlineDiff {
  words_added: number;
  words_removed: number;
  changed_paragraphs: number;
  total_paragraphs: number;
  paragraphs: RedlineParagraph[];
}

export interface RecentFileEntry {
  path: string;
  title: string;
  kind: DocumentKind;
  opened_at: string;
}

export interface OpenDocumentTab {
  tabId: string;
  path: string | null;
  title: string;
  kind: DocumentKind;
  doc: ScreenplayDoc | NovelDoc | PanelScriptDoc;
  dirty: boolean;
  lastSavedAt: string | null;
  version: number; // increments when replaced externally (snapshot/open/card reorder)
  sidecar: LuminisSidecar;
  binderFolder?: string | null;
  binderFiles?: BinderFileEntry[];
  selectedBinderPaths?: string[];
}

export type CodexCategory = "character" | "location" | "object" | "lore" | "subplot";

export interface CodexEntry {
  id: string;
  category: CodexCategory;
  name: string;
  aliases: string[];
  summary: string;
  notes: string;
}

export interface PlotLane {
  id: string;
  name: string;
  color: string;
}

export interface CompilePreset {
  id: string;
  name: string;
  format: "pdf" | "fdx" | "epub" | "docx" | "fountain" | "markdown";
  include_title_page: boolean;
  include_notes: boolean;
  include_synopses: boolean;
  watermark: string;
}

export interface RevisionSet {
  id: string;
  name: string;
  color: string;
  date: string;
}

export interface RevisionState {
  enabled: boolean;
  active_set_id: string;
  sets: RevisionSet[];
  revised_blocks: Record<string, string>;
  pages_locked: boolean;
  locked_page_map: Record<string, number>;
  omitted_scene_ids: string[];
}

export interface LuminisSidecar {
  version: number;
  doc_id: string;
  codex: CodexEntry[];
  plot_lanes: PlotLane[];
  card_lanes: Record<string, string[]>;
  card_colors: Record<string, string>;
  excluded_scene_ids: string[];
  compile_presets: CompilePreset[];
  revision: RevisionState;
  session_target_words?: number | null;
  custom_dictionary: string[];
}

export interface BinderFileEntry {
  path: string;
  name: string;
  kind: DocumentKind;
  content: string;
}

export interface ProjectFolderResult {
  folderPath: string;
  folderName: string;
  kind: DocumentKind;
  files: BinderFileEntry[];
}

export const DEFAULT_REVISION_SETS: RevisionSet[] = [
  { id: "rev-blue", name: "Blue Draft", color: "#3b82f6", date: "" },
  { id: "rev-pink", name: "Pink Draft", color: "#ec4899", date: "" },
  { id: "rev-yellow", name: "Yellow Draft", color: "#eab308", date: "" },
  { id: "rev-green", name: "Green Draft", color: "#22c55e", date: "" },
  { id: "rev-goldenrod", name: "Goldenrod Draft", color: "#d97706", date: "" },
];

export function createDefaultSidecar(docId?: string): LuminisSidecar {
  return {
    version: 1,
    doc_id: docId || `doc-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    codex: [],
    plot_lanes: [
      { id: "lane-a", name: "A-Plot", color: "#3b82f6" },
      { id: "lane-b", name: "B-Plot", color: "#8b5cf6" },
      { id: "lane-char", name: "Character Arc", color: "#10b981" },
    ],
    card_lanes: {},
    card_colors: {},
    excluded_scene_ids: [],
    compile_presets: [],
    revision: {
      enabled: false,
      active_set_id: "rev-blue",
      sets: DEFAULT_REVISION_SETS.map((s) => ({ ...s })),
      revised_blocks: {},
      pages_locked: false,
      locked_page_map: {},
      omitted_scene_ids: [],
    },
    session_target_words: 1000,
    custom_dictionary: [],
  };
}
