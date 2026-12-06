import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { hostShellWithCapability } from "@/lib/hostShell";
import { themeColor } from "@/lib/shell/colors";
import {
  COMPOSER_BAR_AUDIO_MENU_VERSION,
  COMPOSER_BAR_CAPABILITY,
  COMPOSER_BAR_EVENT,
  COMPOSER_BAR_HIGHLIGHT_VERSION,
  COMPOSER_BAR_MENU,
  COMPOSER_BAR_METHOD,
  COMPOSER_BAR_MUTE_VERSION,
  COMPOSER_BAR_VERSION,
  requestComposerBar,
} from "@/lib/shell/contract/composerBar";
import {
  menuPickOf,
  payloadField,
  payloadFlag,
  payloadNumber,
  payloadText,
} from "@/lib/shell/contract/shellPayload";
import { useDescribedPiece } from "@/lib/shell/piece/useDescribedPiece";
import { chooseMenuEntry } from "@/lib/shell/systemMenus/chooseMenuEntry";
import { readAccentColors, useThemeColors } from "@/lib/shell/useThemeColors";
import { playHaptic } from "@/lib/shellHaptics";

import { isAudioModeChoice } from "./composerTexts";

import type { AudioModeChoice } from "./composerTexts";
import type {
  ComposerSelection,
  ShellComposerBar,
  ShellComposerColors,
  ShellComposerHighlights,
} from "@/lib/shell/contract/composerBar";
import type { Named } from "@/lib/shell/icons/namedIcons";
import type { MenuEntry } from "@/lib/shell/menus/menuEntry";

/* eslint-disable lingui/no-unlocalized-strings -- the payloads' field names */

/** What the page does with each thing the person did in the bar. */
export interface ComposerBarHandlers {
  text: (text: string, selection: ComposerSelection) => void;
  send: (text: string) => void;
  stop: () => void;
  audio: (on: boolean) => void;
  dictation: (on: boolean) => void;
  /** The conversation's microphone off (`on`) or on again. */
  mute: (on: boolean) => void;
  /** An entry of the "+" menu, after the confirmation it asks for. */
  chosen: (itemId: string) => void;
  /** The mode picked in the audio button's menu. */
  audioModeChosen: (mode: AudioModeChoice) => void;
  toggled: (itemId: string, on: boolean) => void;
  chipRemoved: (chipId: string) => void;
  chipAction: (chipId: string) => void;
  noticeAction: (noticeId: string, actionId: string) => void;
  noticeDismissed: (noticeId: string) => void;
}

export interface ComposerBarOptions {
  /**
   * The bar with its icons named, or `null` while the web composer shows (a
   * state the bar does not draw).
   */
  bar: Named<ShellComposerBar> | null;
  /** The "+" menu's entries as they are now, which a pick is taken from. */
  addEntries: readonly MenuEntry[];
  /** The draft as the page holds it; put in the field when the page changed it. */
  text: string;
  /** The draft it belongs to, such as the chat. */
  draftId: string;
  /**
   * The parts of `text` the field marks, such as picked assistants' `@Name`;
   * only for an app that draws them (`drawsComposerBarHighlights`).
   */
  highlights?: ShellComposerHighlights;
  handlers: ComposerBarHandlers;
}

export interface ComposerBar {
  /** The app draws the bar; the page's own composer steps aside. */
  active: boolean;
  /** The bar's own height in CSS pixels, which its place on the page keeps. */
  height: number;
  /** Puts the caret in the bar's field; false where it could not. */
  focus: () => Promise<boolean>;
  /**
   * Where the caret goes when the page next puts `text` in the field, instead
   * of after it. The field keeps its focus, so its keyboard stays up.
   */
  placeCaret: (text: string, caret: number) => void;
}

/** The schema's `Highlights` limit. */
const HIGHLIGHT_LIMIT = 50;

/** Whether the host app offers the bar; it is worth describing only then. */
export const offersComposerBar = (): boolean =>
  hostShellWithCapability(COMPOSER_BAR_CAPABILITY, COMPOSER_BAR_VERSION) !==
  null;

/** The app's bar draws the conversation's mute button. */
export const drawsComposerBarMute = (): boolean =>
  hostShellWithCapability(
    COMPOSER_BAR_CAPABILITY,
    COMPOSER_BAR_MUTE_VERSION,
  ) !== null;

/** The app's bar opens a menu from its audio button. */
export const drawsComposerBarAudioMenu = (): boolean =>
  hostShellWithCapability(
    COMPOSER_BAR_CAPABILITY,
    COMPOSER_BAR_AUDIO_MENU_VERSION,
  ) !== null;

