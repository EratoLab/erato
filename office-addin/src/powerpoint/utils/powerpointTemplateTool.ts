import { readDeckFooters } from "./powerpointDeckFooters";
import { powerpointFileFailure, withPresentationFile } from "./powerpointFile";
import { footerKey, templateFooterOut } from "./powerpointFooterRule";
import {
  placeholdersOf,
  readAllLayouts,
  readShapes,
} from "./powerpointLayouts";
import { powerpointLimit } from "./powerpointLimits";
import { officeFileId } from "./powerpointPackage";
import { invalid } from "./powerpointReads";
import { powerpointErrorText, runPowerPoint } from "./powerpointRun";
import { capText } from "./powerpointShapeRead";
import { buildTemplateFile, TemplateFileError } from "./powerpointTemplateFile";
import { uploadChatFile, uploadErrorText } from "./powerpointViewSlide";

import type { DeckFooters } from "./powerpointDeckFooters";
import type { FooterDecision } from "./powerpointFooterRule";
import type { Box } from "./powerpointLayoutFrame";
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
/** Points a live placeholder box may differ from the saved one, from rounding. */
const SAME_BOX_PT = 2;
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
  while (copies.length > powerpointLimit("template_copies_per_pane"))
    copies.shift();
}

/** The template copies of a chat, the latest first. */
export const templateCopiesOf = (chatId: string | null | undefined) =>
  chatId ? copies.filter((copy) => copy.chatId === chatId).reverse() : [];

export function forgetTemplateCopiesForTests() {
  copies.length = 0;
  applied.length = 0;
}

/**
 * The masters apply_master brought into a chat's deck, the latest last: by the uploaded file's
 * layout part, id and name, the live layout each became. Inserts of slides built on that file map
 * through it before the deck's own file, which a Mac hands over only as last saved; and slides on
 * other masters need the user's word once one was applied.
 */
const applied: TemplateCopy[] = [];

export function rememberAppliedMaster(copy: TemplateCopy) {
  const at = applied.findIndex((item) => item.chatId === copy.chatId);
  if (at >= 0) applied.splice(at, 1);
  applied.push(copy);
  while (applied.length > powerpointLimit("template_copies_per_pane"))
    applied.shift();
}

/** The master the user applied in this chat, if any. */
export const appliedMasterOf = (chatId: string | null | undefined) =>
  chatId ? applied.find((copy) => copy.chatId === chatId) : undefined;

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

async function readLiveMasters(
  support: PowerPointReadSupport,
  timeoutMs: number,
) {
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
  }, timeoutMs);
}

type LivePlaceholders = { type: string | null; box: Box }[];

/** The master's layouts' placeholders as the open deck has them; null where PowerPoint refused. */
async function readLivePlaceholders(
  support: PowerPointReadSupport,
  master: LiveMaster,
  timeoutMs: number,
): Promise<Map<string, LivePlaceholders | null>> {
  return runPowerPoint(async (context) => {
    const layouts = context.presentation.slideMasters.getItem(
      master.id,
    ).layouts;
    const lists = await readShapes(
      context,
      master.layouts.map((layout) => layouts.getItem(layout.id).shapes),
      support.placeholderRole,
      true,
    );
    return new Map(
      master.layouts.map((layout, i) => {
        const list = lists[i];
        return [
          layout.id,
          list
            ? placeholdersOf(list).map(({ type, box }) => ({ type, box }))
            : null,
        ] as const;
      }),
    );
  }, timeoutMs);
}

function chooseMaster(
  masters: readonly LiveMaster[],
  slideMasters: readonly string[],
  selected: string | null,
  /** The master apply_master brought in for this chat: the one new slides follow. */
  preferred?: { id: string; name: string },
): LiveMaster | undefined {
  const bySelection = masters.find((master) => master.id === selected);
  if (bySelection) return bySelection;
  if (preferred) {
    const chosen = masters.find(
      (master) =>
        master.id === preferred.id ||
        (master.name === preferred.name &&
          masters.filter((item) => item.name === preferred.name).length === 1),
    );
    if (chosen) return chosen;
  }
  const counts = new Map<string, number>();
  for (const id of slideMasters) counts.set(id, (counts.get(id) ?? 0) + 1);
  return [...masters].sort(
    (a, b) => (counts.get(b.id) ?? 0) - (counts.get(a.id) ?? 0),
  )[0];
}

const boxDiffers = (a: Box, b: Box) =>
  (["left", "top", "width", "height"] as const).some(
    (side) => Math.abs(a[side] - b[side]) > SAME_BOX_PT,
  );

/** Placeholders paired by type and rank differ in number or, where both have a box, in place. */
function geometryDiffers(
  saved: TemplateFileBuild["layouts"][number],
  live: LivePlaceholders,
): boolean {
  if (live.length === 0) return false;
  const types = new Set([
    ...saved.placeholders.map(({ type }) => type),
    ...live.map(({ type }) => type),
  ]);
  for (const type of types) {
    if (type === null) return false;
    const inFile = saved.placeholders.filter((item) => item.type === type);
    const inDeck = live.filter((item) => item.type === type);
    if (inFile.length !== inDeck.length) return true;
    if (
      inFile.some(({ box }, i) => {
        const shown = inDeck[i].box;
        return (
          !!box && shown.width > 0 && shown.height > 0 && boxDiffers(box, shown)
        );
      })
    )
      return true;
  }
  return false;
}

