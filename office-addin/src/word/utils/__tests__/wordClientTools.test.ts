import { afterEach, describe, expect, it, vi } from "vitest";

import { registerWordClientTools } from "../wordClientTools";
import {
  wordDocumentReadSession,
  WORD_READ_TOOL,
} from "../wordDocumentReadTool";

import type {
  ClientToolExecutor,
  ClientToolExecutorOptions,
} from "@erato/frontend/library";

const mocks = vi.hoisted(() => ({
  registered: [] as {
    name: string;
    executor: ClientToolExecutor;
    isAvailable?: () => boolean;
    options?: ClientToolExecutorOptions;
  }[],
}));
vi.mock("@erato/frontend/library", async () => {
  const mock = await import("../../../test/helpers/eratoLibraryMock");
  return mock.createEratoLibraryMock({
    registerClientToolExecutor: (
      name: string,
      executor: ClientToolExecutor,
      isAvailable?: () => boolean,
      options?: ClientToolExecutorOptions,
    ) => {
      mocks.registered.push({ name, executor, isAvailable, options });
      return () => {};
    },
  });
});

afterEach(() => {
  mocks.registered.length = 0;
  vi.restoreAllMocks();
});

const grant = {
  ownerChatId: "owner-chat",
  ownerMessageId: "owner-message",
  requestingChatId: "task-chat",
  requestingMessageId: "task-message",
  contextRef: "snapshot",
};
const task = {
  toolCallId: "c",
  chatId: "task-chat",
  messageId: "task-message",
};

describe("Word client tool registration", () => {
  it("lets only the document read take delegated tasks' calls, and registers it last", () => {
    registerWordClientTools({
      readEnabled: () => true,
      bindingIdentity: () => "identity",
    });
    const read = mocks.registered.at(-1)!;
    expect(read.name).toBe(WORD_READ_TOOL);
    expect(read.options).toMatchObject({
      acceptsGrantCalls: true,
      checksApprovalScope: expect.any(Function),
      anchorsApprovalScope: expect.any(Function),
    });
    expect(
      mocks.registered
        .slice(0, -1)
        .map(({ name, options }) => [name, !!options?.acceptsGrantCalls]),
    ).toEqual([
      ["word_read_comments", false],
      ["word_submit_comment_changes", false],
      ["submit_document_plan", false],
      ["plan_document_sections", false],
      ["write_document_section", false],
      ["apply_document_plan", false],
      ["read_revisions", false],
      ["submit_revision_changes", false],
      ["apply_revision_changes", false],
      ["submit_template", false],
      ["apply_template", false],
      ["apply_comment_changes", false],
      ["replace_selection", false],
      ["insert_at_cursor", false],
      ["apply_edits", false],
    ]);
  });

  it("offers a plan's apply only with the document included, a comment change's always", () => {
    registerWordClientTools({
      readEnabled: () => false,
      bindingIdentity: () => undefined,
    });
    const offered = (name: string) => {
      const tool = mocks.registered.find((entry) => entry.name === name)!;
      return tool.isAvailable?.() ?? true;
    };
    expect(offered("apply_document_plan")).toBe(false);
    expect(offered("apply_template")).toBe(false);
    expect(offered("apply_comment_changes")).toBe(true);
  });

  it("refuses a task's call as capture-unavailable while document inclusion is off, without reading", async () => {
    const execute = vi.spyOn(wordDocumentReadSession, "execute");
    registerWordClientTools({
      readEnabled: () => false,
      bindingIdentity: () => undefined,
    });
    const read = mocks.registered.at(-1)!.executor;
    expect(await read({}, task)).toEqual({
      ok: false,
      error: "Document inclusion is off.",
    });
    expect(await read({}, { ...task, hostGrant: grant })).toMatchObject({
      ok: false,
      validationErrors: [{ code: "capture-unavailable" }],
      submissionFeedback: { terminal: true },
    });
    expect(execute).not.toHaveBeenCalled();
  });
});
