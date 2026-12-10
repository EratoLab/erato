import { i18n } from "@lingui/core";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { readRuntimeArchive } from "../../../vendor/office-js/runtime.mjs";
import { OfficeProvider } from "../OfficeProvider";

const microsoftAjax = readRuntimeArchive()
  .get("package/dist/microsoftajax.js")!
  .toString("utf8");

const spies = vi.hoisted(() => ({
  beforeReload: null as (() => void) | null,
  /** What the Toaster would show, with the store's dedupe-slot rules. */
  toasts: [] as Array<{ title?: string; dedupeKey?: string }>,
}));

vi.mock("@erato/frontend/library", () => ({
  installAudioCaptureAccessPolicy: () => () => {},
  saveComposeDraftForReload: () => {
    const error = new Error("Attachments are still staged");
    error.name = "ComposeReloadBlockedError";
    throw error;
  },
  toast: {
    error: (input: { title?: string; dedupeKey?: string }) => {
      spies.toasts = [
        ...spies.toasts.filter(
          (toast) => !input.dedupeKey || toast.dedupeKey !== input.dedupeKey,
        ),
        input,
      ];
    },
  },
}));
vi.mock("../officeAudioAccess", () => ({
  createOfficeAudioAccess: ({ beforeReload }: { beforeReload: () => void }) => {
    spies.beforeReload = beforeReload;
    return {};
  },
  isOfficeAudioCaptureSupported: () => true,
}));
vi.mock("../../utils/activateHostLocale", () => ({
  activateHostLocale: async () => {},
}));
vi.mock("../../utils/detectExchangeOnPrem", () => ({
  detectExchangeOnPrem: () => false,
}));

describe("OfficeProvider", () => {
  beforeEach(() => {
    i18n.activate("en");
    spies.beforeReload = null;
    spies.toasts = [];
    vi.stubGlobal("Office", {
      onReady: () => Promise.resolve({ host: "Word", platform: "PC" }),
      context: { displayLanguage: "en-US" },
    });
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("loads the same-origin runtime after its Ajax prerequisite and keeps the browser's String methods", async () => {
    const host = globalThis.Office;
    vi.stubGlobal("Office", undefined);
    const appended = vi.spyOn(document.head, "appendChild");
    try {
      render(
        <OfficeProvider>
          <p>ready</p>
        </OfficeProvider>,
      );
      const scripts = () =>
        appended.mock.calls
          .map(([node]) => node)
          .filter(
            (node): node is HTMLScriptElement =>
              node instanceof HTMLScriptElement,
          );
      const [ajax] = scripts();
      expect(scripts()).toHaveLength(1);
      expect(new URL(ajax.src).origin).toBe(window.location.origin);
      expect(new URL(ajax.src).pathname).toMatch(
        /\/office-js\/[^/]+\/microsoftajax\.js$/,
      );
      // Microsoft's file, run in this realm as the pane's script tag would.
      globalThis.eval(microsoftAjax);
      expect("ab".startsWith("b", 1)).toBe(false);
      ajax.dispatchEvent(new Event("load"));
      await waitFor(() => expect(scripts()).toHaveLength(2));
      expect("ab".startsWith("b", 1)).toBe(true);
      expect("abc".endsWith("b", 2)).toBe(true);
      const office = scripts()[1];
      expect(office.src).toBe(new URL("office.js", ajax.src).href);
      vi.stubGlobal("Office", host);
      await act(async () => {
        office.dispatchEvent(new Event("load"));
      });
      expect(await screen.findByText("ready")).toBeInTheDocument();
      for (const script of scripts()) script.remove();
    } finally {
      appended.mockRestore();
    }
  });

  it("keeps one reload error however often the microphone asks for the reload", async () => {
    render(
      <OfficeProvider>
        <p>ready</p>
      </OfficeProvider>,
    );
    await screen.findByText("ready");

    expect(() => spies.beforeReload?.()).toThrow("Attachments are still");
    expect(() => spies.beforeReload?.()).toThrow("Attachments are still");

    expect(spies.toasts).toHaveLength(1);
    expect(spies.toasts[0]?.title).toContain("Finish uploading");
  });
});
