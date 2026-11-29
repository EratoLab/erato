import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import { useOptionalTheme } from "@/components/providers/ThemeProvider";
import { hostShellWithCapability } from "@/lib/hostShell";
import { themeColor } from "@/lib/shell/colors";
import {
  COMPOSER_BAR_CAPABILITY,
  COMPOSER_BAR_EVENT,
  COMPOSER_BAR_MENU,
  COMPOSER_BAR_METHOD,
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
import { playHaptic } from "@/lib/shellHaptics";

import type {
  ComposerSelection,
  ShellComposerBar,
  ShellComposerColors,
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
  /** An entry of the "+" menu, after the confirmation it asks for. */
  chosen: (itemId: string) => void;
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
  handlers: ComposerBarHandlers;
}

export interface ComposerBar {
  /** The app draws the bar; the page's own composer steps aside. */
  active: boolean;
  /** CSS pixels of the page's visible area the bar covers, from its foot. */
  height: number;
  /** Puts the caret in the bar's field; false where it could not. */
  focus: () => Promise<boolean>;
}

/** Whether the host app offers the bar; it is worth describing only then. */
export const offersComposerBar = (): boolean =>
  hostShellWithCapability(COMPOSER_BAR_CAPABILITY, COMPOSER_BAR_VERSION) !==
  null;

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
  const latestDraft = useRef(draftId);
  useLayoutEffect(() => {
    latestDraft.current = draftId;
  });

  /** The current draft's: a change typed under another chat is dropped. */
  const ours = (payload: unknown) => {
    const id = payloadText(payload, "draftId");
    return id === undefined || id === latestDraft.current;
  };
  const toggle = (event: "audio" | "dictation") => (payload: unknown) => {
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
      [COMPOSER_BAR_EVENT.chosen]: (payload) => {
        const pick = menuPickOf(payload);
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
    if (!drawn) field.current = null;
  }, [drawn]);

  // The page's own changes to the draft, and another chat's draft. During
  // the commit, so a text heard after it is never taken for the page's.
  useLayoutEffect(() => {
    if (!shell || !drawn) return;
    if (field.current?.text === text && field.current.draftId === draftId) {
      return;
    }
    field.current = { text, draftId };
    void requestComposerBar(shell, COMPOSER_BAR_METHOD.setText, {
      text,
      draftId,
    }).catch(() => {});
  }, [shell, drawn, text, draftId]);

  const focus = async () => {
    if (!shell || !drawn) return false;
    try {
      const answer = await requestComposerBar(shell, COMPOSER_BAR_METHOD.focus);
      return payloadFlag(answer, "focused") === true;
    } catch {
      return false;
    }
  };

  return { active: drawn, height: drawn ? height : 0, focus };
}

/**
 * The theme's accent and the colour on it, for the appearance the page shows
 * now, as the bar's round button draws them; null until read, or where the
 * theme gives none, and the web composer then shows.
 */
export function useComposerBarColors(
  wanted: boolean,
): ShellComposerColors | null {
  const themed = useOptionalTheme();
  const theme = themed?.theme;
  const effectiveTheme = themed?.effectiveTheme;
  const [colors, setColors] = useState<ShellComposerColors | null>(null);
  useEffect(() => {
    if (!wanted) return;
    const accent = themeColor("--theme-action-primary-bg");
    const onAccent = themeColor("--theme-action-primary-fg");
    setColors((before) =>
      accent && onAccent
        ? before?.accent === accent && before.onAccent === onAccent
          ? before
          : { accent, onAccent }
        : null,
    );
  }, [wanted, theme, effectiveTheme]);
  return wanted ? colors : null;
}
