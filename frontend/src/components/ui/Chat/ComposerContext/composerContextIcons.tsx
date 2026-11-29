import { SpinnerIcon } from "@/components/ui/Feedback/SpinnerIcon";
import {
  AttachmentIcon,
  CalendarIcon,
  ChatBubbleIcon,
  ChatLinesIcon,
  EditIcon,
  LockIcon,
  MailIcon,
  PageIcon,
  QuoteIcon,
  TimerIcon,
  WarningCircleIcon,
  WarningIcon,
} from "@/components/ui/icons";

import type {
  ComposerContextIconName,
  ComposerContextState,
  ComposerContextTone,
} from "./types";
import type { ComponentType } from "react";

/** A context item's or mode's own icons, by the names it gives. */
export const COMPOSER_CONTEXT_ICONS = {
  document: PageIcon,
  selection: QuoteIcon,
  comment: ChatBubbleIcon,
  comments: ChatLinesIcon,
  mail: MailIcon,
  draft: EditIcon,
  calendar: CalendarIcon,
  attachment: AttachmentIcon,
  chats: ChatBubbleIcon,
  file: PageIcon,
  clock: TimerIcon,
  lock: LockIcon,
} satisfies Record<
  ComposerContextIconName,
  ComponentType<{ className?: string }>
>;

/** The icon an item's name draws: its own, or the plain file's. */
export const composerContextIconName = (
  icon: string,
): ComposerContextIconName =>
  Object.prototype.hasOwnProperty.call(COMPOSER_CONTEXT_ICONS, icon)
    ? (icon as ComposerContextIconName)
    : "file";

export const resolveComposerContextTone = (
  state: ComposerContextState,
  tone: ComposerContextTone | undefined,
): ComposerContextTone =>
  tone ??
  (state === "error" ? "error" : state === "attention" ? "warning" : "neutral");

interface ComposerContextGlyphProps {
  icon: string;
  state: ComposerContextState;
  tone: ComposerContextTone;
  toneIcon?: "item" | "tone";
  /** "sm" draws the glyph at 13 px, for the sent-with row. */
  size?: "md" | "sm";
}

/**
 * The chip's leading glyph: the item's own icon, or the state's when the state
 * says more (a spinner while loading, a warning or error mark for an error or
 * a choice). A tone alone, such as an included document with a warning, keeps
 * the item's icon unless the item asks for the tone's mark. Always hidden from
 * screen readers; the open button carries the state in words.
 */
export const ComposerContextGlyph = ({
  icon,
  state,
  tone,
  toneIcon = "item",
  size = "md",
}: ComposerContextGlyphProps) => {
  if (state === "loading") {
    return <SpinnerIcon size="sm" aria-hidden="true" />;
  }
  const marked =
    state === "error" ||
    state === "attention" ||
    (toneIcon === "tone" && (tone === "warning" || tone === "error"));
  const errorMark = state === "error" ? tone !== "warning" : tone === "error";
  const Glyph = !marked
    ? COMPOSER_CONTEXT_ICONS[composerContextIconName(icon)]
    : errorMark
      ? WarningCircleIcon
      : WarningIcon;
  return (
    <span aria-hidden="true" className="inline-flex">
      <Glyph className={size === "sm" ? "size-[13px]" : "size-4"} />
    </span>
  );
};
