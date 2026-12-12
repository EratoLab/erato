import { createValueStore, useValueStore } from "@/utils/chat/valueStore";

/**
 * The app's chat list as a column beside a page laid out wide
 * (`chatListPanel` from version 3, `beside`): whether the app draws it, and
 * how much of the page's left it covers, in CSS pixels from the viewport's
 * left edge (0 while closed). The page keeps its content clear of `width`,
 * where it would otherwise make room for its own sidebar.
 */
export interface NativeColumn {
  drawn: boolean;
  width: number;
}

const NONE: NativeColumn = { drawn: false, width: 0 };

const WIDTH_VARIABLE = "--app-column-left";

const column = createValueStore<NativeColumn>(NONE);

/** Written by the panel's hook only. */
export function setNativeColumn(next: NativeColumn): void {
  const current = column.get();
  if (current.drawn === next.drawn && current.width === next.width) return;
  column.set(next.drawn ? next : NONE);
  const root = document.documentElement;
  if (next.drawn && next.width > 0) {
    root.style.setProperty(WIDTH_VARIABLE, `${next.width}px`);
  } else {
    root.style.removeProperty(WIDTH_VARIABLE);
  }
}

export function useNativeColumn(): NativeColumn {
  return useValueStore(column);
}
