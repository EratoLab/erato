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
      filesNotice: "These files stay with this tool call.",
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

  it("offers nothing a tool returned when the answer links none", () => {
    const message = assistant(
      ...call("a", "deck-1", "spec-1"),
      ...call("b", "deck-2"),
      text("The deck is ready."),
    );

    expect(messageAttachmentFileIds(message, filesById)).toEqual([]);
    expect(toolCallFileIds(message.content).get("b")).toEqual(["deck-2"]);
  });

  it("offers files in the order the answer links them", () => {
    const message = assistant(
      ...call("a", "north", "south", "east"),
      text("[East](erato-file://east) and [north](erato-file://north)."),
    );

    expect(messageAttachmentFileIds(message, filesById)).toEqual([
      "east",
      "north",
    ]);
  });

  it("offers a document no call names, since it has no other place", () => {
    const message = assistant(
      ...call("a", "deck-1"),
      pointer("spec-1"),
      text("The deck is ready."),
    );

    expect(messageAttachmentFileIds(message, filesById)).toEqual(["spec-1"]);
  });

  it("offers the documents of a call without an id, which has no details", () => {
    const message = assistant(...call("", "deck-1"), ...call("b", "deck-2"));

    expect(messageAttachmentFileIds(message, filesById)).toEqual(["deck-1"]);
  });

  const fetchedMail = (answer: string) =>
    assistant(
      {
        content_type: "tool_use",
        tool_call_id: "mail",
        tool_name: "get_sidecar_document",
        status: "success",
        output: {
          result: {},
          files: ["invoice", "contract", "scan"].map((fileId) => ({
            fileId,
            filename: `${fileId}.pdf`,
            fileReference: `erato-file://${fileId}`,
          })),
          filesNotice: "These files stay with this tool call.",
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
  ])("offers the fetched files the answer %s", (_label, answer, offered) => {
    const message = fetchedMail(answer);

    expect(messageAttachmentFileIds(message, filesById)).toEqual(offered);
    expect(toolCallFileIds(message.content).get("mail")).toEqual([
      "invoice",
      "contract",
      "scan",
    ]);
  });

  it("does not count a link in narration between calls", () => {
    const message = assistant(
      ...call("a", "minutes"),
      text("Opening [the minutes](erato-file://minutes) first."),
      ...call("b", "deck-1"),
      text("The deck is ready."),
    );

    expect(messageAttachmentFileIds(message, filesById)).toEqual([]);
  });

  it("offers what a call stored before the rule returned", () => {
    const message = assistant(
      {
        content_type: "tool_use",
        tool_call_id: "old",
        tool_name: "render",
        status: "success",
        output: { files: [{ fileReference: "erato-file://deck-1" }] },
      } as unknown as Part,
      pointer("deck-1"),
      text("The deck is ready."),
    );

    expect(messageAttachmentFileIds(message, filesById)).toEqual(["deck-1"]);
  });

  it("does not offer a file the answer only cites as a source", () => {
    const message = assistant(
      ...call("a", "minutes", "invoice", "contract"),
      text(
        [
          "The meeting moved[^1]. Here is [the invoice](erato-file://invoice).",
          "",
          "[^1]: [Minutes](erato-file://minutes),",
          "see [the contract](erato-file://contract)",
        ].join("\n"),
      ),
    );

    expect(messageAttachmentFileIds(message, filesById)).toEqual(["invoice"]);
  });

  it("does not offer an image the answer shows in place", () => {
    const message = assistant(
      ...call("a", "scan"),
      text("![Scan](erato-file://scan)"),
    );

    expect(messageAttachmentFileIds(message, filesById)).toEqual([]);
  });

  it("does not offer a file the answer cites at a place inside it", () => {
    const message = assistant(
      ...call("a", "minutes"),
      text(
        "Max agreed [3](erato-file://minutes#msg=3), see page [2](erato-file://minutes#page=2) and [4](erato-file://minutes?page=4).",
      ),
    );

    expect(messageAttachmentFileIds(message, filesById)).toEqual([]);
  });

  it("does not offer a reference the answer only quotes as code", () => {
    const message = assistant(
      ...call("a", "minutes", "invoice", "contract", "scan"),
      text(
        [
          "Use `erato-file://minutes` as the argument:",
          "```",
          "[x](erato-file://invoice)",
          "```js",
          "```",
          "",
          "    [y](erato-file://contract)",
          "",
          "Here is [the scan][1].",
          "",
          "[1]: erato-file://scan",
        ].join("\n"),
      ),
    );

    expect(messageAttachmentFileIds(message, filesById)).toEqual(["scan"]);
  });

  it("offers a download link beside an embed of the same file", () => {
    const message = assistant(
      ...call("a", "scan"),
      text("![Scan](erato-file://scan) [Download](erato-file://scan)"),
    );

    expect(messageAttachmentFileIds(message, filesById)).toEqual(["scan"]);
  });

  it("never offers an image, which shows in place", () => {
    const message = assistant(
      ...call("a", "chart"),
      text("Here is [the chart](erato-file://chart)."),
    );

    expect(
      messageAttachmentFileIds(message, {
        ...filesById,
        chart: file("chart", "chart.png"),
      }),
    ).toEqual([]);
  });

  it("offers a bare reference without the punctuation after it", () => {
    const message = assistant(
      ...call("a", "minutes"),
      text("Saved as erato-file://minutes."),
    );

    expect(messageAttachmentFileIds(message, filesById)).toEqual(["minutes"]);
  });

  it("does not offer an upload or an earlier file, which a link only refers to", () => {
    const message = assistant(
      text("From [your deck](erato-file://deck-2) I took the dates."),
    );

    expect(messageAttachmentFileIds(message, filesById)).toEqual([]);
  });

  it("does not offer a link to a file the chat does not know", () => {
    const message = assistant(text("[Gone](erato-file://unknown)"));

    expect(messageAttachmentFileIds(message, filesById)).toEqual([]);
  });

  it("keeps every upload of a user message", () => {
    const message: UiChatMessage = {
      ...assistant(pointer("x"), text("[x](erato-file://deck-1)")),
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
