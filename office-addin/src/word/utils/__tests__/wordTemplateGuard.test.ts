import { beforeEach, describe, expect, it } from "vitest";

import { createWordDocumentSubmissionExecutor } from "../wordDocumentSubmission";
import {
  forgetWordTemplateSteps,
  noteWordTemplateStep,
  wordDirectFontPaths,
  wordSubmissionAllowances,
  wordTemplateImitationRefusal,
} from "../wordTemplateGuard";

import type { WordDocumentReadSession } from "../wordDocumentReadTool";
import type { ClientToolExecutionResult } from "@erato/frontend/library";

const errorsOf = (result: ClientToolExecutionResult | undefined) =>
  (
    result as
      | { validationErrors?: { code: string; path: string }[] }
      | undefined
  )?.validationErrors;

const imitating = {
  snapshot: "s-1",
  readToken: "r-1",
  scoped_edit: {
    body: [
      {
        type: "heading",
        level: 1,
        text: "Fictive Project",
        format: {
          font: { fontFamily: "Fictive Serif", fontSize: 18, color: "1F3864" },
        },
      },
      {
        type: "paragraph",
        text: "Body",
        runs: [{ text: "Body", bold: true, color: "333333" }],
      },
      {
        type: "table",
        format: { borders: { color: "000000" } },
        rows: [],
      },
    ],
  },
};

beforeEach(() => forgetWordTemplateSteps());

describe("direct font paths", () => {
  it("finds fonts on blocks and runs, not table borders", () => {
    expect(wordDirectFontPaths(imitating)).toEqual([
      "/scoped_edit/body/0/format/font/fontFamily",
      "/scoped_edit/body/0/format/font/fontSize",
      "/scoped_edit/body/0/format/font/color",
      "/scoped_edit/body/1/runs/0/color",
    ]);
    expect(
      wordDirectFontPaths({
        body: [
          { type: "paragraph", text: "x", runs: [{ text: "x", bold: true }] },
        ],
      }),
    ).toEqual([]);
  });
});

describe("allow", () => {
  it("is split off the submission and checked", () => {
    expect(
      wordSubmissionAllowances({ snapshot: "s", allow: ["direct-format"] }),
    ).toEqual({
      input: { snapshot: "s" },
      allow: ["direct-format"],
    });
    expect(wordSubmissionAllowances({ snapshot: "s" })).toEqual({
      input: { snapshot: "s" },
      allow: [],
    });
    expect(
      "refusal" in wordSubmissionAllowances({ allow: ["everything"] }),
    ).toBe(true);
  });
});

describe("the imitation guard", () => {
  it("lets direct fonts through in a chat without a template step", () => {
    expect(
      wordTemplateImitationRefusal(imitating, "chat-1", []),
    ).toBeUndefined();
  });

  it("refuses direct fonts after a template step, unless the user asked for them", () => {
    noteWordTemplateStep("chat-1");
    const refusal = wordTemplateImitationRefusal(imitating, "chat-1", []);
    expect(refusal?.ok).toBe(false);
    expect(errorsOf(refusal)?.[0]).toMatchObject({
      code: "template_direct_format",
      path: "/scoped_edit/body/0/format/font/fontFamily",
    });
    expect(
      wordTemplateImitationRefusal(imitating, "chat-1", ["direct-format"]),
    ).toBeUndefined();
    expect(
      wordTemplateImitationRefusal(imitating, "chat-2", []),
    ).toBeUndefined();
  });

  it("runs before the plan is read, in the document submission", async () => {
    noteWordTemplateStep("chat-1");
    const submit = createWordDocumentSubmissionExecutor(
      {} as WordDocumentReadSession,
    );
    const answer = await submit(imitating, {
      toolCallId: "call-1",
      messageId: "message-1",
      chatId: "chat-1",
    });
    expect(answer.ok).toBe(false);
    expect(errorsOf(answer)?.[0].code).toBe("template_direct_format");
    const unknown = await submit(
      { ...imitating, allow: ["all"] },
      {
        toolCallId: "call-2",
        messageId: "message-1",
        chatId: "chat-1",
      },
    );
    expect(errorsOf(unknown)?.[0].code).toBe("allow-unknown");
  });
});
