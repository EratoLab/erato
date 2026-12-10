import { i18n } from "@lingui/core";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useSyncExternalStore,
} from "react";

import { hostShellWithCapability } from "@/lib/hostShell";
import {
  SPOTLIGHT_ACTIONS_CAPABILITY,
  SPOTLIGHT_ACTIONS_EVENT,
  SPOTLIGHT_ACTIONS_METHOD,
  SPOTLIGHT_ACTIONS_VERSION,
} from "@/lib/shell/contract/spotlightActions";
import { createLogger } from "@/utils/debugLogger";

import { dropComposerStart, requestComposerStart } from "./composerStart";
import {
  SPOTLIGHT_NEW_CHAT,
  describeSpotlightActions,
  spotlightChoice,
} from "./describeSpotlightActions";

import type { SpotlightFeatures } from "./describeSpotlightActions";
import type { HostShell } from "@/lib/hostShell";

const logger = createLogger("UI", "useSpotlightActions");

/**
 * How long a choice made while no layout listens (a page outside the chat,
 * a layout still loading) waits for one, as the composer's start does.
 */
const HELD_WAITS_MS = 30_000;
/** How long a sign-out waits for the app to clear the actions. */
const CLEAR_WAITS_MS = 500;

export interface SpotlightActionsInput {
  /** Which starts the connected server has switched on. */
  features: SpotlightFeatures;
  /** Opens a new chat, as the sidebar's New chat does. */
  openNewChat: () => unknown;
}

/**
 * The page's side of the capability, once per document: `take` is the
 * app's only copy of a choice held from before the page listened, and the
 * layouts that mount the hook come and go. A choice no hook can act on yet
 * waits here.
 */
interface SpotlightSession {
  shell: HostShell;
  /** Requests in the order sent: the held choice is taken before a `set`. */
  queue: Promise<unknown>;
  /** The actions last set, so a layout mounting again sends nothing new. */
  sent: string | null;
  held: { id: unknown; at: number } | null;
  act: ((id: unknown) => void) | null;
}

let session: SpotlightSession | null = null;

const idOf = (value: unknown): unknown =>
  typeof value === "object" && value !== null
    ? (value as { id?: unknown }).id
    : undefined;

function send(
  current: SpotlightSession,
  method: string,
  params?: unknown,
): Promise<unknown> {
  const answer = current.queue.then(() =>
    params === undefined
      ? current.shell.request(method)
      : current.shell.request(method, params),
  );
  current.queue = answer.catch(() => undefined);
  return answer;
}

function deliver(current: SpotlightSession, id: unknown) {
  if (session !== current) return;
  if (current.act) current.act(id);
  else current.held = { id, at: Date.now() };
}

/** The session for `shell`: the first one listens and takes the held choice. */
function sessionFor(shell: HostShell): SpotlightSession {
  if (session?.shell === shell) return session;
  const current: SpotlightSession = {
    shell,
    queue: Promise.resolve(),
    sent: null,
    held: null,
    act: null,
  };
  session = current;
  shell.on(SPOTLIGHT_ACTIONS_EVENT.chosen, (payload) =>
    deliver(current, idOf(payload)),
  );
  send(current, SPOTLIGHT_ACTIONS_METHOD.take).then(
    (answer) => {
      const id = idOf(answer);
      if (id !== null && id !== undefined) deliver(current, id);
    },
    (error: unknown) => logger.warn("Could not take a held choice", error),
  );
  return current;
}

const followLocale = (change: () => void) => i18n.on("change", change);
const currentLocale = () => i18n.locale;

/**
 * Offers the starts the server has switched on in the phone's search, in a
 * host app with `spotlightActions` (on iOS Spotlight, Siri and Shortcuts),
 * and acts on the one the person chooses there: New chat opens a new chat,
 * a start opens one and asks its composer to start. A choice made before the
 * page listened is taken once per page. Without the capability nothing
 * happens.
 */
export function useSpotlightActions(input: SpotlightActionsInput): void {
  const shell = hostShellWithCapability(
    SPOTLIGHT_ACTIONS_CAPABILITY,
    SPOTLIGHT_ACTIONS_VERSION,
  );
  // The titles follow the person's language.
  useSyncExternalStore(followLocale, currentLocale);
  const latest = useRef(input);
  useLayoutEffect(() => {
    latest.current = input;
  });

  useEffect(() => {
    if (!shell) return;
    const current = sessionFor(shell);
    const act = (id: unknown) => {
      const choice = spotlightChoice(id, latest.current.features);
      if (!choice) return;
      if (choice !== SPOTLIGHT_NEW_CHAT) requestComposerStart(choice);
      void (async () => {
        try {
          await latest.current.openNewChat();
        } catch (error) {
          logger.warn("Could not open a new chat", error);
          dropComposerStart();
        }
      })();
    };
    current.act = act;
    const { held } = current;
    current.held = null;
    if (held && Date.now() - held.at <= HELD_WAITS_MS) act(held.id);
    return () => {
      if (current.act === act) current.act = null;
    };
  }, [shell]);

  const actions = JSON.stringify(describeSpotlightActions(input.features));
  useEffect(() => {
    if (!shell) return;
    const current = sessionFor(shell);
    if (current.sent === actions) return;
    current.sent = actions;
    send(current, SPOTLIGHT_ACTIONS_METHOD.set, {
      actions: JSON.parse(actions),
    }).catch((error: unknown) => {
      if (current.sent === actions) current.sent = null;
      logger.warn("Could not set the actions", error);
    });
  }, [shell, actions]);
}

/**
 * Nothing offered but New chat: sent when the person signs out, before
 * `then` leaves the page. `then` runs once the app answered, or after a
 * short wait; at once without the capability.
 */
export function clearSpotlightActionsThen(then: () => void): void {
  const shell = hostShellWithCapability(
    SPOTLIGHT_ACTIONS_CAPABILITY,
    SPOTLIGHT_ACTIONS_VERSION,
  );
  if (!shell) {
    then();
    return;
  }
  if (session?.shell === shell) session.sent = null;
  // Sent at once, not after a held choice's `take`: the page is leaving.
  const cleared = shell
    .request(SPOTLIGHT_ACTIONS_METHOD.clear)
    .catch((error: unknown) =>
      logger.warn("Could not clear the actions", error),
    );
  const waited = new Promise((resolve) => setTimeout(resolve, CLEAR_WAITS_MS));
  void Promise.race([cleared, waited]).then(then);
}
