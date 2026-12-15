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
  COMPOSER_BAR_KEYBOARD_VERSION,
  COMPOSER_BAR_MENU,
  COMPOSER_BAR_METHOD,
  COMPOSER_BAR_MUTE_VERSION,
  COMPOSER_BAR_VERSION,
  COMPOSER_BAR_WAVE_VERSION,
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
import { useStableValue } from "@/utils/chat/stableValues";

import { isAudioModeChoice } from "./composerTexts";
import { COMPOSER_BAR_LIMITS } from "./describeComposerBar";
import { appKeyboard } from "./keyboardLift";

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
   * The parts of `text` the field highlights, such as picked assistants'
   * `@Name`; only for an app that draws them (`drawsComposerBarHighlights`).
   */
  highlights?: ShellComposerHighlights;
  /**
   * How loud the microphone is, 0 to 1, while the bar draws dictation's sound
   * (its `wave`); sent as it changes.
   */
  level?: number;
  handlers: ComposerBarHandlers;
}

export interface ComposerBar {
  /** The app draws the bar; the page's own composer steps aside. */
  active: boolean;
  /** The bar's own height in CSS pixels, which its place on the page keeps. */
  height: number;
  /**
   * The app answered a description of the bar, drawing it or not: which
   * composer the page shows is settled. Stays true.
   */
  answered: boolean;
  /** Puts the caret in the bar's field; false where it could not. */
  focus: () => Promise<boolean>;
  /**
   * Where the caret goes when the page next puts `text` in the field, instead
   * of after it. The field keeps its focus, so its keyboard stays up.
   */
  placeCaret: (text: string, caret: number) => void;
}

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

/** The app's bar highlights parts of its field's text, as the page's composer does. */
export const drawsComposerBarHighlights = (): boolean =>
  hostShellWithCapability(
    COMPOSER_BAR_CAPABILITY,
    COMPOSER_BAR_HIGHLIGHT_VERSION,
  ) !== null;

/** The app tells the page as its keyboard starts to move (`composerBar.keyboard`). */
export const tellsComposerBarKeyboard = (): boolean =>
  hostShellWithCapability(
    COMPOSER_BAR_CAPABILITY,
    COMPOSER_BAR_KEYBOARD_VERSION,
  ) !== null;

/** The app's bar draws dictation's sound in place of its field. */
export const drawsComposerBarWave = (): boolean =>
  hostShellWithCapability(
    COMPOSER_BAR_CAPABILITY,
    COMPOSER_BAR_WAVE_VERSION,
  ) !== null;

/** Levels in hundredths: closer ones draw the same bar, so none is sent. */
const LEVEL_STEPS = 100;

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

interface Marked {
  text: string;
  draftId: string;
  marks: ShellComposerHighlights;
}

