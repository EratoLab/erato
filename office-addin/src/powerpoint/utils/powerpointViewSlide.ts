import { fetchUploadFile } from "@erato/frontend/library";

import { powerpointPictureBudget } from "./powerpointLimits";
import { invalid, slideNotFound } from "./powerpointReads";
import {
  renderSlidePicture,
  SLIDE_PICTURE_TIMEOUT_MS,
} from "./powerpointSlidePicture";

import type {
  ClientToolCallContext,
  ClientToolExecutionResult,
  UploadFileVariables,
} from "@erato/frontend/library";

/** Turns and calls remembered; a turn this old has no calls left to make. */
const REMEMBERED = 20;

/** The composer's upload limits, read when a call runs. */
export interface SlidePictureLimits {
  maxFiles: number;
  maxBytes: number;
}

/** Uploads into the chat like any attachment; resolves to the file's id. */
export async function uploadChatFile(
  file: File,
  chatId: string,
  signal?: AbortSignal,
): Promise<string> {
  const body = new FormData();
  body.append("file", file, file.name);
  const response = await fetchUploadFile(
    {
      queryParams: { chat_id: chatId },
      body: body as unknown as UploadFileVariables["body"],
    },
    signal,
  );
  const id = response.files.at(0)?.id;
  if (!id) throw new Error("the server took no file");
  return id;
}

const STATUS_REASONS: [number, number, string][] = [
  [401, 403, "not allowed"],
  [413, 413, "too large"],
  [400, 499, "not accepted"],
  [500, 599, "server error"],
];

/**
 * The files API throws `{status, payload}` with the browser's JSON parser message in it, or
 * `{message: "Network error (…)"}`; the model gets the status and a reason that reads the same in
 * every browser.
 */
export function uploadErrorText(error: unknown): string {
  if (error instanceof DOMException && error.name === "AbortError")
    return "cancelled";
  if (error && typeof error === "object" && "status" in error) {
    const status = error.status;
    if (typeof status === "number") {
      const reason =
        STATUS_REASONS.find(
          ([from, to]) => status >= from && status <= to,
        )?.[2] ?? "refused";
      return `HTTP ${status}, ${reason}`;
    }
  }
  const message =
    error && typeof error === "object" && "message" in error
      ? error.message
      : undefined;
  if (typeof message === "string")
    return message.startsWith("Network error") ? "network error" : message;
  return "unknown error";
}

const notMade = (why: string): ClientToolExecutionResult => ({
  ok: false,
  error: `No picture was made: ${why}`,
});

const notAdded = (why: string): ClientToolExecutionResult => ({
  ok: false,
  error: `No picture was added: ${why}`,
});

function remember<V>(map: Map<string, V>, key: string, value: V) {
  map.delete(key);
  map.set(key, value);
  while (map.size > REMEMBERED) map.delete(map.keys().next().value!);
}

/**
 * The executor of `powerpoint_view_slide`. Every render attempt counts against the turn's limit,
 * so a slide that keeps failing cannot be retried without end; an unknown id does not count. A
 * replayed call (its result POST failed) gets its first answer back instead of a second upload.
 */
export function slidePictureTool(upload = uploadChatFile) {
  const attempts = new Map<string, number>();
  const calls = new Map<string, Promise<ClientToolExecutionResult>>();

  async function view(
    rawInput: unknown,
    { chatId, messageId: turn, signal }: ClientToolCallContext,
    limits: SlidePictureLimits,
  ): Promise<ClientToolExecutionResult> {
    const slideId =
      rawInput && typeof rawInput === "object"
        ? (rawInput as Record<string, unknown>).slideId
        : undefined;
    if (typeof slideId !== "string" || slideId.length === 0)
      return invalid(
        "/slideId",
        "slideId must be a slide id from the overview.",
      );
    if (!chatId) return notMade("this turn has no chat to add it to.");
    if (signal?.aborted) return notMade("the turn was stopped.");
    const budget = powerpointPictureBudget();
    const max = Math.min(budget.value, limits.maxFiles);
    const used = attempts.get(turn) ?? 0;
    if (used >= max)
      return notMade(
        `this answer already asked for ${max} slide ${max === 1 ? "picture" : "pictures"}, the most ${budget.value <= limits.maxFiles ? `${budget.key} = ${budget.value}` : `one message's file limit of ${limits.maxFiles}`} allows; work from the pictures you have.`,
      );
    remember(attempts, turn, used + 1);

    const picture = await renderSlidePicture(slideId, signal);
    if (!picture.ok) {
      switch (picture.reason) {
        case "not-found":
          remember(attempts, turn, Math.max(0, (attempts.get(turn) ?? 0) - 1));
          return slideNotFound(slideId);
        case "stopped":
          return notMade("the turn was stopped.");
        case "timeout":
          return notMade(
            `PowerPoint did not render slide ${slideId} within ${SLIDE_PICTURE_TIMEOUT_MS / 1000} seconds.`,
          );
        case "failed":
          return notMade(
            `PowerPoint could not render slide ${slideId}${picture.detail ? ` (${picture.detail})` : ""}.`,
          );
      }
    }
    if (picture.file.size > limits.maxBytes)
      return notAdded(
        `the picture of slide ${slideId} is larger than the chat's upload limit.`,
      );
    let fileId: string;
    try {
      fileId = await upload(picture.file, chatId, signal);
    } catch (error) {
      return notAdded(
        `the picture of slide ${slideId} could not be uploaded to the chat (${uploadErrorText(error)}).`,
      );
    }
    return {
      ok: true,
      result: {
        slide: {
          id: picture.slideId,
          position: picture.position,
          slideCount: picture.slideCount,
        },
        picture: { fileName: picture.file.name, ...(picture.size ?? {}) },
      },
      fileUploadIds: [fileId],
    };
  }

  return (
    rawInput: unknown,
    context: ClientToolCallContext | undefined,
    limits: SlidePictureLimits,
  ): Promise<ClientToolExecutionResult> => {
    if (!context)
      return Promise.resolve(notMade("this turn has no chat to add it to."));
    const key = `${context.messageId}:${context.toolCallId}`;
    const earlier = calls.get(key);
    if (earlier) return earlier;
    const call = view(rawInput, context, limits);
    remember(calls, key, call);
    return call;
  };
}

export type SlidePictureTool = ReturnType<typeof slidePictureTool>;
