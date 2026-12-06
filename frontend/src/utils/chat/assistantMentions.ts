export interface AssistantMention {
  id: string;
  name: string;
  kind?: "discovery";
  token?: string;
  /** Occurrence of the selected token, counting identical text before it. */
  occurrence?: number;
}

export const discoveryMention: AssistantMention = {
  kind: "discovery",
  id: "assistant-discovery",
  name: "Any",
};

function tokenOccurrence(text: string, token: string, start: number): number {
  return text.slice(0, start).split(token).length - 1;
}

/** Keep the selected occurrence attached to its text when the textarea changes. */
export function moveSelectedMentions(
  previous: string,
  next: string,
  caret: number,
  tracked: AssistantMention[],
): AssistantMention[] {
  if (!tracked.some((mention) => mention.occurrence !== undefined))
    return tracked;
  const suffixLength = Math.min(previous.length, next.length - caret);
  let start = 0;
  while (
    start < previous.length - suffixLength &&
    start < caret &&
    previous[start] === next[start]
  )
    start++;
  const oldEnd = previous.length - suffixLength;
  const ranges = findMentionRanges(previous, tracked);
  return tracked.flatMap((mention) => {
    if (mention.occurrence === undefined) return [mention];
    const range = ranges.find((r) => r.id === mention.id);
    if (!range || (start < range.end && oldEnd > range.start)) return [];
    const position =
      range.start < start
        ? range.start
        : range.start + next.length - previous.length;
    const token = mentionToken(mention.name);
    if (next.slice(position, position + token.length) !== token) return [];
    return [{ ...mention, occurrence: tokenOccurrence(next, token, position) }];
  });
}

export function selectedMention(
  assistant: AssistantMention,
  text: string,
  start: number,
): AssistantMention {
  const mention: AssistantMention = { id: assistant.id, name: assistant.name };
  if (assistant.token) mention.token = assistant.token;
  if (assistant.kind === "discovery") {
    return {
      ...mention,
      kind: assistant.kind,
      occurrence: tokenOccurrence(text, "@Any", start),
    };
  }
  return mention;
}

export interface MentionTrigger {
  query: string;
  /** Index of the `@` in the full text, not in the slice passed to the detector. */
  startIndex: number;
}

export interface MentionRange {
  start: number;
  /** Exclusive, so `text.slice(start, end)` is the whole `@Name` token. */
  end: number;
  id: string;
  name: string;
}

/**
 * Requiring start-or-whitespace before the `@` is what keeps `a@b.com` from
 * opening the picker; excluding `@` from the query keeps a second `@` from
 * re-arming it mid-address. The length cap bounds how far a stray `@` can keep
 * the picker alive while the user types prose.
 */
const MENTION_TRIGGER = /(^|\s)@([^\s@]{0,40})$/;

export function mentionToken(name: string): string {
  return `@${name}`;
}

export function detectMentionTrigger(
  textBeforeCaret: string,
): MentionTrigger | null {
  const match = MENTION_TRIGGER.exec(textBeforeCaret);
  if (!match) {
    return null;
  }
  return {
    query: match[2],
    startIndex: match.index + match[1].length,
  };
}

export function applyMentionSelection(
  text: string,
  caret: number,
  trigger: MentionTrigger,
  assistantName: string,
): { text: string; caret: number } {
  const before = text.slice(0, trigger.startIndex);
  const rest = text.slice(caret);
  const token = `${mentionToken(assistantName)} `;
  const after = rest.startsWith(" ") ? rest.slice(1) : rest;
  return {
    text: `${before}${token}${after}`,
    caret: before.length + token.length,
  };
}

function isAtWordStart(text: string, index: number): boolean {
  return index === 0 || /\s/.test(text[index - 1]);
}

/**
 * Punctuation ends a mention (`@Data, please`), a further letter does not:
 * `@Bobby` names nobody when only "Bob" is tracked. Asymmetric with the leading
 * side on purpose — there only whitespace may precede, or `me@Data` would count.
 */
function isAtWordEnd(text: string, index: number): boolean {
  return index >= text.length || !/[\p{L}\p{N}_]/u.test(text[index]);
}

function trackedKey(mention: AssistantMention): string {
  return JSON.stringify([mention.id, mention.name]);
}

/**
 * Where each tracked mention stands in the text, in text order and without
 * overlaps. Matching the longest names first is what makes `@Data Analyst`
 * claim the span before "Data" can, so the composer highlight and the submitted
 * ids are two readings of one result rather than two rules that can drift.
 */
