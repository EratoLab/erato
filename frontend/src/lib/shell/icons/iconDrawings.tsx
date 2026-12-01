import { Cloud, Computer } from "iconoir-react";

import {
  ArchiveIcon,
  EditIcon,
  LogOutIcon,
  PinIcon,
  PinSlashIcon,
  SettingsIcon,
  ShareIcon,
  UndoIcon,
} from "@/components/ui/icons";
import { ResolvedIcon } from "@/components/ui/icons/ResolvedIcon";

import { CHAT_LIST_ICONS } from "./chatListIcons";
import { COMPOSER_ICONS } from "./composerIcons";
import { SELECTION_ICONS } from "./selectionIcons";
import { TOP_BAR_ICONS } from "./topBarIcons";

import type React from "react";

type IconDrawing = (props: { className?: string }) => React.ReactNode;

/** The menu entries' own icons. */
const MENU_ICONS = {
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
  /** What a tool without an icon of its own is drawn with. */
  tool: ({ className }) => <ResolvedIcon className={className} />,
} satisfies Record<string, IconDrawing>;

/**
 * Every icon of the page's own a native piece can name, in groups; a piece
 * adds its group here, and its web drawing takes the same group, so both
 * show one picture.
 */
export const SHELL_ICONS = {
  ...MENU_ICONS,
  ...CHAT_LIST_ICONS,
  ...COMPOSER_ICONS,
  ...TOP_BAR_ICONS,
  ...SELECTION_ICONS,
} satisfies Record<string, IconDrawing>;
