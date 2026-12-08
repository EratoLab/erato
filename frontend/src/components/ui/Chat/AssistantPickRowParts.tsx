import { t } from "@lingui/core/macro";

import { CheckIcon } from "../icons";

import type { MentionableAssistant } from "@/hooks/chat/useMentionableAssistants";

/**
 * Assistants carry no picture of their own, so a row shows the name's first
 * letter, as the assistant hub's cards do, in the colours of an assistant's
 * avatar in the chat: the hub's lighter circle fades on a menu's surface.
 */
export function AssistantMonogram({ name }: { name: string }) {
  return (
    <span
      aria-hidden="true"
      className="avatar-geometry flex shrink-0 items-center justify-center bg-theme-avatar-assistant-bg font-semibold text-theme-avatar-assistant-fg"
      data-ui="assistant-monogram"
    >
      {name.trim().charAt(0).toLocaleUpperCase()}
    </span>
  );
}

/** The draft already hands to this assistant. */
export function AssistantChosenMark() {
  return (
    <span className="text-theme-fg-accent" data-ui="assistant-chosen-mark">
      <CheckIcon aria-hidden="true" className="size-5" />
      <span className="sr-only">
        {t({
          id: "chatInput.mentions.alreadyMentioned",
          message: "Already mentioned",
        })}
      </span>
    </span>
  );
}

/**
 * What an assistant's `Row` adds on a phone held in the hand (styled under
 * `data-pick-row` in globals.css), and nothing elsewhere.
 */
export function assistantPickRowProps(
  assistant: MentionableAssistant,
  phoneRows: boolean,
  chosenIds: ReadonlySet<string> | undefined,
) {
  if (!phoneRows) return {};
  return {
    "data-pick-row": "",
    leading: <AssistantMonogram name={assistant.name} />,
    trailing: chosenIds?.has(assistant.id) ? <AssistantChosenMark /> : null,
  };
}
