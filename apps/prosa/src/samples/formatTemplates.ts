import {
  NovelDoc,
  NovelLayout,
  PanelFormat,
  PanelScriptDoc,
  ScreenplayDoc,
  ScriptFormat,
} from "../types/luminis";
import { nextPanelId } from "../editor/panel/panelSerializer";

export type ManuscriptTemplateId =
  | "screenplay"
  | "single_cam"
  | "stageplay"
  | "multicam"
  | "audio_drama"
  | "novel"
  | "short_story"
  | "web_novel"
  | "comic"
  | "webtoon";

export function getScriptFormatFromDoc(doc: ScreenplayDoc): ScriptFormat {
  const entry = doc.title_page.find((e) => e.key.toLowerCase() === "format");
  const v = entry?.values[0]?.trim().toLowerCase();
  if (v === "single_cam" || v === "stageplay" || v === "multicam" || v === "audio_drama") return v;
  return "screenplay";
}

export function setScriptFormatOnDoc(doc: ScreenplayDoc, fmt: ScriptFormat): ScreenplayDoc {
  const next = doc.title_page.filter((e) => e.key.toLowerCase() !== "format");
  if (fmt !== "screenplay") {
    next.push({ key: "Format", values: [fmt] });
  }
  return { ...doc, title_page: next };
}

export function makeScriptTemplate(fmt: ScriptFormat): ScreenplayDoc {
  if (fmt === "single_cam") {
    return {
      title_page: [
        { key: "Title", values: ["UNTITLED SERIES"] },
        { key: "Episode", values: ['"PILOT"'] },
        { key: "Credit", values: ["Written by"] },
        { key: "Author", values: [""] },
        { key: "Format", values: ["single_cam"] },
      ],
      blocks: [
        {
          type: "centered",
          id: "sc-1",
          runs: [{ kind: "text", text: "TEASER" }],
        },
        {
          type: "scene_heading",
          id: "sc-2",
          runs: [{ kind: "text", text: "INT. PRECINCT BULLPEN - NIGHT" }],
          scene_number: "1",
        },
        {
          type: "action",
          id: "sc-3",
          runs: [
            {
              kind: "text",
              text: "Fluorescent lights hum over empty desks. Rain streaks the corner window. DETECTIVE REYES (30s) stares at a pinned crime-scene photo.",
            },
          ],
        },
        { type: "character", id: "sc-4", name: "REYES" },
        {
          type: "dialogue",
          id: "sc-5",
          runs: [
            {
              kind: "text",
              text: "Same stamp on the back of every envelope. Someone wanted us to find it.",
            },
          ],
        },
        {
          type: "centered",
          id: "sc-6",
          runs: [{ kind: "text", text: "END OF TEASER" }],
        },
        {
          type: "page_break",
          id: "sc-7",
        },
        {
          type: "centered",
          id: "sc-8",
          runs: [{ kind: "text", text: "ACT ONE" }],
        },
        {
          type: "scene_heading",
          id: "sc-9",
          runs: [{ kind: "text", text: "EXT. HARBOR PIER - DAWN" }],
          scene_number: "2",
        },
        {
          type: "action",
          id: "sc-10",
          runs: [{ kind: "text", text: "" }],
        },
      ],
    };
  }

  if (fmt === "stageplay") {
    return {
      title_page: [
        { key: "Title", values: ["UNTITLED STAGEPLAY"] },
        { key: "Credit", values: ["A play by"] },
        { key: "Author", values: [""] },
        { key: "Format", values: ["stageplay"] },
      ],
      blocks: [
        {
          type: "scene_heading",
          id: "st-1",
          runs: [{ kind: "text", text: "ACT I. SCENE 1." }],
        },
        {
          type: "action",
          id: "st-2",
          runs: [
            {
              kind: "text",
              text: "(AT RISE: A dimly lit study overlooking the harbor. Rain taps against tall windows. CLARA stands beside a stack of unopened letters.)",
            },
          ],
        },
        { type: "character", id: "st-3", name: "CLARA" },
        {
          type: "parenthetical",
          id: "st-4",
          runs: [{ kind: "text", text: "(without turning)" }],
        },
        {
          type: "dialogue",
          id: "st-5",
          runs: [{ kind: "text", text: "You left the porch light on again." }],
        },
      ],
    };
  }

  if (fmt === "multicam") {
    return {
      title_page: [
        { key: "Title", values: ["UNTITLED SITCOM"] },
        { key: "Credit", values: ["Written by"] },
        { key: "Author", values: [""] },
        { key: "Format", values: ["multicam"] },
      ],
      blocks: [
        {
          type: "centered",
          id: "mc-1",
          runs: [{ kind: "text", text: "COLD OPEN" }],
        },
        {
          type: "scene_heading",
          id: "mc-2",
          runs: [{ kind: "text", text: "INT. APARTMENT LIVING ROOM - DAY (DAY 1)" }],
          scene_number: "A",
        },
        {
          type: "action",
          id: "mc-3",
          runs: [
            {
              kind: "text",
              text: "SAM ENTERS CARRYING AN OVERSIZED ESPRESSO MACHINE.",
            },
          ],
        },
        { type: "character", id: "mc-4", name: "SAM" },
        {
          type: "dialogue",
          id: "mc-5",
          runs: [
            {
              kind: "text",
              text: "Before anyone asks, it was sixty percent off and technically counts as a business expense.",
            },
          ],
        },
      ],
    };
  }

  if (fmt === "audio_drama") {
    return {
      title_page: [
        { key: "Title", values: ["UNTITLED AUDIO DRAMA"] },
        { key: "Credit", values: ["Written by"] },
        { key: "Author", values: [""] },
        { key: "Format", values: ["audio_drama"] },
      ],
      blocks: [
        {
          type: "scene_heading",
          id: "ad-1",
          runs: [{ kind: "text", text: "SCENE 1. INT. RADIO TOWER - NIGHT" }],
          scene_number: "1",
        },
        {
          type: "action",
          id: "ad-2",
          runs: [
            {
              kind: "text",
              text: "MUSIC: LOW ANALOG SYNTH DRONE — ESTABLISH, THEN FADE UNDER.",
            },
          ],
        },
        {
          type: "action",
          id: "ad-3",
          runs: [
            {
              kind: "text",
              text: "SFX: STATIC CRACKLE ON A SHORTWAVE RECEIVER. WIND HOWLING OUTSIDE.",
            },
          ],
        },
        { type: "character", id: "ad-4", name: "NARRATOR", extension: "CLOSE MIC" },
        {
          type: "dialogue",
          id: "ad-5",
          runs: [
            {
              kind: "text",
              text: "At 2:14 a.m., the dead channel started broadcasting again.",
            },
          ],
        },
      ],
    };
  }

  return {
    title_page: [
      { key: "Title", values: ["UNTITLED SCREENPLAY"] },
      { key: "Credit", values: ["Written by"] },
      { key: "Author", values: [""] },
    ],
    blocks: [
      {
        type: "scene_heading",
        id: "sb-1",
        runs: [{ kind: "text", text: "INT. LOCATION - DAY" }],
        scene_number: "1",
      },
      {
        type: "action",
        id: "sb-2",
        runs: [{ kind: "text", text: "" }],
      },
    ],
  };
}

