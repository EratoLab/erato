import { Cloud, Computer } from "iconoir-react";

import { AUDIO_MODE_STATIC_BAR_PATTERN } from "@/components/ui/Chat/ChatInputAudioModeButton";
import { audioLevelsToBarHeights } from "@/components/ui/Chat/Waveform";
import {
  ArchiveIcon,
  ArrowUpIcon,
  EditIcon,
  LockIcon,
  LogOutIcon,
  PageIcon,
  PinIcon,
  PinSlashIcon,
  PlusIcon,
  SettingsIcon,
  ShareIcon,
  StopIcon,
  UndoIcon,
  VoiceIcon,
} from "@/components/ui/icons";
import { ResolvedIcon } from "@/components/ui/icons/ResolvedIcon";

import type { MenuIcon, MenuIconName } from "@/lib/shell/menus/menuEntry";
import type React from "react";

/** The audio-mode button's resting bars, as a picture a host app can take. */
function AudioModeGlyph({ className }: { className?: string }) {
  const heights = audioLevelsToBarHeights(AUDIO_MODE_STATIC_BAR_PATTERN);
  return (
    <svg
      viewBox="0 0 20 20"
      fill="currentColor"
      className={className}
      aria-hidden="true"
    >
      {heights.map((height, index) => (
        <rect
          key={index}
          x={1 + index * 4}
          y={10 - height / 2}
          width={2}
          height={height}
          rx={1}
        />
      ))}
    </svg>
  );
}

const NAMED_MENU_ICONS: Record<
  MenuIconName,
  (props: { className?: string }) => React.ReactNode
> = {
  pin: PinIcon,
  unpin: PinSlashIcon,
  share: ShareIcon,
  rename: EditIcon,
  archive: ArchiveIcon,
  unarchive: UndoIcon,
  settings: SettingsIcon,
  signOut: LogOutIcon,
  uploadComputer: Computer,
  uploadCloud: Cloud,
  tool: ({ className }) => <ResolvedIcon className={className} />,
  add: PlusIcon,
  send: ArrowUpIcon,
  stop: StopIcon,
  audioMode: AudioModeGlyph,
  dictation: VoiceIcon,
  file: PageIcon,
  lock: LockIcon,
};

/** The page's drawing of an icon a menu entry or the composer bar names. */
export function MenuIconView({
  icon,
  className = "size-4",
}: {
  icon: MenuIcon;
  className?: string;
}) {
  if ("iconId" in icon) {
    return <ResolvedIcon iconId={icon.iconId} className={className} />;
  }
  const Icon = NAMED_MENU_ICONS[icon.name];
  return <Icon className={className} />;
}
