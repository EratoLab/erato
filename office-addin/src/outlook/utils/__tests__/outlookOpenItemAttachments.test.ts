import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createMockAsyncResult } from "../../../test/helpers/asyncResult";
import {
  installMailboxRequirements,
  uninstallMailboxRequirements,
} from "../../../test/mocks/outlook/fakeItem";
import {
  installMockMailbox,
  uninstallMockMailbox,
} from "../../../test/mocks/outlook/mailbox";
import {
  OPEN_ITEM_READ_BUDGET_MS,
  fillOpenItemAttachments,
} from "../outlookOpenItemAttachments";

import type { GraphAttachment } from "../fetchOutlookMessageGraph";

type Read = (
  id: string,
  callback: (result: Office.AsyncResult<unknown>) => void,
) => void;

function openItem(read: Read) {
  const getAttachmentContentAsync = vi.fn(read);
  installMockMailbox().item = {
    itemId: "m1",
    attachments: [
      { id: "att-1", name: "Budget.xlsx" },
      { id: "att-2", name: "Invite.ics" },
    ],
    getAttachmentContentAsync,
  };
  return getAttachmentContentAsync;
}

const targets = (): GraphAttachment[] => [
  { id: "att-1", name: "Budget.xlsx" },
  { id: "att-2", name: "Invite.ics" },
];

beforeEach(() => installMailboxRequirements("1.8"));
afterEach(() => {
  vi.useRealTimers();
  uninstallMockMailbox();
  uninstallMailboxRequirements();
});

describe("fillOpenItemAttachments", () => {
  it("names the type of an attached calendar item", async () => {
    openItem((_id, callback) =>
      callback(
        createMockAsyncResult({ format: "iCalendar", content: "BEGIN:VCAL" }),
      ),
    );
    const attachments = targets();

    await fillOpenItemAttachments("m1", attachments);

    expect(attachments[1]).toMatchObject({
      contentBytes: btoa("BEGIN:VCAL"),
      contentType: "text/calendar",
    });
  });

  it("takes a file's type from Outlook's listing when EWS left it out", async () => {
    installMockMailbox().item = {
      itemId: "m1",
      attachments: [
        { id: "att-1", name: "Budget.pdf", contentType: "application/pdf" },
      ],
      getAttachmentContentAsync: (
        _id: string,
        callback: (result: Office.AsyncResult<unknown>) => void,
      ) =>
        callback(createMockAsyncResult({ format: "base64", content: "JVBE" })),
    };
    const attachments: GraphAttachment[] = [
      { id: "att-1", name: "Budget.pdf" },
    ];

    await fillOpenItemAttachments("m1", attachments);

    expect(attachments[0]).toMatchObject({
      contentBytes: "JVBE",
      contentType: "application/pdf",
    });
  });

  it("reads nothing once stopped", async () => {
    const read = openItem(() => undefined);
    const stop = new AbortController();
    stop.abort();
    const attachments = targets();

    await fillOpenItemAttachments("m1", attachments, stop.signal);

    expect(read).not.toHaveBeenCalled();
    expect(attachments[0].contentBytes).toBeUndefined();
  });

  it("gives up on a read that never answers at the pass's deadline", async () => {
    vi.useFakeTimers();
    const read = openItem(() => undefined);
    const attachments = targets();
    let settled = false;
    void fillOpenItemAttachments("m1", attachments).then(() => {
      settled = true;
    });

    await vi.advanceTimersByTimeAsync(OPEN_ITEM_READ_BUDGET_MS);

    expect(settled).toBe(true);
    expect(read).toHaveBeenCalledTimes(1);
    expect(attachments.every(({ contentBytes }) => !contentBytes)).toBe(true);
  });

  it("returns at a stop during a read", async () => {
    openItem(() => undefined);
    const stop = new AbortController();
    const pass = fillOpenItemAttachments("m1", targets(), stop.signal);

    stop.abort();

    await expect(pass).resolves.toBeUndefined();
  });
});
