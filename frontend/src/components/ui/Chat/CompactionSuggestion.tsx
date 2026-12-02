import { t } from "@lingui/core/macro";

import { env } from "@/app/env";
import { useComposerNotice } from "@/lib/shell/composer/composerNotices";
import { compactChatLabel } from "@/lib/shell/menus/addMenuTexts";

import { Button } from "../Controls/Button";
import { Alert } from "../Feedback/Alert";

import type { TokenUsageEstimationResult } from "@/hooks/chat/useTokenUsageEstimation";

export function CompactionSuggestion({
  estimation,
  onCompact,
  pending,
}: {
  estimation: TokenUsageEstimationResult;
  onCompact: () => void;
  pending?: boolean;
}) {
  const shown =
    Boolean(estimation.tokenUsage) &&
    estimation.usagePercentage * 100 >=
      (env().chatHistoryCompactionThresholdPercentage ?? 80);
  const text = t({
    id: "chat.compaction.suggestion",
    message:
      "This chat is approaching its context limit. Compact it to continue with a summary. Some details may be lost.",
  });
  const compactLabel = compactChatLabel();
  /* eslint-disable lingui/no-unlocalized-strings -- the notice's ids */
  useComposerNotice(
    "compactionSuggestion",
    shown
      ? {
          id: "compactionSuggestion",
          tone: "warning",
          text,
          // While it runs, the compaction's own notice says so.
          ...(pending
            ? {}
            : {
                actions: [
                  { id: "compact", label: compactLabel, onSelect: onCompact },
                ],
              }),
        }
      : null,
  );
  /* eslint-enable lingui/no-unlocalized-strings */
  if (!shown) return null;
  return (
    <Alert type="warning" geometryVariant="message">
      <p>{text}</p>
      <Button
        type="button"
        variant="secondary"
        onClick={onCompact}
        disabled={pending}
      >
        {compactLabel}
      </Button>
    </Alert>
  );
}
