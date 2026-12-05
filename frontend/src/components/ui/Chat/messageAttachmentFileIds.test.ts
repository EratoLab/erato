import { describe, expect, it } from "vitest";

import {
  messageAttachmentFileIds,
  messageFileIds,
} from "./messageAttachmentFileIds";

import type { FileUploadItem } from "@/lib/generated/v1betaApi/v1betaApiSchemas";
import type { UiChatMessage } from "@/utils/adapters/messageAdapter";

type Part = UiChatMessage["content"][number];

const file = (id: string, filename: string): FileUploadItem => ({
  id,
  filename,
  download_url: `https://files.example/${id}`,
  file_capability: {} as FileUploadItem["file_capability"],
  file_contents_unavailable_missing_permissions: false,
  is_sharepoint_file: false,
});

const filesById = Object.fromEntries(
  [
    file("deck-1", "deck.pptx"),
    file("deck-2", "deck.pptx"),
    file("deck-3", "deck-final.pptx"),
    file("spec-1", "spec.json"),
    file("spec-2", "spec.json"),
    file("notes", "README"),
  ].map((item) => [item.id, item]),
);

const call = (id: string, ...fileIds: string[]): Part[] => [
  {
    content_type: "tool_use",
    tool_call_id: id,
    tool_name: "render",
    status: "success",
    output: {
      result: { ok: true },
      files: fileIds.map((fileId) => ({
        fileReference: `erato-file://${fileId}`,
      })),
    },
  } as unknown as Part,
  ...fileIds.map(
    (fileId): Part => ({
      content_type: "text_file_pointer",
      file_upload_id: fileId,
    }),
  ),
];

const assistant = (...content: Part[]): UiChatMessage => ({
  id: "reply",
  content,
  role: "assistant",
  sender: "assistant",
  authorId: "assistant",
  createdAt: "2026-12-05T10:00:00Z",
  status: "complete",
});

const text = (value: string): Part => ({ content_type: "text", text: value });

describe("messageAttachmentFileIds", () => {
  it("offers the documents the answer links to", () => {
    const message = assistant(
      ...call("a", "deck-1", "spec-1"),
      ...call("b", "deck-2", "spec-2"),
      ...call("c", "deck-3"),
      text("Here is [the deck](erato-file://deck-3)."),
    );

    expect(messageAttachmentFileIds(message, filesById)).toEqual(["deck-3"]);
  });

  it("offers the last document of each kind when the answer links none", () => {
    const message = assistant(
      ...call("a", "deck-1", "spec-1"),
      ...call("b", "deck-2", "spec-2"),
      ...call("c", "deck-3"),
      ...call("d", "notes"),
      text("The deck is ready."),
    );

    expect(messageAttachmentFileIds(message, filesById)).toEqual([
      "spec-2",
      "deck-3",
      "notes",
    ]);
  });

  it("falls back to the kinds when the answer links only something else", () => {
    const message = assistant(
      ...call("a", "deck-1"),
      ...call("b", "deck-2"),
      text(
        "![preview](erato-file://preview-png) and [your upload](erato-file://upload)",
      ),
    );

    expect(messageAttachmentFileIds(message, filesById)).toEqual(["deck-2"]);
  });

  it("keeps a document whose kind is not known yet", () => {
    const message = assistant(
      ...call("a", "deck-1"),
      ...call("b", "unresolved"),
      ...call("c", "deck-2"),
    );

    expect(messageAttachmentFileIds(message, filesById)).toEqual([
      "unresolved",
      "deck-2",
    ]);
  });

  it("keeps a document no call names, since it has no other place", () => {
    const message = assistant(
      ...call("a", "deck-1"),
      ...call("b", "deck-2"),
      { content_type: "text_file_pointer", file_upload_id: "spec-1" },
      text("[Deck](erato-file://deck-2)"),
    );

    expect(messageAttachmentFileIds(message, filesById)).toEqual([
      "deck-2",
      "spec-1",
    ]);
  });

  it("counts a client tool's file list, which names files by id", () => {
    const message = assistant(
      {
        content_type: "tool_use",
        tool_call_id: "client",
        tool_name: "client_tool",
        status: "success",
        output: { result: {}, files: [{ fileId: "spec-1" }] },
      } as unknown as Part,
      { content_type: "text_file_pointer", file_upload_id: "spec-1" },
      ...call("b", "spec-2"),
    );

    expect(messageAttachmentFileIds(message, filesById)).toEqual(["spec-2"]);
  });

  it("keeps every upload of a user message", () => {
    const message: UiChatMessage = {
      ...assistant({ content_type: "text_file_pointer", file_upload_id: "x" }),
      role: "user",
      sender: "user",
      input_files_ids: ["deck-1", "deck-2"],
    };

    expect(messageAttachmentFileIds(message, filesById)).toEqual([
      "deck-1",
      "deck-2",
    ]);
  });
});

describe("messageFileIds", () => {
  it("names every document, offered or not, so links to any of them resolve", () => {
    const message = assistant(
      ...call("a", "deck-1"),
      ...call("b", "deck-2"),
      text("[Deck](erato-file://deck-2)"),
    );

    expect(messageFileIds(message)).toEqual(["deck-1", "deck-2"]);
  });
});
