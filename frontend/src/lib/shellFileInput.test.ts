import { afterEach, describe, expect, it, vi } from "vitest";

import { installHostShell, removeHostShell } from "@/test/hostShellStub";

import { openFileInput } from "./shellFileInput";

const fileInput = (accept: string, capture = false) => {
  const input = document.createElement("input");
  input.type = "file";
  input.accept = accept;
  if (capture) input.setAttribute("capture", "");
  return input;
};

const box = (width: number, height: number) => {
  const element = document.createElement("span");
  element.getBoundingClientRect = () =>
    ({ x: 12, y: 700, width, height }) as DOMRect;
  return element;
};

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("openFileInput", () => {
  afterEach(() => removeHostShell());

  it("tells a host that answers file inputs what the input takes, then opens it", async () => {
    const request = installHostShell(
      { fileInput: 1 },
      vi.fn(() => Promise.resolve(null)),
    );
    const open = vi.fn();
    openFileInput(fileInput("image/*,.pdf", true), open, box(36, 36));
    expect(request).toHaveBeenCalledWith("fileInput.prepare", {
      anchor: { x: 12, y: 700, width: 36, height: 36 },
      accept: "image/*,.pdf",
      capture: true,
    });
    // Only once the app has heard.
    expect(open).not.toHaveBeenCalled();
    await settle();
    expect(open).toHaveBeenCalledTimes(1);
  });

  it("leaves the anchor to the app without a laid-out element", async () => {
    const request = installHostShell(
      { fileInput: 1 },
      vi.fn(() => Promise.resolve(null)),
    );
    openFileInput(fileInput(""), vi.fn(), box(0, 0));
    openFileInput(fileInput(""), vi.fn());
    expect(request).toHaveBeenNthCalledWith(1, "fileInput.prepare", {
      accept: "",
      capture: false,
    });
    expect(request).toHaveBeenNthCalledWith(2, "fileInput.prepare", {
      accept: "",
      capture: false,
    });
    await settle();
  });

  it("opens straight away without the capability or the host", () => {
    const request = installHostShell({ systemMenus: 1 });
    const open = vi.fn();
    openFileInput(fileInput("image/*"), open, box(36, 36));
    expect(open).toHaveBeenCalledTimes(1);
    expect(request).not.toHaveBeenCalled();
    removeHostShell();
    openFileInput(fileInput("image/*"), open);
    expect(open).toHaveBeenCalledTimes(2);
  });

  it("still opens when the app refuses or the request throws", async () => {
    installHostShell(
      { fileInput: 1 },
      vi.fn(() => Promise.reject({ code: "unavailable", message: "" })),
    );
    const open = vi.fn();
    openFileInput(fileInput(""), open);
    await settle();
    expect(open).toHaveBeenCalledTimes(1);
    installHostShell(
      { fileInput: 1 },
      vi.fn(() => {
        throw new Error("bridge gone");
      }),
    );
    openFileInput(fileInput(""), open);
    expect(open).toHaveBeenCalledTimes(2);
  });
});