export function makeProseTemplate(layout: NovelLayout): NovelDoc {
  const today = new Date().toISOString().slice(0, 10);
  if (layout === "short_story") {
    return {
      metadata: {
        title: "Untitled Short Story",
        subtitle: "",
        author: "",
        surname: "",
        draft_date: today,
        target_words: 4000,
        extra: [["format", "short_story"]],
      },
      blocks: [
        {
          type: "paragraph",
          id: "ss-1",
          runs: [
            {
              kind: "text",
              text: "The ferry only ran twice on Tuesdays, and both times it smelled of diesel and wet cedar.",
            },
          ],
        },
      ],
    };
  }

  if (layout === "web_novel") {
    return {
      metadata: {
        title: "Untitled Web Serial",
        subtitle: "",
        author: "",
        surname: "",
        draft_date: today,
        target_words: 2000,
        extra: [["format", "web_novel"]],
      },
      blocks: [
        {
          type: "chapter_heading",
          id: "wn-1",
          text: "Chapter 1: Awakening at the Rift",
          synopsis: "Protagonist triggers the first system prompt and faces an immediate cliffhanger.",
        },
        {
          type: "paragraph",
          id: "wn-2",
          runs: [
            {
              kind: "text",
              text: "The sky above the harbor cracked like blue glass.",
            },
          ],
        },
        {
          type: "block_quote",
          id: "wn-3",
          runs: [
            {
              kind: "text",
              text: "[SYSTEM] Quest Triggered: Survive the First Tide · Reward: +150 XP",
            },
          ],
        },
        {
          type: "paragraph",
          id: "wn-4",
          runs: [
            {
              kind: "text",
              text: "A/N: Thanks for reading! Target chapter length for serialized web fiction is 1,500–2,500 words.",
              italic: true,
            },
          ],
        },
      ],
    };
  }

  return {
    metadata: {
      title: "Untitled Novel",
      subtitle: "",
      author: "",
      surname: "",
      draft_date: today,
      target_words: 80000,
      extra: [],
    },
    blocks: [
      {
        type: "chapter_heading",
        id: "nb-1",
        text: "Chapter 1",
        synopsis: "",
      },
      {
        type: "paragraph",
        id: "nb-2",
        runs: [{ kind: "text", text: "" }],
      },
    ],
  };
}

