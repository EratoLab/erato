import { i18n } from "@lingui/core";
import {
  useCallback,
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

import { requestComposerStart } from "./composerStart";
import {
  SPOTLIGHT_NEW_CHAT,
  describeSpotlightActions,
  spotlightChoice,
} from "./describeSpotlightActions";

import type { SpotlightFeatures } from "./describeSpotlightActions";
import type { SpotlightActionsTakeResult } from "@/lib/shell/contract/spotlightActions";

const logger = createLogger("UI", "useSpotlightActions");

export interface SpotlightActionsInput {
  /** Which starts the connected server has switched on. */
  features: SpotlightFeatures;
  /** Opens a new chat, as the sidebar's New chat does. */
  openNewChat: () => unknown;
}

const followLocale = (change: () => void) => i18n.on("change", change);
const currentLocale = () => i18n.locale;

const idOf = (value: unknown): unknown =>
  typeof value === "object" && value !== null
    ? (value as { id?: unknown }).id
    : undefined;

/**
 * Offers the starts the server has switched on in the phone's search, in a
 * host app with `spotlightActions` (on iOS Spotlight, Siri and Shortcuts),
 * and acts on the one the person chooses there: New chat opens a new chat,
 * a start opens one and asks its composer to start. A choice made before the
 * page listened is taken once when it starts. Without the capability
 * nothing happens.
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
  // In the order sent: the held choice is taken before the first `set`.
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const send = useCallback(
    (method: string, params?: unknown): Promise<unknown> => {
      const answer = queue.current.then(() =>
        params === undefined
          ? shell?.request(method)
          : shell?.request(method, params),
      );
      queue.current = answer.catch(() => undefined);
      return answer;
    },
    [shell],
  );

  useEffect(() => {
    if (!shell) return;
    let listening = true;
    const act = (id: unknown) => {
      if (!listening) return;
      const choice = spotlightChoice(id, latest.current.features);
      if (!choice) return;
      void (async () => {
        try {
          await latest.current.openNewChat();
        } catch (error) {
          logger.warn("Could not open a new chat", error);
          return;
        }
        if (choice !== SPOTLIGHT_NEW_CHAT) requestComposerStart(choice);
      })();
    };
    const off = shell.on(SPOTLIGHT_ACTIONS_EVENT.chosen, (payload) =>
      act(idOf(payload)),
    );
    send(SPOTLIGHT_ACTIONS_METHOD.take).then(
      (answer) => act(idOf(answer as SpotlightActionsTakeResult | null)),
      (error: unknown) => logger.warn("Could not take a held choice", error),
    );
    return () => {
      listening = false;
      off();
    };
  }, [shell, send]);

  const actions = JSON.stringify(describeSpotlightActions(input.features));
  useEffect(() => {
    if (!shell) return;
    send(SPOTLIGHT_ACTIONS_METHOD.set, { actions: JSON.parse(actions) }).catch(
      (error: unknown) => logger.warn("Could not set the actions", error),
    );
  }, [shell, send, actions]);
}

/** Nothing offered but New chat: sent when the person signs out. */
export function clearSpotlightActions(): void {
  hostShellWithCapability(
    SPOTLIGHT_ACTIONS_CAPABILITY,
    SPOTLIGHT_ACTIONS_VERSION,
  )
    ?.request(SPOTLIGHT_ACTIONS_METHOD.clear)
    .catch((error: unknown) =>
      logger.warn("Could not clear the actions", error),
    );
}
