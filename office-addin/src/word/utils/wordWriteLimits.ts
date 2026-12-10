import { wordApplyHost, wordApplyPolicy } from "./wordApplyPolicy";
import { wordHostPlatform } from "./wordHostPlatform";
import {
  wordInPlaceAvailability,
  wordInPlaceCapabilitiesUnder,
} from "./wordInPlaceSwitch";

export interface WordWriteLimits {
  /** What a submission can still do: in-place edits, or nothing at all. */
  writes: "in-place" | "none";
  /** For the model, in authoring_status: what this host cannot write, and what to answer instead. */
  note: string;
}

const list = (
  items: readonly (string | false)[],
  conjunction: "and" | "or",
): string => {
  const kept = items.filter((item): item is string => !!item);
  return kept.length > 1
    ? `${kept.slice(0, -1).join("; ")}; ${conjunction} ${kept.at(-1)}`
    : (kept[0] ?? "");
};

/**
 * Where the deployment turns the whole-document import off (`word_apply.<host>`, off by default on
 * Word for the web), a submission can only be written in place, and the pane refuses any other
 * change with web-needs-whole-document. Without this up front the model learned the limit from the
 * refusal and resubmitted about twice per request before telling the user (benchmark 2026-12-08).
 * Mirrors classifyWordInPlacePlan for the host's in-place mechanisms; rarer shapes (fields, links,
 * line breaks) are still left to the refusal. Undefined where the import may run.
 */
export function wordWriteLimits(
  trackingMode?: string,
): WordWriteLimits | undefined {
  if (wordApplyPolicy().wholeDocumentImport !== "off") return undefined;
  const web = wordApplyHost(wordHostPlatform()) === "web";
  const host = web ? "Word for the web" : "This Word host";
  const elsewhere = web
    ? "it needs Word for Windows or Mac"
    : "it can't be made in this version of Word";
  const answer = `say in one sentence that ${elsewhere}, then give what the user needs to make it by hand, such as the new text or which paragraphs go where`;
  if (!wordInPlaceAvailability().enabled)
    return {
      writes: "none",
      note: `${host} cannot write any change to this document right now: whole-document writes are off here and in-place writing is unavailable. Do not call submit_document_plan: for a requested change, ${answer}.`,
    };
  const caps = wordInPlaceCapabilitiesUnder(trackingMode);
  // Inserting and deleting a paragraph in place each need the other, and a restyle, to be undone.
  const paragraphs = caps.insert && caps.delete && caps.restyle;
  const can = list(
    [
      "reword existing paragraphs, headings and list items",
      "change the text of one table cell per table in a change",
      caps.restyle && "change a paragraph's style or heading level",
      paragraphs && "insert or delete paragraphs",
      paragraphs && caps.list && "insert or delete list items",
      paragraphs && caps.split && "split or join paragraphs",
      caps.marks && "set bold or italic",
    ],
    "and",
  );
  const cannot = list(
    [
      "move paragraphs, sections or table rows",
      !paragraphs && "insert, delete, split or join paragraphs or list items",
      paragraphs && !caps.split && "split or join paragraphs",
      paragraphs && !caps.list && "insert or delete list items",
      "add or remove table rows or columns, or change pictures, charts or other objects",
      !caps.marks &&
        "change bold or italic, or reword a paragraph in which bold or italic changes",
      "change underline, fonts, colours or paragraph formatting",
      !caps.restyle && "change a paragraph's style",
      !(caps.list && caps.restyle) && "change list levels",
      "start a new list",
      !caps.scriptText &&
        "write a paragraph or table cell whose old or new text has East Asian characters or emoji",
      !caps.storyText && "change headers, footers or notes",
      "change page layout",
    ],
    "or",
  );
  return {
    writes: "in-place",
    note: `${host} writes changes to this document only in place: whole-document writes are off here. It can ${can}. It cannot ${cannot}. A complete read, a full plan or another scope does not change this; never imitate such a change by rewording other paragraphs. For a change it cannot write, do not call submit_document_plan: ${answer}. Submit the changes it can write as usual, unless they only make sense together with one it cannot write.`,
  };
}
