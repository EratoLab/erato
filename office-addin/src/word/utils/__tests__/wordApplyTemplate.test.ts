import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from "vitest";

import { installWordOoxmlHost } from "../../../test/mocks/word/ooxmlHost";
import {
  bytesOf,
  fictiveTemplate,
  liveBlank,
} from "../../../test/mocks/word/templateFixtures";
import {
  createWordApplyTemplateExecutor,
  createWordSubmitTemplateExecutor,
  forgetWordTemplateState,
  revertWordTemplate,
  WORD_APPLY_TEMPLATE_ACTION,
  wordTemplateBackup,
} from "../wordApplyTemplate";
import { readWordPackage, wordXmlText } from "../wordDocumentPackageCodec";
import { captureWordAuthoringSnapshot } from "../wordDocumentXml";
import { wordTemplateStepInChat } from "../wordTemplateGuard";

import type { Part } from "../../../test/mocks/word/templateFixtures";
import type { ChatFileDownloader } from "../../../utils/chatFile";
import type { WordWriteBridge } from "../wordWriteBridge";
import type { ClientToolCallContext } from "@erato/frontend/library";

const TEMPLATE_NAME = "Fictive Memo.dotx";

function bridge(identity = "doc-1"): WordWriteBridge {
  let busy = false;
  return {
    documentIdentity: () => identity,
    beginOperation: () => (busy ? false : (busy = true)),
    endOperation: () => {
      busy = false;
    },
  } as unknown as WordWriteBridge;
}

const downloader =
  (bytes: Uint8Array | null): ChatFileDownloader =>
  async () =>
    bytes
      ? { ok: true, file: { name: TEMPLATE_NAME, bytes } }
      : { ok: false, notFound: true, reason: "HTTP 404, not accepted" };

const call = (id: string, chatId = "chat-1"): ClientToolCallContext => ({
  toolCallId: id,
  messageId: "message-1",
  chatId,
});

const flat = (parts: Part[]) => bytesOf(parts);

function setup({
  live = liveBlank(),
  template = fictiveTemplate(),
  residentStylesWin = false,
  residentRunDefaults = false,
}: {
  live?: Part[];
  template?: Part[];
  residentStylesWin?: boolean;
  residentRunDefaults?: boolean;
} = {}) {
  const host = installWordOoxmlHost(flat(live), {
    profile: "word-pc-16.0.20326",
    residentStylesWin,
    residentRunDefaults,
  });
  const pane = bridge();
  const submit = createWordSubmitTemplateExecutor({
    download: downloader(flat(template)),
    bridge: () => pane,
  });
  const apply = createWordApplyTemplateExecutor({
    readEnabled: () => true,
    bridge: () => pane,
  });
  const styles = () =>
    wordXmlText(readWordPackage(host.get()).get("word/styles.xml")!);
  return { host, pane, submit, apply, styles };
}

beforeEach(() => {
  forgetWordTemplateState();
  localStorage.clear();
});
afterEach(() => vi.unstubAllGlobals());

