import { readCardReceipt } from "../../powerpoint/utils/powerpointCardReceipt";
import { cardCountText } from "../../powerpoint/utils/powerpointCardText";
import {
  cardViewLines,
  powerpointCardView,
} from "../../powerpoint/utils/powerpointCardView";

const object = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * What a PowerPoint card shows of a receipt, as text in the active language: the summary (the
 * model's sentence), the card's count of the changes on a line of its own, then every item by
 * slide with its warnings, then the notes and how to undo it. `result` is the
 * receipt (`answer.result`), as the stored answer has it under `output.result`.
 */
export function cardText(result: unknown): string {
  const receipt = readCardReceipt({ result });
  const preview =
    object(result) && object(result.approval_preview)
      ? result.approval_preview
      : {};
  const flags =
    object(result) && Array.isArray(result.flags) ? result.flags.length : 0;
  const summary = typeof preview.summary === "string" ? preview.summary : "";
  if (!receipt) return summary;
  return [
    ...(summary ? [summary] : []),
    cardCountText(receipt.items),
    ...cardViewLines(powerpointCardView(receipt, receipt.items, flags)),
  ].join("\n");
}
