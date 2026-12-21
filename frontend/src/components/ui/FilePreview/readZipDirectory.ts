export const ZIP_PREVIEW_BYTES = 25 * 1024 * 1024;
const MAX_DIRECTORY_BYTES = 2 * 1024 * 1024;
const MAX_RECORDS = 5000;
const MAX_ENTRIES = 1000;
const MAX_NODES = 4000;
const MAX_DEPTH = 64;

export interface ZipFolder {
  folders: Map<string, ZipFolder>;
  files: { name: string; size?: number; encrypted: boolean }[];
}

function folder(): ZipFolder {
  return { folders: new Map(), files: [] };
}

export class ZipTooLarge extends Error {}
export class EncryptedDirectory extends Error {}

function check(valid: boolean): asserts valid {
  if (!valid) throw new Error("Invalid ZIP directory");
}

// Only the end record and its optional 16-bit comment can follow the directory
// in a classic ZIP. ZIP64 stores the full offsets in a separate end record.
function locate(view: DataView) {
  const u16 = (p: number) => view.getUint16(p, true);
  const u32 = (p: number) => view.getUint32(p, true);
  const u64 = (p: number) => {
    const n = Number(view.getBigUint64(p, true));
    check(Number.isSafeInteger(n));
    return n;
  };
  const last = view.byteLength - 22;
  for (let p = last; p >= Math.max(0, last - 0xffff); p--) {
    if (u32(p) !== 0x06054b50 || u16(p + 20) !== last - p) continue;
    check(u32(p + 4) === 0 && u16(p + 8) === u16(p + 10));
    if (p >= 20 && u32(p - 20) === 0x07064b50) {
      check(u32(p - 16) === 0 && u32(p - 4) === 1);
      const end = u64(p - 12);
      check(end <= p - 76 && u32(end) === 0x06064b50);
      check(
        u64(end + 4) === p - 20 - end - 12 &&
          u32(end + 16) === 0 &&
          u32(end + 20) === 0,
      );
      check(u64(end + 24) === u64(end + 32));
      // ZIP64 version 2 extensible data includes the directory encryption algorithm.
      if (p - 20 - end >= 84 && u16(end + 14) >= 62 && u16(end + 74) !== 0)
        throw new EncryptedDirectory();
      return {
        end,
        count: u64(end + 32),
        size: u64(end + 40),
        start: u64(end + 48),
      };
    }
    return {
      end: p,
      count: u16(p + 10),
      size: u32(p + 12),
      start: u32(p + 16),
    };
  }
  throw new Error("Missing ZIP directory");
}

const utf8 = new TextDecoder("utf-8", { fatal: true });
const cp437 =
  // eslint-disable-next-line lingui/no-unlocalized-strings -- CP437 upper half
  "ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜ¢£¥₧ƒáíóúñÑªº¿⌐¬½¼¡«»░▒▓│┤╡╢╖╕╣║╗╝╜╛┐└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀αßΓπΣσµτΦΘΩδ∞φε∩≡±≥≤⌠⌡÷≈°∙·√ⁿ²■ ";

