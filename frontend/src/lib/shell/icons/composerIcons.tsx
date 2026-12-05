import { AudioModeGlyph } from "@/components/ui/Chat/Waveform";
import {
  ArrowUpIcon,
  AtSignIcon,
  AttachmentIcon,
  CalendarIcon,
  MicrophoneMuteIcon,
  ChatBubbleIcon,
  ChatLinesIcon,
  CloseIcon,
  EditIcon,
  LockIcon,
  MailIcon,
  PageIcon,
  PlusIcon,
  QuoteIcon,
  StopIcon,
  TimerIcon,
  VoiceIcon,
} from "@/components/ui/icons";

import type { ComposerContextIconName } from "@/components/ui/Chat/ComposerContext/types";
import type React from "react";

type IconDrawing = (props: { className?: string }) => React.ReactNode;

/** A context item's or mode's own icons, by the names it gives. */
const CONTEXT_ICONS = {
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
} satisfies Record<ComposerContextIconName, IconDrawing>;

/** The icon a context item's name draws: its own, or the plain file's. */
export const composerContextIconName = (
  icon: string,
): ComposerContextIconName =>
  Object.prototype.hasOwnProperty.call(CONTEXT_ICONS, icon)
    ? (icon as ComposerContextIconName)
    : "file";

/**
 * The composer's own icons: its web buttons, chips and context items draw
 * them, and a host app's bar takes the same drawings.
 */
export const COMPOSER_ICONS = {
  ...CONTEXT_ICONS,
  add: PlusIcon,
  send: ArrowUpIcon,
  stop: StopIcon,
  /** Ends a spoken conversation, as the Lock Screen banner's ×. */
  end: CloseIcon,
  audioMode: AudioModeGlyph,
  dictation: VoiceIcon,
  mute: MicrophoneMuteIcon,
  /** An assistant picked from the "@" list. */
  mention: AtSignIcon,
} satisfies Record<string, IconDrawing>;
