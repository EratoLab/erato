import { t } from "@lingui/core/macro";
import { useEffect, useState } from "react";

import { useComposerNotice } from "@/lib/shell/composer/composerNotices";

import { Alert } from "../Feedback/Alert";

/* eslint-disable lingui/no-unlocalized-strings -- a storage key and the notice's id */
const SEEN_KEY = "voiceActivity.hintSeen";
const NOTICE_ID = "voiceActivityHint";
/* eslint-enable lingui/no-unlocalized-strings */

const seen = (): boolean => {
  try {
    return window.localStorage.getItem(SEEN_KEY) !== null;
  } catch {
    return true;
  }
};

const markSeen = () => {
  try {
    window.localStorage.setItem(SEEN_KEY, "1");
  } catch {
    // Without storage it shows once per page.
  }
};

/**
 * Once, at the first spoken conversation a host app shows outside the page
 * (`voiceActivity`), while the system asks whether to allow it: where to
 * find it, so the person does not turn it off unawares. It goes once the
 * voice first speaks, with the conversation, or when dismissed.
 */
export function VoiceActivityHint({
  conversation,
  speaking = false,
}: {
  conversation: boolean;
  /** The voice speaks: the conversation is under way. */
  speaking?: boolean;
}) {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    // Not while the voice speaks: then the conversation is already under way.
    if (!conversation || speaking) {
      setShown(false);
      return;
    }
    if (seen()) return;
    markSeen();
    setShown(true);
  }, [conversation, speaking]);
  const text = t({
    id: "chat.audio.voiceActivity.hint",
    message: "You can control the conversation from the Lock Screen.",
  });
  const dismiss = () => setShown(false);
  useComposerNotice(
    NOTICE_ID,
    shown ? { id: NOTICE_ID, tone: "info", text, onDismiss: dismiss } : null,
  );
  if (!shown) return null;
  return (
    <Alert
      type="info"
      geometryVariant="message"
      dismissible
      onDismiss={dismiss}
      data-testid="voice-activity-hint"
    >
      {text}
    </Alert>
  );
}
