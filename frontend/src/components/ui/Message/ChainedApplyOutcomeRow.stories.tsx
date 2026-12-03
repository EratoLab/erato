import { ChainedApplyOutcomeRow } from "./ChainedApplyOutcomeRow";

import type { ChainedApplyOutcome } from "./chainedApplyOutcome";
import type { Meta, StoryObj } from "@storybook/react";

const title = "Change “Quarterly review”";
const summary =
  "Tidy the agenda. Change 1 slide: on slide 3 set a table cell to “Forecast”. To undo: click on the slide, then press Ctrl+Z once.";

const outcome = (
  state: ChainedApplyOutcome["state"],
  callId: string,
): ChainedApplyOutcome => ({ callId, title, summary, state });

const meta = {
  title: "UI/Message/ChainedApplyOutcomeRow",
  component: ChainedApplyOutcomeRow,
  parameters: {
    layout: "padded",
    docs: {
      description: {
        component:
          "What became of a change the server applied after the user's app accepted it, " +
          "kept in the message once the approval card is gone. Shown for hosts that draw " +
          "no card of their own for the change.",
      },
    },
  },
  tags: ["autodocs"],
  decorators: [
    (Story) => (
      <div className="w-[360px] bg-theme-bg-primary p-4">
        <Story />
      </div>
    ),
  ],
  args: {
    outcome: outcome({ kind: "applied", changed: 1, undoSteps: 1 }, "a"),
  },
} satisfies Meta<typeof ChainedApplyOutcomeRow>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Applied: Story = {};

export const Denied: Story = {
  args: {
    outcome: outcome({ kind: "not_applied", why: "denied" }, "b"),
  },
};

/** Every outcome at the pane's width. */
export const AllOutcomes: Story = {
  render: () => (
    <div className="space-y-2">
      {(
        [
          { kind: "applying" },
          { kind: "applied", changed: 2, undoSteps: 1 },
          { kind: "partial", changed: 1, leftOut: 1, undoSteps: 1 },
          { kind: "unconfirmed", undoSteps: 1 },
          { kind: "unconfirmed", undoSteps: 0, paneGone: true },
          { kind: "not_applied", why: "denied" },
          { kind: "not_applied", why: "turned_off" },
          { kind: "not_applied", why: "stale" },
          { kind: "not_applied", why: "draft_lost" },
        ] satisfies ChainedApplyOutcome["state"][]
      ).map((state, index) => (
        <ChainedApplyOutcomeRow
          key={index}
          outcome={outcome(state, String(index))}
        />
      ))}
    </div>
  ),
};
