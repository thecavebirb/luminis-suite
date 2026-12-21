import { Node as PMNode } from "prosemirror-model";
import { Plugin, PluginKey, TextSelection } from "prosemirror-state";
import { Decoration, DecorationSet } from "prosemirror-view";
import { autocompleteKey } from "./autocompletePlugin";
import { newBlockId } from "./convert";
import { screenplaySchema } from "./schema";

interface GhostSuggestion {
  pos: number;
  suffix: string;
  /** Optional target block type to convert into when accepted (e.g. action -> scene_heading). */
  convertTo?: "scene_heading" | "transition";
  /** Optional replacement start position if we should normalize casing of the typed prefix too. */
  replaceFrom?: number;
  fullText?: string;
}

interface GhostPluginState {
  suggestion: GhostSuggestion | null;
  dismissedKey: string | null;
}

export const ghostSuggestionKey = new PluginKey<GhostPluginState>(
  "luminis-screenplay-ghost-suggestion"
);

const SLUG_PREFIXES = ["INT. ", "EXT. ", "INT./EXT. ", "EST. "];

const TIMES_OF_DAY = [
  "DAY",
  "NIGHT",
  "CONTINUOUS",
  "LATER",
  "MOMENTS LATER",
  "DAWN",
  "DUSK",
  "MORNING",
  "AFTERNOON",
  "EVENING",
  "SAME",
];

const TRANSITIONS = [
  "CUT TO:",
  "FADE IN:",
  "FADE OUT.",
  "FADE TO BLACK.",
  "DISSOLVE TO:",
  "SMASH CUT TO:",
  "MATCH CUT TO:",
  "JUMP CUT TO:",
  "TIME CUT:",
  "INTERCUT WITH:",
  "BACK TO:",
  "IRIS IN:",
  "IRIS OUT.",
];

const CHAR_EXTENSIONS = [
  "(V.O.)",
  "(O.S.)",
  "(CONT'D)",
  "(PRE-LAP)",
  "(O.C.)",
  "(FILTERED)",
];

const PARENTHETICAL_TERMS = [
  "(beat)",
  "(whispering)",
  "(softly)",
  "(cont'd)",
  "(to himself)",
  "(to herself)",
  "(laughing)",
  "(sighs)",
  "(quietly)",
  "(angry)",
  "(smiling)",
  "(sarcastically)",
  "(under breath)",
  "(on phone)",
];

function collectScriptCorpus(doc: PMNode): {
  characters: string[];
  locations: string[];
} {
  const charCounts = new Map<string, number>();
  const locCounts = new Map<string, number>();

  doc.descendants((node) => {
    if (node.type.name === "character") {
      const raw = node.textContent.trim().toUpperCase();
      const base = raw.replace(/\s*\([^)]*\)\s*$/, "").trim();
      if (base.length >= 2) {
        charCounts.set(base, (charCounts.get(base) ?? 0) + 1);
      }
    } else if (node.type.name === "scene_heading") {
      const raw = node.textContent.trim().toUpperCase();
      const withoutPrefix = raw.replace(
        /^(INT\.\/EXT\.|INT\/EXT\.|I\/E\.|INT\.|EXT\.|EST\.)\s*/,
        ""
      );
      const dash = withoutPrefix.lastIndexOf(" - ");
      const loc = (dash >= 0 ? withoutPrefix.slice(0, dash) : withoutPrefix).trim();
      if (loc.length >= 2) {
        locCounts.set(loc, (locCounts.get(loc) ?? 0) + 1);
      }
    }
  });

  return {
    characters: Array.from(charCounts.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([name]) => name),
    locations: Array.from(locCounts.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([loc]) => loc),
  };
}

