import { t } from "@lingui/core/macro";

/** What can be done with marked message text, as its toolbar and the app's menu name it. */
export const quoteSelectionLabel = (): string =>
  t({ id: "messageTextActions.quote", message: "Quote" });

export const explainSelectionLabel = (): string =>
  t({ id: "messageTextActions.explain.title", message: "Explain" });

export const explainTooLongText = (): string =>
  t({
    id: "messageTextActions.explain.tooLong",
    message: "Mark a shorter passage to have it explained",
  });
