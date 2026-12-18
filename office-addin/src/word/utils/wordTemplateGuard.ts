import type { ClientToolExecutionResult } from "@erato/frontend/library";

/** Chats with a template step, applied, denied or refused: the imitation guard's switch. Pane
 * memory only. */
const templateChats = new Set<string>();

export function noteWordTemplateStep(chatId: string | null | undefined): void {
  if (chatId) templateChats.add(chatId);
}

/** Whether this chat had a template step, so new text must use the document's styles. */
export const wordTemplateStepInChat = (chatId: string | null | undefined) =>
  !!chatId && templateChats.has(chatId);

/** Per document, the table style of the template applied to it. Word drops the template's
 * w:defaultTableStyle on import (Phase 0 item 15), so the pane keeps it for new tables. Pane memory
 * only. */
const templateTableStyles = new Map<string, string>();

export function noteWordTemplateTableStyle(
  identity: string,
  styleId: string | undefined,
): void {
  if (styleId) templateTableStyles.set(identity, styleId);
  else templateTableStyles.delete(identity);
}

export const wordTemplateTableStyle = (identity: string | undefined) =>
  identity ? templateTableStyles.get(identity) : undefined;

export function forgetWordTemplateSteps(): void {
  templateChats.clear();
  templateTableStyles.clear();
}

/** What a submission may pass in `allow` to lift a template guard. */
export const WORD_SUBMISSION_ALLOWANCES = ["direct-format"] as const;
export type WordSubmissionAllowance =
  (typeof WORD_SUBMISSION_ALLOWANCES)[number];

const DIRECT_FONT_KEYS = ["fontFamily", "fontSize", "color"] as const;

/** Paths in a submission where new text gets a direct font, size or colour: a block's `font`, or
 * a run (an object with its own `text`). Borders and shading are not text formatting. */
export function wordDirectFontPaths(input: unknown): string[] {
  const found: string[] = [];
  const visit = (value: unknown, path: string, key: string) => {
    if (Array.isArray(value)) {
      value.forEach((item, index) => visit(item, `${path}/${index}`, key));
      return;
    }
    if (typeof value !== "object" || value === null) return;
    const record = value as Record<string, unknown>;
    if (key === "font" || typeof record.text === "string")
      for (const name of DIRECT_FONT_KEYS)
        if (record[name] !== undefined && record[name] !== null)
          found.push(`${path}/${name}`);
    for (const [name, child] of Object.entries(record))
      visit(child, `${path}/${name}`, name);
  };
  visit(input, "", "");
  return found;
}

/**
 * Splits `allow` off a document submission, which the plan parser would refuse. Returns the
 * input without it, the allowances, or a refusal for an unknown one.
 */
export function wordSubmissionAllowances(
  input: unknown,
):
  | { input: unknown; allow: WordSubmissionAllowance[] }
  | { refusal: ClientToolExecutionResult } {
  if (
    typeof input !== "object" ||
    input === null ||
    Array.isArray(input) ||
    !("allow" in input)
  )
    return { input, allow: [] };
  const { allow, ...rest } = input as Record<string, unknown>;
  if (
    !Array.isArray(allow) ||
    !allow.every((item) =>
      (WORD_SUBMISSION_ALLOWANCES as readonly unknown[]).includes(item),
    )
  ) {
    const message = `allow takes only ${WORD_SUBMISSION_ALLOWANCES.map((a) => `"${a}"`).join(", ")}.`;
    return {
      refusal: {
        ok: false,
        error: message,
        validationErrors: [{ path: "/allow", code: "allow-unknown", message }],
      },
    };
  }
  return { input: rest, allow: allow as WordSubmissionAllowance[] };
}

/**
 * The imitation guard (plan "apply template", decision 7): after a template step in this chat,
 * applied, denied or refused, new text takes the document's styles, not a direct font, size or
 * colour, unless the user's own message asked for that formatting (`allow: ["direct-format"]`).
 */
export function wordTemplateImitationRefusal(
  input: unknown,
  chatId: string | null | undefined,
  allow: readonly WordSubmissionAllowance[],
): ClientToolExecutionResult | undefined {
  if (!wordTemplateStepInChat(chatId) || allow.includes("direct-format"))
    return undefined;
  const paths = wordDirectFontPaths(input);
  if (!paths.length) return undefined;
  const message =
    'A template was offered in this chat, so new text uses the document\'s styles: headings by level, and body and list styles by styleRef from a read with include:["formatting"]. Remove the direct font, size and colour. Only when the user\'s own message asks for that formatting, send the same change with allow:["direct-format"].';
  return {
    ok: false,
    error: message,
    validationErrors: paths
      .slice(0, 8)
      .map((path) => ({ path, code: "template_direct_format", message })),
  };
}
