import {
  eratoFileIdsInText,
  fileIdsNamedIn,
} from "@/utils/file/eratoFileLinks";

import type { FileUploadItem } from "@/lib/generated/v1betaApi/v1betaApiSchemas";
import type { UiChatMessage } from "@/utils/adapters/messageAdapter";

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

interface CallFiles {
  callId: string;
  toolName: string;
  /** The documents whose first mention is this call's output. */
  returned: string[];
}

interface NamedFiles {
  calls: CallFiles[];
  /**
   * Documents the call that returned them names by the bare id: a client
   * tool's file list, which holds inputs it fetched, never versions of a
   * document.
   */
  fetched: Set<string>;
}

const filesNamedByCalls = (
  content: readonly ContentPart[],
  documents: ReadonlySet<string>,
): NamedFiles => {
  const calls: CallFiles[] = [];
  const fetched = new Set<string>();
  const mentioned = new Set<string>();
  for (const part of content) {
    if (part.content_type !== "tool_use") continue;
    const returned: string[] = [];
    for (const { fileId, bare } of fileIdsNamedIn(part.output, documents)) {
      if (!mentioned.has(fileId)) {
        mentioned.add(fileId);
        returned.push(fileId);
        // A file a tool made and a client tool later read back stays made.
        if (bare) fetched.add(fileId);
      }
    }
    if (part.tool_call_id && returned.length > 0) {
      calls.push({
        callId: part.tool_call_id,
        toolName: part.tool_name ?? "",
        returned,
      });
    }
  }
  return { calls, fetched };
};

/** The documents each call returned, by its tool call id. */
export const toolCallFileIds = (
  content: readonly ContentPart[],
): Map<string, string[]> => {
  const byCall = new Map<string, string[]>();
  const documents = new Set(pointerIds(content));
  if (documents.size === 0) {
    return byCall;
  }
  for (const { callId, returned } of filesNamedByCalls(content, documents)
    .calls) {
    byCall.set(callId, [...(byCall.get(callId) ?? []), ...returned]);
  }
  return byCall;
};

const isToolStep = (part: ContentPart): boolean => {
  switch (part.content_type) {
    case "tool_use":
    case "tool_approval_request":
    case "tool_approval":
    case "tool_rejection":
    case "client_tool_pending":
      return true;
    default:
      return false;
  }
};

/** Text between tool steps narrates the work, so only the answer's links count. */
const answerLinks = (content: readonly ContentPart[]): Set<string> => {
  const lastStep = content.findLastIndex(isToolStep);
  return new Set(
    content
      .slice(lastStep + 1)
      .flatMap((part) =>
        part.content_type === "text" ? [...eratoFileIdsInText(part.text)] : [],
      ),
  );
};

const fileKind = (
  fileId: string,
  filesById: Partial<Record<string, FileUploadItem>>,
): string => {
  const name = filesById[fileId]?.filename;
  if (name === undefined) {
    // Unknown until it resolves, so it competes with no other file.
    return `\0${fileId}`;
  }
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
};

/** Whether the call that first names `fileId` names it by the bare id. */
const firstNamedBare = (
  content: readonly ContentPart[],
  fileId: string,
): boolean => {
  const documents = new Set([fileId]);
  for (const part of content) {
    if (part.content_type !== "tool_use") continue;
    const first = fileIdsNamedIn(part.output, documents)[0];
    if (first) return first.bare;
  }
  return false;
};

/**
 * The files a message offers as attachments, in the order it attached them.
 *
 * Calls of one tool can hand back several versions of a document on the way
 * to the answer. Of a tool's documents of one kind, the message offers those
 * of its last call. A link in the answer speaks for its tool instead: the
 * tool's documents from calls before the linked one's are dropped. Files a
 * client tool fetched are what it read, so only those the answer links are
 * offered. The dropped ones are in the details of the call that returned
 * them.
 */
export const messageAttachmentFileIds = (
  message: UiChatMessage,
  filesById: Record<string, FileUploadItem> = {},
): string[] => {
  const generated = generatedDocumentIds(message);
  const uploads = message.input_files_ids ?? [];
  if (generated.length === 0) {
    return [...new Set(uploads)];
  }
  if (generated.length === 1) {
    const [only] = generated;
    const read =
      firstNamedBare(message.content, only) &&
      !answerLinks(message.content).has(only);
    return [...new Set([...uploads, ...(read ? [] : generated)])];
  }

  const { calls, fetched } = filesNamedByCalls(
    message.content,
    new Set(generated),
  );
  const linked = answerLinks(message.content);
  const groups = new Map<
    string,
    { toolName: string; files: { call: number; fileId: string }[] }
  >();
  const firstLinkedCall = new Map<string, number>();
  calls.forEach(({ toolName, returned }, call) => {
    for (const fileId of returned) {
      if (fetched.has(fileId)) continue;
      if (linked.has(fileId) && !firstLinkedCall.has(toolName)) {
        firstLinkedCall.set(toolName, call);
      }
      const key = JSON.stringify([toolName, fileKind(fileId, filesById)]);
      const group = groups.get(key) ?? { toolName, files: [] };
      group.files.push({ call, fileId });
      groups.set(key, group);
    }
  });

  const superseded = new Set<string>();
  for (const { toolName, files } of groups.values()) {
    const since = firstLinkedCall.get(toolName) ?? files[files.length - 1].call;
    for (const { call, fileId } of files) {
      if (call < since) superseded.add(fileId);
    }
  }

  return [
    ...new Set([
      ...uploads,
      ...generated.filter(
        (fileId) =>
          !superseded.has(fileId) && (!fetched.has(fileId) || linked.has(fileId)),
      ),
    ]),
  ];
};