function computeGhostSuggestion(
  doc: PMNode,
  blockType: string,
  text: string,
  blockContentStart: number,
  caretPos: number
): GhostSuggestion | null {
  if (!text) return null;
  const upper = text.toUpperCase();

  // 1. Scene heading (or typing a slug prefix at the start of an action line)
  if (blockType === "scene_heading" || blockType === "action") {
    // Check slugline prefixes: "IN" -> "T. ", "EX" -> "T. ", "INT./" -> "EXT. ", "ES" -> "T. "
    const trimmedStart = text.trimStart();
    if (trimmedStart.length === text.length && text.length >= 2 && text.length <= 9) {
      const upperPrefix = upper;
      for (const prefix of SLUG_PREFIXES) {
        if (prefix.startsWith(upperPrefix) && upperPrefix !== prefix) {
          // In action blocks, only suggest on obvious uppercase or >= 2-char slug starts
          // (avoid annoying suggestions for normal prose words like "In the morning" -> wait "IN" is 2 chars)
          if (
            blockType === "action" &&
            !(
              text === upper ||
              /^(INT|EXT|EST|I\/E)/i.test(text)
            )
          ) {
            continue;
          }
          const suffix = prefix.slice(text.length);
          if (suffix) {
            return {
              pos: caretPos,
              suffix,
              convertTo: blockType === "action" ? "scene_heading" : undefined,
              replaceFrom: blockContentStart,
              fullText: prefix,
            };
          }
        }
      }
    }
  }

  if (blockType === "scene_heading") {
    // After " - " (or " -"): suggest time of day (e.g. DAY, NIGHT, CONTINUOUS...)
    const dashMatch = /\s-\s(.*)$/.exec(upper);
    if (dashMatch) {
      const partialTod = dashMatch[1];
      const match = TIMES_OF_DAY.find(
        (t) => t.startsWith(partialTod) && t.length > partialTod.length
      );
      if (match) {
        return {
          pos: caretPos,
          suffix: match.slice(partialTod.length),
        };
      }
      return null;
    }

    // Just typed " -" without trailing space -> suggest " DAY"
    if (/\s-$/.test(upper)) {
      return {
        pos: caretPos,
        suffix: " DAY",
      };
    }

    // After slug prefix ("INT. ", "EXT. ", etc.)
    const prefixMatch = /^(INT\.\/EXT\.|INT\/EXT\.|I\/E\.|INT\.|EXT\.|EST\.)\s+(.*)$/i.exec(
      text
    );
    if (prefixMatch) {
      const locPart = prefixMatch[2];
      const locUpper = locPart.toUpperCase();

      // If user typed a location and a trailing space (e.g. "INT. ROOM "), suggest "- DAY"
      if (locUpper.trim().length >= 2 && /\s$/.test(locPart) && !locUpper.includes(" -")) {
        return {
          pos: caretPos,
          suffix: "- DAY",
        };
      }

      // If user is typing a known location from the script corpus
      if (locUpper.trim().length >= 2 && !/\s$/.test(locPart)) {
        const { locations } = collectScriptCorpus(doc);
        const match = locations.find(
          (loc) => loc.startsWith(locUpper) && loc.length > locUpper.length
        );
        if (match) {
          return {
            pos: caretPos,
            suffix: `${match.slice(locUpper.length)} - DAY`,
          };
        }
      }

      // If user just finished "INT. " with nothing yet, show subtle example? No, wait until they type or show nothing.
      return null;
    }
  }

  // 2. Character block: corpus character names + extensions like (V.O.), (O.S.), (CONT'D)
  if (blockType === "character") {
    const parenIdx = upper.indexOf("(");
    if (parenIdx >= 0) {
      const partialExt = upper.slice(parenIdx);
      const match = CHAR_EXTENSIONS.find(
        (ext) => ext.startsWith(partialExt) && ext.length > partialExt.length
      );
      if (match) {
        return {
          pos: caretPos,
          suffix: match.slice(partialExt.length),
        };
      }
      return null;
    }

    const trimmed = upper.trimStart();
    if (trimmed.length >= 2 && !/\s$/.test(text)) {
      const { characters } = collectScriptCorpus(doc);
      const match = characters.find(
        (c) => c.startsWith(trimmed) && c.length > trimmed.length
      );
      if (match) {
        return {
          pos: caretPos,
          suffix: match.slice(trimmed.length),
        };
      }
    }
    return null;
  }

  // 3. Transition block (or uppercase transition typed in an action block)
  if (blockType === "transition" || blockType === "action") {
    const isAllUpper = text.length >= 3 && text === upper && /[A-Z]/.test(text);
    if (blockType === "transition" || isAllUpper) {
      const match = TRANSITIONS.find(
        (tr) => tr.startsWith(upper) && tr.length > upper.length
      );
      if (match) {
        return {
          pos: caretPos,
          suffix: match.slice(upper.length),
          convertTo: blockType === "action" ? "transition" : undefined,
          replaceFrom: blockContentStart,
          fullText: match,
        };
      }
    }
  }

  // 4. Parenthetical common screenplay cues
  if (blockType === "parenthetical") {
    const lower = text.toLowerCase();
    if (lower.startsWith("(") && !lower.endsWith(")") && lower.length >= 2) {
      const match = PARENTHETICAL_TERMS.find(
        (p) => p.startsWith(lower) && p.length > lower.length
      );
      if (match) {
        return {
          pos: caretPos,
          suffix: match.slice(lower.length),
        };
      }
    }
  }

  return null;
}

