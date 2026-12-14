import { describe, expect, it } from "vitest";

import { chainedApplyOutcomesOf } from "./chainedApplyOutcome";

import type { ToolDecision } from "../Trace/Trace";
import type { ContentPart } from "@/lib/generated/v1betaApi/v1betaApiSchemas";

const SUBMIT = "m1:call_1";
const APPLY = "m1:call_1.apply";

const preview = {
  title: "Change “Quarterly review”",
  summary: "Tidy the agenda. Change 1 slide: delete slide 4 (“Backup”).",
};

/** The generated schema types JSON values as `void`, so fixtures are cast. */
const part = (value: Record<string, unknown>) => value as ContentPart;

const submission = (overrides: Record<string, unknown> = {}): ContentPart =>
  part({
    content_type: "tool_use",
    tool_call_id: SUBMIT,
    tool_name: "deck_submit_changes",
    status: "success",
    input: { intent: "Tidy the agenda" },
    output: {
      result: { draft_id: "draft-1", approval_preview: preview },
      apply: { call_id: APPLY },
    },
    ...overrides,
  });

const askedDisplay = {
  title: "Change “Quarterly review” (as asked)",
  description: "Tidy the agenda. Delete slide 4.",
};

const request = (): ContentPart =>
  part({
    content_type: "tool_approval_request",
    tool_call_id: APPLY,
    tool_name: "deck_apply_changes",
    mcp_server_id: "deck",
    input: {
      proposal_call_id: SUBMIT,
      draft_id: "draft-1",
      confirmation: null,
    },
    annotations: {
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
      readOnlyHint: false,
    },
    preset: "",
    allow_always: true,
    requested_at: "2026-12-02T10:00:00Z",
    kind: "client_tool",
    display: askedDisplay,
    approvals: [
      {
        approval_id: APPLY,
        tool_call_id: APPLY,
        tool_name: "deck_apply_changes",
        input: {},
        display: askedDisplay,
        follows: { proposal_call_id: SUBMIT, decide_on_screen: false },
        child: null,
      },
    ],
  });

const apply = (
  output: unknown,
  status: "success" | "error" | "in_progress" = "success",
): ContentPart =>
  part({
    content_type: "tool_use",
    tool_call_id: APPLY,
    tool_name: "deck_apply_changes",
    status,
    input: {
      proposal_call_id: SUBMIT,
      draft_id: "draft-1",
      confirmation: null,
    },
    output,
  });

const approved: ToolDecision = { status: "approved", alwaysAllow: false };
const denied: ToolDecision = {
  status: "denied",
  neverAllow: false,
  withdrawn: false,
};

const outcome = (
  content: ContentPart[],
  decisions: Record<string, ToolDecision> = {},
  hostCardCallIds?: ReadonlySet<string>,
) => chainedApplyOutcomesOf(content, decisions, hostCardCallIds).get(APPLY);

