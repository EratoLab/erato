import type { PackedZipEntry } from "./officeZipReader";

export interface ZipInput {
  name: string;
  data: Uint8Array;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

export function crc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i++)
    crc = CRC_TABLE[(crc ^ data[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

async function deflateRaw(data: Uint8Array): Promise<Uint8Array | null> {
  let stream: CompressionStream;
  try {
    stream = new CompressionStream("deflate-raw");
  } catch {
    return null;
  }
  try {
    const writer = stream.writable.getWriter();
    writer.write(data as Uint8Array<ArrayBuffer>).catch(() => {});
    writer.close().catch(() => {});
    const reader = stream.readable.getReader();
    const chunks: Uint8Array[] = [];
    let length = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      length += value.length;
    }
    const out = new Uint8Array(length);
    let offset = 0;
    for (const chunk of chunks) {
      out.set(chunk, offset);
      offset += chunk.length;
    }
    return out;
  } catch {
    return null;
  }
}

const UTF8_NAMES = 0x0800;
/** 1980-01-01 00:00, so the same parts always give the same bytes. */
const DOS_DATE = (1 << 5) | 1;
const MAX_ENTRIES = 0xffff;
const MAX_OFFSET = 0xffffffff;

/** One part deflated where the web view can and that makes it smaller, else stored. */
export async function packZipEntry(
  name: string,
  data: Uint8Array,
  deflate = true,
): Promise<PackedZipEntry> {
  const packed = deflate ? await deflateRaw(data) : null;
  const useDeflate = !!packed && packed.length < data.length;
  return {
    name,
    method: useDeflate ? 8 : 0,
    crc: crc32(data),
    size: data.length,
    data: useDeflate ? packed : data,
  };
}

/**
 * A ZIP package of `files` in the given order: each part deflated where the web view can and that
 * makes it smaller, else stored. No ZIP64, no comments, a fixed timestamp.
 */
export async function writeOfficeZip(
  files: readonly ZipInput[],
  { deflate = true }: { deflate?: boolean } = {},
): Promise<Uint8Array> {
  const entries: PackedZipEntry[] = [];
  for (const { name, data } of files)
    entries.push(await packZipEntry(name, data, deflate));
  return writePackedZip(entries);
}

/** A ZIP package of parts that are packed already, laid out as `writeOfficeZip` does. */
export function writePackedZip(entries: readonly PackedZipEntry[]): Uint8Array {
  if (entries.length > MAX_ENTRIES)
    throw new Error("Too many parts for a ZIP package.");
  const encoder = new TextEncoder();
  const locals: Uint8Array[] = [];
  const centrals: Uint8Array[] = [];
  let offset = 0;
  for (const { name, method, crc, size, data: body } of entries) {
    const nameBytes = encoder.encode(name);

    const local = new Uint8Array(30 + nameBytes.length + body.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, UTF8_NAMES, true);
    lv.setUint16(8, method, true);
    lv.setUint16(10, 0, true);
    lv.setUint16(12, DOS_DATE, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, body.length, true);
    lv.setUint32(22, size, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    local.set(nameBytes, 30);
    local.set(body, 30 + nameBytes.length);

    const central = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, UTF8_NAMES, true);
    cv.setUint16(10, method, true);
    cv.setUint16(12, 0, true);
    cv.setUint16(14, DOS_DATE, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, body.length, true);
    cv.setUint32(24, size, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(42, offset, true);
    central.set(nameBytes, 46);

    locals.push(local);
    centrals.push(central);
    offset += local.length;
    if (offset > MAX_OFFSET) throw new Error("The ZIP package is too large.");
  }
  const directorySize = centrals.reduce((n, part) => n + part.length, 0);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, directorySize, true);
  ev.setUint32(16, offset, true);
  const out = new Uint8Array(offset + directorySize + end.length);
  let at = 0;
  for (const part of [...locals, ...centrals, end]) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}
