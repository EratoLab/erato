import { useEffect, useLayoutEffect, useRef, useState } from "react";

import { useTheme } from "@/components/providers/ThemeProvider";
import { hostShellWithCapability } from "@/lib/hostShell";
import {
  COMPOSER_BAR_CAPABILITY,
  COMPOSER_BAR_EVENT,
  COMPOSER_BAR_METHOD,
  COMPOSER_BAR_VERSION,
} from "@/lib/shell/contract/composerBar";
import { menuIcons } from "@/lib/shell/menus/menuEntry";
import {
  drawMenuIcon,
  drawnMenuIcon,
} from "@/lib/shell/systemMenus/drawMenuIcon";
import { toHex } from "@/lib/shellStartScreen";

import { toShellComposerBar } from "./describeComposerBar";

import type { ComposerBarDescription } from "./describeComposerBar";
import type { HostShell } from "@/lib/hostShell";
import type {
  ComposerSelection,
  ShellComposerColors,
} from "@/lib/shell/contract/composerBar";
import type { MenuIcon } from "@/lib/shell/menus/menuEntry";

/** What the page does with each thing the person did in the bar. */
export interface ComposerBarHandlers {
  text(text: string, selection: ComposerSelection): void;
  send(text: string): void;
  stop(): void;
  audio(on: boolean): void;
  dictation(on: boolean): void;
  chosen(itemId: string): void;
  toggled(itemId: string, on: boolean): void;
  chipRemoved(chipId: string): void;
  chipAction(chipId: string): void;
  noticeAction(noticeId: string, actionId: string): void;
  noticeDismissed(noticeId: string): void;
}

export interface ComposerBarOptions {
  /** `null` while the web composer shows: a state the bar does not draw. */
  bar: ComposerBarDescription | null;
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
}

const INACTIVE: ComposerBar = { active: false, height: 0 };

const record = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null
    ? (value as Record<string, unknown>)
    : {};

const barIcons = (bar: ComposerBarDescription): MenuIcon[] => [
  ...(bar.add ? [bar.add.icon, ...menuIcons(bar.add.entries)] : []),
  ...(bar.chips ?? []).flatMap((chip) => (chip.icon ? [chip.icon] : [])),
  ...bar.buttons.flatMap((button) => (button.icon ? [button.icon] : [])),
];

/** Whether the host app offers the bar; it is worth describing only then. */
export const offersComposerBar = (): boolean =>
  hostShellWithCapability(COMPOSER_BAR_CAPABILITY, COMPOSER_BAR_VERSION) !==
  null;

/**
 * The host app's own bar for the composer, where it offers `composerBar`;
 * inactive otherwise, or while `bar` is `null`, or once the app could not
 * draw it, and the page shows its web composer. The field's text is the
 * app's while the person types: it comes back through `handlers.text`, and
 * `text` is put in the field only when the page changed it itself.
 */
