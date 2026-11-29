import {
  CalendarIcon,
  EditIcon,
  PlusIcon,
  SearchIcon,
} from "@/components/ui/icons";

/**
 * The chat list's own rows where the theme names no icon of its own, in the
 * web sidebar and the app's panel alike.
 */
export const CHAT_LIST_ICONS = {
  newChat: PlusIcon,
  search: SearchIcon,
  assistants: EditIcon,
  scheduled: CalendarIcon,
} as const;

export type ChatListIconName = keyof typeof CHAT_LIST_ICONS;
