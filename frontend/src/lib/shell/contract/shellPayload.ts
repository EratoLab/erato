/**
 * A field of what the app sent: an answer's value or an event's payload.
 * The page reads only the fields it needs and ignores the rest, so an app
 * that sends more stays understood.
 */
export const payloadField = (value: unknown, key: string): unknown =>
  typeof value === "object" && value !== null
    ? (value as Record<string, unknown>)[key]
    : undefined;

export const payloadText = (
  value: unknown,
  key: string,
): string | undefined => {
  const field = payloadField(value, key);
  return typeof field === "string" ? field : undefined;
};

export const payloadFlag = (
  value: unknown,
  key: string,
): boolean | undefined => {
  const field = payloadField(value, key);
  return typeof field === "boolean" ? field : undefined;
};

export const payloadNumber = (
  value: unknown,
  key: string,
): number | undefined => {
  const field = payloadField(value, key);
  return typeof field === "number" && Number.isFinite(field)
    ? field
    : undefined;
};

/**
 * A pick in a menu inside a piece (`<capability>.chosen`, or `.toggled`
 * with `on`): which menu and entry, or null where the payload lacks them.
 * Where the menu sits (a section, a row) the piece reads itself.
 */
export function menuPickOf(
  payload: unknown,
): { menu: string; itemId: string; on?: boolean } | null {
  /* eslint-disable lingui/no-unlocalized-strings -- the payload's field names */
  const menu = payloadText(payload, "menu");
  const itemId = payloadText(payload, "itemId");
  const on = payloadFlag(payload, "on");
  /* eslint-enable lingui/no-unlocalized-strings */
  if (menu === undefined || itemId === undefined) return null;
  return on === undefined ? { menu, itemId } : { menu, itemId, on };
}
