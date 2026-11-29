import { COMPOSER_CONTEXT_ICONS } from "@/components/ui/Chat/ComposerContext/composerContextIcons";
import { AudioModeGlyph } from "@/components/ui/Chat/Waveform";
import {
  ArrowUpIcon,
  PlusIcon,
  StopIcon,
  VoiceIcon,
} from "@/components/ui/icons";

import type React from "react";

/**
 * The composer's own icons: its web buttons and chips draw them, and a host
 * app's bar takes the same drawings. A mode's icon, and a file's where its
 * type has none, are the context items' (`file`, `lock`, `calendar`, ...).
 */
export const COMPOSER_ICONS = {
  ...COMPOSER_CONTEXT_ICONS,
  add: PlusIcon,
  send: ArrowUpIcon,
  stop: StopIcon,
  audioMode: AudioModeGlyph,
  dictation: VoiceIcon,
} satisfies Record<string, (props: { className?: string }) => React.ReactNode>;