/** The app's bar marks parts of its field's text, as the page's composer does. */
export const drawsComposerBarHighlights = (): boolean =>
  hostShellWithCapability(
    COMPOSER_BAR_CAPABILITY,
    COMPOSER_BAR_HIGHLIGHT_VERSION,
  ) !== null;

/**
 * The bar's colours from the page's theme: the accent, and with `highlights`
 * the marks' fill and line, as the page's composer draws a picked `@Name`.
 */
export function useComposerBarColors(
  wanted: boolean,
  highlights: boolean,
): ShellComposerColors | null {
  return useThemeColors(
    wanted,
    highlights ? readHighlightBarColors : readAccentColors,
  );
}

function readHighlightBarColors(): ShellComposerColors | null {
  const accent = readAccentColors();
  const highlight = themeColor("--theme-info-bg");
  const highlightLine = themeColor("--theme-info-border");
  if (!accent || !highlight || !highlightLine) return accent;
  return { ...accent, highlight, highlightLine };
}

/**
 * The host app's own bar for the composer, where it offers `composerBar`;
 * inactive otherwise, while `bar` is `null`, or once the app could not draw
 * it, and the page shows its web composer. The field's text is the app's
 * while the person types: it comes back through `handlers.text`, and `text`
 * is put in the field only when the page changed it itself.
 */
