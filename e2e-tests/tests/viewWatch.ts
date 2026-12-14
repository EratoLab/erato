import { expect, Page } from "@playwright/test";

type ListSighting = { node: number; path: string };

/**
 * Watches that the person never sees a reload: armed before a send, it fails
 * on any document load and on losing a property of this document. With
 * `acrossRedirect`, the message list shown when the URL turns from the new
 * chat into the chat's own is also the very node shown after it, so the
 * redirect is a URL rewrite, not a remount.
 */
export const watchView = async (page: Page) => {
  let loads = 0;
  const onLoad = () => {
    loads += 1;
  };
  page.on("load", onLoad);
  await page.evaluate(() => {
    const w = window as unknown as Record<string, unknown>;
    w.__eratoSameDocument = true;
    const nodes = new Map<Element, number>();
    const sightings: { node: number; path: string }[] = [];
    const note = () => {
      const list = document.querySelector('[data-testid="message-list"]');
      if (!list) return;
      if (!nodes.has(list)) nodes.set(list, nodes.size);
      const node = nodes.get(list)!;
      const path = window.location.pathname;
      const last = sightings.at(-1);
      if (!last || last.node !== node || last.path !== path) {
        sightings.push({ node, path });
      }
    };
    note();
    new MutationObserver(note).observe(document.body, {
      childList: true,
      subtree: true,
    });
    // A URL rewrite changes no node, so the path is also read on a timer.
    window.setInterval(note, 25);
    w.__eratoListSightings = sightings;
  });
  return {
    expectNoReload: async ({ acrossRedirect = false } = {}) => {
      page.off("load", onLoad);
      expect(loads, "no document load since the send").toBe(0);
      const { sameDocument, sightings } = await page.evaluate(() => {
        const w = window as unknown as Record<string, unknown>;
        return {
          sameDocument: w.__eratoSameDocument === true,
          sightings: (w.__eratoListSightings ?? []) as ListSighting[],
        };
      });
      expect(sameDocument, "this document was never reloaded").toBe(true);
      if (!acrossRedirect) return;
      const isChatPath = (path: string) => /^\/chat\/[0-9a-f-]{36}$/.test(path);
      const redirect = sightings.findIndex((s) => isChatPath(s.path));
      expect(redirect, "the redirect was seen").toBeGreaterThan(0);
      expect(
        sightings[redirect - 1].path,
        "it came from the new-chat page",
      ).not.toMatch(/^\/chat\/[0-9a-f-]{36}$/);
      const before = sightings[redirect - 1].node;
      expect(
        sightings.slice(redirect).map((s) => s.node),
        "the message list before the redirect is the one after it",
      ).toEqual(sightings.slice(redirect).map(() => before));
    },
  };
};
