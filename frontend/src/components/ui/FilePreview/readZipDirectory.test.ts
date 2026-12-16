import { Buffer } from "node:buffer";
import { readFileSync } from "node:fs";

import { describe, expect, it, vi } from "vitest";

import {
  readZipDirectory,
  readZipPreview,
  EncryptedDirectory,
  ZIP_PREVIEW_BYTES,
  ZipTooLarge,
} from "./readZipDirectory";

// Directory records alone exercise limits without constructing any file data.
function directory(names: string[], comment = 0) {
  const entries = names.map((name) => {
    const encoded = Buffer.from(name);
    const header = Buffer.alloc(46);
    header.writeUInt32LE(0x02014b50);
    header.writeUInt16LE(0x800, 8);
    header.writeUInt16LE(encoded.length, 28);
    header.writeUInt16LE(comment, 32);
    return Buffer.concat([header, encoded, Buffer.alloc(comment)]);
  });
  const central = Buffer.concat(entries);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(names.length, 8);
  end.writeUInt16LE(names.length, 10);
  end.writeUInt32LE(central.length, 12);
  return Buffer.concat([central, end]);
}

describe("ZIP directory", () => {
  it("counts files in a real archive without entering the nested ZIP", () => {
    const { root, total } = readZipDirectory(
      readFileSync("../e2e-tests/test-files/zip-preview/project.zip"),
    );
    expect(total).toBe(6);
    expect(root.files.map((f) => f.name)).toEqual([
      "README.txt",
      "sources.zip",
    ]);
    expect(root.folders.get("Drafts")?.files).toEqual([]);
  });
  it("distinguishes empty archives, literal paths and duplicate names", () => {
    expect(readZipDirectory(directory([]))).toMatchObject({
      total: 0,
      partial: false,
    });
    const { root } = readZipDirectory(
      directory(["../a", "../a", "/absolute", "__proto__/x"]),
    );
    expect(root.folders.get("..")?.files).toHaveLength(2);
    expect(root.folders.has("")).toBe(true);
    expect(root.folders.has("__proto__")).toBe(true);
  });
  it("reads legacy names and encrypted file metadata without allocating the declared size", () => {
    const bytes = directory(["a"]);
    bytes.writeUInt16LE(1, 8);
    bytes[46] = 0x82;
    bytes.writeUInt32LE(0xfffffffe, 24);
    expect(readZipDirectory(bytes).root.files).toEqual([
      { name: "é", size: 0xfffffffe, encrypted: true },
    ]);
  });
  it("uses a CRC-validated Unicode path and ZIP64 uncompressed size", () => {
    const bytes = directory(["a"]);
    bytes.writeUInt16LE(0, 8);
    bytes.writeUInt32LE(0xffffffff, 24);
    const extra = Buffer.alloc(24);
    extra.writeUInt16LE(1);
    extra.writeUInt16LE(8, 2);
    extra.writeBigUInt64LE(2n ** 40n, 4);
    extra.writeUInt16LE(0x7075, 12);
    extra.writeUInt16LE(8, 14);
    extra[16] = 1;
    extra.writeUInt32LE(0xe8b7be43, 17); // CRC32("a")
    extra.write("東", 21);
    bytes.writeUInt16LE(extra.length, 30);
    bytes.writeUInt32LE(47 + extra.length, bytes.length - 10);
    const list = () =>
      readZipDirectory(
        Buffer.concat([bytes.subarray(0, 47), extra, bytes.subarray(47)]),
      ).root.files;
    expect(list()[0]).toMatchObject({ name: "東", size: 2 ** 40 });
    extra[17] = 0;
    expect(list()[0].name).toBe("a");
  });

  it("reads ZIP64 end records and recognizes encrypted directories", () => {
    const end = directory([]);
    const extended = Buffer.alloc(84 + 20);
    extended.writeUInt32LE(0x06064b50);
    extended.writeBigUInt64LE(72n, 4);
    extended.writeUInt16LE(62, 14);
    extended.writeUInt32LE(0x07064b50, 84);
    extended.writeUInt32LE(1, 100);
    expect(readZipDirectory(Buffer.concat([extended, end])).total).toBe(0);
    extended.writeUInt16LE(0x660e, 74);
    expect(() => readZipDirectory(Buffer.concat([extended, end]))).toThrow(
      EncryptedDirectory,
    );
  });
  it("rejects malformed lengths, offsets, split disks and truncation", () => {
    const bytes = directory(["a"]);
    for (const offset of [28, 30, 32, 34, bytes.length - 6]) {
      const bad = Buffer.from(bytes);
      bad.writeUInt16LE(65535, offset);
      expect(() => readZipDirectory(bad)).toThrow();
    }
    expect(() => readZipDirectory(bytes.subarray(0, -1))).toThrow();
  });
  it.each([1000, 1001, 5000, 5001])(
    "bounds indexed entries and counts for %i records",
    (count) => {
      expect(
        readZipDirectory(directory(Array<string>(count).fill("a"))),
      ).toMatchObject({
        partial: count > 1000,
        shown: 1000,
        total: count > 5000 ? undefined : count,
      });
    },
  );
  it("stops at the metadata byte budget and reports an unknown total", () => {
    const names = Array<string>(32).fill("a");
    expect(readZipDirectory(directory(names, 65536 - 47)).partial).toBe(false);
    expect(readZipDirectory(directory(names, 65536 - 46))).toMatchObject({
      partial: true,
      shown: 31,
      total: undefined,
    });
  });
  it("bounds depth and inferred folder count", () => {
    const names = Array.from(
      { length: 62 },
      (_, i) => i + "/" + "a/".repeat(62) + "f",
    );
    names.push("b/".repeat(31) + "f");
    expect(readZipDirectory(directory(names))).toMatchObject({
      shown: 63,
      partial: false,
    });
    expect(readZipDirectory(directory([...names, "next"]))).toMatchObject({
      shown: 63,
      partial: true,
    });
    expect(readZipDirectory(directory(["a/".repeat(64) + "f"]))).toMatchObject({
      shown: 0,
      partial: true,
    });
  });
  it("accepts exactly 25 MiB", async () => {
    const bytes = new Uint8Array(ZIP_PREVIEW_BYTES);
    const end = directory([]);
    end.writeUInt32LE(bytes.length - 22, 16);
    bytes.set(end, bytes.length - 22);
    expect((await readZipPreview(new Response(bytes))).total).toBe(0);
  });
  it.each([undefined, "1", String(ZIP_PREVIEW_BYTES + 1)])(
    "cancels oversized streams with content-length %s",
    async (length) => {
      const cancel = vi.fn();
      const response = new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(new Uint8Array(ZIP_PREVIEW_BYTES));
            controller.enqueue(new Uint8Array(1));
          },
          cancel,
        }),
        { headers: length ? { "Content-Length": length } : {} },
      );
      await expect(readZipPreview(response)).rejects.toThrow(ZipTooLarge);
      expect(cancel).toHaveBeenCalledOnce();
    },
  );
});