export function findMentionRanges(
  text: string,
  tracked: AssistantMention[],
): MentionRange[] {
  const ranges: MentionRange[] = [];
  const byNameLength = [...tracked].sort(
    (a, b) => b.name.length - a.name.length,
  );

  for (const mention of byNameLength) {
    const token =
      mention.token ??
      (mention.name === "Any" && !mention.kind && text.includes('@"Any"')
        ? '@"Any"'
        : mentionToken(mention.name));
    let searchFrom = 0;
    for (;;) {
      const start = text.indexOf(token, searchFrom);
      if (start < 0) {
        break;
      }
      searchFrom = start + 1;
      const end = start + token.length;
      const overlapsClaimed = ranges.some(
        (range) => start < range.end && end > range.start,
      );
      if (
        (mention.occurrence === undefined ||
          tokenOccurrence(text, token, start) === mention.occurrence) &&
        !overlapsClaimed &&
        isAtWordStart(text, start) &&
        isAtWordEnd(text, end)
      ) {
        ranges.push({ start, end, id: mention.id, name: mention.name });
      }
    }
  }

  return ranges.sort((a, b) => a.start - b.start);
}

/** The mentions the composer should submit: tracked order, deduped, text wins. */
export function resolveMentionedAssistants(
  text: string,
  tracked: AssistantMention[],
): AssistantMention[] {
  const present = new Set(
    findMentionRanges(text, tracked).map((range) => range.id),
  );
  const mentions: AssistantMention[] = [];
  const seen = new Set<string>();
  for (const mention of tracked) {
    if (seen.has(mention.id) || !present.has(mention.id)) {
      continue;
    }
    seen.add(mention.id);
    mentions.push(mention);
  }
  return mentions;
}

/** The ids the composer should submit: tracked order, deduped, text wins. */
export function resolveMentionedAssistantIds(
  text: string,
  tracked: AssistantMention[],
): string[] {
  return resolveMentionedAssistants(text, tracked)
    .filter((mention) => !mention.kind)
    .map((mention) => mention.id);
}

/**
 * Returns the same array reference when nothing was dropped, so callers can
 * feed the result straight back into state without looping.
 */
export function pruneTrackedMentions(
  text: string,
  tracked: AssistantMention[],
): AssistantMention[] {
  const present = new Set(findMentionRanges(text, tracked).map(trackedKey));
  const seen = new Set<string>();
  const next = tracked.filter((mention) => {
    const key = trackedKey(mention);
    if (seen.has(key)) {
      return false;
    }
    seen.add(key);
    return present.has(key);
  });
  return next.length === tracked.length ? tracked : next;
}

/**
 * The text without every `@Name` that stands for `id`, each with one space
 * beside it (or beside a run of them), the caret where the first one stood, and the tracked list for
 * the new text: that id gone, and a mention pinned to an occurrence of its
 * token still pinned to the same one. Null when the text holds none of them.
 */
export function removeMentionText(
  text: string,
  tracked: AssistantMention[],
  id: string,
): { text: string; caret: number; tracked: AssistantMention[] } | null {
  const ranges = findMentionRanges(text, tracked);
  // Mentions with only a space between them go as one cut, so the space
  // taken beside it is never claimed twice.
  const spans: { start: number; end: number }[] = [];
  for (const range of ranges.filter((r) => r.id === id)) {
    const last = spans.at(-1);
    if (last && /^ *$/.test(text.slice(last.end, range.start))) {
      last.end = range.end;
    } else {
      spans.push({ start: range.start, end: range.end });
    }
  }
  const removed = spans.map(({ start, end }) =>
    text[end] === " "
      ? { start, end: end + 1 }
      : start > 0 && text[start - 1] === " "
        ? { start: start - 1, end }
        : { start, end },
  );
  if (removed.length === 0) return null;
  let next = text;
  for (const cut of [...removed].reverse()) {
    next = next.slice(0, cut.start) + next.slice(cut.end);
  }
  const shift = (position: number) =>
    removed
      .filter((cut) => cut.end <= position)
      .reduce((total, cut) => total + cut.end - cut.start, 0);
  const kept = tracked.flatMap((mention) => {
    if (mention.id === id) return [];
    if (mention.occurrence === undefined) return [mention];
    const range = ranges.find((r) => r.id === mention.id);
    if (!range) return [mention];
    const token = text.slice(range.start, range.end);
    const start = range.start - shift(range.start);
    return [{ ...mention, occurrence: tokenOccurrence(next, token, start) }];
  });
  return { text: next, caret: removed[0].start, tracked: kept };
}