export function createGhostSuggestionPlugin(
  isEnabled: () => boolean
): Plugin<GhostPluginState> {
  return new Plugin<GhostPluginState>({
    key: ghostSuggestionKey,
    state: {
      init: () => ({ suggestion: null, dismissedKey: null }),
      apply(tr, prev, _oldState, newState) {
        if (!isEnabled()) {
          return { suggestion: null, dismissedKey: null };
        }

        const dismissMeta = tr.getMeta(ghostSuggestionKey) as
          | { dismiss?: boolean }
          | undefined;
        const { $from, empty } = newState.selection;
        if (!empty || $from.depth < 1) {
          return { suggestion: null, dismissedKey: null };
        }

        const parent = $from.parent;
        // Only show ghost text when the caret is at the very end of the block
        if ($from.parentOffset !== parent.content.size) {
          return { suggestion: null, dismissedKey: null };
        }

        const blockType = parent.type.name;
        const text = parent.textContent;
        const curKey = `${$from.pos}:${blockType}:${text}`;

        if (dismissMeta?.dismiss) {
          return { suggestion: null, dismissedKey: curKey };
        }

        if (prev.dismissedKey === curKey && !tr.docChanged) {
          return { suggestion: null, dismissedKey: curKey };
        }

        // If the autocomplete popup is open and has a matching suffix for its active item,
        // mirror it cleanly as ghost text so the popup and ghost letters stay in sync.
        const acState = autocompleteKey.getState(newState);
        if (acState && acState.open && acState.items.length > 0) {
          const active = acState.items[acState.selectedIndex] ?? acState.items[0];
          const typedSlice = newState.doc.textBetween(
            acState.replaceFrom,
            acState.replaceTo
          );
          if (
            active &&
            acState.replaceTo === $from.pos &&
            active.insertText
              .toUpperCase()
              .startsWith(typedSlice.toUpperCase()) &&
            active.insertText.length > typedSlice.length
          ) {
            return {
              suggestion: {
                pos: $from.pos,
                suffix: active.insertText.slice(typedSlice.length),
              },
              dismissedKey: null,
            };
          }
        }

        const blockContentStart = $from.start($from.depth);
        const suggestion = computeGhostSuggestion(
          newState.doc,
          blockType,
          text,
          blockContentStart,
          $from.pos
        );
        return { suggestion, dismissedKey: null };
      },
    },
    props: {
      decorations(state) {
        const pluginState = ghostSuggestionKey.getState(state);
        const suggestion = pluginState?.suggestion;
        if (!suggestion || !suggestion.suffix) return DecorationSet.empty;

        const widget = Decoration.widget(
          suggestion.pos,
          () => {
            const span = document.createElement("span");
            span.className = "luminis-ghost-text";
            span.setAttribute("aria-hidden", "true");
            span.contentEditable = "false";
            span.textContent = suggestion.suffix;
            return span;
          },
          { side: 1, key: `ghost-${suggestion.pos}-${suggestion.suffix}` }
        );
        return DecorationSet.create(state.doc, [widget]);
      },
      handleKeyDown(view, event) {
        const pluginState = ghostSuggestionKey.getState(view.state);
        const suggestion = pluginState?.suggestion;
        if (!suggestion || !suggestion.suffix) return false;

        // If the autocomplete popup is open, let its Tab/Enter/Escape handlers run,
        // but allow ArrowRight to accept the inline ghost text directly.
        const acState = autocompleteKey.getState(view.state);
        const acOpen = Boolean(acState?.open && acState.items.length > 0);

        if (event.key === "Escape" && !acOpen) {
          event.preventDefault();
          view.dispatch(
            view.state.tr.setMeta(ghostSuggestionKey, { dismiss: true })
          );
          return true;
        }

        const isAcceptKey =
          event.key === "ArrowRight" || (event.key === "Tab" && !acOpen);
        if (!isAcceptKey || event.shiftKey || event.ctrlKey || event.metaKey || event.altKey) {
          return false;
        }

        event.preventDefault();
        const { $from } = view.state.selection;
        let tr = view.state.tr;

        if (
          suggestion.convertTo &&
          $from.depth >= 1 &&
          screenplaySchema.nodes[suggestion.convertTo]
        ) {
          const blockPos = $from.before($from.depth);
          const curNode = view.state.doc.nodeAt(blockPos);
          if (curNode) {
            tr = tr.setNodeMarkup(
              blockPos,
              screenplaySchema.nodes[suggestion.convertTo],
              {
                ...curNode.attrs,
                id: curNode.attrs.id || newBlockId(),
              }
            );
          }
        }

        if (
          suggestion.replaceFrom !== undefined &&
          suggestion.fullText !== undefined
        ) {
          tr = tr.insertText(
            suggestion.fullText,
            suggestion.replaceFrom,
            suggestion.pos
          );
          const nextCaret = suggestion.replaceFrom + suggestion.fullText.length;
          tr = tr.setSelection(TextSelection.create(tr.doc, nextCaret));
        } else {
          tr = tr.insertText(suggestion.suffix, suggestion.pos);
          const nextCaret = suggestion.pos + suggestion.suffix.length;
          tr = tr.setSelection(TextSelection.create(tr.doc, nextCaret));
        }

        if (acOpen) {
          tr = tr.setMeta(autocompleteKey, { open: false, items: [] });
        }

        view.dispatch(tr.scrollIntoView());
        return true;
      },
    },
  });
}
