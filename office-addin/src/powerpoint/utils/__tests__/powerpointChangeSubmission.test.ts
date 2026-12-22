import { i18n } from "@lingui/core";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from "vitest";

import { cardText } from "../../../test/helpers/powerpointCard";
import {
  AGENDA_LAYOUT_ID,
  CONTENT_LAYOUT_ID,
  WIDE_LAYOUT_ID,
} from "../../../test/mocks/powerpoint/aurelisMaster";
import {
  BOARD,
  boardDeck,
  chatFiles,
  generatedFile,
  PLAIN_LAYOUT_ID,
} from "../../../test/mocks/powerpoint/boardDeck";
import {
  installFakePowerPoint,
  removeFakePowerPoint,
  requirementsUpTo,
} from "../../../test/mocks/powerpoint/fakePowerPoint";
import { setPowerPointLimits } from "../../../test/mocks/powerpoint/limits";
import {
  powerpointAcceptedChange,
  forgetPowerPointChangesForTests,
} from "../powerpointAcceptedChanges";
import {
  createPowerPointSubmissionExecutor,
  powerpointModelWarning,
} from "../powerpointChangeSubmission";
import {
  POWERPOINT_CHANGE_ACTIONS,
  POWERPOINT_CHANGE_OPS,
  powerpointRecovery,
} from "../powerpointChanges";
import { forgetLayoutAnalysesForTests } from "../powerpointLayouts";
import { powerpointReadSupport } from "../powerpointReadSupport";

import type { FakeDeck } from "../../../test/mocks/powerpoint/fakePowerPoint";
import type { PowerPointChangeIssue } from "../powerpointChanges";
import type { FileDownloader } from "../powerpointGeneratedFile";
import type { ClientToolExecutionResult } from "@erato/frontend/library";

const { checkForNewerBuild } = vi.hoisted(() => ({
  checkForNewerBuild: vi.fn(async () => {}),
}));

vi.mock("@erato/frontend/library", async () => {
  const mock = await import("../../../test/helpers/eratoLibraryMock");
  return mock.createEratoLibraryMock({ checkForNewerBuild });
});

const MAC = powerpointReadSupport(requirementsUpTo("1.10"), {
  platform: "Mac",
  fileApi: true,
});
const [S1, S2, S3, S4] = BOARD;
const context = (toolCallId = "call-1") => ({
  toolCallId,
  messageId: "m1",
  chatId: "c1",
});

beforeAll(() => i18n.loadAndActivate({ locale: "en", messages: {} }));
beforeEach(() => {
  forgetPowerPointChangesForTests();
  forgetLayoutAnalysesForTests();
});
afterEach(() => removeFakePowerPoint());

function setup(
  deck: FakeDeck = boardDeck(),
  {
    download = chatFiles({}).download,
    readEnabled = true,
    support = MAC,
    mac = true,
    name = "Board review Q3",
  }: {
    download?: FileDownloader;
    readEnabled?: boolean;
    support?: typeof MAC;
    mac?: boolean;
    name?: string;
  } = {},
) {
  const host = installFakePowerPoint(deck);
  const submit = createPowerPointSubmissionExecutor({
    support,
    readEnabled: () => readEnabled,
    download,
    presentationName: () => name,
    identity: () => "https://files.example/board.pptx",
    mac: () => mac,
  });
  return { host, submit };
}

const call = (changes: unknown[], intent = "Tidy the board deck") => ({
  intent,
  changes,
  more_changes: null,
});

type Receipt = {
  draft_id: string;
  status: string;
  changes: number;
  undo_steps: number;
  warnings: string[];
  approval_preview: {
    title: string;
    summary: string;
    actions: string[];
    decide_on_screen: boolean;
  };
};
const receipt = (answer: ClientToolExecutionResult) => {
  expect(answer).toMatchObject({ ok: true });
  return (answer as { result: Receipt }).result;
};
const issues = (answer: ClientToolExecutionResult) => {
  expect(answer.ok).toBe(false);
  return (answer as { validationErrors: PowerPointChangeIssue[] })
    .validationErrors;
};
const codes = (answer: ClientToolExecutionResult) =>
  issues(answer).map(({ path, code }) => [path, code]);
