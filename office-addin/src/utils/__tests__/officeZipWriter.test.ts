import * as CFB from "cfb";
import { describe, expect, it } from "vitest";

import { onePixelPicture } from "../officeOnePixelPictures";
import { bytesSource, openOfficeZip } from "../officeZipReader";
import { crc32, writeOfficeZip } from "../officeZipWriter";

const text = (value: string) => new TextEncoder().encode(value);
const noise = (length: number) => {
  const out = new Uint8Array(length);
  let seed = 11;
  for (let i = 0; i < length; i++) {
    seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
    out[i] = seed >>> 24;
  }
  return out;
};

describe("crc32", () => {
  it("matches the ZIP checksum of known inputs", () => {
    expect(crc32(new Uint8Array())).toBe(0);
    expect(crc32(text("123456789"))).toBe(0xcbf43926);
  });
});

describe("writeOfficeZip", () => {
  const files = [
    { name: "[Content_Types].xml", data: text("<Types/>".repeat(200)) },
    { name: "ppt/media/image1.png", data: noise(4096) },
    { name: "ppt/slideMasters/slideMaster1.xml", data: text("<x/>") },
  ];

  it("writes a package the pane's reader lists and reads back byte for byte", async () => {
    const zip = await openOfficeZip(bytesSource(await writeOfficeZip(files)));
    const entries = zip.entries();
    expect(entries.map((entry) => entry.name)).toEqual(
      files.map((file) => file.name),
    );
    expect(entries[0]).toMatchObject({ method: 8, size: 1600 });
    expect(entries[0].compressedSize).toBeLessThan(1600);
    // Noise does not shrink, so it is stored.
    expect(entries[1]).toMatchObject({
      method: 0,
      size: 4096,
      compressedSize: 4096,
    });
    for (const file of files)
      expect([...(await zip.read(file.name, 1 << 20))]).toEqual([...file.data]);
  });

  it("stores every part when asked, in a package another ZIP reader takes", async () => {
    const bytes = await writeOfficeZip(files, { deflate: false });
    const zip = await openOfficeZip(bytesSource(bytes));
    expect(zip.entries().every((entry) => entry.method === 0)).toBe(true);
    const other = CFB.read(new Uint8Array(bytes), { type: "array" });
    const root = other.FullPaths[0];
    const index = other.FullPaths.indexOf(`${root}ppt/media/image1.png`);
    expect([...new Uint8Array(other.FileIndex[index].content)]).toEqual([
      ...files[1].data,
    ]);
  });

  it("gives the same bytes for the same parts", async () => {
    expect([...(await writeOfficeZip(files))]).toEqual([
      ...(await writeOfficeZip(files)),
    ]);
  });
});

describe("onePixelPicture", () => {
  it("has a picture of each common format with that format's signature", () => {
    expect([...onePixelPicture("PNG")!.slice(0, 4)]).toEqual([
      0x89, 0x50, 0x4e, 0x47,
    ]);
    expect([...onePixelPicture("jpg")!.slice(0, 2)]).toEqual([0xff, 0xd8]);
    expect(onePixelPicture("jpeg")).toBe(onePixelPicture("jpg"));
    expect(new TextDecoder().decode(onePixelPicture("gif")!.slice(0, 6))).toBe(
      "GIF87a",
    );
    expect(new TextDecoder().decode(onePixelPicture("svg")!)).toContain(
      "<svg",
    );
    expect(onePixelPicture("emf")).toBeNull();
  });
});
