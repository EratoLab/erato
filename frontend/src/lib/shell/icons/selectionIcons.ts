import { ChatBubbleQuestionIcon, QuoteIcon } from "@/components/ui/icons";

/**
 * What can be done with marked message text, in the page's toolbar and the
 * app's menu for marked text alike.
 */
export const SELECTION_ICONS = {
  quoteSelection: QuoteIcon,
  explainSelection: ChatBubbleQuestionIcon,
} as const;
