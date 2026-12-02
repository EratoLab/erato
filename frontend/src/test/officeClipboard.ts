import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const fixtureDirectory = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../test-fixtures/office-clipboard",
);
const browserDirectory = path.join(fixtureDirectory, "browser");

interface BrowserCapture {
  types: string[];
  items: [kind: "string" | "file", type: string][];
  data: Record<string, string>;
  files: { name: string; type: string; base64: string }[];
}

export const clipboardCases = readdirSync(browserDirectory)
  .filter((name) => name.endsWith(".json"))
  .map((name) => path.basename(name, ".json"))
  .sort();

export function readBrowserCapture(caseId: string): BrowserCapture {
  return JSON.parse(
    readFileSync(path.join(browserDirectory, caseId + ".json"), "utf8"),
  );
}

export function readClipboardEvent(caseId: string) {
  const snapshot = readBrowserCapture(caseId);
  const files = snapshot.files.map(
    ({ name, type, base64 }) =>
      new File([Uint8Array.from(Buffer.from(base64, "base64"))], name, {
        type,
      }),
  );
  const remaining = files.values();
  return {
    types: snapshot.types,
    files,
    items: snapshot.items.map(([kind, type]) => {
      const file = kind === "file" ? remaining.next().value : null;
      return { kind, type, getAsFile: () => file ?? null };
    }),
    getData: (type: string) => snapshot.data[type] ?? "",
  };
}

// Read the bytes passed to the uploader, including pictures extracted from RTF.
export async function describeClipboardUpload(file: File) {
  const bytes = await new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(file);
  });
  return {
    name: file.name,
    type: file.type,
    size: file.size,
    sha256: createHash("sha256").update(new Uint8Array(bytes)).digest("hex"),
  };
}
