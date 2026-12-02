import { Buffer } from "node:buffer";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { expect, it } from "vitest";

import { fixtureDirectory, readBrowserCapture } from "./officeClipboard";

interface NativeCapture {
  caseId: string;
  pasteboardRepresentations: { type: string; sha256: string }[];
  payloadsBase64BySHA256: Record<string, string>;
}

const nativeDirectory = path.join(fixtureDirectory, "native");
const captures = readdirSync(nativeDirectory).filter((name) =>
  name.endsWith(".json"),
);

// Chrome 158 passed these Word representations through byte-for-byte. Its
// generated full-selection previews are present only in the browser fixtures.
it.each(captures)(
  "pairs the native Word capture %s with its browser event",
  (name) => {
    const native: NativeCapture = JSON.parse(
      readFileSync(path.join(nativeDirectory, name), "utf8"),
    );
    expect(native.caseId).toBe(path.basename(name, ".json"));
    const browser = readBrowserCapture(native.caseId);
    const representations = new Map(
      native.pasteboardRepresentations.map((rep) => [rep.type, rep.sha256]),
    );
    for (const [mime, format] of [
      ["text/plain", "public.utf8-plain-text"],
      ["text/html", "public.html"],
      ["text/rtf", "public.rtf"],
    ]) {
      const hash = representations.get(format);
      if (hash) {
        expect(browser.types).toContain(mime);
        expect(Buffer.from(browser.data[mime]).toString("base64")).toBe(
          native.payloadsBase64BySHA256[hash],
        );
      }
    }
    const png = representations.get("public.png");
    if (png) {
      expect(
        browser.files.find((file) => file.type === "image/png")?.base64,
      ).toBe(native.payloadsBase64BySHA256[png]);
    }
  },
);
