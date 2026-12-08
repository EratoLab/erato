import { i18n } from "@lingui/core";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import {
  fakeAppointmentCompose,
  fakeMessageCompose,
  fakeMessageRead,
  installMailboxRequirements,
  FakeSeriesTime,
  installMasterCategories,
  installSeriesTime,
  uninstallMailboxRequirements,
} from "../../../test/mocks/outlook/fakeItem";
import {
  installMockMailbox,
  uninstallMockMailbox,
} from "../../../test/mocks/outlook/mailbox";
import { itemChangesAvailable } from "../../hooks/useOutlookItemChangeTools";
import { attachmentName } from "../outlookChatAttachments";
import { ITEM_CALL_TIMEOUT_MS } from "../outlookItemAccess";
import {
  OUTLOOK_APPLY_CALLS_KEY,
  createOutlookItemChangeApply,
} from "../outlookItemChangeApply";
import {
  createOutlookItemChangeSubmission,
  resetStagedItemChangesForTests,
} from "../outlookItemChangeCheck";
import { parseOutlookItemChanges } from "../outlookItemChanges";
import schema from "../outlookItemChanges.schema.json";
import { createOutlookProposalExecutor } from "../outlookProposalApply";
import {
  createAttachToReplyExecutor,
  openReplyWithStagedFiles,
  resetReplyAttachmentsForTests,
  stagedReplyAttachments,
} from "../outlookReplyAttachments";

import type { ChatFileDownloader } from "../../../utils/chatFile";
import type { ClientToolCallContext } from "@erato/frontend/library";

const DANA = {
  emailAddress: "dana.park@example.com",
  displayName: "Dana Park",
};
const LEE = { emailAddress: "lee@example.org", displayName: "Lee Ortiz" };
const SAM = { emailAddress: "sam@example.net", displayName: "Sam Ito" };

let mailbox: ReturnType<typeof installMockMailbox>;

beforeAll(() => i18n.loadAndActivate({ locale: "en", messages: {} }));
beforeEach(() => {
  mailbox = installMockMailbox();
  installMailboxRequirements("1.8");
  localStorage.clear();
  resetStagedItemChangesForTests();
  resetReplyAttachmentsForTests();
});
afterEach(() => {
  uninstallMockMailbox();
  uninstallMailboxRequirements();
  delete (Office.context as unknown as Record<string, unknown>).diagnostics;
});

function onHost(hostName: string, platform: string) {
  (mailbox as unknown as Record<string, unknown>).diagnostics = { hostName };
  (Office.context as unknown as Record<string, unknown>).diagnostics = {
    platform,
  };
}

const context = (
  toolCallId: string,
  messageId = "answer-1",
): ClientToolCallContext => ({ toolCallId, messageId, chatId: "chat-1" });

function open<T>(item: T): T {
  mailbox.item = item;
  return item;
}

const CHAT_FILES: Record<string, { name: string; size: number }> = {
  "file-report": { name: "report.pdf", size: 2048 },
  "file-sheet": { name: "q3.xlsx", size: 300 },
  "file-scan": { name: "scan.pdf", size: 1_572_864 },
};
const download: ChatFileDownloader = (fileId) => {
  if (fileId === "file-huge")
    return Promise.resolve({
      ok: false,
      notFound: false,
      reason: "",
      tooLarge: true,
    });
  const file = CHAT_FILES[fileId];
  return Promise.resolve(
    file
      ? {
          ok: true,
          file: { name: file.name, bytes: new Uint8Array(file.size).fill(65) },
        }
      : { ok: false, notFound: true, reason: "HTTP 404, not accepted" },
  );
};

async function check(input: unknown, callId = "call-1") {
  return createOutlookItemChangeSubmission({ download })(
    input,
    context(callId),
  );
}

const approve = (callId = "call-1", messageId = "answer-1") =>
  createOutlookItemChangeApply()(
    { proposal_call_id: callId, draft_id: callId, confirmation: null },
    context(`${callId}.apply`, messageId),
  );

