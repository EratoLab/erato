/**
 * A change the add-in did not stage because Word owns that content or cannot record it here. The
 * submission receipt carries these; the card lists them under "Check this".
 */
export const WORD_PLAN_FLAG_KINDS = [
  "field-result",
  "chart",
  "revision",
  "locked-control",
  "embedded-object",
  "tracked-change",
  "host-unsupported",
  "field-update",
] as const;
export type WordPlanFlagKind = (typeof WORD_PLAN_FLAG_KINDS)[number];
export const WORD_PLAN_FLAG_CHANGES = [
  "replace",
  "insert",
  "delete",
  "move",
  "layout",
  "story",
] as const;
export type WordPlanFlagChange = (typeof WORD_PLAN_FLAG_CHANGES)[number];

/**
 * `old` and `proposed` mean what they mean in PowerPoint's flags; `kind` is what PowerPoint calls
 * `target`, as Word's kinds also name why a change is held (tracked-change, host-unsupported).
 */
export interface WordPlanFlag {
  kind: WordPlanFlagKind;
  /** The source block, story (`story_<id>`) or section the change was meant for. */
  ref: string;
  /** The object inside it, such as `field-2`. */
  object?: string;
  /** A field's type, such as TOC or REF. */
  field?: string;
  /** What is there now, shortened. */
  old?: string;
  /** What the change would have done; a replacement when absent. */
  change?: WordPlanFlagChange;
  /** The value the model proposed, shortened. */
  proposed?: string;
}

export const MAX_WORD_PLAN_FLAGS = 20;
export const MAX_WORD_PLAN_FLAG_EXCERPT = 80;
export const MAX_WORD_PLAN_FLAG_PROPOSED = 500;

export const wordFlagText = (text: string, max: number): string => {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
};

const shortText = (value: unknown, max: number) =>
  typeof value === "string" && value.trim()
    ? wordFlagText(value, max)
    : undefined;

/** A submission receipt whose every change became a flag: it staged nothing and no card applies it. */
export const isWordNothingToApply = (result: unknown): boolean =>
  typeof result === "object" &&
  result !== null &&
  (result as { nothing_to_apply?: unknown }).nothing_to_apply === true;

/** The flags of a submission receipt; anything malformed is left out. */
export function wordPlanFlagsOf(result: unknown): WordPlanFlag[] {
  if (typeof result !== "object" || result === null) return [];
  const flags = (result as { flags?: unknown }).flags;
  if (!Array.isArray(flags)) return [];
  return flags.slice(0, MAX_WORD_PLAN_FLAGS).flatMap((value: unknown) => {
    if (typeof value !== "object" || value === null) return [];
    const flag = value as Record<string, unknown>;
    if (
      !(WORD_PLAN_FLAG_KINDS as readonly unknown[]).includes(flag.kind) ||
      typeof flag.ref !== "string"
    )
      return [];
    const object = shortText(flag.object, 40);
    const field = shortText(flag.field, 20);
    const old = shortText(flag.old, MAX_WORD_PLAN_FLAG_EXCERPT);
    const proposed = shortText(flag.proposed, MAX_WORD_PLAN_FLAG_PROPOSED);
    const change = (WORD_PLAN_FLAG_CHANGES as readonly unknown[]).includes(
      flag.change,
    )
      ? (flag.change as WordPlanFlagChange)
      : undefined;
    return [
      {
        kind: flag.kind as WordPlanFlagKind,
        ref: flag.ref,
        ...(object ? { object } : {}),
        ...(field ? { field } : {}),
        ...(old ? { old } : {}),
        ...(change ? { change } : {}),
        ...(proposed ? { proposed } : {}),
      },
    ];
  });
}