const feedback = (answer: ClientToolExecutionResult) =>
  (answer as { submissionFeedback: unknown }).submissionFeedback;

describe("powerpoint_submit_changes", () => {
  it("accepts a slide change on the Aurelis deck and stages it with the card's preview", async () => {
    const files = chatFiles({
      "file-1": { titles: ["Order intake by region"] },
    });
    const { submit, host } = setup(boardDeck(), { download: files.download });
    const result = receipt(
      await submit(
        call([
          {
            op: "insert_slides",
            fileId: "erato-file://file-1",
            afterSlideId: S2,
            applyLayoutId: CONTENT_LAYOUT_ID,
          },
          {
            op: "add_slide",
            layoutId: WIDE_LAYOUT_ID,
            afterSlideId: S3,
            fill: [{ key: "title", paragraphs: ["Next steps"] }],
          },
          { op: "move_slide", slideId: S4, afterSlideId: "start" },
        ]),
        context(),
      ),
    );
    expect(result).toMatchObject({
      draft_id: "call-1",
      status: "awaiting_user",
      changes: 3,
      // insert + layout, the add, and the final batch with the fill and the moves.
      undo_steps: 4,
      warnings: [],
      approval_preview: {
        title: "Change “Board review Q3”",
        actions: [POWERPOINT_CHANGE_ACTIONS.change],
        decide_on_screen: false,
      },
    });
    expect(cardText(result)).toBe(
      [
        "Tidy the board deck.",
        "3 changes on 3 slides.",
        "Slide 4 becomes slide 1",
        "New slide “Order intake by region” after slide 2 (layout Title, subline and content)",
        "New slide “Next steps” after slide 3 (layout Title and wide text)",
        "New slides get no footer, as the deck's slides carry none.",
        "Placeholders the new slides leave empty are left off.",
        "Titles of the new slides take the size and place of the deck's titles on the same layouts (18 pt).",
        "To undo: click on the slide, then press ⌘Z 4 times.",
      ].join("\n"),
    );
    expect(files.calls).toEqual(["file-1"]);
    expect(host.writeSyncs).toEqual([]);
    expect(powerpointAcceptedChange("call-1")).toMatchObject({
      messageId: "m1",
      identity: "https://files.example/board.pptx",
      before: BOARD,
      undoSteps: 4,
    });
  });

  it("refuses unknown fields with their path at every level and ignores more_changes", async () => {
    const { submit } = setup();
    const answer = await submit(
      {
        intent: "Add a slide",
        more_changes: true,
        colour: "red",
        changes: [
          {
            op: "add_slide",
            layoutId: WIDE_LAYOUT_ID,
            afterSlideId: S1,
            fill: [{ key: "title", paragraphs: ["A"], style: "bold" }],
            position: 2,
          },
        ],
      },
      context(),
    );
    expect(codes(answer)).toEqual([
      ["/colour", "unknown_field"],
      ["/changes/0/position", "unknown_field"],
      ["/changes/0/fill/0/style", "unknown_field"],
    ]);
    expect(feedback(answer)).toEqual({
      terminal: false,
      recovery: "repair_arguments",
    });
  });

  it("looks for a newer pane after refusing a field or an operation it does not know, and only then", async () => {
    const { submit } = setup();
    checkForNewerBuild.mockClear();
    await submit(
      { ...call([{ op: "delete_slide", slideId: S1 }]), language: "de", x: 1 },
      context(),
    );
    expect(checkForNewerBuild).toHaveBeenCalledTimes(1);
    // An operation it does not know, too.
    checkForNewerBuild.mockClear();
    await submit(call([{ op: "rotate_deck", slideId: S1 }]), context());
    expect(checkForNewerBuild).toHaveBeenCalledTimes(1);
    checkForNewerBuild.mockClear();
    await submit(call([{ op: "delete_slide", slideId: "nope" }]), context());
    expect(checkForNewerBuild).not.toHaveBeenCalled();
  });

  it("refuses 51 changes, new text with a line break and an empty intent", async () => {
    const { submit } = setup();
    const many = Array.from({ length: 51 }, () => ({
      op: "delete_slide",
      slideId: S1,
    }));
    expect(issues(await submit(call(many), context()))).toEqual([
      {
        path: "/changes",
        code: "too_many_changes",
        message:
          "At most 50 operations per call: send the rest in a later change with more_changes set.",
      },
    ]);
    const broken = await submit(
      call(
        [
          {
            op: "add_slide",
            layoutId: WIDE_LAYOUT_ID,
            afterSlideId: S1,
            fill: [{ key: "title", paragraphs: ["One\nTwo"] }],
          },
        ],
        " ",
      ),
      context("call-2"),
    );
    expect(codes(broken)).toEqual([
      ["/intent", "invalid"],
      ["/changes/0/fill/0/paragraphs/0", "line_break"],
    ]);
  });

  it("refuses unknown and trimmed ids with codes that ask for a read", async () => {
    const { submit } = setup();
    const answer = await submit(
      call([
        { op: "delete_slide", slideId: ` ${S1}` },
        { op: "change_layout", slideId: S2, layoutId: "2147483649" },
        { op: "move_slide", slideId: S3, afterSlideId: "999#1" },
      ]),
      context(),
    );
    expect(codes(answer)).toEqual([
      ["/changes/0/slideId", "slide_not_found"],
      ["/changes/1/layoutId", "layout_not_found"],
      ["/changes/2/afterSlideId", "slide_not_found"],
    ]);
    expect(feedback(answer)).toEqual({
      terminal: false,
      recovery: "read_current_context",
    });
  });

  it("fills the Agenda layout by key although its fields share one name", async () => {
    const { submit } = setup();
    const accepted = receipt(
      await submit(
        call([
          {
            op: "add_slide",
            layoutId: AGENDA_LAYOUT_ID,
            afterSlideId: S1,
            fill: [
              { key: "title", paragraphs: ["Agenda"] },
              { key: "idx:20", paragraphs: ["Results"] },
              { key: "body:4", paragraphs: ["Outlook"] },
            ],
          },
        ]),
        context(),
      ),
    );
    expect(cardText(accepted)).toContain(
      "New slide “Agenda” after slide 1 (layout Agenda)",
    );
    const fill = powerpointAcceptedChange("call-1")!.ops[0];
    expect(fill).toMatchObject({
      op: "add_slide",
      fill: [
        { key: "title", text: "Agenda", placeholder: { key: "title" } },
        {
          key: "idx:20",
          text: "Results",
          placeholder: { key: "idx:20", box: { left: 96, top: 120 } },
        },
        {
          key: "body:4",
          text: "Outlook",
          placeholder: { key: "idx:23", box: { left: 60, top: 168 } },
        },
      ],
    });
    const refused = await submit(
      call([
        {
          op: "add_slide",
          layoutId: AGENDA_LAYOUT_ID,
          afterSlideId: S1,
          fill: [
            { key: "idx:99", paragraphs: ["x"] },
            { key: "idx:10", paragraphs: ["Footer"] },
            { key: "title", paragraphs: ["A"] },
            { key: "title", paragraphs: ["B"] },
          ],
        },
      ]),
      context("call-2"),
    );
    // A footer key is taken: where PowerPoint makes no footer on the new slide, the receipt says so.
    expect(codes(refused)).toEqual([
      ["/changes/0/fill/0/key", "placeholder_not_found"],
      ["/changes/0/fill/3/key", "invalid"],
    ]);
  });

  it("takes as many operations and slides per file as the deployment sets, and names them when it refuses", async () => {
    onTestFinished(
      setPowerPointLimits({ changes_per_call: 2, slides_per_inserted_file: 2 }),
    );
    const files = chatFiles({
      two: { titles: ["Order intake", "Backlog"] },
      three: { titles: ["Order intake", "Backlog", "Margins"] },
    });
    const { submit } = setup(boardDeck({}, { plain: true }), {
      download: files.download,
    });
    const insert = (fileId: string) => ({
      op: "insert_slides",
      fileId,
      afterSlideId: S1,
      applyLayoutId: CONTENT_LAYOUT_ID,
    });
    expect(
      issues(
        await submit(
          call([
            { op: "delete_slide", slideId: S2 },
            { op: "delete_slide", slideId: S3 },
            { op: "delete_slide", slideId: S4 },
          ]),
          context(),
        ),
      ),
    ).toEqual([
      {
        path: "/changes",
        code: "too_many_changes",
        message:
          "At most 2 operations per call: send the rest in a later change with more_changes set.",
      },
    ]);
    expect(
      issues(await submit(call([insert("three")]), context("call-2"))),
    ).toEqual([
      {
        path: "/changes/0/fileId",
        code: "too_many_slides",
        message:
          "A file holds at most 2 slides; this one holds 3. Split it into several insert_slides.",
      },
    ]);
    expect(
      receipt(
        await submit(
          call([insert("two"), { op: "delete_slide", slideId: S3 }]),
          context("call-3"),
        ),
      ).changes,
    ).toBe(2);
  });

  it("names apply_master in the other-design warning only where the host applies a master", () => {
    const warning = {
      kind: "other_design" as const,
      slideId: S1,
      file: "Nordwind",
      deck: "Board",
    };
    expect(powerpointModelWarning(warning, 1)).toBe(
      'After slide 1: made on "Nordwind", these slides take the deck\'s master "Board"; it cannot be changed from here (Design > Themes, or a separate file).',
    );
    expect(powerpointModelWarning(warning, 1, true)).toBe(
      'After slide 1: made on "Nordwind", these slides take the deck\'s master "Board"; for "Nordwind", call apply_master with its file first, alone.',
    );
  });

  it("downloads each inserted file once and refuses files it cannot insert", async () => {
    const big = new Uint8Array(5 * 1024 * 1024 + 1);
    const files = chatFiles({
      ok: { titles: ["Order intake", "Backlog", "Margins"] },
      doc: { titles: [], bytes: new TextEncoder().encode("not a zip") },
      big: { titles: [], bytes: big },
      many: { titles: Array.from({ length: 41 }, (_, i) => `Slide ${i + 1}`) },
      wide: {
        titles: ["Wide"],
        bytes: generatedFile(["Wide"], { width: 720, height: 540 }),
      },
    });
    const { submit } = setup(boardDeck({}, { plain: true }), {
      download: files.download,
    });
    const answer = await submit(
      call([
        {
          op: "insert_slides",
          fileId: "doc",
          afterSlideId: S1,
          applyLayoutId: CONTENT_LAYOUT_ID,
        },
        {
          op: "insert_slides",
          fileId: "big",
          afterSlideId: S1,
          applyLayoutId: CONTENT_LAYOUT_ID,
        },
        {
          op: "insert_slides",
          fileId: "many",
          afterSlideId: S1,
          applyLayoutId: CONTENT_LAYOUT_ID,
        },
        {
          op: "insert_slides",
          fileId: "wide",
          afterSlideId: S1,
          applyLayoutId: CONTENT_LAYOUT_ID,
        },
        {
          op: "insert_slides",
          fileId: "ok",
          afterSlideId: S1,
          applyLayoutId: PLAIN_LAYOUT_ID,
        },
        {
          op: "insert_slides",
          fileId: "ok",
          afterSlideId: S2,
          applyLayoutId: CONTENT_LAYOUT_ID,
        },
        {
          op: "insert_slides",
          fileId: "gone",
          afterSlideId: S2,
          applyLayoutId: CONTENT_LAYOUT_ID,
        },
      ]),
      context(),
    );
    expect(codes(answer)).toEqual([
      ["/changes/0/fileId", "file_not_pptx"],
      ["/changes/1/fileId", "file_too_large"],
      ["/changes/2/fileId", "too_many_slides"],
      ["/changes/3/fileId", "slide_size_differs"],
      ["/changes/4/applyLayoutId", "other_master"],
      ["/changes/6/fileId", "file_not_found"],
    ]);
    expect(files.calls).toEqual(["doc", "big", "many", "wide", "ok", "gone"]);
    // A Mac applies no master from the pane: no message names apply_master there.
    const said = JSON.stringify(answer);
    expect(said).not.toContain("apply_master");
    expect(said).toContain(
      "the presentation's master cannot be changed from here: the user can apply that design by hand (Design > Themes > Browse for Themes) or keep these slides in a separate file",
    );
    const onWindows = setup(boardDeck({}, { plain: true }), {
      download: files.download,
      support: powerpointReadSupport(requirementsUpTo("1.10"), {
        platform: "PC",
        fileApi: true,
      }),
    });
    const windows = JSON.stringify(
      await onWindows.submit(
        call([
          {
            op: "insert_slides",
            fileId: "wide",
            afterSlideId: S1,
            applyLayoutId: CONTENT_LAYOUT_ID,
          },
        ]),
        context(),
      ),
    );
    expect(windows).toContain(
      "if the user wants the file's own master and size, call apply_master with this fileId first, alone",
    );

    const accepted = receipt(
      await submit(
        call([
          {
            op: "insert_slides",
            fileId: "ok",
            afterSlideId: S2,
            applyLayoutId: CONTENT_LAYOUT_ID,
          },
        ]),
        context("call-2"),
      ),
    );
    expect(cardText(accepted)).toContain(
      "3 new slides after slide 2 (layout Title, subline and content): “Order intake”, “Backlog”, “Margins”",
    );
    expect(accepted.undo_steps).toBe(3);
  });

  it("replaces a slide from a one-slide file, keeping the old slide's layout when none is given", async () => {
    const files = chatFiles({
      chart: { titles: ["Margins by quarter"] },
      two: { titles: ["A", "B"] },
    });
    const { submit } = setup(undefined, { download: files.download });
    const result = receipt(
      await submit(
        call([
          {
            op: "replace_slide",
            slideId: S3,
            fileId: "chart",
            applyLayoutId: null,
          },
        ]),
        context(),
      ),
    );
    expect(result.approval_preview.actions).toEqual([
      POWERPOINT_CHANGE_ACTIONS.replace,
    ]);
    expect(result.undo_steps).toBe(3);
    expect(result.warnings).toEqual([
      "Slide 3: the old slide's speaker notes, comments, animations, transitions and hidden state may go with it.",
    ]);
    expect(cardText(result)).toContain(
      "Slide 3\nReplace this slide with “Margins by quarter”\nThe old slide's speaker notes, comments, animations, transitions and hidden state may go with it.",
    );
    expect(powerpointAcceptedChange("call-1")!.ops[0]).toMatchObject({
      op: "replace_slide",
      layout: { id: CONTENT_LAYOUT_ID },
    });
    expect(
      codes(
        await submit(
          call([
            {
              op: "replace_slide",
              slideId: S3,
              fileId: "two",
              applyLayoutId: null,
            },
          ]),
          context("call-2"),
        ),
      ),
    ).toEqual([["/changes/0/fileId", "too_many_slides"]]);
  });

  it("names a deleted slide by its title and keeps at least one slide", async () => {
    const { submit } = setup();
    const result = receipt(
      await submit(call([{ op: "delete_slide", slideId: S2 }]), context()),
    );
    expect(result.approval_preview.actions).toEqual([
      POWERPOINT_CHANGE_ACTIONS.delete,
    ]);
    expect(cardText(result)).toContain(
      "Slide 2\nDelete this slide (“Revenue”)",
    );
    expect(result.undo_steps).toBe(1);
    const all = await submit(
      call(BOARD.map((slideId) => ({ op: "delete_slide", slideId }))),
      context("call-2"),
    );
    expect(codes(all).map(([, code]) => code)).toEqual([
      "last_slide",
      "last_slide",
      "last_slide",
      "last_slide",
    ]);
  });

  it("refuses conflicts: a deleted slide that is also moved, and anchors that move or go", async () => {
    const files = chatFiles({ f: { titles: ["New"] } });
    const { submit } = setup(undefined, { download: files.download });
    const answer = await submit(
      call([
        { op: "delete_slide", slideId: S1 },
        { op: "move_slide", slideId: S1, afterSlideId: S3 },
        { op: "move_slide", slideId: S2, afterSlideId: "end" },
        {
          op: "add_slide",
          layoutId: WIDE_LAYOUT_ID,
          afterSlideId: S2,
          fill: [],
        },
        { op: "replace_slide", slideId: S4, fileId: "f", applyLayoutId: null },
        {
          op: "insert_slides",
          fileId: "f",
          afterSlideId: S4,
          applyLayoutId: CONTENT_LAYOUT_ID,
        },
      ]),
      context(),
    );
    expect(codes(answer)).toEqual([
      ["/changes/1", "conflict"],
      ["/changes/3/afterSlideId", "conflict"],
      ["/changes/5/afterSlideId", "conflict"],
    ]);
  });

  it("refuses a move that leaves the slide where the rest of the change puts it", async () => {
    const { submit } = setup();
    const answer = await submit(
      call([
        { op: "delete_slide", slideId: S3 },
        { op: "move_slide", slideId: S4, afterSlideId: S2 },
        { op: "move_slide", slideId: S1, afterSlideId: "start" },
      ]),
      context(),
    );
    expect(codes(answer)).toEqual([
      ["/changes/1/afterSlideId", "invalid"],
      ["/changes/2/afterSlideId", "invalid"],
    ]);
    expect(issues(answer)[0].message).toContain("leave this operation out");
    const moved = receipt(
      await submit(
        call([{ op: "move_slide", slideId: S2, afterSlideId: S3 }]),
        context("call-2"),
      ),
    );
    expect(moved.undo_steps).toBe(1);
  });

  it("refuses a layout of another master and a layout change with another operation on the slide", async () => {
    const { submit } = setup(boardDeck({}, { plain: true }));
    const answer = await submit(
      call([
        { op: "change_layout", slideId: S1, layoutId: PLAIN_LAYOUT_ID },
        { op: "change_layout", slideId: S2, layoutId: WIDE_LAYOUT_ID },
        { op: "move_slide", slideId: S2, afterSlideId: S4 },
      ]),
      context(),
    );
    expect(codes(answer)).toEqual([
      ["/changes/2", "conflict"],
      ["/changes/0/layoutId", "other_master"],
    ]);
    const accepted = receipt(
      await submit(
        call([{ op: "change_layout", slideId: S2, layoutId: WIDE_LAYOUT_ID }]),
        context("call-2"),
      ),
    );
    expect(cardText(accepted)).toBe(
      [
        "Tidy the board deck.",
        "1 change on 1 slide.",
        "Slide 2",
        "New layout: Title and wide text",
        "Text in placeholders the new layout lacks stays where it is.",
        "To undo: click on the slide, then press ⌘Z once.",
      ].join("\n"),
    );
  });

  it("refuses giving a slide the layout it already has, which only brings back empty placeholders", async () => {
    const { submit } = setup();
    const answer = await submit(
      call([{ op: "change_layout", slideId: S2, layoutId: CONTENT_LAYOUT_ID }]),
      context(),
    );
    expect(codes(answer)).toEqual([["/changes/0/layoutId", "same_layout"]]);
    expect(JSON.stringify(answer)).toContain(
      "applying it again only brings back its empty placeholders",
    );
  });

  it("lists every change with no “and N more”, keeps the summary short and says Ctrl+Z on Windows", async () => {
    const { submit } = setup(undefined, { mac: false });
    const answer = receipt(
      await submit(
        call(
          Array.from({ length: 30 }, (_, i) => ({
            op: "add_slide",
            layoutId: WIDE_LAYOUT_ID,
            afterSlideId: "end",
            fill: [
              {
                key: "title",
                paragraphs: [
                  `Appendix ${i + 1}: regional detail for the quarter`,
                ],
              },
            ],
          })),
          "Add the appendix",
        ),
        context(),
      ),
    );
    expect(answer.approval_preview.summary).toBe("Add the appendix.");
    const card = cardText(answer);
    for (let i = 1; i <= 30; i++)
      expect(card).toContain(
        `New slide “Appendix ${i}: regional detail for the quarter” at the end`,
      );
    expect(card).not.toMatch(/and \d+ more/);
    expect(card).toMatch(
      /To undo: click on the slide, then press Ctrl\+Z 2 times\.$/,
    );
  });

  it("ends the step when the presentation is off or the host cannot write", async () => {
    const off = setup(undefined, { readEnabled: false });
    const answer = await off.submit(
      call([{ op: "delete_slide", slideId: S1 }]),
      context(),
    );
    expect(codes(answer)).toEqual([["", "inclusion_off"]]);
    expect(feedback(answer)).toEqual({
      terminal: true,
      recovery: "cannot_continue",
    });
    removeFakePowerPoint();
    const web = setup(undefined, {
      support: powerpointReadSupport(requirementsUpTo("1.10"), {
        platform: "OfficeOnline",
      }),
    });
    expect(
      codes(
        await web.submit(
          call([{ op: "delete_slide", slideId: S1 }]),
          context(),
        ),
      ),
    ).toEqual([["", "host_cannot_write"]]);
  });

  it("answers a redelivered call with its first answer", async () => {
    const files = chatFiles({ f: { titles: ["New"] } });
    const { submit } = setup(undefined, { download: files.download });
    const input = call([
      {
        op: "insert_slides",
        fileId: "f",
        afterSlideId: S1,
        applyLayoutId: CONTENT_LAYOUT_ID,
      },
    ]);
    const first = await submit(input, context());
    expect(await submit(input, context())).toBe(first);
    expect(files.calls).toEqual(["f"]);
  });
});