describe("chainedApplyOutcomesOf", () => {
  it("keeps what was asked and the applied result after Allow once", () => {
    expect(
      outcome(
        [
          submission(),
          request(),
          apply({
            result: {
              status: "applied",
              verified: true,
              changed: ["slide 4: deleted", "slide 5: moved from 6"],
              undo_steps: 1,
            },
          }),
        ],
        { [APPLY]: approved },
      ),
    ).toEqual({
      callId: APPLY,
      toolName: "deck_apply_changes",
      submissionCallId: SUBMIT,
      title: askedDisplay.title,
      summary: askedDisplay.description,
      state: { kind: "applied", changed: 2, undoSteps: 1 },
    });
  });

  it("keeps what an older request without approval items asked", () => {
    const older = part({ ...request(), approvals: null });
    expect(
      outcome([submission(), older, apply({ result: { status: "applied" } })], {
        [APPLY]: approved,
      })?.title,
    ).toBe(askedDisplay.title);
  });

  it("takes the receipt's preview for a change applied under Always", () => {
    expect(
      outcome([submission(), apply({ result: { status: "applied" } })]),
    ).toEqual({
      callId: APPLY,
      toolName: "deck_apply_changes",
      submissionCallId: SUBMIT,
      title: preview.title,
      summary: preview.summary,
      state: { kind: "applied", changed: 0, undoSteps: 0 },
    });
  });

  it.each([
    [denied, "denied"],
    [{ ...denied, neverAllow: true }, "never_allowed"],
    [{ ...denied, changeRequested: true }, "change_requested"],
    [{ ...denied, withdrawn: true }, "withdrawn"],
  ] as const)("says the user's decision %#", (decision, why) => {
    expect(
      outcome(
        [
          submission(),
          request(),
          apply(
            { status: "rejected", error: "The user denied this tool call." },
            "error",
          ),
        ],
        { [APPLY]: decision },
      )?.state,
    ).toEqual({ kind: "not_applied", why });
  });

  it("names a change refused under a saved Never allow", () => {
    expect(
      outcome([
        submission(),
        apply({ status: "rejected", error: "The user has disabled…" }, "error"),
      ])?.state,
    ).toEqual({ kind: "not_applied", why: "turned_off" });
  });

  it("has nothing to say while the card waits or asks again on screen", () => {
    expect(outcome([submission(), request()])).toBeUndefined();
    expect(
      outcome(
        [
          submission(),
          request(),
          apply({ result: { status: "needs_decision" } }),
          request(),
        ],
        { [APPLY]: approved },
      ),
    ).toBeUndefined();
    expect(
      outcome([submission(), request(), apply(null, "in_progress")]),
    ).toBeUndefined();
  });

  it("shows a running apply once it was allowed or needed no card", () => {
    expect(
      outcome([submission(), request(), apply(null, "in_progress")], {
        [APPLY]: approved,
      })?.state,
    ).toEqual({ kind: "applying" });
    expect(outcome([submission(), apply(null, "in_progress")])?.state).toEqual({
      kind: "applying",
    });
  });

  it.each([
    [
      {
        status: "partial",
        changed: ["a"],
        left_out: ["b", "c"],
        undo_steps: 2,
      },
      { kind: "partial", changed: 1, leftOut: 2, undoSteps: 2 },
    ],
    // A host that counts its changes as its card does: the stated counts, not the lists.
    [
      {
        status: "applied",
        changed: ["slide 3: 2 cells", "slide 5: moved"],
        changes_made: 7,
        undo_steps: 1,
      },
      { kind: "applied", changed: 7, undoSteps: 1 },
    ],
    [
      {
        status: "partial",
        changed: ["slide 3: 2 cells"],
        left_out: ["slide 5: not moved"],
        changes_made: 5,
        changes_left_out: 2,
        undo_steps: 1,
      },
      { kind: "partial", changed: 5, leftOut: 2, undoSteps: 1 },
    ],
    [
      { status: "applied", changed: ["a"], changes_made: -1, undo_steps: 1 },
      { kind: "applied", changed: 1, undoSteps: 1 },
    ],
    [
      { status: "unconfirmed", undo_steps: 1 },
      { kind: "unconfirmed", undoSteps: 1 },
    ],
    [
      { status: "stale", reason: "deck_changed" },
      { kind: "not_applied", why: "stale" },
    ],
    [
      { status: "stale", reason: "draft_lost" },
      { kind: "not_applied", why: "draft_lost" },
    ],
    [
      { status: "unavailable", reason: "pane_gone" },
      { kind: "unconfirmed", undoSteps: 0, paneGone: true },
    ],
    [
      { status: "unavailable", reason: "other_document" },
      { kind: "not_applied", why: "other_item" },
    ],
    [
      { status: "unavailable", reason: "inclusion_off" },
      { kind: "not_applied", why: "unavailable" },
    ],
    [
      { status: "failed", reason: "stopped" },
      { kind: "not_applied", why: "stopped" },
    ],
    [
      { status: "failed", reason: "busy" },
      { kind: "not_applied", why: "busy" },
    ],
    [
      { status: "failed", reason: "needs_decision_again" },
      { kind: "not_applied", why: "failed" },
    ],
    [{ status: "made_up" }, { kind: "not_applied", why: "failed" }],
  ])("reads the host's result %j", (result, state) => {
    expect(outcome([submission(), apply({ result })], {})?.state).toEqual(
      state,
    );
  });

  it.each([
    ["pane_gone", { kind: "unconfirmed", undoSteps: 0, paneGone: true }],
    ["aborted", { kind: "not_applied", why: "stopped" }],
    ["context_unavailable", { kind: "not_applied", why: "unavailable" }],
    ["scope_changed", { kind: "not_applied", why: "stale" }],
    ["timeout", { kind: "unconfirmed", undoSteps: 0 }],
  ])("reads the server's own end of the call: %s", (reason, state) => {
    expect(
      outcome(
        [submission(), apply({ status: "cancelled", reason }, "error")],
        {},
      )?.state,
    ).toEqual(state);
  });

  it("does not claim nothing changed when the pane went away after Allow", () => {
    expect(
      outcome(
        [
          submission(),
          request(),
          apply({ status: "cancelled", reason: "pane_gone" }, "error"),
        ],
        { [APPLY]: approved },
      )?.state,
    ).toEqual({ kind: "unconfirmed", undoSteps: 0, paneGone: true });
  });

  it("reads a call no client could run as not made here", () => {
    expect(
      outcome([
        submission(),
        apply(
          { status: "error", error: "Client tool execution is unavailable." },
          "error",
        ),
      ])?.state,
    ).toEqual({ kind: "not_applied", why: "unavailable" });
  });

  it("leaves a change to the host that draws its own card for it", () => {
    const content = [submission(), apply({ result: { status: "applied" } })];
    expect(outcome(content, {}, new Set([SUBMIT]))).toBeUndefined();
    expect(outcome(content, {}, new Set(["another"]))).toBeDefined();
  });

  it("leaves a proposed action to the answer's own block", () => {
    expect(
      outcome([
        submission({
          tool_name: "propose_client_action",
          output: { status: "proposed", apply: { call_id: APPLY } },
        }),
        apply({ result: { status: "applied" } }),
      ]),
    ).toBeUndefined();
  });

  it("cleans the receipt's text and falls back to the call's own name", () => {
    const override = String.fromCodePoint(0x202e);
    const cleaned = outcome([
      submission({
        output: {
          result: {
            approval_preview: { title: `Change${override} “Deck”`, summary: 4 },
          },
          apply: { call_id: APPLY },
        },
      }),
      apply({ result: { status: "applied" } }),
    ]);
    expect(cleaned?.title).toBe("Change “Deck”");
    expect(cleaned).not.toHaveProperty("summary");
    const long = outcome([
      submission({
        output: {
          result: { approval_preview: { summary: "x".repeat(4_001) } },
          apply: { call_id: APPLY },
        },
      }),
      apply({ result: { status: "applied" } }),
    ])?.summary;
    expect(long).toBe(`${"x".repeat(4_000)}…`);
    expect(
      outcome([
        submission({ output: { apply: { call_id: APPLY } } }),
        apply({ result: { status: "applied" } }),
      ])?.title,
    ).toBe("deck_apply_changes");
  });
});