export function useComposerBar(options: ComposerBarOptions): ComposerBar {
  const shell = hostShellWithCapability(
    COMPOSER_BAR_CAPABILITY,
    COMPOSER_BAR_VERSION,
  );
  const [state, setState] = useState<ComposerBar>(INACTIVE);
  const [, iconsDrawn] = useState(0);
  const latest = useRef(options);
  useLayoutEffect(() => {
    latest.current = options;
  });
  const sent = useRef<string | null>(null);
  const field = useRef<{ text: string; draftId: string } | null>(null);
  const active = state.active;

  const wire =
    shell && options.bar
      ? toShellComposerBar(options.bar, drawnMenuIcon)
      : null;
  const wireJson = wire ? JSON.stringify(wire) : null;

  useEffect(() => {
    if (!shell || !options.bar) return;
    let current = true;
    void Promise.all(barIcons(options.bar).map(drawMenuIcon)).then(() => {
      if (current) iconsDrawn((count) => count + 1);
    });
    return () => {
      current = false;
    };
    // The icons the description names, not its identity.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shell, wireJson]);

  useEffect(() => {
    if (!shell) return;
    if (wireJson === null || !wire) {
      if (sent.current !== null) {
        sent.current = null;
        field.current = null;
        setState(INACTIVE);
        void shell.request(COMPOSER_BAR_METHOD.hide).catch(() => {});
      }
      return;
    }
    if (sent.current === wireJson) return;
    sent.current = wireJson;
    shell.request(COMPOSER_BAR_METHOD.set, wire).then(
      (answer) => {
        if (sent.current !== wireJson) return;
        const drawn = record(answer).set === true;
        setState((before) => (drawn ? { ...before, active: true } : INACTIVE));
      },
      () => {
        if (sent.current === wireJson) setState(INACTIVE);
      },
    );
    // `wire` is `wireJson` parsed; the JSON is what changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shell, wireJson]);

  // The page's own changes to the draft, and another chat's draft.
  useEffect(() => {
    if (!shell || !active) return;
    const { text, draftId } = options;
    if (field.current?.text === text && field.current.draftId === draftId) {
      return;
    }
    field.current = { text, draftId };
    void shell
      .request(COMPOSER_BAR_METHOD.setText, { text, draftId })
      .catch(() => {});
  }, [shell, active, options.text, options.draftId]);

  useEffect(() => {
    if (!shell) return;
    return listen(shell, latest, field, setState);
  }, [shell]);

  useEffect(
    () => () => {
      if (shell && sent.current !== null) {
        void shell.request(COMPOSER_BAR_METHOD.hide).catch(() => {});
      }
    },
    [shell],
  );

  return shell ? state : INACTIVE;
}

function listen(
  shell: HostShell,
  latest: { current: ComposerBarOptions },
  field: { current: { text: string; draftId: string } | null },
  setState: (update: (before: ComposerBar) => ComposerBar) => void,
): () => void {
  const handlers = () => latest.current.handlers;
  /** The current draft's: a change typed under another chat is dropped. */
  const ours = (payload: Record<string, unknown>) =>
    payload.draftId === undefined || payload.draftId === latest.current.draftId;
  const text = (payload: Record<string, unknown>) =>
    typeof payload.text === "string" ? payload.text : null;
  const on = (payload: Record<string, unknown>) =>
    typeof payload.on === "boolean" ? payload.on : null;
  const id = (payload: Record<string, unknown>, key: string) =>
    typeof payload[key] === "string" ? payload[key] : null;

  const subscriptions: [string, (payload: Record<string, unknown>) => void][] =
    [
      [
        COMPOSER_BAR_EVENT.text,
        (payload) => {
          const typed = text(payload);
          const selection = record(payload.selection);
          if (typed === null || !ours(payload)) return;
          field.current = { text: typed, draftId: latest.current.draftId };
          handlers().text(typed, {
            start: Number(selection.start) || 0,
            end: Number(selection.end) || 0,
          });
        },
      ],
      [
        COMPOSER_BAR_EVENT.send,
        (payload) => {
          const typed = text(payload);
          if (typed !== null && ours(payload)) handlers().send(typed);
        },
      ],
      [COMPOSER_BAR_EVENT.stop, () => handlers().stop()],
      [
        COMPOSER_BAR_EVENT.audio,
        (payload) => {
          const wanted = on(payload);
          if (wanted !== null) handlers().audio(wanted);
        },
      ],
      [
        COMPOSER_BAR_EVENT.dictation,
        (payload) => {
          const wanted = on(payload);
          if (wanted !== null) handlers().dictation(wanted);
        },
      ],
      [
        COMPOSER_BAR_EVENT.chosen,
        (payload) => {
          const itemId = id(payload, "itemId");
          if (itemId) handlers().chosen(itemId);
        },
      ],
      [
        COMPOSER_BAR_EVENT.toggled,
        (payload) => {
          const itemId = id(payload, "itemId");
          const wanted = on(payload);
          if (itemId && wanted !== null) handlers().toggled(itemId, wanted);
        },
      ],
      [
        COMPOSER_BAR_EVENT.chipRemoved,
        (payload) => {
          const chipId = id(payload, "chipId");
          if (chipId) handlers().chipRemoved(chipId);
        },
      ],
      [
        COMPOSER_BAR_EVENT.chipAction,
        (payload) => {
          const chipId = id(payload, "chipId");
          if (chipId) handlers().chipAction(chipId);
        },
      ],
      [
        COMPOSER_BAR_EVENT.noticeAction,
        (payload) => {
          const noticeId = id(payload, "noticeId");
          const actionId = id(payload, "actionId");
          if (noticeId && actionId) handlers().noticeAction(noticeId, actionId);
        },
      ],
      [
        COMPOSER_BAR_EVENT.noticeDismissed,
        (payload) => {
          const noticeId = id(payload, "noticeId");
          if (noticeId) handlers().noticeDismissed(noticeId);
        },
      ],
      [
        COMPOSER_BAR_EVENT.height,
        (payload) => {
          const height = payload.height;
          if (typeof height === "number" && height >= 0) {
            setState((before) => ({ ...before, height }));
          }
        },
      ],
    ];
  const off = subscriptions.map(([event, handle]) =>
    shell.on(event, (payload) => handle(record(payload))),
  );
  return () => {
    for (const unsubscribe of off) unsubscribe();
  };
}

/**
 * The theme's accent and the colour on it, for the appearance the page shows
 * now, as the bar's round button draws them; null until read, or where the
 * theme gives none.
 */
export function useComposerBarColors(
  wanted: boolean,
): ShellComposerColors | null {
  const { theme, effectiveTheme } = useTheme();
  const [colors, setColors] = useState<ShellComposerColors | null>(null);
  useEffect(() => {
    if (!wanted) return;
    const accent = resolvedColor("--theme-action-primary-bg");
    const onAccent = resolvedColor("--theme-action-primary-fg");
    setColors(accent && onAccent ? { accent, onAccent } : null);
  }, [wanted, theme, effectiveTheme]);
  return wanted ? colors : null;
}

function resolvedColor(variable: string): string | undefined {
  const probe = document.createElement("span");
  probe.style.color = `var(${variable})`;
  document.body.append(probe);
  const color = getComputedStyle(probe).color;
  probe.remove();
  return toHex(color);
}