export function useComposerBar({
  bar,
  addEntries,
  text,
  draftId,
  highlights,
  handlers,
}: ComposerBarOptions): ComposerBar {
  // The same description while nothing in it changed.
  const barJson = bar ? JSON.stringify(bar) : null;
  const described = useMemo(
    () => (barJson ? (JSON.parse(barJson) as Named<ShellComposerBar>) : null),
    [barJson],
  );
  const [height, setHeight] = useState(0);
  // What the field holds as far as the page knows: the last text it put in
  // or heard back. Text the page holds otherwise is the page's own change.
  const field = useRef<{ text: string; draftId: string } | null>(null);
  const pendingCaret = useRef<{ text: string; caret: number } | null>(null);
  // The same marks while none changed; past the schema's limit the rest go
  // unmarked.
  const highlightsJson = highlights
    ? JSON.stringify(highlights.slice(0, HIGHLIGHT_LIMIT))
    : null;
  const marks = useMemo(
    () =>
      highlightsJson
        ? (JSON.parse(highlightsJson) as ShellComposerHighlights)
        : undefined,
    [highlightsJson],
  );
  // The marks as the page last sent them, for the text they were sent with.
  const marked = useRef<{
    text: string;
    draftId: string;
    marks: string;
  } | null>(null);
  const latestDraft = useRef(draftId);
  const latestMarks = useRef({ text, highlights: marks });
  useLayoutEffect(() => {
    latestDraft.current = draftId;
    latestMarks.current = { text, highlights: marks };
  });

  /** The current draft's: a change typed under another chat is dropped. */
  const ours = (payload: unknown) => {
    const id = payloadText(payload, "draftId");
    return id === undefined || id === latestDraft.current;
  };
  const toggle =
    (event: "audio" | "dictation" | "mute") => (payload: unknown) => {
      const on = payloadFlag(payload, "on");
      if (on !== undefined) handlers[event](on);
    };
  const idOf =
    (key: string, handle: (id: string) => void) => (payload: unknown) => {
      const id = payloadText(payload, key);
      if (id) handle(id);
    };

  const { drawn, shell } = useDescribedPiece({
    capability: COMPOSER_BAR_CAPABILITY,
    version: COMPOSER_BAR_VERSION,
    described,
    events: {
      [COMPOSER_BAR_EVENT.text]: (payload) => {
        const typed = payloadText(payload, "text");
        if (typed === undefined || !ours(payload)) return;
        const selection = payloadField(payload, "selection");
        const start = payloadNumber(selection, "start") ?? typed.length;
        const end = payloadNumber(selection, "end") ?? start;
        field.current = { text: typed, draftId: latestDraft.current };
        handlers.text(typed, { start, end });
      },
      [COMPOSER_BAR_EVENT.send]: (payload) => {
        const typed = payloadText(payload, "text");
        if (typed !== undefined && ours(payload)) handlers.send(typed);
      },
      [COMPOSER_BAR_EVENT.stop]: () => handlers.stop(),
      [COMPOSER_BAR_EVENT.audio]: toggle("audio"),
      [COMPOSER_BAR_EVENT.dictation]: toggle("dictation"),
      [COMPOSER_BAR_EVENT.mute]: toggle("mute"),
      [COMPOSER_BAR_EVENT.chosen]: (payload) => {
        const pick = menuPickOf(payload);
        if (pick?.menu === COMPOSER_BAR_MENU.audio) {
          if (isAudioModeChoice(pick.itemId)) {
            handlers.audioModeChosen(pick.itemId);
          }
          return;
        }
        if (pick?.menu !== COMPOSER_BAR_MENU.add || !shell) return;
        void chooseMenuEntry(shell, addEntries, pick.itemId).then((entry) => {
          if (entry) handlers.chosen(entry.id);
        });
      },
      [COMPOSER_BAR_EVENT.toggled]: (payload) => {
        const pick = menuPickOf(payload);
        if (pick?.menu === COMPOSER_BAR_MENU.add && pick.on !== undefined) {
          playHaptic("selection");
          handlers.toggled(pick.itemId, pick.on);
        }
      },
      [COMPOSER_BAR_EVENT.chipRemoved]: idOf("chipId", handlers.chipRemoved),
      [COMPOSER_BAR_EVENT.chipAction]: idOf("chipId", handlers.chipAction),
      [COMPOSER_BAR_EVENT.noticeAction]: (payload) => {
        const noticeId = payloadText(payload, "noticeId");
        const actionId = payloadText(payload, "actionId");
        if (noticeId && actionId) handlers.noticeAction(noticeId, actionId);
      },
      [COMPOSER_BAR_EVENT.noticeDismissed]: idOf(
        "noticeId",
        handlers.noticeDismissed,
      ),
      [COMPOSER_BAR_EVENT.height]: (payload) => {
        const covered = payloadNumber(payload, "height");
        if (covered !== undefined && covered >= 0) setHeight(covered);
      },
    },
  });

  // A bar drawn anew starts from the page's draft.
  useEffect(() => {
    if (drawn) return;
    field.current = null;
    marked.current = null;
  }, [drawn]);

  // The page's own changes to the draft, and another chat's draft, with their
  // marks. During the commit, so a text heard after it is never taken for the
  // page's.
  useLayoutEffect(() => {
    if (!shell || !drawn) return;
    const sent = { text, draftId, marks: highlightsJson ?? "" };
    if (field.current?.text === text && field.current.draftId === draftId) {
      // Typed text: the app moved its marks along, and the page's reading of
      // the new text has the last word. Text without marks then or now needs
      // none.
      const last = marked.current;
      if (!marks || !highlightsJson) return;
      if (
        last?.text === text &&
        last.draftId === draftId &&
        last.marks === highlightsJson
      ) {
        return;
      }
      if (marks.length === 0 && (!last || last.marks === "[]")) return;
      marked.current = sent;
      void requestComposerBar(shell, COMPOSER_BAR_METHOD.setHighlights, {
        text,
        draftId,
        highlights: marks,
      }).catch(() => {});
      return;
    }
    field.current = { text, draftId };
    if (marks) marked.current = sent;
    const pending = pendingCaret.current;
    pendingCaret.current = null;
    void requestComposerBar(shell, COMPOSER_BAR_METHOD.setText, {
      text,
      draftId,
      ...(pending?.text === text
        ? { selection: { start: pending.caret, end: pending.caret } }
        : {}),
      ...(marks ? { highlights: marks } : {}),
    }).catch(() => {});
  }, [shell, drawn, text, draftId, marks, highlightsJson]);

  const focus = async () => {
    if (!shell || !drawn) return false;
    try {
      const answer = await requestComposerBar(shell, COMPOSER_BAR_METHOD.focus);
      return payloadFlag(answer, "focused") === true;
    } catch {
      return false;
    }
  };

  const placeCaret = useCallback(
    (text: string, caret: number) => {
      if (!shell) return;
      // Text the field already holds starts no commit to send it with.
      if (drawn && field.current?.text === text) {
        const latest = latestMarks.current;
        const highlights = latest.text === text ? latest.highlights : undefined;
        if (highlights) {
          marked.current = {
            text,
            draftId: latestDraft.current,
            marks: JSON.stringify(highlights),
          };
        }
        void requestComposerBar(shell, COMPOSER_BAR_METHOD.setText, {
          text,
          draftId: latestDraft.current,
          selection: { start: caret, end: caret },
          ...(highlights ? { highlights } : {}),
        }).catch(() => {});
        return;
      }
      // Kept while the bar is aside too: drawn again, it starts from this.
      pendingCaret.current = { text, caret };
    },
    [shell, drawn],
  );

  return { active: drawn, height: drawn ? height : 0, focus, placeCaret };
}