describe("submit_template", () => {
  it("stages the template for the user's decision and writes nothing", async () => {
    const { host, submit } = setup();
    const before = host.ooxml();
    const answer = await submit(
      { fileId: "erato-file://f-1" },
      call("submit-1"),
    );
    expect(answer.ok).toBe(true);
    const result = (answer as { result: Record<string, unknown> }).result;
    expect(result.status).toBe("awaiting_user");
    expect(result.template).toEqual({ name: TEMPLATE_NAME });
    expect(String(result.summary)).toContain("Theme Fictive Theme");
    expect(result.left_out).toEqual(
      expect.arrayContaining(["the template's own text and sample content"]),
    );
    expect(result.approval_preview).toMatchObject({
      actions: [WORD_APPLY_TEMPLATE_ACTION],
      decide_on_screen: false,
    });
    expect(
      String((result.approval_preview as { summary: string }).summary),
    ).toContain(TEMPLATE_NAME);
    expect(host.ooxml()).toBe(before);
    expect(host.insert).not.toHaveBeenCalled();
    expect(wordTemplateStepInChat("chat-1")).toBe(true);
  });

  it("refuses with a code and the way out", async () => {
    const codeOf = async (
      options: Parameters<typeof setup>[0],
      download?: ChatFileDownloader,
    ) => {
      const { pane } = setup(options);
      const submit = createWordSubmitTemplateExecutor({
        download:
          download ?? downloader(flat(options?.template ?? fictiveTemplate())),
        bridge: () => pane,
      });
      const answer = await submit({ fileId: "f-1" }, call("s"));
      expect(answer.ok).toBe(false);
      return (answer as { validationErrors: { code: string }[] })
        .validationErrors[0].code;
    };
    expect(await codeOf({}, downloader(null))).toBe("template_not_found");
    expect(
      await codeOf({
        template: fictiveTemplate({
          mainType:
            "application/vnd.ms-word.template.macroEnabledTemplate.main+xml",
        }),
      }),
    ).toBe("template_macros");
    expect(
      await codeOf({
        live: liveBlank({ body: "<w:p><w:r><w:t>My draft</w:t></w:r></w:p>" }),
      }),
    ).toBe("document_not_blank");
    expect(
      await codeOf({
        template: fictiveTemplate({
          header:
            '<w:p><w:fldSimple w:instr=" INCLUDETEXT \\\\\\\\server\\\\share\\\\x.docx "/></w:p>',
          headerRels: [],
        }),
      }),
    ).toBe("template_unsafe");
  });

  it("refuses while Track Changes is on, and when the deployment turned the import off", async () => {
    const { host, submit } = setup();
    host.setTrackingMode("TrackAll");
    const tracked = await submit({ fileId: "f-1" }, call("s-1"));
    expect(
      (tracked as { validationErrors: { code: string }[] }).validationErrors[0]
        .code,
    ).toBe("tracking_on");
    host.setTrackingMode("Off");
    const previous = window.MS_OFFICE_ADDIN_DEFAULT_SETTINGS;
    window.MS_OFFICE_ADDIN_DEFAULT_SETTINGS = {
      ...previous,
      word_apply: { pc: { whole_document_import: "off" } },
    };
    onTestFinished(() => {
      window.MS_OFFICE_ADDIN_DEFAULT_SETTINGS = previous;
    });
    const off = await submit({ fileId: "f-1" }, call("s-2"));
    expect(
      (off as { validationErrors: { code: string }[] }).validationErrors[0]
        .code,
    ).toBe("import_off");
  });

  it("refuses any field but fileId", async () => {
    const { submit } = setup();
    const answer = await submit(
      { fileId: "f-1", more_changes: true },
      call("s"),
    );
    expect(answer.ok).toBe(false);
  });
});