export function makePanelTemplate(format: PanelFormat): PanelScriptDoc {
  if (format === "webtoon") {
    return {
      format: "webtoon",
      title: "Untitled Webtoon Script",
      author: "",
      issue_or_episode: "1",
      containers: [
        {
          id: nextPanelId("ep"),
          title: "EPISODE 1: THE SIGNAL",
          hook: "Mara spots an impossible crimson flare rising from the sunken district.",
          panels: [
            {
              id: nextPanelId("pn"),
              shot: "Establishing",
              height: "tall",
              visual:
                "Establishing vertical pan down a rain-slick neon tower overlooking a flooded street. Below, MARA crouches on a rusted catwalk.",
              lines: [
                {
                  id: nextPanelId("ln"),
                  kind: "caption",
                  text: "Three nights since the seawall went dark.",
                },
              ],
              scrollGapAfter: "SCROLL PAUSE",
            },
            {
              id: nextPanelId("pn"),
              shot: "Close-Up",
              height: "standard",
              visual:
                "Close-up on Mara as a crimson flare reflects off her visor.",
              lines: [
                {
                  id: nextPanelId("ln"),
                  kind: "dialogue",
                  character: "MARA (whisper)",
                  text: "No one's supposed to be out there.",
                },
                {
                  id: nextPanelId("ln"),
                  kind: "sfx",
                  text: "FSHHHHH",
                },
              ],
              scrollGapAfter: null,
            },
            {
              id: nextPanelId("pn"),
              shot: "Wide",
              height: "tall",
              visual:
                "Wide shot of the sunken harbor lighting up under the flare as a dark hull rises through the fog.",
              lines: [],
              scrollGapAfter: null,
            },
          ],
        },
      ],
    };
  }

  return {
    format: "comic",
    title: "Untitled Comic Book Script",
    author: "",
    issue_or_episode: "1",
    containers: [
      {
        id: nextPanelId("pg"),
        title: "PAGE 1",
        hook: "",
        panels: [
          {
            id: nextPanelId("pn"),
            shot: "Establishing",
            height: "standard",
            visual:
              "Establishing shot of a rain-soaked dockyard at night. The cargo crane looms over the pier, and a lone figure, VANCE, waits beside a smashed wooden crate.",
            lines: [
              {
                id: nextPanelId("ln"),
                kind: "caption",
                text: "PORT HARBOR. 11:42 PM.",
              },
              {
                id: nextPanelId("ln"),
                kind: "dialogue",
                character: "VANCE (low)",
                text: "You're late. Did you bring the ledger?",
              },
            ],
          },
          {
            id: nextPanelId("pn"),
            shot: "Medium",
            height: "standard",
            visual:
              "Vance shields his eyes as twin headlights sweep across the wet concrete and a heavy iron gate slams shut behind him.",
            lines: [
              {
                id: nextPanelId("ln"),
                kind: "sfx",
                text: "KRASH",
              },
            ],
          },
          {
            id: nextPanelId("pn"),
            shot: "Close-Up",
            height: "standard",
            visual:
              "Vance, tense, looks back over his shoulder. Pale yellow headlamp light cuts across his face.",
            lines: [],
          },
          {
            id: nextPanelId("pn"),
            shot: "Wide",
            height: "standard",
            visual:
              "A shadowy FIGURE steps out of the truck's glare, holding a leather-bound ledger in one hand.",
            lines: [
              {
                id: nextPanelId("ln"),
                kind: "dialogue",
                character: "FIGURE (off)",
                text: "Nobody leaves the Sound tonight.",
              },
            ],
          },
        ],
      },
    ],
  };
}
