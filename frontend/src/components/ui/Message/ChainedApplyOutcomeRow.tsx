import { plural, t } from "@lingui/core/macro";
import { useState } from "react";

import { componentRegistry } from "@/config/componentRegistry";

import { ChainedChangeHeading } from "./ChainedChangeHeading";
import { usersChoice } from "./chainedApplyOutcome";
import { Card } from "../Container/Card";
import { StatusPill } from "../Feedback/StatusPill";

import type {
  ChainedApplyNotApplied,
  ChainedApplyOutcome,
  ChainedApplyState,
} from "./chainedApplyOutcome";
import type { StatusPillTone } from "../Feedback/StatusPill";

const pillOf = (
  state: ChainedApplyState,
): { tone: StatusPillTone; label: string } => {
  switch (state.kind) {
    case "applying":
      return {
        tone: "info",
        label: t({ id: "chainedOutcome.applying", message: "Applying…" }),
      };
    case "applied":
      return {
        tone: "success",
        label: t({ id: "chainedOutcome.applied", message: "Applied" }),
      };
    case "partial":
      return {
        tone: "warning",
        label: t({ id: "chainedOutcome.partial", message: "Partly applied" }),
      };
    case "unconfirmed":
      return {
        tone: "warning",
        label: t({
          id: "chainedOutcome.unconfirmed",
          message: "Not confirmed",
        }),
      };
    case "not_applied":
      return {
        tone: usersChoice(state.why) ? "muted" : "error",
        label: t({ id: "chainedOutcome.notApplied", message: "Not applied" }),
      };
  }
};

const changesMade = (count: number) =>
  t({
    id: "chainedOutcome.changesMade",
    message: plural(count, {
      one: "# change made",
      other: "# changes made",
    }),
  });

const undoSteps = (count: number) =>
  t({
    id: "chainedOutcome.undoSteps",
    message: plural(count, {
      one: "# undo step",
      other: "# undo steps",
    }),
  });

const notAppliedText = (why: ChainedApplyNotApplied): string => {
  switch (why) {
    case "denied":
      return t({
        id: "chainedOutcome.why.denied",
        message: "You denied this change. Nothing was changed.",
      });
    case "never_allowed":
      return t({
        id: "chainedOutcome.why.neverAllowed",
        message: "You chose “Never allow”. Nothing was changed.",
      });
    case "turned_off":
      return t({
        id: "chainedOutcome.why.turnedOff",
        message: "This kind of change is turned off. Nothing was changed.",
      });
    case "change_requested":
      return t({
        id: "chainedOutcome.why.changeRequested",
        message: "You asked for a different change. Nothing was changed.",
      });
    case "withdrawn":
      return t({
        id: "chainedOutcome.why.withdrawn",
        message: "You no longer allow these changes. Nothing was changed.",
      });
    case "stopped":
      return t({
        id: "chainedOutcome.why.stopped",
        message: "Stopped before anything was changed.",
      });
    case "busy":
      return t({
        id: "chainedOutcome.why.busy",
        message: "Another change was still being made. Nothing was changed.",
      });
    case "stale":
      return t({
        id: "chainedOutcome.why.stale",
        message:
          "The file changed after this change was checked. Nothing was changed.",
      });
    case "draft_lost":
      return t({
        id: "chainedOutcome.why.draftLost",
        message:
          "The Erato pane no longer had this change, for example after a reload. Nothing was changed.",
      });
    case "other_item":
      return t({
        id: "chainedOutcome.why.otherItem",
        message: "A different file is open now. Nothing was changed.",
      });
    case "unavailable":
      return t({
        id: "chainedOutcome.why.unavailable",
        message: "This change cannot be made here. Nothing was changed.",
      });
    case "failed":
      return t({
        id: "chainedOutcome.why.failed",
        message: "The change could not be made. Nothing was changed.",
      });
  }
};

const detailOf = (state: ChainedApplyState): string | undefined => {
  switch (state.kind) {
    case "applying":
      return undefined;
    case "applied":
      return [
        state.changed > 0 ? changesMade(state.changed) : "",
        state.undoSteps > 0 ? undoSteps(state.undoSteps) : "",
      ]
        .filter(Boolean)
        .join(" · ");
    case "partial": {
      const leftOut = state.leftOut;
      return [
        state.changed > 0 ? changesMade(state.changed) : "",
        leftOut > 0
          ? t({ id: "chainedOutcome.leftOut", message: `${leftOut} left out` })
          : "",
        state.undoSteps > 0 ? undoSteps(state.undoSteps) : "",
      ]
        .filter(Boolean)
        .join(" · ");
    }
    case "unconfirmed": {
      if (state.paneGone)
        return t({
          id: "chainedOutcome.paneGone",
          message:
            "The Erato pane was closed before Erato heard back. Check the file.",
        });
      const steps = state.undoSteps;
      return [
        t({
          id: "chainedOutcome.unconfirmedText",
          message: "It is not certain whether the change was made.",
        }),
        steps > 0
          ? t({
              id: "chainedOutcome.unconfirmedUndo",
              message: plural(steps, {
                one: "Undoing it takes # step.",
                other: "Undoing it takes # steps.",
              }),
            })
          : "",
      ]
        .filter(Boolean)
        .join(" ");
    }
    case "not_applied":
      return notAppliedText(state.why);
  }
};

// The approval's summary tells how to undo a change, which only holds for one that was made.
const showsSummary = (state: ChainedApplyState): boolean =>
  state.kind === "applying" ||
  state.kind === "applied" ||
  state.kind === "partial";

/**
 * What became of a change the server applied after the user's app accepted it, kept in the
 * message once its card is gone: the change's title and summary and the outcome.
 */
export function ChainedApplyOutcomeRow({
  outcome,
  messageId,
}: {
  outcome: ChainedApplyOutcome;
  /** The message the row is in, for a host's note read from the stored answer. */
  messageId?: string;
}) {
  const { title, summary, state } = outcome;
  const HostNote = componentRegistry.ChainedApplyOutcomeNote;
  const pill = pillOf(state);
  const detail = detailOf(state);
  const status = detail ? `${pill.label}. ${detail}` : pill.label;
  // Announced only when it changes, so a settled row in a past answer stays silent.
  const [shownFirst] = useState(status);
  return (
    <Card
      variant="surface"
      size="sm"
      className="my-2 min-w-0"
      bodyClassName="space-y-1"
      data-ui="chained-apply-outcome"
      data-testid="chained-apply-outcome"
      data-outcome={state.kind}
      data-why={state.kind === "not_applied" ? state.why : undefined}
    >
      <ChainedChangeHeading
        title={title}
        summary={showsSummary(state) ? summary : undefined}
        aside={<StatusPill tone={pill.tone}>{pill.label}</StatusPill>}
      />
      {detail ? (
        <p
          className="text-sm text-theme-fg-primary"
          data-testid="chained-apply-outcome-detail"
        >
          {detail}
        </p>
      ) : null}
      {HostNote && messageId ? (
        <HostNote messageId={messageId} outcome={outcome} />
      ) : null}
      <p role="status" className="sr-only">
        {status === shownFirst ? "" : status}
      </p>
    </Card>
  );
}