describe("apply_template", () => {
  it("imports the template once, verifies it, keeps a Revert backup and refuses a repeat", async () => {
    const { host, submit, apply, styles } = setup();
    await submit({ fileId: "f-1" }, call("submit-1"));
    expect(styles()).toContain("Calibri");
    const answer = await apply(
      { proposal_call_id: "submit-1" },
      call("apply-1"),
    );
    const result = (answer as { result: Record<string, unknown> }).result;
    expect(result).toMatchObject({
      status: "applied",
      verified: true,
      undo_steps: 2,
    });
    // The role styles are read right before the import, never after it.
    expect(host.events.indexOf("read-styles")).toBeGreaterThan(-1);
    expect(host.events.indexOf("read-styles")).toBeLessThan(
      host.events.indexOf("queue-import"),
    );
    expect(result.role_styles).toMatchObject({
      body: "Normal",
      heading_1: "berschrift1",
    });
    expect(host.insert).toHaveBeenCalledTimes(1);
    expect(styles()).toContain("Fictive Serif");
    expect(
      wordXmlText(readWordPackage(host.get()).get("word/document.xml")!),
    ).not.toContain("Sample text");
    expect(wordTemplateBackup("submit-1")).toBeDefined();

    const again = await submit({ fileId: "f-1" }, call("submit-2"));
    expect((again as { result: { status: string } }).result.status).toBe(
      "already_applied",
    );

    // A redelivered apply never imports twice.
    await apply({ proposal_call_id: "submit-1" }, call("apply-1"));
    expect(host.insert).toHaveBeenCalledTimes(1);
  });

  it("makes the template's table style the default for new tables in this document", async () => {
    const { host, submit, apply } = setup();
    await submit({ fileId: "f-1" }, call("submit-1"));
    await apply({ proposal_call_id: "submit-1" }, call("apply-1"));
    const tableStyle = (identity: string) =>
      captureWordAuthoringSnapshot(
        host.ooxml(),
        identity,
        "Off",
        true,
        "read",
      ).styles.find((style) => style.defaultTable)?.id;
    // Word drops the template's w:defaultTableStyle; the pane keeps it for this document.
    expect(
      wordXmlText(readWordPackage(host.get()).get("word/settings.xml")!),
    ).not.toContain("defaultTableStyle");
    expect(tableStyle("doc-1")).toBe("TableGrid");
    expect(tableStyle("another-document")).toBeUndefined();
  });

  it("Revert restores the blank document, after which the template can be applied again", async () => {
    const { host, pane, submit, apply, styles } = setup();
    await submit({ fileId: "f-1" }, call("submit-1"));
    await apply({ proposal_call_id: "submit-1" }, call("apply-1"));
    expect(await revertWordTemplate("submit-1", () => pane)).toBe("reverted");
    expect(styles()).toContain("Calibri");
    expect(styles()).not.toContain("Fictive Serif");
    expect(host.insert).toHaveBeenCalledTimes(2);
    const again = await submit({ fileId: "f-1" }, call("submit-3"));
    expect((again as { result: { status: string } }).result.status).toBe(
      "awaiting_user",
    );
  });

  it("writes nothing when the document changed after the card was shown", async () => {
    const { host, submit, apply } = setup();
    await submit({ fileId: "f-1" }, call("submit-1"));
    host.set(
      flat(
        liveBlank({ body: "<w:p><w:r><w:t>Typed meanwhile</w:t></w:r></w:p>" }),
      ),
    );
    const answer = await apply(
      { proposal_call_id: "submit-1" },
      call("apply-1"),
    );
    expect((answer as { result: { status: string } }).result.status).toBe(
      "stale",
    );
    expect(host.insert).not.toHaveBeenCalled();
  });

  it("verifies on a Word that keeps the document's run defaults and latent styles", async () => {
    const { submit, apply } = setup({ residentRunDefaults: true });
    await submit({ fileId: "f-1" }, call("submit-1"));
    const answer = await apply(
      { proposal_call_id: "submit-1" },
      call("apply-1"),
    );
    expect(
      (answer as { result: Record<string, unknown> }).result,
    ).toMatchObject({
      status: "applied",
      verified: true,
    });
  });

  it("reports an import Word did not take as written but not verified", async () => {
    const { submit, apply } = setup({ residentStylesWin: true });
    await submit({ fileId: "f-1" }, call("submit-1"));
    const answer = await apply(
      { proposal_call_id: "submit-1" },
      call("apply-1"),
    );
    expect(
      (answer as { result: Record<string, unknown> }).result,
    ).toMatchObject({
      status: "partial",
      verified: false,
      reason: "not_verified",
    });
  });

  it("answers unavailable for an unknown draft and for another document", async () => {
    const { submit } = setup();
    const other = bridge("doc-2");
    const apply = createWordApplyTemplateExecutor({
      readEnabled: () => true,
      bridge: () => other,
    });
    expect(
      (
        (await apply({ proposal_call_id: "missing" }, call("a-1"))) as {
          result: { reason: string };
        }
      ).result.reason,
    ).toBe("capture_lost");
    await submit({ fileId: "f-1" }, call("submit-1"));
    expect(
      (
        (await apply({ proposal_call_id: "submit-1" }, call("a-2"))) as {
          result: { reason: string };
        }
      ).result.reason,
    ).toBe("other_document");
  });
});