function crc32(bytes: Uint8Array) {
  let crc = -1;
  for (const byte of bytes) {
    crc ^= byte;
    for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return ~crc >>> 0;
}

function readEntry(
  bytes: Uint8Array,
  view: DataView,
  p: number,
  nameEnd: number,
  extraEnd: number,
) {
  const flags = view.getUint16(p + 8, true);
  const raw = bytes.subarray(p + 46, nameEnd);
  const smallSize = view.getUint32(p + 24, true);
  let size: number | undefined =
    smallSize === 0xffffffff ? undefined : smallSize;
  let name = flags & 0x800 ? utf8.decode(raw) : undefined;
  let checksum: number | undefined;
  for (let i = nameEnd; i < extraEnd; ) {
    check(i + 4 <= extraEnd);
    const tag = view.getUint16(i, true);
    const length = view.getUint16(i + 2, true);
    i += 4;
    check(i + length <= extraEnd);
    if (tag === 1 && size === undefined && length >= 8) {
      const large = Number(view.getBigUint64(i, true));
      if (Number.isSafeInteger(large)) size = large;
    }
    if (tag === 0x7075 && !name && length > 5 && bytes[i] === 1) {
      checksum ??= crc32(raw);
      if (view.getUint32(i + 1, true) === checksum)
        name = utf8.decode(bytes.subarray(i + 5, i + length));
    }
    i += length;
  }
  if (name === undefined) {
    name = "";
    for (const byte of raw)
      name += byte < 128 ? String.fromCharCode(byte) : cp437[byte - 128];
  }
  check(name.length > 0);
  return { name, size, encrypted: Boolean(flags & 1) };
}

// Walk the existing prefix first so an over-budget path never leaves empty
// folders behind. Dot segments and absolute paths are literal display names.
function insert(
  root: ZipFolder,
  entry: ReturnType<typeof readEntry>,
  directory: boolean,
  remaining: number,
) {
  const parts = entry.name.split("/", MAX_DEPTH + 2);
  if (directory && parts.at(-1) === "") parts.pop();
  if (parts.length > MAX_DEPTH) return undefined;
  const name = directory ? undefined : parts.pop();
  let parent = root;
  let index = 0;
  while (index < parts.length) {
    const child = parent.folders.get(parts[index]);
    if (!child) break;
    parent = child;
    index++;
  }
  const needed = parts.length - index + (directory ? 0 : 1);
  if (needed > remaining) return undefined;
  for (; index < parts.length; index++) {
    const child = folder();
    parent.folders.set(parts[index], child);
    parent = child;
  }
  if (name !== undefined) parent.files.push({ ...entry, name });
  return needed;
}

export function readZipDirectory(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const { start, size, end, count } = locate(view);
  check(start <= end && size === end - start && count <= size / 46);
  const limit = Math.min(end, start + MAX_DIRECTORY_BYTES);
  const root = folder();
  let files = 0;
  let shown = 0;
  let nodes = 0;
  let p = start;
  let partial = false;
  for (let index = 0; index < count; index++) {
    check(p + 46 <= end);
    if (index >= MAX_RECORDS || p + 46 > limit)
      return { root, shown, partial: true, total: undefined };
    check(
      view.getUint32(p, true) === 0x02014b50 &&
        view.getUint16(p + 34, true) === 0,
    );
    const nameEnd = p + 46 + view.getUint16(p + 28, true);
    const extraEnd = nameEnd + view.getUint16(p + 30, true);
    const next = extraEnd + view.getUint16(p + 32, true);
    check(next <= end && nameEnd > p + 46);
    if (next > limit) return { root, shown, partial: true, total: undefined };
    const directory =
      bytes[nameEnd - 1] === 47 || Boolean(view.getUint32(p + 38, true) & 16);
    if (!directory) files++;
    const header = p;
    p = next;
    if (index >= MAX_ENTRIES) {
      partial = true;
      continue;
    }
    const entry = readEntry(bytes, view, header, nameEnd, extraEnd);
    const added = insert(root, entry, directory, MAX_NODES - nodes);
    if (added === undefined) {
      partial = true;
      continue;
    }
    nodes += added;
    if (!directory) shown++;
  }
  check(p === end);
  return { root, shown, partial, total: files };
}

export async function readZipPreview(response: Response) {
  if (!response.ok || !response.body) throw new Error("Cannot read preview");
  const reader = response.body.getReader();
  try {
    const declared = Number(response.headers.get("content-length"));
    if (declared > ZIP_PREVIEW_BYTES) throw new ZipTooLarge();
    // Grow only as data arrives. Do not retain an unbounded list of tiny chunks.
    let bytes = new Uint8Array(0);
    let length = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return readZipDirectory(bytes.subarray(0, length));
      const next = length + value.length;
      if (next > ZIP_PREVIEW_BYTES) throw new ZipTooLarge();
      if (next > bytes.length) {
        const capacity = Math.max(
          next,
          bytes.length * 2,
          Number.isSafeInteger(declared) ? declared : 0,
        );
        const larger = new Uint8Array(Math.min(capacity, ZIP_PREVIEW_BYTES));
        larger.set(bytes);
        bytes = larger;
      }
      bytes.set(value, length);
      length = next;
    }
  } finally {
    void reader.cancel().catch(() => {});
  }
}
