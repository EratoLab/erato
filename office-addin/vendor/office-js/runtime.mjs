// Reads the vendored Office.js runtime straight from runtime.tgz, so the add-in build owns it without an
// npm dependency and nothing outside the add-in has to know about it.
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, normalize, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";

export const RUNTIME_ARCHIVE = join(
  dirname(fileURLToPath(import.meta.url)),
  "runtime.tgz",
);
const DIST = "package/dist/";

/** Every regular file in the archive, keyed by its path inside it, such as `package/dist/office.js`. */
export function readRuntimeArchive(archive = RUNTIME_ARCHIVE) {
  // A plain ustar archive, so it is read without a tar dependency.
  const tar = gunzipSync(readFileSync(archive));
  const files = new Map();
  for (let at = 0; at + 512 <= tar.length; ) {
    const header = tar.subarray(at, at + 512);
    if (header.every((byte) => byte === 0)) break;
    const text = (start, length) =>
      header
        .subarray(start, start + length)
        .toString("latin1")
        .replace(/\0.*$/s, "");
    const prefix = text(345, 155);
    const name = (prefix ? `${prefix}/` : "") + text(0, 100);
    const size = parseInt(text(124, 12).trim() || "0", 8);
    const type = text(156, 1);
    if (type === "" || type === "0") {
      files.set(name, tar.subarray(at + 512, at + 512 + size));
    }
    at += 512 + Math.ceil(size / 512) * 512;
  }
  return files;
}

/**
 * Unpacks the runtime's `dist/` files once per archive content into `cacheRoot` and returns their
 * directory with the snapshot version, which names the path the add-in serves them under.
 */
export function unpackOfficeJsRuntime(cacheRoot) {
  const archive = readFileSync(RUNTIME_ARCHIVE);
  const files = readRuntimeArchive();
  const { version } = JSON.parse(
    files.get("package/package.json").toString("utf8"),
  );
  const hash = createHash("sha256").update(archive).digest("hex").slice(0, 12);
  const dir = join(cacheRoot, `${version}-${hash}`);
  // The rename is atomic, so an existing directory is a complete unpack.
  if (!existsSync(dir)) {
    const staging = `${dir}.${process.pid}`;
    rmSync(staging, { recursive: true, force: true });
    for (const [name, body] of files) {
      if (!name.startsWith(DIST)) continue;
      const target = normalize(join(staging, name.slice(DIST.length)));
      if (!target.startsWith(staging + sep))
        throw new Error(`unsafe path in runtime.tgz: ${name}`);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, body);
    }
    try {
      renameSync(staging, dir);
    } catch (error) {
      // Another build unpacked the same archive first.
      rmSync(staging, { recursive: true, force: true });
      if (!existsSync(dir)) throw error;
    }
  }
  return { version, dir };
}
