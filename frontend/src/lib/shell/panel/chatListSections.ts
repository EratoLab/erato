/* eslint-disable lingui/no-unlocalized-strings -- section kinds */
/** A date group of the recent chats, as `useGroupedChatSessions` gives it. */
export interface ChatListGroup<Chat> {
  key: string;
  /** `null`: the group has no header. */
  label: string | null;
  chats: Chat[];
  folded: boolean;
}

export interface ChatListSectionsInput<Chat> {
  /** Null where pinning is not handled or nothing is pinned. */
  pinned: Chat[] | null;
  recent:
    | { chats: Chat[]; folded: boolean }
    | { groups: ChatListGroup<Chat>[] };
  /** The server offers filters, so the filter button shows. */
  filters: boolean;
  /** A filter is set. */
  filtered: boolean;
  /** In groups, the next page would only fill a folded one. */
  loadMorePaused: boolean;
}

/** One section of the chat list, as the web sidebar and the app's panel lay it out. */
export type ChatListSection<Chat> =
  | { kind: "pinned"; chats: Chat[] }
  | {
      kind: "recent";
      chats: Chat[];
      folded: boolean;
      /** The filter button sits in its header. */
      filter: boolean;
      noMatches: boolean;
      /** It asks for more chats when its end shows; a folded one shows none. */
      loadsMore: boolean;
    }
  /** Grouped, with no group to hold the filter: a row of its own does. */
  | { kind: "filterRow"; filter: boolean; noMatches: boolean }
  | {
      kind: "group";
      group: ChatListGroup<Chat>;
      filter: boolean;
      loadsMore: boolean;
    };

export function chatListSections<Chat>({
  pinned,
  recent,
  filters,
  filtered,
  loadMorePaused,
}: ChatListSectionsInput<Chat>): ChatListSection<Chat>[] {
  const sections: ChatListSection<Chat>[] = pinned?.length
    ? [{ kind: "pinned", chats: pinned }]
    : [];
  if ("chats" in recent) {
    const noMatches = recent.chats.length === 0 && filtered;
    sections.push({
      kind: "recent",
      chats: recent.chats,
      folded: recent.folded,
      filter: filters,
      noMatches,
      loadsMore: !noMatches && !recent.folded,
    });
    return sections;
  }
  if (recent.groups.length === 0) {
    sections.push({ kind: "filterRow", filter: filters, noMatches: filtered });
    return sections;
  }
  // "Load more" must sit in a list that shows, so it follows the last open group.
  const carrier = loadMorePaused
    ? undefined
    : recent.groups.findLast((group) => !group.folded);
  recent.groups.forEach((group, index) =>
    sections.push({
      kind: "group",
      group,
      filter: index === 0 && filters,
      loadsMore: group === carrier,
    }),
  );
  return sections;
}
