import { describe, expect, it } from "vitest";

import {
  messageAttachmentFileIds,
  messageFileIds,
  toolCallFileIds,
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
    file("north", "north.pdf"),
    file("south", "south.pdf"),
    file("east", "east.pdf"),
    file("minutes", "minutes.docx"),
    file("invoice", "invoice.pdf"),
    file("contract", "contract.pdf"),
    file("scan", "scan.pdf"),
  ].map((item) => [item.id, item]),
);

const pointer = (fileId: string): Part => ({
  content_type: "text_file_pointer",
  file_upload_id: fileId,
});

const toolCall = (
  toolName: string,
  id: string,
  ...fileIds: string[]
): Part[] => [
  {
    content_type: "tool_use",
    tool_call_id: id,
    tool_name: toolName,
    status: "success",
    output: {
      result: { ok: true },
      files: fileIds.map((fileId) => ({
        fileReference: `erato-file://${fileId}`,
      })),
    },
  } as unknown as Part,
  ...fileIds.map(pointer),
];

const call = (id: string, ...fileIds: string[]): Part[] =>
  toolCall("render", id, ...fileIds);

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
      pointer("spec-1"),
      text("[Deck](erato-file://deck-2)"),
    );

    expect(messageAttachmentFileIds(message, filesById)).toEqual([
      "deck-2",
      "spec-1",
    ]);
  });

  const fetchedMail = (answer: string) =>
    assistant(
      {
        content_type: "tool_use",
        tool_call_id: "mail",
        tool_name: "read_sidecar_conversation",
        status: "success",
        output: {
          result: {},
          files: [
            { fileId: "invoice", filename: "invoice.pdf", text: "..." },
            {
              fileId: "contract",
              filename: "contract.pdf",
              fileReference: "erato-file://contract",
            },
            { fileId: "scan", filename: "scan.pdf", text: "..." },
          ],
        },
      } as unknown as Part,
      ...["invoice", "contract", "scan"].map(pointer),
      text(answer),
    );

  it.each([
    ["links none of them", "Three attachments arrived.", []],
    [
      "links one of them",
      "See [the invoice](erato-file://invoice).",
      ["invoice"],
    ],
  ])(
    "offers only the files a client tool fetched that the answer %s",
    (_label, answer, offered) => {
      const message = fetchedMail(answer);

      expect(messageAttachmentFileIds(message, filesById)).toEqual(offered);
      expect(toolCallFileIds(message.content).get("mail")).toEqual([
        "invoice",
        "contract",
        "scan",
      ]);
    },
  );

  const readDocument = (id: string, fileId: string): Part[] => [
    {
      content_type: "tool_use",
      tool_call_id: id,
      tool_name: "get_sidecar_document",
      status: "success",
      output: { result: {}, files: [{ fileId, filename: "notes.md" }] },
    } as unknown as Part,
    pointer(fileId),
  ];

  it("offers no file when the only one was fetched, and keeps it on its call", () => {
    const message = assistant(
      ...readDocument("read", "minutes"),
      text("The notes say the meeting moved."),
    );

    expect(messageAttachmentFileIds(message, filesById)).toEqual([]);
    expect(toolCallFileIds(message.content).get("read")).toEqual(["minutes"]);
  });

  it("offers a fetched file the answer links to", () => {
    const message = assistant(
      ...readDocument("read", "minutes"),
      text("Here are [the notes](erato-file://minutes)."),
    );

    expect(messageAttachmentFileIds(message, filesById)).toEqual(["minutes"]);
  });

  it("keeps offering a file a tool made when a client tool reads it back", () => {
    const message = assistant(
      ...call("make", "deck-1"),
      {
        content_type: "tool_use",
        tool_call_id: "reread",
        tool_name: "get_sidecar_document",
        status: "success",
        output: { files: [{ fileId: "deck-1" }] },
      } as unknown as Part,
      text("The deck is ready."),
    );

    expect(messageAttachmentFileIds(message, filesById)).toEqual(["deck-1"]);
  });

  it("does not keep a fetched file for a link in narration between calls", () => {
    const message = assistant(
      ...readDocument("read", "minutes"),
      text("Reading [the notes](erato-file://minutes) first."),
      ...readDocument("read-2", "invoice"),
      ...call("make", "deck-1"),
      text("The deck is ready."),
    );

    expect(messageAttachmentFileIds(message, filesById)).toEqual(["deck-1"]);
  });

  it("never collapses the files one call returned", () => {
    const message = assistant(
      ...call("a", "north", "south", "east"),
      text("The regional reports are ready."),
    );

    expect(messageAttachmentFileIds(message, filesById)).toEqual([
      "north",
      "south",
      "east",
    ]);
  });

  it("supersedes only across calls of one tool", () => {
    const message = assistant(
      ...toolCall("export_report", "a", "north"),
      ...toolCall("export_summary", "b", "south"),
      text("Both exports are ready."),
    );

    expect(messageAttachmentFileIds(message, filesById)).toEqual([
      "north",
      "south",
    ]);
  });

  it("counts only the answer's links, not those between calls", () => {
    const message = assistant(
      ...call("a", "deck-1"),
      text("A first draft: [deck](erato-file://deck-1). Refining it now."),
      ...call("b", "deck-2"),
      text("The deck is ready."),
    );

    expect(messageAttachmentFileIds(message, filesById)).toEqual(["deck-2"]);
  });

  it("counts no link in text before an approval stop", () => {
    const message = assistant(
      ...call("a", "deck-1"),
      ...call("b", "deck-2"),
      text("Shall I send [the deck](erato-file://deck-1)?"),
      { content_type: "tool_approval_request" } as unknown as Part,
    );

    expect(messageAttachmentFileIds(message, filesById)).toEqual(["deck-2"]);
  });

  it("lets a link speak only for the tool that returned the file", () => {
    const message = assistant(
      ...call("a", "deck-1"),
      ...call("b", "deck-2"),
      ...toolCall("write_minutes", "c", "minutes"),
      text("Here is [the deck](erato-file://deck-2)."),
    );

    expect(messageAttachmentFileIds(message, filesById)).toEqual([
      "deck-2",
      "minutes",
    ]);
  });

  it("offers a linked earlier version and every newer one of its kind", () => {
    const message = assistant(
      ...call("a", "deck-1"),
      ...call("b", "deck-2"),
      ...call("c", "deck-3"),
      text("I prefer [this version](erato-file://deck-2)."),
    );

    expect(messageAttachmentFileIds(message, filesById)).toEqual([
      "deck-2",
      "deck-3",
    ]);
  });

  it("supersedes a document a later call only echoes", () => {
    const message = assistant(
      ...call("a", "deck-1"),
      {
        content_type: "tool_use",
        tool_call_id: "b",
        tool_name: "render",
        status: "success",
        output: {
          source: "erato-file://deck-1",
          files: [{ fileReference: "erato-file://deck-2" }],
        },
      } as unknown as Part,
      pointer("deck-2"),
    );

    expect(messageAttachmentFileIds(message, filesById)).toEqual(["deck-2"]);
  });

  it("keeps the documents of a call without an id, which has no details", () => {
    const message = assistant(...call("", "deck-1"), ...call("b", "deck-2"));

    expect(messageAttachmentFileIds(message, filesById)).toEqual([
      "deck-1",
      "deck-2",
    ]);
  });

  it("keeps every upload of a user message", () => {
    const message: UiChatMessage = {
      ...assistant(pointer("x")),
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

describe("toolCallFileIds", () => {
  it("lists the documents each call returned, not those a later call echoes", () => {
    const [echo] = call("b", "deck-1");
    const content = [
      ...call("a", "deck-1", "spec-1"),
      echo,
      ...call("c", "deck-2"),
      ...call("", "deck-3"),
    ];

    expect([...toolCallFileIds(content)]).toEqual([
      ["a", ["deck-1", "spec-1"]],
      ["c", ["deck-2"]],
    ]);
  });
});
