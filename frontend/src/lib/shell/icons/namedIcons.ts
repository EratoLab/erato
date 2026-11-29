import { iconKey } from "./shellIcon";

import type { DrawnIcon, ShellIcon } from "./shellIcon";

/** A field that holds an icon: `icon`, or a name ending in `Icon`. */
type IconField = "icon" | `${string}Icon`;

// eslint-disable-next-line lingui/no-unlocalized-strings -- a field name
const isIconField = (key: string) => key === "icon" || key.endsWith("Icon");

/** An icon named, not drawn: what an icon field holds until `drawIcons`. */
const isNamed = (value: unknown): value is ShellIcon =>
  typeof value === "object" &&
  value !== null &&
  (typeof (value as { name?: unknown }).name === "string" ||
    typeof (value as { iconId?: unknown }).iconId === "string");

/**
 * A description as the wire has it, with its icons named instead of drawn:
 * what a piece's builder returns, so the page can draw every icon before it
 * sends the description. It holds the wire's fields and nothing else (a menu
 * as `menuItems(entries)`); the page keeps a menu's entries itself, to act on
 * a pick (`chooseMenuEntry`).
 */
export type Named<T> = T extends readonly (infer Item)[]
  ? Named<Item>[]
  : T extends object
    ? { [K in keyof T]: K extends IconField ? ShellIcon : Named<T[K]> }
    : T;

type IconKeys<T> = {
  [K in keyof T]: K extends IconField ? K : never;
}[keyof T];

/**
 * What `drawIcons` makes of a description: the wire's, every icon field
 * optional, as a drawing may not be ready. A schema that requires an icon
 * would not take it, so no piece can ask for one.
 */
export type Drawn<T> = T extends readonly (infer Item)[]
  ? Drawn<Item>[]
  : T extends object
    ? // Remapping the keys keeps each field optional where it was.
      { [K in keyof T as K extends IconField ? never : K]: Drawn<T[K]> } & {
        [K in IconKeys<T>]?: DrawnIcon;
      }
    : T;

/** Every distinct icon a description names, for drawing each once. */
export function namedIcons(described: unknown): ShellIcon[] {
  const icons = new Map<string, ShellIcon>();
  const visit = (value: unknown) => {
    if (Array.isArray(value)) {
      value.forEach(visit);
      return;
    }
    if (value === null || typeof value !== "object") return;
    for (const [key, field] of Object.entries(value)) {
      if (isIconField(key) && isNamed(field)) {
        icons.set(iconKey(field), field);
      } else {
        visit(field);
      }
    }
  };
  visit(described);
  return [...icons.values()];
}

/**
 * The wire's description. An icon without a drawing is left out rather than
 * sent empty, so a failed drawing costs the picture, not the description.
 */
export function drawIcons<T>(
  described: T,
  draw: (icon: ShellIcon) => DrawnIcon | undefined,
): Drawn<T> {
  const walk = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(walk);
    if (value === null || typeof value !== "object") return value;
    const wire: Record<string, unknown> = {};
    for (const [key, field] of Object.entries(value)) {
      if (field === undefined) continue;
      if (!isIconField(key) || !isNamed(field)) {
        wire[key] = walk(field);
        continue;
      }
      const drawn = draw(field);
      if (drawn) wire[key] = drawn;
    }
    return wire;
  };
  return walk(described) as Drawn<T>;
}
