import { useEffect } from "react";

import { hostShellWithCapability } from "@/lib/hostShell";
import {
  CHAT_LIST_PANEL_CAPABILITY,
  CHAT_LIST_PANEL_METHOD,
  CHAT_LIST_PANEL_ROOM_VERSION,
  requestChatListPanel,
} from "@/lib/shell/contract/chatListPanel";

import type { RefObject } from "react";

/** Frames in a row the page's edge must hold before it counts as standing. */
const STILL_FRAMES = 3;

/**
 * Tells the app how much room the page has made at its left for the app's
 * chat list column (`chatListPanel.room`, from version 5): once while the
 * column is drawn, and every frame while the page's left edge moves, so the
 * column comes in with the page instead of over its content. Nothing is
 * rendered: a frame of the page's move costs one read of its edge.
 */
export function useColumnRoom(
  page: RefObject<HTMLElement | null>,
  drawn: boolean,
): void {
  useEffect(() => {
    const node = page.current;
    const shell = drawn
      ? hostShellWithCapability(
          CHAT_LIST_PANEL_CAPABILITY,
          CHAT_LIST_PANEL_ROOM_VERSION,
        )
      : null;
    if (!node || !shell) return;
    let told = -1;
    let frame = 0;
    const tell = (): boolean => {
      const width = Math.max(0, Math.round(node.getBoundingClientRect().left));
      if (width === told) return false;
      told = width;
      void requestChatListPanel(shell, CHAT_LIST_PANEL_METHOD.room, {
        width,
      }).catch(() => {});
      return true;
    };
    // A transition moves the edge a little every frame; it is followed until
    // it has held for a few.
    const follow = () => {
      if (frame) return;
      let still = 0;
      const step = () => {
        still = tell() ? 0 : still + 1;
        frame = still < STILL_FRAMES ? window.requestAnimationFrame(step) : 0;
      };
      step();
    };
    follow();
    // The margin that makes room narrows the page; its transition starts
    // before the first frame of the move.
    const resizes = new ResizeObserver(follow);
    resizes.observe(node);
    const started = (event: TransitionEvent) => {
      if (event.target === node) follow();
    };
    node.addEventListener("transitionrun", started);
    return () => {
      window.cancelAnimationFrame(frame);
      resizes.disconnect();
      node.removeEventListener("transitionrun", started);
    };
  }, [page, drawn]);
}
