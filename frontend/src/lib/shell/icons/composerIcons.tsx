import { AudioModeGlyph } from "@/components/ui/Chat/Waveform";
import {
  ArrowUpIcon,
  LockIcon,
  PageIcon,
  PlusIcon,
  StopIcon,
  VoiceIcon,
} from "@/components/ui/icons";

import type React from "react";

/**
 * The composer's own icons: its web buttons draw them, and a host app's bar
 * takes the same drawings.
 */
export const COMPOSER_ICONS = {
  add: PlusIcon,
  send: ArrowUpIcon,
  stop: StopIcon,
  audioMode: AudioModeGlyph,
  dictation: VoiceIcon,
  /** A file whose type has no icon of its own. */
  file: PageIcon,
  lock: LockIcon,
} satisfies Record<string, (props: { className?: string }) => React.ReactNode>;
