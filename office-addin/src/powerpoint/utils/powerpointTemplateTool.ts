import { powerpointFileFailure, withPresentationFile } from "./powerpointFile";
import { readAllLayouts } from "./powerpointLayouts";
import { powerpointLimit } from "./powerpointLimits";
import { invalid } from "./powerpointReads";
import { powerpointErrorText, runPowerPoint } from "./powerpointRun";
import { capText } from "./powerpointShapeRead";
import { buildTemplateFile, TemplateFileError } from "./powerpointTemplateFile";
import { uploadChatFile, uploadErrorText } from "./powerpointViewSlide";

import type { PptxLayoutTwin } from "./powerpointPackage";
import type { PowerPointReadSupport } from "./powerpointReadSupport";
import type { TemplateFileBuild } from "./powerpointTemplateFile";
import type {
  ClientToolCallContext,
  ClientToolExecutionResult,
} from "@erato/frontend/library";

/** Neutral, so the user's file name reaches neither the chat's files nor the model. */
export const TEMPLATE_FILE_NAME = "presentation-template.pptx";
const PPTX_TYPE =
  "application/vnd.openxmlformats-officedocument.presentationml.presentation";
/** Template copies remembered per pane session, across chats. */
const MAX_COPIES = 8;
const MAX_LISTED_MEDIA = 20;
const MAX_NAMED_LAYOUTS = 3;
const MAX_NAME_CHARACTERS = 60;
const REMEMBERED_CALLS = 20;
const NOT_ZIP = [
  "Not a ZIP package.",
  "Invalid ZIP directory.",
  "Unsupported ZIP directory.",
];

export interface TemplateCopyLayout {
  sldLayoutId: string;
  name: string;
  /** The open deck's layout this one copies. */
  liveId: string;
  twin: PptxLayoutTwin;
}

/** A template file this pane uploaded into a chat, with what an insert maps its slides by. */
export interface TemplateCopy {
  chatId: string;
  hash: string;
  fileId: string;
  master: { id: string; name: string };
  /** By layout part name, as the copy and the decks built on it keep them. */
  layouts: Map<string, TemplateCopyLayout>;
  result: Record<string, unknown>;
}

const copies: TemplateCopy[] = [];

function rememberCopy(copy: TemplateCopy) {
  const at = copies.findIndex(
    (item) => item.chatId === copy.chatId && item.hash === copy.hash,
  );
  if (at >= 0) copies.splice(at, 1);
  copies.push(copy);
  while (copies.length > MAX_COPIES) copies.shift();
}

/** The template copies of a chat, the latest first. */
export const templateCopiesOf = (chatId: string | null | undefined) =>
  chatId ? copies.filter((copy) => copy.chatId === chatId).reverse() : [];

export function forgetTemplateCopiesForTests() {
  copies.length = 0;
}