describe("powerpoint change parsing", () => {
  it("pins the operation list the configuration package's schema lists", () => {
    expect(POWERPOINT_CHANGE_OPS).toEqual([
      "replace_text",
      "set_paragraph",
      "fill_placeholder",
      "place_shape",
      "edit_table",
      "add_slide",
      "insert_slides",
      "replace_slide",
      "delete_slide",
      "move_slide",
      "change_layout",
      "set_format",
      "set_alt_text",
      "set_link",
      "edit_table_structure",
      "add_table",
      "add_text_box",
      "delete_shape",
      "set_z_order",
      "duplicate_slide",
      "reorder_paragraphs",
      "set_notes",
      "set_chart_data",
      "hide_slide",
      "unhide_slide",
      "apply_master",
    ]);
    expect(Object.values(POWERPOINT_CHANGE_ACTIONS)).toEqual([
      "powerpoint.change_slides",
      "powerpoint.delete_slides",
      "powerpoint.replace_slides",
      "powerpoint.apply_master",
    ]);
  });

  it("gives one recovery for mixed codes", () => {
    const issue = (code: PowerPointChangeIssue["code"]) => ({
      path: "",
      code,
      message: "",
    });
    expect(
      powerpointRecovery([issue("slide_not_found"), issue("inclusion_off")]),
    ).toEqual({
      terminal: true,
      recovery: "cannot_continue",
    });
    expect(
      powerpointRecovery([issue("conflict"), issue("layout_not_found")]),
    ).toEqual({
      terminal: false,
      recovery: "read_current_context",
    });
    expect(powerpointRecovery([issue("conflict")])).toEqual({
      terminal: false,
      recovery: "repair_arguments",
    });
  });
});
