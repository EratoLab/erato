import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import { hostShellWithCapability } from "@/lib/hostShell";
import {
  VOICE_ACTIVITY_CAPABILITY,
  VOICE_ACTIVITY_EVENT,
  VOICE_ACTIVITY_METHOD,
  VOICE_ACTIVITY_VERSION,
} from "@/lib/shell/contract/voiceActivity";

import {
  describeVoiceActivity,
  describeVoiceActivityStatus,
} from "./describeVoiceActivity";
import { useVoiceActivityPicture } from "./voiceActivityPicture";

import type { ComposerAudioStatus } from "@/lib/shell/composer/composerTexts";
import type { VoiceActivityStartResult } from "@/lib/shell/contract/voiceActivity";

export interface VoiceActivityInput {
  /** A spoken conversation runs. */
  active: boolean;
  /** Who the person talks to. */
  name: string;
  status: ComposerAudioStatus;
  muted: boolean;
  onMute: () => void;
  onUnmute: () => void;
  onEnd: () => void;
}

/** How long a start waits for the picture before it goes without. */
const PICTURE_WAIT_MS = 500;

const started = (answer: unknown) =>
  (answer as VoiceActivityStartResult | null)?.started === true;

/**
 * Shows the running conversation in a host app that offers `voiceActivity`
 * (on iOS a Live Activity: the Lock Screen, the Dynamic Island): started when
 * it starts, told each change of its state word and of its mute, ended when
 * it ends. The app's buttons come back as `onMute`, `onUnmute` and `onEnd`;
 * the page acts, and the app shows what follows. Without the capability
 * nothing happens. Returns whether the app shows the conversation.
 */
export function useVoiceActivity(input: VoiceActivityInput): boolean {
  const shell = hostShellWithCapability(
    VOICE_ACTIVITY_CAPABILITY,
    VOICE_ACTIVITY_VERSION,
  );
  const picture = useVoiceActivityPicture(shell !== null);
  const latest = useRef({ ...input, picture });
  useLayoutEffect(() => {
    latest.current = { ...input, picture };
  });
  // The app shows this conversation: its start answered `started`.
  const [shown, setShown] = useState(false);
  // The status the app was last told, by the start or an update.
  const told = useRef<string | null>(null);
  const { active } = input;
  // One request at a time, each after the answer to the one before: the
  // app may handle requests in flight together in any order.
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
    const heard = (act: (current: VoiceActivityInput) => void) => () => {
      if (latest.current.active) act(latest.current);
    };
    const off = [
      shell.on(
        VOICE_ACTIVITY_EVENT.mute,
        heard((current) => current.onMute()),
      ),
      shell.on(
        VOICE_ACTIVITY_EVENT.unmute,
        heard((current) => current.onUnmute()),
      ),
      shell.on(
        VOICE_ACTIVITY_EVENT.end,
        heard((current) => current.onEnd()),
      ),
    ];
    return () => {
      off.forEach((unsubscribe) => unsubscribe());
    };
  }, [shell]);

  useEffect(() => {
    if (!shell || !active) return;
    // What the cleanup and the start's answer tell each other.
    const run = { ended: false, showing: false };
    // Read anew after each wait: the cleanup may have set it meanwhile.
    const ended = () => run.ended;
    const startedAt = Date.now();
    const end = () => {
      send(VOICE_ACTIVITY_METHOD.end).catch(() => undefined);
    };
    void (async () => {
      const png = await Promise.race([
        latest.current.picture(),
        new Promise<undefined>((resolve) =>
          setTimeout(() => resolve(undefined), PICTURE_WAIT_MS),
        ),
      ]);
      if (ended()) return;
      const { name, status, muted } = latest.current;
      const activity = describeVoiceActivity({
        name,
        picture: png,
        startedAt,
        status,
        muted,
      });
      told.current = JSON.stringify(activity.status);
      let answer: unknown;
      try {
        answer = await send(VOICE_ACTIVITY_METHOD.start, activity);
      } catch {
        return;
      }
      if (!started(answer)) return;
      // The conversation ended while the app answered.
      if (ended()) return end();
      run.showing = true;
      setShown(true);
    })();
    return () => {
      run.ended = true;
      setShown(false);
      if (run.showing) end();
    };
  }, [shell, active, send]);

  const status = JSON.stringify(
    describeVoiceActivityStatus(input.status, input.muted),
  );
  useEffect(() => {
    if (!shell || !active || !shown || status === told.current) return;
    told.current = status;
    send(VOICE_ACTIVITY_METHOD.update, JSON.parse(status)).catch(
      () => undefined,
    );
  }, [shell, active, shown, status, send]);

  return shown;
}
