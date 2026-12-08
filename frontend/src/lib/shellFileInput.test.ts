import { afterEach, describe, expect, it, vi } from "vitest";

import { installHostShell, removeHostShell } from "@/test/hostShellStub";

import { FILE_MENU_ANCHOR, installShellFileInputs } from "./shellFileInput";

const fileInput = (accept: string, capture = false) => {
  const input = document.createElement("input");
  input.type = "file";
  input.accept = accept;
  if (capture) input.setAttribute("capture", "");
  document.body.append(input);
  return input;
};

const box = (input: HTMLInputElement, width: number, height: number) => {
  input.setAttribute(FILE_MENU_ANCHOR, "");
  input.getBoundingClientRect = () =>
    ({ x: 12, y: 700, width, height }) as DOMRect;
};

describe("installShellFileInputs", () => {
  let stop = () => {};
  afterEach(() => {
    stop();
    removeHostShell();
    document.body.replaceChildren();
  });

  it("tells a host that answers file inputs what a clicked input takes, before the input's own handlers", () => {
    const request = installHostShell({ fileInput: 1 });
    stop = installShellFileInputs();
    const input = fileInput("image/*,.pdf", true);
    let toldFirst = false;
    input.addEventListener("click", () => {
      toldFirst = request.mock.calls.length === 1;
    });
    input.click();
    expect(toldFirst).toBe(true);
    expect(request).toHaveBeenCalledWith("fileInput.prepare", {
      accept: "image/*,.pdf",
      capture: true,
    });
  });

  it("gives the box of an input laid over its trigger", () => {
    const request = installHostShell({ fileInput: 1 });
    stop = installShellFileInputs();
    const over = fileInput("");
    box(over, 36, 36);
    over.click();
    const hidden = fileInput("");
    box(hidden, 0, 0);
    hidden.click();
    expect(request).toHaveBeenNthCalledWith(1, "fileInput.prepare", {
      anchor: { x: 12, y: 700, width: 36, height: 36 },
      accept: "",
      capture: false,
    });
    expect(request).toHaveBeenNthCalledWith(2, "fileInput.prepare", {
      accept: "",
      capture: false,
    });
  });

  it("leaves other clicks and pages without the capability alone", () => {
    const request = installHostShell({ systemMenus: 1 });
    stop = installShellFileInputs();
    fileInput("image/*").click();
    expect(request).not.toHaveBeenCalled();
    stop();
    const offered = installHostShell({ fileInput: 1 });
    stop = installShellFileInputs();
    document.body.append(document.createElement("button"));
    document.querySelector("button")?.click();
    expect(offered).not.toHaveBeenCalled();
  });

  it("swallows a refusal and a request that throws", async () => {
    const errors = vi.fn();
    window.addEventListener("error", errors);
    installHostShell(
      { fileInput: 1 },
      vi.fn(() => Promise.reject({ code: "unavailable", message: "" })),
    );
    stop = installShellFileInputs();
    const input = fileInput("");
    input.click();
    // Lets the rejection settle, so an unhandled one fails the run.
    await new Promise((resolve) => setTimeout(resolve, 0));
    stop();
    installHostShell(
      { fileInput: 1 },
      vi.fn(() => {
        throw new Error("bridge gone");
      }),
    );
    stop = installShellFileInputs();
    input.click();
    window.removeEventListener("error", errors);
    expect(errors).not.toHaveBeenCalled();
  });
});