const sameHighlights = (
  a: ShellComposerHighlights | undefined,
  b: ShellComposerHighlights | undefined,
): boolean =>
  a === b ||
  (a !== undefined &&
    a.length === b?.length &&
    a.every(
      (mark, at) => mark.start === b[at]?.start && mark.end === b[at]?.end,
    ));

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
  level,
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
  const marks = useStableValue(
    highlights?.slice(0, COMPOSER_BAR_LIMITS.highlights),
    sameHighlights,
  );
  // The marks as the page last sent them, for the text they were sent with,
  // and whether the app may hold any: it keeps marks on typed text until an
  // empty set reaches it for the text it holds.
  const marked = useRef<Marked | null>(null);
  const appMayMark = useRef(false);
  const markSends = useRef(0);
  const latest = useRef({ draftId, text, marks });
  useLayoutEffect(() => {
    latest.current = { draftId, text, marks };
  });

  /** The current draft's: a change typed under another chat is dropped. */
  const ours = (payload: unknown) => {
    const id = payloadText(payload, "draftId");
    return id === undefined || id === latest.current.draftId;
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

  const { drawn, shell, answered } = useDescribedPiece({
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
        field.current = { text: typed, draftId: latest.current.draftId };
        // The app moved or dropped its highlights for the typed text: what it
        // holds now is its own reading until the page sends one.
        marked.current = null;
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
      [COMPOSER_BAR_EVENT.keyboard]: (payload) => {
        const overlap = payloadNumber(payload, "overlap");
        const duration = payloadNumber(payload, "duration");
        if (overlap === undefined || duration === undefined) return;
        appKeyboard.set({
          overlap: Math.max(0, overlap),
          duration: Math.max(0, duration),
        });
      },
    },
  });

  // A bar drawn anew starts from the page's draft.
  useEffect(() => {
    if (drawn) return;
    field.current = null;
    marked.current = null;
    appMayMark.current = false;
  }, [drawn]);

  // The microphone's level for the bar's wave: a small call of its own each
  // time it changes, never the whole description again.
  const waving = drawn && described?.wave === true;
  const sentLevel = useRef<number | null>(null);
  const shownLevel =
    level === undefined
      ? undefined
      : Math.round(Math.min(1, Math.max(0, level)) * LEVEL_STEPS) / LEVEL_STEPS;
  useEffect(() => {
    if (!waving) sentLevel.current = null;
    if (!shell || !waving || shownLevel === undefined) return;
    if (sentLevel.current === shownLevel) return;
    sentLevel.current = shownLevel;
    void requestComposerBar(shell, COMPOSER_BAR_METHOD.level, {
      level: shownLevel,
    }).catch(() => {});
  }, [shell, waving, shownLevel]);

  /** Sends text or marks for it; an empty set the app took clears its marks. */
  const sendMarked = useCallback(
    (request: () => Promise<unknown>, sent: Marked | null): void => {
      if (!sent) {
        void request().catch(() => {});
        return;
      }
      marked.current = sent;
      const send = ++markSends.current;
      if (sent.marks.length > 0) appMayMark.current = true;
      void request()
        .then((answer) => {
          if (
            send === markSends.current &&
            sent.marks.length === 0 &&
            payloadFlag(answer, "set") === true
          ) {
            appMayMark.current = false;
          }
        })
        .catch(() => {});
    },
    [],
  );

  // The page's own changes to the draft, and another chat's draft, with their
  // marks. During the commit, so a text heard after it is never taken for the
  // page's.
  useLayoutEffect(() => {
    if (!shell || !drawn) return;
    const sent = marks ? { text, draftId, marks } : null;
    if (field.current?.text === text && field.current.draftId === draftId) {
      // Typed text: the app moved its marks along, and the page's reading of
      // the new text has the last word. None needed while the app holds none.
      const last = marked.current;
      if (!sent) return;
      if (
        last?.text === text &&
        last.draftId === draftId &&
        last.marks === sent.marks
      ) {
        return;
      }
      if (sent.marks.length === 0 && !appMayMark.current) return;
      sendMarked(
        () =>
          requestComposerBar(shell, COMPOSER_BAR_METHOD.setHighlights, {
            text,
            draftId,
            highlights: sent.marks,
          }),
        sent,
      );
      return;
    }
    field.current = { text, draftId };
    const pending = pendingCaret.current;
    pendingCaret.current = null;
    sendMarked(
      () =>
        requestComposerBar(shell, COMPOSER_BAR_METHOD.setText, {
          text,
          draftId,
          ...(pending?.text === text
            ? { selection: { start: pending.caret, end: pending.caret } }
            : {}),
          ...(sent ? { highlights: sent.marks } : {}),
        }),
      sent,
    );
  }, [shell, drawn, text, draftId, marks, sendMarked]);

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
        const send = () => {
          const { draftId, text: held, marks } = latest.current;
          // Deferred, the page may have moved on to other text; its commit
          // has sent that.
          if (marks && held !== text) return;
          const sent = marks ? { text, draftId, marks } : null;
          sendMarked(
            () =>
              requestComposerBar(shell, COMPOSER_BAR_METHOD.setText, {
                text,
                draftId,
                selection: { start: caret, end: caret },
                ...(sent ? { highlights: sent.marks } : {}),
              }),
            sent,
          );
        };
        // A pick that leaves the text as it was still changes its highlights:
        // after the commit the pick starts, so the caret goes with them.
        if (latest.current.marks) void Promise.resolve().then(send);
        else send();
        return;
      }
      // Kept while the bar is aside too: drawn again, it starts from this.
      pendingCaret.current = { text, caret };
    },
    [shell, drawn, sendMarked],
  );

  return {
    active: drawn,
    height: drawn ? height : 0,
    answered,
    focus,
    placeCaret,
  };
}