/**
 * The layouts whose id, name or placeholder boxes differ between the file and the open deck; none
 * when they agree.
 */
function staleLayouts(
  build: TemplateFileBuild,
  live: LiveMaster,
  placeholders: ReadonlyMap<string, LivePlaceholders | null>,
): string[] {
  const inFile = new Map(
    build.layouts.map((layout) => [layout.sldLayoutId, layout.name]),
  );
  const inDeck = new Map(
    live.layouts.flatMap((layout) => {
      const id = officeFileId(layout.id);
      return id ? [[id, layout.name] as const] : [];
    }),
  );
  const names = new Set<string>();
  for (const [id, name] of inDeck) if (inFile.get(id) !== name) names.add(name);
  for (const [id, name] of inFile) if (!inDeck.has(id)) names.add(name);
  for (const layout of live.layouts) {
    const saved = build.layouts.find(
      (item) => item.sldLayoutId === officeFileId(layout.id),
    );
    const shown = placeholders.get(layout.id);
    if (saved && shown && geometryDiffers(saved, shown)) names.add(layout.name);
  }
  return [...names];
}

const decisionKey = (decision: FooterDecision) =>
  decision.kind === "text" ? `text:${footerKey(decision.text)}` : decision.kind;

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
    const left = () => Math.max(0, deadline - Date.now());
    let live: Awaited<ReturnType<typeof readLiveMasters>>;
    try {
      live = await readLiveMasters(support, left());
    } catch (error) {
      return fail(
        `PowerPoint did not hand over its slide masters (${powerpointErrorText(error)}).`,
      );
    }
    const master =
      masterId === null
        ? chooseMaster(
            live.masters,
            live.slideMasters,
            live.selected,
            appliedMasterOf(chatId)?.master,
          )
        : live.masters.find((item) => item.id === masterId);
    if (!master)
      return masterId === null
        ? fail("the presentation has no slide master.")
        : invalid(
            "/masterId",
            "No slide master has this id. Call powerpoint_read_layouts for the current master ids, or pass null.",
          );
    const sldMasterId = officeFileId(master.id);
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
      let shown = new Map<string, LivePlaceholders | null>();
      let footers: DeckFooters | null = null;
      try {
        shown = await readLivePlaceholders(support, master, left());
        footers = await readDeckFooters(
          new Set([master.id]),
          new Set(),
          {
            hidden: new Set(build.masterFooter.hidden),
            masters: new Map([[master.id, build.masterFooter]]),
          },
          left(),
        );
      } catch {
        // Ids and names are compared without the boxes and the footer.
      }
      const stale = staleLayouts(build, master, shown);
      const liveFooter = footers?.masters.get(master.id)?.decision;
      const savedFooter = build.masterFooter.decision;
      if (
        stale.length === 0 &&
        liveFooter &&
        liveFooter.kind !== "keep" &&
        savedFooter.kind !== "keep" &&
        decisionKey(liveFooter) !== decisionKey(savedFooter)
      )
        return staleLine("the slides' footer differs");
      if (stale.length > 0) {
        const named = stale.slice(0, MAX_NAMED_LAYOUTS).map(quoted).join(", ");
        const more =
          stale.length > MAX_NAMED_LAYOUTS
            ? ` and ${stale.length - MAX_NAMED_LAYOUTS} more`
            : "";
        return staleLine(
          `${stale.length === 1 ? "layout" : "layouts"} ${named}${more} ${stale.length === 1 ? "differs" : "differ"}`,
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
    const outOfTime = () =>
      fail(
        "the template file was not ready within powerpoint_limits.template_file_timeout_ms.",
      );
    if (left() === 0) return outOfTime();
    const bounded = new AbortController();
    const stop = () => bounded.abort();
    const timer = setTimeout(stop, left());
    signal?.addEventListener("abort", stop, { once: true });
    let uploaded: string;
    try {
      uploaded = await upload(
        new File([build.bytes as Uint8Array<ArrayBuffer>], TEMPLATE_FILE_NAME, {
          type: PPTX_TYPE,
        }),
        chatId,
        bounded.signal,
      );
    } catch (error) {
      if (bounded.signal.aborted && !signal?.aborted) return outOfTime();
      return fail(
        `the template file could not be uploaded to the chat (${uploadErrorText(error)}).`,
      );
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", stop);
    }
    const liveIds = new Map(
      master.layouts.flatMap((layout) => {
        const id = officeFileId(layout.id);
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
      // The pictures replaced by plain fills stay out: the description explains the fills, and a
      // list of them read as artwork the inserted slides lost and a layout change had to restore.
      footer: templateFooterOut(build.masterFooter.footer, build.footer),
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
