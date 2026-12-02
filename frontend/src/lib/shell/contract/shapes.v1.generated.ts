/* Generated from shapes.v1.schema.json by `pnpm shell:types`. Do not edit. */

import type {
  Anchor,
  Text,
  UnsupportedPaths,
} from "./systemMenus.v1.generated";

/**
 * The shapes every capability the page describes as data takes from here, so each means the same in all of them. A menu, its entries, their texts and icons are `systemMenus.v1.schema.json`'s. Ways of saying things that hold for every capability: a switch the page sets (`active`, `disabled`, `busy`) is a boolean it sends only when it is on, while a state the app shows either way and the person may flip (`on`, `folded`) is sent both ways; `label` names a thing (its text, or what a screen reader says for an icon or a picture) and `spokenLabel` is what a screen reader says instead, where it says more; a piece's theme colours sit in its `colors`, and a colour of one thing in it (a status dot) with that thing; a menu's entries sit in a field named `items`, an icon in one named `icon` or ending in `Icon`; a pick in a menu inside a piece is `{ menu, itemId }` and where the menu sits, and a `keepOpen` entry's tap the same with `on`. The root lists every shape, so each has a type.
 */
export type ShapesTheCapabilitiesShare =
  | Id
  | Color
  | Picture
  | SpokenLabel
  | Box
  | Empty
  | SetResult;
/**
 * Chosen by the page; unique among its siblings.
 */
export type Id = string;
/**
 * An sRGB colour from the page's theme, for the appearance the page shows now.
 */
export type Color = string;
/**
 * What a screen reader says in place of the label or the text, where it says more ("Edit queued message").
 */
export type SpokenLabel = Text;
/**
 * A box of the page: x and y from the top left of its viewport, in CSS pixels as `getBoundingClientRect()` gives them (rounded to whole pixels where a piece says so).
 */
export type Box = Anchor;
export type Empty = Record<string, never>;
/**
 * The answer to a piece's `set`.
 */
export type SetResult =
  | {
      set: true;
    }
  | {
      set: false;
      unsupported: UnsupportedPaths;
    };

/**
 * A photo the app shows as it is, not tinted.
 */
export interface Picture {
  /**
   * A square PNG, base64 without a `data:` prefix, at least 48 pixels on a side.
   */
  png: string;
}
