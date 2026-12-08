import { describe, expect, it } from "vitest";

import { nothingToApplyCallsOf } from "./nothingToApply";

import type { ContentPart } from "@/lib/generated/v1betaApi/v1betaApiSchemas";

const SUBMIT = "m1:call_1";

/** The generated schema types JSON values as `void`, so fixtures are cast. */
const submission = (overrides: Record<string, unknown>): ContentPart => {
  const part: Record<string, unknown> = {
    content_type: "tool_use",
    tool_call_id: SUBMIT,
    tool_name: "deck_submit_changes",
    status: "success",
    input: { intent: "Rename the programme" },
    ...overrides,
  };
  return part as ContentPart;
};

const receipt = {
  nothing_to_apply: true,
  flags: [{ kind: "speaker_notes", slide: 3, proposed: "Close early." }],
};

describe("nothingToApplyCallsOf", () => {
  it("lists an accepted submission that stages nothing", () => {
    const output = { result: receipt, submission: { status: "accepted" } };
    expect(nothingToApplyCallsOf([submission({ output })])).toEqual([
      { callId: SUBMIT, toolName: "deck_submit_changes", output },
    ]);
  });

  it("leaves out staged changes, retries, failed calls and anything but a literal true", () => {
    expect(
      nothingToApplyCallsOf([
        submission({
          output: {
            result: { draft_id: "draft-1" },
            submission: { status: "accepted" },
            apply: { call_id: `${SUBMIT}.apply` },
          },
        }),
        submission({
          tool_call_id: "m1:call_2",
          output: { result: receipt, submission: { status: "retry" } },
        }),
        submission({
          tool_call_id: "m1:call_3",
          output: {
            result: { ...receipt, nothing_to_apply: "true" },
            submission: { status: "accepted" },
          },
        }),
        submission({
          tool_call_id: "m1:call_4",
          status: "error",
          output: { result: receipt, submission: { status: "accepted" } },
        }),
      ]),
    ).toEqual([]);
  });
});