describe("parseOutlookItemChanges", () => {
  it("reads every op the schema offers", () => {
    const samples: Record<string, unknown> = {
      set_recipients: {
        op: "set_recipients",
        field: "to",
        recipients: [{ email: "dana.park@example.com", name: "Dana Park" }],
      },
      add_recipients: {
        op: "add_recipients",
        field: "cc",
        recipients: [{ email: "lee@example.org" }],
      },
      remove_recipients: {
        op: "remove_recipients",
        field: "bcc",
        emails: ["sam@example.net"],
      },
      add_attachments: {
        op: "add_attachments",
        files: [{ fileId: "erato-file://file-report", name: null }],
      },
      add_categories: { op: "add_categories", categories: ["Follow up"] },
      remove_categories: { op: "remove_categories", categories: ["Done"] },
      set_time: { op: "set_time", start: "2026-12-10T10:00:00+01:00" },
      set_location: { op: "set_location", location: "Room 4" },
      add_locations: {
        op: "add_locations",
        locations: [{ type: "room", id: "room-4@example.com" }],
      },
      remove_locations: {
        op: "remove_locations",
        locations: [{ type: "custom", id: "Lobby" }],
      },
      set_recurrence: {
        op: "set_recurrence",
        recurrence: {
          type: "weekday",
          startDate: "2026-12-09",
          startTime: "09:00",
          durationMinutes: 15,
        },
      },
      set_sensitivity: { op: "set_sensitivity", sensitivity: "private" },
    };
    const schemaOps = schema.properties.changes.items.anyOf.flatMap(
      (option) => {
        const op = option.properties.op as { enum?: string[]; const?: string };
        return op.enum ?? [op.const!];
      },
    );
    expect(schemaOps.sort()).toEqual(Object.keys(samples).sort());
    expect(
      parseOutlookItemChanges({ changes: Object.values(samples) }).ok,
    ).toBe(true);
  });

  it("names the path of each problem", () => {
    const parsed = parseOutlookItemChanges({
      changes: [
        {
          op: "add_recipients",
          field: "cc",
          recipients: [{ email: "not an address" }],
        },
        { op: "add_recipients", field: "fax", recipients: [], extra: 1 },
        { op: "forward" },
      ],
    });
    expect(parsed.ok).toBe(false);
    if (parsed.ok) return;
    expect(parsed.issues.map(({ path, code }) => [path, code])).toEqual([
      ["/changes/0/recipients/0/email", "invalid_email"],
      ["/changes/1/extra", "unknown_field"],
      ["/changes/1/field", "invalid"],
      ["/changes/1/recipients", "too_few"],
      ["/changes/2/op", "unknown_op"],
    ]);
  });
});

describe("the check", () => {
  it("stages an added Cc and shows it on the card with its address", async () => {
    open(fakeMessageCompose({ to: [DANA] }));

    const result = await check({
      changes: [
        {
          op: "add_recipients",
          field: "cc",
          recipients: [{ email: LEE.emailAddress, name: LEE.displayName }],
        },
      ],
    });

    expect(result).toEqual({
      ok: true,
      result: {
        draft_id: "call-1",
        status: "awaiting_user",
        changes: 1,
        note: "Nothing is changed until the user decides.",
        approval_preview: {
          title: "Change this email",
          summary: "Cc: add Lee Ortiz <lee@example.org>",
          actions: ["outlook.change_recipients"],
        },
      },
    });
  });

  it("shows who a set removes", async () => {
    open(fakeMessageCompose({ to: [DANA, LEE] }));

    const result = await check({
      changes: [
        {
          op: "set_recipients",
          field: "to",
          recipients: [
            { email: "DANA.PARK@example.com" },
            { email: SAM.emailAddress },
          ],
        },
      ],
    });

    expect(result.ok && result.result).toMatchObject({
      approval_preview: {
        summary: "To: add sam@example.net, remove Lee Ortiz <lee@example.org>",
      },
    });
  });

  it("refuses recipients on a received email and fields of the other kind of item", async () => {
    open(fakeMessageRead());
    const onRead = await check({
      changes: [
        {
          op: "add_recipients",
          field: "to",
          recipients: [{ email: SAM.emailAddress }],
        },
      ],
    });
    expect(!onRead.ok && onRead.validationErrors?.[0]?.code).toBe(
      "not_compose",
    );

    open(fakeAppointmentCompose());
    const wrongField = await check(
      {
        changes: [
          {
            op: "add_recipients",
            field: "cc",
            recipients: [{ email: SAM.emailAddress }],
          },
        ],
      },
      "call-2",
    );
    expect(!wrongField.ok && wrongField.validationErrors?.[0]).toMatchObject({
      path: "/changes/0/field",
      code: "wrong_field",
    });
  });

  it("refuses a change the card cannot show in full", async () => {
    open(fakeMessageCompose());
    const recipients = Array.from({ length: 20 }, (_, index) => ({
      email: `participant.number.${index}@example.com`,
      name: `Participant Number ${index}`,
    }));

    const result = await check({
      changes: [{ op: "add_recipients", field: "bcc", recipients }],
    });

    expect(!result.ok && result.validationErrors?.[0]?.code).toBe(
      "card_too_long",
    );
  });

  it("ends the attempt when the item already looks like that", async () => {
    open(fakeMessageCompose({ cc: [LEE] }));

    const result = await check({
      changes: [
        {
          op: "add_recipients",
          field: "cc",
          recipients: [{ email: "Lee@Example.org" }],
        },
      ],
    });

    expect(result).toMatchObject({
      ok: false,
      validationErrors: [{ code: "no_change" }],
      submissionFeedback: { terminal: true },
    });
  });

  it("refuses when nothing is open", async () => {
    const result = await check({
      changes: [
        {
          op: "add_recipients",
          field: "cc",
          recipients: [{ email: SAM.emailAddress }],
        },
      ],
    });
    expect(result).toMatchObject({
      ok: false,
      validationErrors: [{ code: "no_item" }],
      submissionFeedback: { terminal: true, recovery: "cannot_continue" },
    });
  });

  it("is offered on drafts, appointments and, for categories, received email", () => {
    expect(itemChangesAvailable()).toBe(false);
    open(fakeMessageRead());
    expect(itemChangesAvailable()).toBe(true);
    installMailboxRequirements("1.7");
    expect(itemChangesAvailable()).toBe(false);
    installMailboxRequirements("1.8");
    open(fakeMessageCompose());
    expect(itemChangesAvailable()).toBe(true);
    open(fakeAppointmentCompose());
    expect(itemChangesAvailable()).toBe(true);
  });
});