/** The number before "#" in an Office.js master or layout id is its id in the file. */
const fileId = (id: string) => /^(\d+)(?:#|$)/.exec(id)?.[1];

const quoted = (name: string) => `"${capText(name, MAX_NAME_CHARACTERS)}"`;

async function sha256(bytes: Uint8Array): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest(
    "SHA-256",
    bytes as Uint8Array<ArrayBuffer>,
  );
  return Array.from(new Uint8Array(digest), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}

interface LiveMaster {
  id: string;
  name: string;
  layouts: { id: string; name: string }[];
}

async function readLiveMasters(support: PowerPointReadSupport) {
  return runPowerPoint(async (context) => {
    const { masters, layouts } = await readAllLayouts(context);
    const slides = context.presentation.slides.load("items/slideMaster/id");
    await context.sync();
    let selected: string | null = null;
    if (support.selection)
      try {
        const chosen = context.presentation
          .getSelectedSlides()
          .load("items/slideMaster/id");
        await context.sync();
        selected = chosen.items[0]?.slideMaster.id ?? null;
      } catch {
        // A view without a slide selection; the master most slides use decides.
      }
    const live: LiveMaster[] = masters.map((master) => ({
      id: master.id,
      name: master.name,
      layouts: layouts
        .filter((entry) => entry.master === master)
        .map(({ layout }) => ({ id: layout.id, name: layout.name })),
    }));
    return {
      masters: live,
      slideMasters: slides.items.map((slide) => slide.slideMaster.id),
      selected,
    };
  });
}

function chooseMaster(
  masters: readonly LiveMaster[],
  slideMasters: readonly string[],
  selected: string | null,
): LiveMaster | undefined {
  const bySelection = masters.find((master) => master.id === selected);
  if (bySelection) return bySelection;
  const counts = new Map<string, number>();
  for (const id of slideMasters) counts.set(id, (counts.get(id) ?? 0) + 1);
  return [...masters].sort(
    (a, b) => (counts.get(b.id) ?? 0) - (counts.get(a.id) ?? 0),
  )[0];
}

/** The layouts whose id or name differ between the file and the open deck; none when they agree. */
function staleLayouts(build: TemplateFileBuild, live: LiveMaster): string[] {
  const inFile = new Map(
    build.layouts.map((layout) => [layout.sldLayoutId, layout.name]),
  );
  const inDeck = new Map(
    live.layouts.flatMap((layout) => {
      const id = fileId(layout.id);
      return id ? [[id, layout.name] as const] : [];
    }),
  );
  const names = new Set<string>();
  for (const [id, name] of inDeck) if (inFile.get(id) !== name) names.add(name);
  for (const [id, name] of inFile) if (!inDeck.has(id)) names.add(name);
  return [...names];
}

const fail = (why: string): ClientToolExecutionResult => ({
  ok: false,
  error: `No template file was made: ${why}`,
});

function staleLine(what: string) {
  return fail(
    `the presentation file PowerPoint handed over is older than the open deck (${what}); save the presentation, then call again.`,
  );
}

export interface TemplateFileUploadLimits {
  /** The composer's upload limit, in bytes. */
  maxBytes: number;
}

/**
 * The executor of `powerpoint_template_file`: the chosen master's design as a slide-less PPTX in
 * the chat's files, returned by reference only, so its text never reaches the model. The same
 * master unchanged gives the same reference without a second upload.
 */
export function templateFileTool({
  support,
  upload = uploadChatFile,
}: {
  support: PowerPointReadSupport;
  upload?: (
    file: File,
    chatId: string,
    signal?: AbortSignal,
  ) => Promise<string>;
}) {
  const calls = new Map<string, Promise<ClientToolExecutionResult>>();

  async function make(
    rawInput: unknown,
    { chatId, signal }: ClientToolCallContext,
    limits: TemplateFileUploadLimits,
  ): Promise<ClientToolExecutionResult> {
    const input =
      rawInput && typeof rawInput === "object" && !Array.isArray(rawInput)
        ? (rawInput as Record<string, unknown>)
        : {};
    const masterId = input.masterId ?? null;
    if (masterId !== null && (typeof masterId !== "string" || !masterId))
      return invalid(
        "/masterId",
        "masterId must be a master id from powerpoint_read_layouts, or null.",
      );
    const unknown = Object.keys(input).filter((key) => key !== "masterId");
    if (unknown.length > 0)
      return invalid(
        `/${unknown[0]}`,
        `${unknown[0]} is not a field here; leave it out.`,
      );
    if (!chatId) return fail("this turn has no chat to add it to.");

    const deadline = Date.now() + powerpointLimit("template_file_timeout_ms");
    let live: Awaited<ReturnType<typeof readLiveMasters>>;
    try {
      live = await readLiveMasters(support);
    } catch (error) {
      return fail(
        `PowerPoint did not hand over its slide masters (${powerpointErrorText(error)}).`,
      );
    }
    const master =
      masterId === null
        ? chooseMaster(live.masters, live.slideMasters, live.selected)
        : live.masters.find((item) => item.id === masterId);
    if (!master)
      return masterId === null
        ? fail("the presentation has no slide master.")
        : invalid(
            "/masterId",
            "No slide master has this id. Call powerpoint_read_layouts for the current master ids, or pass null.",
          );
    const sldMasterId = fileId(master.id);
    if (!sldMasterId)
      return fail(
        "this PowerPoint does not tell which master of the presentation file is the open one.",
      );
    if (signal?.aborted) return fail("the turn was stopped.");

    let build: TemplateFileBuild;
    try {
      build = await withPresentationFile(deadline, (zip) =>
        buildTemplateFile(zip, sldMasterId, {
          maxPictureBytes: powerpointLimit("kb_per_template_picture") * 1024,
          maxPicturesBytes:
            powerpointLimit("kb_template_pictures_total") * 1024,
        }),
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      if (NOT_ZIP.includes(message))
        return fail(
          "the presentation is encrypted or protected, so PowerPoint hands over no package to copy its design from.",
        );
      if (error instanceof TemplateFileError) {
        if (!support.fileIsCurrent && /master is not in/.test(message))
          return staleLine(`master ${quoted(master.name)} is not in it`);
        return fail(`${message}.`);
      }
      return fail(`${powerpointFileFailure(error)}.`);
    }
    if (!support.fileIsCurrent) {
      const stale = staleLayouts(build, master);
      if (stale.length > 0) {
        const named = stale.slice(0, MAX_NAMED_LAYOUTS).map(quoted).join(", ");
        const more =
          stale.length > MAX_NAMED_LAYOUTS
            ? ` and ${stale.length - MAX_NAMED_LAYOUTS} more`
            : "";
        return staleLine(
          `${stale.length === 1 ? "layout" : "layouts"} ${named}${more} differ`,
        );
      }
    }
    if (build.bytes.length > limits.maxBytes)
      return fail(
        `the template file is ${Math.ceil(build.bytes.length / 1024)} KB, above the chat's upload limit of ${Math.floor(limits.maxBytes / 1024)} KB.`,
      );

    const hash = await sha256(build.bytes);
    const earlier = templateCopiesOf(chatId).find((copy) => copy.hash === hash);
    if (earlier) {
      rememberCopy(earlier);
      return { ok: true, result: earlier.result };
    }
    if (signal?.aborted) return fail("the turn was stopped.");
    let uploaded: string;
    try {
      uploaded = await upload(
        new File([build.bytes as Uint8Array<ArrayBuffer>], TEMPLATE_FILE_NAME, {
          type: PPTX_TYPE,
        }),
        chatId,
        signal,
      );
    } catch (error) {
      return fail(
        `the template file could not be uploaded to the chat (${uploadErrorText(error)}).`,
      );
    }
    const liveIds = new Map(
      master.layouts.flatMap((layout) => {
        const id = fileId(layout.id);
        return id ? [[id, layout.id] as const] : [];
      }),
    );
    const layouts = new Map(
      build.layouts.flatMap((layout) => {
        const liveId = liveIds.get(layout.sldLayoutId);
        return liveId
          ? [
              [
                layout.part,
                {
                  sldLayoutId: layout.sldLayoutId,
                  name: layout.name,
                  liveId,
                  twin: layout.twin,
                },
              ] as const,
            ]
          : [];
      }),
    );
    const result: Record<string, unknown> = {
      fileReference: `erato-file://${uploaded}`,
      fileName: TEMPLATE_FILE_NAME,
      bytes: build.bytes.length,
      master: {
        id: master.id,
        name: capText(master.name, MAX_NAME_CHARACTERS),
      },
      layouts: build.layouts.length,
      mediaReplaced: build.mediaReplaced.slice(0, MAX_LISTED_MEDIA),
      ...(build.mediaReplaced.length > MAX_LISTED_MEDIA
        ? { mediaReplacedCount: build.mediaReplaced.length }
        : {}),
      footerDeclared: build.footer !== null,
    };
    rememberCopy({
      chatId,
      hash,
      fileId: uploaded,
      master: { id: master.id, name: master.name },
      layouts,
      result,
    });
    return { ok: true, result };
  }

  return (
    rawInput: unknown,
    context: ClientToolCallContext | undefined,
    limits: TemplateFileUploadLimits,
  ): Promise<ClientToolExecutionResult> => {
    if (!context)
      return Promise.resolve(fail("this turn has no chat to add it to."));
    const key = `${context.messageId}:${context.toolCallId}`;
    const replay = calls.get(key);
    if (replay) return replay;
    const call = make(rawInput, context, limits).catch((error) =>
      fail(
        `PowerPoint failed while the file was made (${powerpointErrorText(error)}).`,
      ),
    );
    calls.delete(key);
    calls.set(key, call);
    while (calls.size > REMEMBERED_CALLS)
      calls.delete(calls.keys().next().value!);
    return call;
  };
}

export type TemplateFileTool = ReturnType<typeof templateFileTool>;
