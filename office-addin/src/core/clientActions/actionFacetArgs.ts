/** The backend rejects any single action-facet argument above this many UTF-8 bytes. */
export const ACTION_FACET_ARG_MAX_BYTES = 64 * 1024;

const encoder = new TextEncoder();

export function utf8ByteLength(value: string): number {
  return encoder.encode(value).length;
}

export function fitsActionFacetArg(value: string): boolean {
  return utf8ByteLength(value) <= ACTION_FACET_ARG_MAX_BYTES;
}

/** Cut only at code-point boundaries to avoid splitting a UTF-8 sequence or surrogate pair. */
export function cutToUtf8Bytes(value: string, maxBytes: number): string {
  if (maxBytes <= 0) return "";
  let used = 0;
  let end = 0;
  for (const codePoint of value) {
    const point = codePoint.codePointAt(0) ?? 0;
    const width =
      point < 0x80 ? 1 : point < 0x800 ? 2 : point < 0x10000 ? 3 : 4;
    if (used + width > maxBytes) break;
    used += width;
    end += codePoint.length;
  }
  return value.slice(0, end);
}

/**
 * An argument the server does not advertise fails the whole chat request, so only advertised keys
 * are kept. A server without argument metadata advertises none.
 */
export function advertisedFacetArgs(
  args: Readonly<Record<string, string>>,
  allowedArgs: ReadonlySet<string> | undefined,
): Record<string, string> {
  return Object.fromEntries(
    Object.entries(args).filter(([key]) => allowedArgs?.has(key) ?? false),
  );
}
