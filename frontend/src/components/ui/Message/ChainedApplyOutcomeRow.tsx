import { plural, t } from "@lingui/core/macro";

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
    case "pane_gone":
      return t({
        id: "chainedOutcome.why.paneGone",
        message: "The Erato pane was closed before the change was made.",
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

/**
 * What became of a change the server applied after the user's app accepted it, kept in the
 * message once its card is gone: the change's title and summary and the outcome.
 */
export function ChainedApplyOutcomeRow({
  outcome,
}: {
  outcome: ChainedApplyOutcome;
}) {
  const { title, summary, state } = outcome;
  const pill = pillOf(state);
  const detail = detailOf(state);
  return (
    <Card
      variant="surface"
      size="sm"
      as="section"
      aria-label={title}
      className="my-2 min-w-0"
      bodyClassName="space-y-1"
      data-ui="chained-apply-outcome"
      data-testid="chained-apply-outcome"
      data-outcome={state.kind}
      data-why={state.kind === "not_applied" ? state.why : undefined}
    >
      <div className="flex flex-wrap items-start justify-between gap-x-2 gap-y-1">
        <p
          dir="auto"
          className="min-w-0 text-sm font-medium text-theme-fg-primary [overflow-wrap:anywhere]"
        >
          {title}
        </p>
        <span aria-live="polite" className="inline-flex">
          <StatusPill tone={pill.tone}>{pill.label}</StatusPill>
        </span>
      </div>
      {summary ? (
        <p
          dir="auto"
          className="text-sm text-theme-fg-secondary [overflow-wrap:anywhere]"
        >
          {summary}
        </p>
      ) : null}
      {detail ? (
        <p
          className="text-sm text-theme-fg-primary"
          data-testid="chained-apply-outcome-detail"
        >
          {detail}
        </p>
      ) : null}
    </Card>
  );
}
