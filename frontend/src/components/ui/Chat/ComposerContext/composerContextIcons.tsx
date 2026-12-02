import { SpinnerIcon } from "@/components/ui/Feedback/SpinnerIcon";
import { WarningCircleIcon, WarningIcon } from "@/components/ui/icons";
import {
  COMPOSER_ICONS,
  composerContextIconName,
} from "@/lib/shell/icons/composerIcons";

import type { ComposerContextState, ComposerContextTone } from "./types";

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
    ? COMPOSER_ICONS[composerContextIconName(icon)]
    : errorMark
      ? WarningCircleIcon
      : WarningIcon;
  return (
    <span aria-hidden="true" className="inline-flex">
      <Glyph className={size === "sm" ? "size-[13px]" : "size-4"} />
    </span>
  );
};