describe("the apply", () => {
  it("adds without touching the rest of the field", async () => {
    const item = open(fakeMessageCompose({ cc: [DANA] }));
    await check({
      changes: [
        {
          op: "add_recipients",
          field: "cc",
          recipients: [{ email: LEE.emailAddress, name: LEE.displayName }],
        },
      ],
    });

    const result = await approve();

    expect(result).toEqual({
      ok: true,
      result: {
        status: "applied",
        steps: [{ step: "cc recipients", status: "applied" }],
      },
    });
    expect(item.cc.current()).toEqual([DANA, LEE]);
    expect(item.cc.setAsync).not.toHaveBeenCalled();
  });

  it("keeps a recipient the user added after the check when it removes another", async () => {
    const item = open(fakeAppointmentCompose({ required: [DANA, LEE] }));
    await check({
      changes: [
        {
          op: "remove_recipients",
          field: "required_attendees",
          emails: [LEE.emailAddress],
        },
      ],
    });
    item.requiredAttendees.edit([DANA, LEE, SAM]);

    await approve();

    expect(item.requiredAttendees.current()).toEqual([DANA, SAM]);
  });

  it("writes nothing on another item and answers which", async () => {
    const item = open(fakeMessageCompose());
    await check({
      changes: [
        {
          op: "add_recipients",
          field: "to",
          recipients: [{ email: SAM.emailAddress }],
        },
      ],
    });
    open(fakeMessageCompose());

    expect(await approve()).toEqual({
      ok: true,
      result: { status: "unavailable", reason: "other_item" },
    });
    expect(item.to.addAsync).not.toHaveBeenCalled();
  });

  it("writes once per call, also after a reload", async () => {
    const item = open(fakeMessageCompose());
    await check({
      changes: [
        {
          op: "add_recipients",
          field: "to",
          recipients: [{ email: SAM.emailAddress }],
        },
      ],
    });
    const first = await approve();
    const replay = await approve();

    expect(replay).toEqual(first);
    expect(item.to.addAsync).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem(OUTLOOK_APPLY_CALLS_KEY)).toContain(
      "call-1.apply",
    );
  });

  it("answers stale for a change of another answer", async () => {
    open(fakeMessageCompose());
    await check({
      changes: [
        {
          op: "add_recipients",
          field: "to",
          recipients: [{ email: SAM.emailAddress }],
        },
      ],
    });

    expect(await approve("call-1", "answer-2")).toEqual({
      ok: true,
      result: { status: "stale", reason: "draft_lost" },
    });
  });

  it("keeps the organizer when a set leaves them out, and refuses removing them", async () => {
    const ORGANIZER = {
      emailAddress: "kim.lund@example.com",
      displayName: "Kim Lund",
    };
    const item = open(
      fakeAppointmentCompose({
        organizer: ORGANIZER,
        required: [ORGANIZER, DANA, LEE],
      }),
    );
    const checked = await check({
      changes: [
        {
          op: "set_recipients",
          field: "required_attendees",
          recipients: [
            { email: DANA.emailAddress },
            { email: SAM.emailAddress },
          ],
        },
      ],
    });
    expect(checked.ok && checked.result).toMatchObject({
      approval_preview: {
        summary:
          "Required attendees: add sam@example.net, remove Lee Ortiz <lee@example.org>",
      },
    });

    await approve();

    expect(
      item.requiredAttendees.current().map(({ emailAddress }) => emailAddress),
    ).toEqual([ORGANIZER.emailAddress, DANA.emailAddress, SAM.emailAddress]);

    const removal = await check(
      {
        changes: [
          {
            op: "remove_recipients",
            field: "required_attendees",
            emails: ["Kim.Lund@example.com"],
          },
        ],
      },
      "call-2",
    );
    expect(!removal.ok && removal.validationErrors?.[0]).toMatchObject({
      path: "/changes/0/emails",
      code: "organizer",
    });
  });

  it("removes one of 150 recipients in calls of at most 100", async () => {
    const many = Array.from({ length: 150 }, (_, index) => ({
      emailAddress: `member.${index}@example.com`,
      displayName: `Member ${index}`,
    }));
    const item = open(fakeMessageCompose({ to: many }));
    await check({
      changes: [
        {
          op: "remove_recipients",
          field: "to",
          emails: ["member.7@example.com"],
        },
      ],
    });

    const result = await approve();

    expect(result.ok && result.result).toMatchObject({ status: "applied" });
    expect(item.to.current()).toEqual(
      many.filter(
        ({ emailAddress }) => emailAddress !== "member.7@example.com",
      ),
    );
    expect(item.to.setAsync.mock.calls[0][0]).toHaveLength(100);
    expect(item.to.addAsync.mock.calls[0][0]).toHaveLength(49);
  });

  it("refuses a display name that holds an address", () => {
    const parsed = parseOutlookItemChanges({
      changes: [
        {
          op: "add_recipients",
          field: "to",
          recipients: [
            {
              email: "sam@example.net",
              name: "Dana Park <dana.park@example.com>",
            },
            { email: "lee@example.org", name: "LEE@example.org" },
          ],
        },
      ],
    });
    expect(!parsed.ok && parsed.issues).toEqual([
      {
        path: "/changes/0/recipients/0/name",
        code: "name_looks_like_address",
        message:
          "A display name must not contain an address; send the name alone or null.",
      },
    ]);
  });

  it("reports which field failed when Outlook refuses one", async () => {
    const item = open(fakeMessageCompose({ to: [DANA] }));
    await check({
      changes: [
        {
          op: "add_recipients",
          field: "to",
          recipients: [{ email: SAM.emailAddress }],
        },
        {
          op: "add_recipients",
          field: "bcc",
          recipients: [{ email: LEE.emailAddress }],
        },
      ],
    });
    item.bcc.failWrites("Recipient limit reached");

    const result = await approve();

    expect(result).toEqual({
      ok: true,
      result: {
        status: "partial",
        reason: "some_failed",
        steps: [
          { step: "to recipients", status: "applied" },
          {
            step: "bcc recipients",
            status: "failed",
            error: "Recipient limit reached",
          },
        ],
      },
    });
  });
});

