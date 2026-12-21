import { fromMarkdown } from "mdast-util-from-markdown";
import { gfmFromMarkdown } from "mdast-util-gfm";
import { gfm } from "micromark-extension-gfm";

import { isRecord } from "@/lib/toolCallGist/serverText";
import {
  ERATO_FILE_URL_REGEX,
  eratoFileIdOf,
  fileIdsNamedIn,
} from "@/utils/file/eratoFileLinks";
import { isImageFile } from "@/utils/file/fileTypeUtils";

import type { FileUploadItem } from "@/lib/generated/v1betaApi/v1betaApiSchemas";
import type { UiChatMessage } from "@/utils/adapters/messageAdapter";
import type { Nodes } from "mdast";

type ContentPart = UiChatMessage["content"][number];

const pointerIds = (content: readonly ContentPart[]): string[] => [
  ...new Set(
    content.flatMap((part) =>
      part.content_type === "text_file_pointer" ? [part.file_upload_id] : [],
    ),
  ),
];

/**
 * An assistant message carries the documents its generation produced as
 * `text_file_pointer` parts rather than in `input_files_ids`. The pointer half
 * is assistant-only: on a user message a pointer echoes an upload that
 * `input_files_ids` already names.
 */
const generatedDocumentIds = (message: UiChatMessage): string[] =>
  message.role === "user" ? [] : pointerIds(message.content);

/**
 * Every file a message carries, offered or not, so that a link to any of them
 * resolves.
 */
export const messageFileIds = (message: UiChatMessage): string[] => [
  ...new Set([
    ...(message.input_files_ids ?? []),
    ...generatedDocumentIds(message),
  ]),
];

/** The documents each call returned, by its tool call id. */
export const toolCallFileIds = (
  content: readonly ContentPart[],
): Map<string, string[]> => {
  const byCall = new Map<string, string[]>();
  const documents = new Set(pointerIds(content));
  if (documents.size === 0) {
    return byCall;
  }
  const mentioned = new Set<string>();
  for (const part of content) {
    if (part.content_type !== "tool_use") continue;
    const returned: string[] = [];
    for (const fileId of fileIdsNamedIn(part.output, documents)) {
      if (mentioned.has(fileId)) continue;
      mentioned.add(fileId);
      returned.push(fileId);
    }
    if (part.tool_call_id && returned.length > 0) {
      byCall.set(part.tool_call_id, [
        ...(byCall.get(part.tool_call_id) ?? []),
        ...returned,
      ]);
    }
  }
  return byCall;
};

/**
 * A file-producing call tells the model how a file reaches the user beside
 * the files it lists. Only then are its files work files that an answer
 * offers by linking; a call stored before that rule offers what it returned.
 */
// eslint-disable-next-line lingui/no-unlocalized-strings
const FILES_NOTICE = "filesNotice";

const keptByCalls = (
  content: readonly ContentPart[],
  documents: ReadonlySet<string>,
): Set<string> =>
  new Set(
    content.flatMap((part) =>
      part.content_type === "tool_use" &&
      part.tool_call_id &&
      isRecord(part.output) &&
      FILES_NOTICE in part.output
        ? fileIdsNamedIn(part.output, documents)
        : [],
    ),
  );

/** Text after the last tool step: links in narration between calls are work. */
const answerTexts = (content: readonly ContentPart[]): string[] => {
  const lastCall = content.findLastIndex(
    (part) => part.content_type === "tool_use",
  );
  return content
    .slice(lastCall + 1)
    .flatMap((part) => (part.content_type === "text" ? [part.text] : []));
};

/* eslint-disable lingui/no-unlocalized-strings -- mdast node types */
const CITES_OR_QUOTES = new Set<Nodes["type"]>([
  "code",
  "definition",
  "footnoteDefinition",
  "html",
  "image",
  "imageReference",
  "inlineCode",
]);
/* eslint-enable lingui/no-unlocalized-strings */

const TRAILING_PUNCTUATION = /[.,;:!>]+$/;

/**
 * A link offers a file when it hands over the whole file. A footnote or a
 * link to a place in a file (`#page=`, `?page=`, `#msg=`) cites it as a
 * source, an image embed shows it in place, and code only quotes a reference.
 */
const linkedInText = (text: string): string[] => {
  if (!text.includes("erato-file:")) return [];
  const tree = fromMarkdown(text, {
    extensions: [gfm()],
    mdastExtensions: [gfmFromMarkdown()],
  });
  const definitions = new Map<string, string>();
  const urls: string[] = [];
  const visit = (node: Nodes, collect: (node: Nodes) => boolean) => {
    if (collect(node) || !("children" in node)) return;
    for (const child of node.children) visit(child, collect);
  };
  visit(tree, (node) => {
    if (node.type === "definition") definitions.set(node.identifier, node.url);
    return node.type === "footnoteDefinition";
  });
  visit(tree, (node) => {
    switch (node.type) {
      case "link":
        urls.push(node.url);
        return true;
      case "linkReference": {
        const url = definitions.get(node.identifier);
        if (url) urls.push(url);
        return true;
      }
      case "text":
        for (const [match] of node.value.matchAll(ERATO_FILE_URL_REGEX)) {
          urls.push(match.replace(TRAILING_PUNCTUATION, ""));
        }
        return true;
      default:
        return CITES_OR_QUOTES.has(node.type);
    }
  });
  return urls.flatMap((url) => {
    if (/[?#]/.test(url)) return [];
    const fileId = eratoFileIdOf(url);
    return fileId ? [fileId] : [];
  });
};

/**
 * The files a message offers as attachments.
 *
 * Every file a tool made or fetched is a work file, kept in the details of the
 * call that returned it. The answer offers one by linking it, so the message
 * shows exactly those, in the order the answer links them. A link to an
 * upload or an earlier message's file only refers to it, and images show in
 * place, never as attachments. A document no call keeps has no details to
 * live in, so it is offered as well.
 */
export const messageAttachmentFileIds = (
  message: UiChatMessage,
  filesById: Partial<Record<string, FileUploadItem>> = {},
): string[] => {
  const uploads = message.input_files_ids ?? [];
  if (message.role === "user") {
    return [...new Set(uploads)];
  }
  const generated = generatedDocumentIds(message);
  const own = new Set(generated);
  const linked = answerTexts(message.content)
    .flatMap(linkedInText)
    .filter((fileId) => {
      const file = filesById[fileId];
      return own.has(fileId) && !(file && isImageFile(file.filename));
    });
  const kept = keptByCalls(message.content, own);
  const rest = generated.filter((fileId) => !kept.has(fileId));
  return [...new Set([...uploads, ...linked, ...rest])];
};