describe("attachments", () => {
  it("attaches chat files to a draft and names them on the card", async () => {
    const item = open(fakeMessageCompose());
    const checked = await check({
      changes: [
        {
          op: "add_attachments",
          files: [
            { fileId: "erato-file://file-report" },
            { fileId: "file-sheet", name: "Q3 numbers" },
          ],
        },
      ],
    });
    expect(checked.ok && checked.result).toMatchObject({
      approval_preview: {
        summary: "Attach: report.pdf (2 KB), Q3 numbers.xlsx (300 B)",
        actions: ["outlook.add_attachments"],
      },
    });

    const result = await approve();

    expect(result.ok && result.result).toMatchObject({ status: "applied" });
    expect(item.attachments.added.map(({ name }) => name)).toEqual([
      "report.pdf",
      "Q3 numbers.xlsx",
    ]);
    expect(atob(item.attachments.added[1].base64)).toBe("A".repeat(300));
  });

  it("ends a name the model gives in the file's own extension", async () => {
    expect(attachmentName("Report v1.2", "report.pdf")).toBe("Report v1.2.pdf");
    expect(attachmentName("Q3 figures.pdf", "q3.xlsx")).toBe(
      "Q3 figures.pdf.xlsx",
    );
    expect(attachmentName("FINAL.PDF", "report.pdf")).toBe("FINAL.PDF");

    const item = open(fakeMessageCompose());
    const checked = await check({
      changes: [
        {
          op: "add_attachments",
          files: [{ fileId: "file-sheet", name: "Q3 figures.pdf" }],
        },
      ],
    });
    expect(checked.ok && checked.result).toMatchObject({
      approval_preview: { summary: "Attach: Q3 figures.pdf.xlsx (300 B)" },
    });
    await approve();
    expect(item.attachments.added.map(({ name }) => name)).toEqual([
      "Q3 figures.pdf.xlsx",
    ]);
  });

  it("answers unconfirmed for a file Outlook did not confirm in time, as it may still land", async () => {
    const item = open(fakeMessageCompose({ to: [DANA] }));
    await check({
      changes: [
        {
          op: "add_recipients",
          field: "cc",
          recipients: [{ email: SAM.emailAddress }],
        },
        { op: "add_attachments", files: [{ fileId: "file-report" }] },
      ],
    });
    // The upload never answers, as on a slow link.
    item.addFileAttachmentFromBase64Async.mockImplementation(() => undefined);
    vi.useFakeTimers();
    try {
      const pending = approve();
      await vi.advanceTimersByTimeAsync(ITEM_CALL_TIMEOUT_MS * 8);

      expect(await pending).toEqual({
        ok: true,
        result: {
          status: "unconfirmed",
          reason: "host_timeout",
          steps: [
            { step: "cc recipients", status: "applied" },
            {
              step: "attachment report.pdf",
              status: "unconfirmed",
              error: expect.stringContaining("timed out"),
            },
          ],
        },
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("stops downloading once the files exceed what one change takes", async () => {
    open(fakeMessageCompose());
    const fetched: string[] = [];
    const large: ChatFileDownloader = (fileId) => {
      fetched.push(fileId);
      return Promise.resolve({
        ok: true,
        file: { name: `${fileId}.pdf`, bytes: new Uint8Array(15_000_000) },
      });
    };
    const result = await createOutlookItemChangeSubmission({
      download: large,
    })(
      {
        changes: [
          {
            op: "add_attachments",
            files: [{ fileId: "a" }, { fileId: "b" }, { fileId: "c" }],
          },
        ],
      },
      context("call-1"),
    );

    expect(!result.ok && result.validationErrors?.[0]?.code).toBe(
      "files_too_large",
    );
    expect(fetched).toEqual(["a", "b"]);
  });

  it("writes the size on the card with the user's decimal mark", async () => {
    open(fakeMessageCompose());
    i18n.loadAndActivate({ locale: "de", messages: {} });
    try {
      const checked = await check({
        changes: [{ op: "add_attachments", files: [{ fileId: "file-scan" }] }],
      });
      expect(checked.ok && checked.result).toMatchObject({
        approval_preview: { summary: "Attach: scan.pdf (1,5 MB)" },
      });
    } finally {
      i18n.loadAndActivate({ locale: "en", messages: {} });
    }
  });

  it("names a missing or too large file", async () => {
    open(fakeAppointmentCompose());
    const result = await check({
      changes: [
        {
          op: "add_attachments",
          files: [{ fileId: "file-gone" }, { fileId: "file-huge" }],
        },
      ],
    });
    expect(!result.ok && result.validationErrors).toEqual([
      expect.objectContaining({
        path: "/changes/0/files/0/fileId",
        code: "file_not_found",
      }),
      expect.objectContaining({
        path: "/changes/0/files/1/fileId",
        code: "file_too_large",
      }),
    ]);
  });

  it("needs a draft and Mailbox 1.8", async () => {
    const change = {
      changes: [{ op: "add_attachments", files: [{ fileId: "file-report" }] }],
    };
    open(fakeMessageRead());
    const onRead = await check(change);
    expect(!onRead.ok && onRead.validationErrors?.[0]?.code).toBe(
      "not_compose",
    );

    installMailboxRequirements("1.7");
    open(fakeMessageCompose());
    const oldHost = await check(change, "call-2");
    expect(!oldHost.ok && oldHost.validationErrors?.[0]?.code).toBe(
      "not_supported",
    );
  });
});

describe("files for a reply", () => {
  const attach = createAttachToReplyExecutor({
    download,
    live: () => ({ item: mailbox.item as never, kind: "message_read" }),
  });

  it("stages the files for the answer and opens the reply with them", async () => {
    installMailboxRequirements("1.15");
    const item = open(fakeMessageRead());

    const staged = await attach(
      { files: [{ fileId: "file-report" }] },
      context("attach-1", "answer-7"),
    );
    expect(staged).toEqual({
      ok: true,
      result: expect.objectContaining({
        status: "staged",
        files: [{ name: "report.pdf", size: 2048 }],
      }),
    });

    expect(
      await openReplyWithStagedFiles("outlook.reply", "Hi", false, "answer-7"),
    ).toBe("opened_with_files");
    expect(item.opened).toEqual([
      {
        htmlBody: "Hi",
        attachments: [
          {
            type: "base64",
            name: "report.pdf",
            base64file: btoa("A".repeat(2048)),
          },
        ],
      },
    ]);
    expect(stagedReplyAttachments("answer-7")).toEqual([]);
  });

  it("reports a reply opened with files as applied but unverified", async () => {
    installMailboxRequirements("1.15");
    const item = open(fakeMessageRead());
    await attach(
      { files: [{ fileId: "file-report" }] },
      context("attach-1", "answer-7"),
    );
    const execute = createOutlookProposalExecutor("open_reply", () => ({
      itemIdentity: () => "read-item-1",
      message: (messageId) =>
        messageId === "answer-7"
          ? {
              content: [
                { content_type: "text", text: "```erato-email\nHi\n```" },
              ],
              artifact: undefined,
              sendItemIdentity: "read-item-1",
              latest: true,
            }
          : undefined,
    }));

    const answer = await execute(
      { proposal_call_id: "p1", action: "outlook.reply", item_identity: null },
      context("p1.apply", "answer-7"),
    );

    expect(answer).toEqual({
      ok: true,
      result: { status: "applied", reason: "files_unverified" },
    });
    expect(item.opened).toHaveLength(1);
  });

  it("opens the reply without the files where the host refuses them", async () => {
    installMailboxRequirements("1.15");
    const item = open(fakeMessageRead());
    item.refuseFilesInReplies();
    await attach(
      { files: [{ fileId: "file-sheet" }] },
      context("attach-1", "answer-7"),
    );

    expect(
      await openReplyWithStagedFiles("outlook.reply", "Hi", false, "answer-7"),
    ).toBe("opened_without_files");
    expect(item.opened).toEqual(["Hi"]);
  });

  it("keeps files of one email away from another", async () => {
    installMailboxRequirements("1.15");
    open(fakeMessageRead());
    await attach(
      { files: [{ fileId: "file-sheet" }] },
      context("attach-1", "answer-7"),
    );
    open(fakeMessageRead([], "read-item-1"));
    expect(stagedReplyAttachments("answer-7")).toHaveLength(1);

    open(fakeMessageRead([], "read-item-2"));
    expect(stagedReplyAttachments("answer-7")).toEqual([]);
  });

  it("refuses below Mailbox 1.15", async () => {
    open(fakeMessageRead());
    const result = await attach(
      { files: [{ fileId: "file-sheet" }] },
      context("attach-1", "answer-7"),
    );
    expect(result.ok).toBe(false);
  });
});

describe("categories", () => {
  beforeEach(() =>
    installMasterCategories(mailbox as unknown as Record<string, unknown>, [
      "Follow up",
      "Finance",
      "Done",
    ]),
  );

  it("categorizes a received email with the list's own spelling", async () => {
    const item = open(fakeMessageRead(["Done"]));
    const checked = await check({
      changes: [
        { op: "add_categories", categories: ["follow UP", "Finance"] },
        { op: "remove_categories", categories: ["done"] },
      ],
    });
    expect(checked.ok && checked.result).toMatchObject({
      approval_preview: {
        title: "Change this email",
        summary: "Categories: add Follow up, Finance, remove Done",
        actions: ["outlook.change_categories"],
      },
    });

    await approve();

    expect(item.categories.current()).toEqual(["Follow up", "Finance"]);
  });

  it("applies on the same received email opened again, never on another", async () => {
    open(fakeMessageRead([], "read-item-1"));
    await check({
      changes: [{ op: "add_categories", categories: ["Finance"] }],
    });
    const again = open(fakeMessageRead([], "read-item-1"));
    expect((await approve()).ok).toBe(true);
    expect(again.categories.current()).toEqual(["Finance"]);

    open(fakeMessageRead([], "read-item-1"));
    await check(
      { changes: [{ op: "add_categories", categories: ["Done"] }] },
      "call-2",
    );
    const other = open(fakeMessageRead([], "read-item-2"));
    expect(await approve("call-2")).toEqual({
      ok: true,
      result: { status: "unavailable", reason: "other_item" },
    });
    expect(other.categories.addAsync).not.toHaveBeenCalled();
  });

  it("names the list when a category is not in it", async () => {
    open(fakeMessageRead());
    const result = await check({
      changes: [{ op: "add_categories", categories: ["Urgent"] }],
    });
    expect(!result.ok && result.validationErrors?.[0]).toMatchObject({
      path: "/changes/0/categories/0",
      code: "unknown_category",
      message: expect.stringContaining("Available: Follow up, Finance, Done."),
    });
  });

  it("refuses categories on a draft in Outlook on the web and new Outlook", async () => {
    (mailbox as unknown as Record<string, unknown>).diagnostics = {
      hostName: "newOutlookWindows",
    };
    open(fakeMessageCompose());
    const onDraft = await check({
      changes: [{ op: "add_categories", categories: ["Finance"] }],
    });
    expect(!onDraft.ok && onDraft.validationErrors?.[0]?.code).toBe(
      "not_supported_here",
    );

    open(fakeMessageRead());
    expect(
      (
        await check(
          {
            changes: [{ op: "add_categories", categories: ["Finance"] }],
          },
          "call-2",
        )
      ).ok,
    ).toBe(true);
  });

  it("still refuses recipients and files on a received email", async () => {
    open(fakeMessageRead());
    const result = await check({
      changes: [
        { op: "add_categories", categories: ["Finance"] },
        { op: "add_attachments", files: [{ fileId: "file-report" }] },
      ],
    });
    expect(
      !result.ok && result.validationErrors?.map(({ code }) => code),
    ).toEqual(["not_compose"]);
  });
});

describe("appointment fields", () => {
  const WEEKLY = {
    type: "weekly",
    interval: 2,
    days: ["tue", "thu"],
    startDate: "2026-12-08",
    endDate: "2027-03-30",
    startTime: "10:00",
    durationMinutes: 30,
    timeZone: "W. Europe Standard Time",
  };

  beforeEach(() => installSeriesTime());

  it("moves the start and keeps the duration", async () => {
    const item = open(fakeAppointmentCompose());
    const checked = await check({
      changes: [{ op: "set_time", start: "2026-12-10T14:00:00Z" }],
    });
    expect(checked.ok && checked.result).toMatchObject({
      approval_preview: {
        title: "Change this appointment",
        summary: expect.stringMatching(/^Time: .+ \(was .+\)$/),
        actions: ["outlook.change_appointment"],
      },
    });

    await approve();

    expect(item.state.start.toISOString()).toBe("2026-12-10T14:00:00.000Z");
    expect(item.state.end.toISOString()).toBe("2026-12-10T14:30:00.000Z");
  });

  it("refuses an end before the start and a time on a series", async () => {
    open(fakeAppointmentCompose());
    const inverted = await check({
      changes: [
        {
          op: "set_time",
          start: "2026-12-10T14:00:00Z",
          end: "2026-12-10T13:00:00Z",
        },
      ],
    });
    expect(!inverted.ok && inverted.validationErrors?.[0]?.code).toBe(
      "end_before_start",
    );

    open(
      fakeAppointmentCompose({
        state: { recurrence: { recurrenceType: "daily" } },
      }),
    );
    const onSeries = await check(
      { changes: [{ op: "set_time", end: "2026-12-09T10:00:00Z" }] },
      "call-2",
    );
    expect(!onSeries.ok && onSeries.validationErrors?.[0]?.code).toBe(
      "series_time",
    );
  });

  it("moves one occurrence of a series", async () => {
    const item = open(
      fakeAppointmentCompose({
        seriesId: "series-1",
        state: { recurrence: { recurrenceType: "weekly" } },
      }),
    );
    const checked = await check({
      changes: [{ op: "set_time", start: "2026-12-09T15:00:00Z" }],
    });
    expect(checked.ok && checked.result).toMatchObject({
      approval_preview: { summary: expect.stringMatching(/^Time: /) },
    });

    await approve();

    expect(item.state.start.toISOString()).toBe("2026-12-09T15:00:00.000Z");
    expect(item.state.end.toISOString()).toBe("2026-12-09T15:30:00.000Z");
  });

  it("sets the location and rooms", async () => {
    const item = open(
      fakeAppointmentCompose({
        state: { rooms: [{ type: "custom", id: "Lobby" }] },
      }),
    );
    const checked = await check({
      changes: [
        { op: "set_location", location: "Room 4" },
        {
          op: "add_locations",
          locations: [{ type: "room", id: "room-4@example.com" }],
        },
        {
          op: "remove_locations",
          locations: [{ type: "custom", id: "lobby" }],
        },
      ],
    });
    expect(checked.ok && checked.result).toMatchObject({
      approval_preview: {
        summary:
          "Location: Room 4 (was none); Rooms and locations: add room-4@example.com, remove Lobby",
      },
    });

    await approve();

    expect(item.state.location).toBe("Room 4");
    expect(item.state.rooms).toEqual([
      { type: "room", id: "room-4@example.com" },
    ]);
  });

  it("writes a series pattern through Office.js's SeriesTime", async () => {
    const item = open(fakeAppointmentCompose());
    const checked = await check({
      changes: [{ op: "set_recurrence", recurrence: WEEKLY }],
    });
    expect(checked.ok && checked.result).toMatchObject({
      approval_preview: {
        summary:
          "Repeats every 2 weeks on Tue, Thu, 10:00 for 30 min, from Dec 8, 2026 until Mar 30, 2027 (W. Europe Standard Time)",
      },
    });

    await approve();

    const pattern = item.state.recurrence as {
      seriesTime: FakeSeriesTime;
    } & Record<string, unknown>;
    expect(pattern.seriesTime).toBeInstanceOf(FakeSeriesTime);
    expect({ ...pattern.seriesTime }).toEqual({
      startDate: "2026-12-08",
      endDate: "2027-03-30",
      startTime: "10:0",
      duration: 30,
    });
    expect(pattern).toMatchObject({
      recurrenceType: "weekly",
      recurrenceProperties: { interval: 2, days: ["tue", "thu"] },
      recurrenceTimeZone: { name: "W. Europe Standard Time" },
    });
  });

  it("names only zones Office.js offers for a series, also for the user's own", async () => {
    (
      Office as unknown as {
        MailboxEnums: { RecurrenceTimeZone?: Record<string, string> };
      }
    ).MailboxEnums.RecurrenceTimeZone = {
      WEurope: "W. Europe Standard Time",
    };
    open(fakeAppointmentCompose());
    const refused = await check({
      changes: [
        {
          op: "set_recurrence",
          recurrence: { ...WEEKLY, timeZone: "Volgograd Standard Time" },
        },
      ],
    });
    expect(!refused.ok && refused.validationErrors?.[0]?.code).toBe(
      "unknown_time_zone",
    );

    const userZone = vi
      .spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions")
      .mockReturnValue({
        timeZone: "Europe/Volgograd",
      } as Intl.ResolvedDateTimeFormatOptions);
    try {
      const item = open(fakeAppointmentCompose());
      const checked = await check(
        {
          changes: [
            { op: "set_recurrence", recurrence: { ...WEEKLY, timeZone: null } },
          ],
        },
        "call-2",
      );
      expect(checked.ok).toBe(true);
      await approve("call-2");
      expect(item.state.recurrence).not.toHaveProperty("recurrenceTimeZone");
    } finally {
      userZone.mockRestore();
    }
  });

  it("refuses a pattern Office.js would refuse, and one on an occurrence", async () => {
    const parsed = parseOutlookItemChanges({
      changes: [
        {
          op: "set_recurrence",
          recurrence: { ...WEEKLY, days: null },
        },
        {
          op: "set_recurrence",
          recurrence: {
            ...WEEKLY,
            type: "monthly",
            days: null,
            dayOfMonth: 3,
            weekNumber: "first",
            dayOfWeek: "mon",
          },
        },
        {
          op: "set_recurrence",
          recurrence: { ...WEEKLY, type: "daily" },
        },
      ],
    });
    expect(
      !parsed.ok && parsed.issues.map(({ path, code }) => [path, code]),
    ).toEqual([
      ["/changes/0/recurrence/days", "type"],
      ["/changes/1/recurrence", "day_rule"],
      ["/changes/2/recurrence/days", "not_for_type"],
    ]);

    open(fakeAppointmentCompose({ seriesId: "series-1" }));
    const onOccurrence = await check({
      changes: [{ op: "set_recurrence", recurrence: WEEKLY }],
    });
    expect(!onOccurrence.ok && onOccurrence.validationErrors?.[0]?.code).toBe(
      "occurrence",
    );
  });

  it("sets the sensitivity from Mailbox 1.14", async () => {
    const change = {
      changes: [{ op: "set_sensitivity", sensitivity: "private" }],
    };
    const item = open(fakeAppointmentCompose());
    const tooOld = await check(change);
    expect(!tooOld.ok && tooOld.validationErrors?.[0]?.code).toBe(
      "not_supported",
    );

    installMailboxRequirements("1.14");
    const checked = await check(change, "call-2");
    expect(checked.ok && checked.result).toMatchObject({
      approval_preview: { summary: "Sensitivity: Private (was Normal)" },
    });
    await approve("call-2");
    expect(item.state.sensitivity).toBe("private");
  });

  it("offers personal and confidential only in classic Outlook on Windows", async () => {
    installMailboxRequirements("1.14");
    const change = {
      changes: [{ op: "set_sensitivity", sensitivity: "confidential" }],
    };
    const hosts: [string, string][] = [
      ["OutlookWebApp", "OfficeOnline"],
      ["newOutlookWindows", "OfficeOnline"],
      ["Outlook", "Mac"],
    ];
    for (const [hostName, platform] of hosts) {
      onHost(hostName, platform);
      open(fakeAppointmentCompose());
      const refused = await check(change, `call-${hostName}`);
      expect(!refused.ok && refused.validationErrors?.[0]).toMatchObject({
        path: "/changes/0/sensitivity",
        code: "not_supported_here",
      });
    }

    onHost("Outlook", "PC");
    const item = open(fakeAppointmentCompose());
    expect((await check(change, "call-classic")).ok).toBe(true);
    await approve("call-classic");
    expect(item.state.sensitivity).toBe("confidential");
  });

  it("refuses appointment fields on an email", async () => {
    open(fakeMessageCompose());
    const result = await check({
      changes: [{ op: "set_location", location: "Room 4" }],
    });
    expect(!result.ok && result.validationErrors?.[0]?.code).toBe(
      "not_appointment",
    );
  });
});
