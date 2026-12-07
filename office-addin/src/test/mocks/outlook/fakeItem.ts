import { vi } from "vitest";

import { createMockAsyncResult } from "../../helpers/asyncResult";

type Callback<T> = (result: Office.AsyncResult<T>) => void;

const succeed = <T>(callback: Callback<T> | undefined, value: T) =>
  callback?.(createMockAsyncResult(value));
const failWith = <T>(callback: Callback<T> | undefined, message: string) =>
  callback?.(
    createMockAsyncResult(undefined as T, "failed", {
      message,
      code: "GenericResponseError",
    }),
  );

/** Office.js passes the callback last; options may sit before it. */
const lastCallback = <T>(args: unknown[]) =>
  args.findLast((arg) => typeof arg === "function") as Callback<T> | undefined;

export interface FakeAddress {
  emailAddress: string;
  displayName: string;
}

const TOO_MANY_RECIPIENTS = "NumberOfRecipientsExceeded";

/** A recipients field that keeps what is set, like the host does. */
export function fakeRecipients(initial: FakeAddress[] = []) {
  let list = [...initial];
  let failure: string | null = null;
  const toAddress = (entry: Office.EmailUser | string): FakeAddress =>
    typeof entry === "string"
      ? { emailAddress: entry, displayName: entry }
      : {
          emailAddress: entry.emailAddress,
          displayName: entry.displayName,
        };
  return {
    current: () => list,
    edit: (next: FakeAddress[]) => {
      list = [...next];
    },
    failWrites: (message: string) => {
      failure = message;
    },
    getAsync: vi.fn((...args: unknown[]) =>
      succeed(
        lastCallback<FakeAddress[]>(args),
        list.map((entry) => ({ ...entry, recipientType: "user" })),
      ),
    ),
    setAsync: vi.fn(
      (next: (Office.EmailUser | string)[], ...args: unknown[]) => {
        if (failure) return failWith(lastCallback<void>(args), failure);
        if (next.length > 100)
          return failWith(lastCallback<void>(args), TOO_MANY_RECIPIENTS);
        list = next.map(toAddress);
        succeed(lastCallback<void>(args), undefined);
      },
    ),
    addAsync: vi.fn(
      (add: (Office.EmailUser | string)[], ...args: unknown[]) => {
        if (failure) return failWith(lastCallback<void>(args), failure);
        if (add.length > 100)
          return failWith(lastCallback<void>(args), TOO_MANY_RECIPIENTS);
        list = [...list, ...add.map(toAddress)];
        succeed(lastCallback<void>(args), undefined);
      },
    ),
  };
}

export type FakeRecipients = ReturnType<typeof fakeRecipients>;

/** An item's categories (Mailbox 1.8); the host refuses names outside the master list. */
export function fakeCategories(initial: string[] = []) {
  let names = [...initial];
  const details = (list: string[]) =>
    list.map((displayName) => ({ displayName, color: "Preset0" }));
  return {
    current: () => names,
    getAsync: vi.fn((...args: unknown[]) =>
      succeed(lastCallback(args), details(names)),
    ),
    addAsync: vi.fn((add: string[], ...args: unknown[]) => {
      names = [...names, ...add.filter((name) => !names.includes(name))];
      succeed(lastCallback<void>(args), undefined);
    }),
    removeAsync: vi.fn((remove: string[], ...args: unknown[]) => {
      names = names.filter((name) => !remove.includes(name));
      succeed(lastCallback<void>(args), undefined);
    }),
  };
}

/** The mailbox's category list. */
export function installMasterCategories(
  mailbox: Record<string, unknown>,
  names: string[],
) {
  mailbox.masterCategories = {
    getAsync: vi.fn((...args: unknown[]) =>
      succeed(
        lastCallback(args),
        names.map((displayName) => ({ displayName, color: "Preset1" })),
      ),
    ),
  };
}

/** Compose attachments: what was added from base64, by name. */
export function fakeAttachments() {
  const added: { name: string; base64: string }[] = [];
  let failure: string | null = null;
  return {
    added,
    failAdds: (message: string) => {
      failure = message;
    },
    addFileAttachmentFromBase64Async: vi.fn(
      (base64: string, name: string, ...args: unknown[]) => {
        if (failure) return failWith(lastCallback<string>(args), failure);
        added.push({ name, base64 });
        succeed(lastCallback<string>(args), `attachment-${added.length}`);
      },
    ),
  };
}

export function fakeMessageCompose(
  fields: { to?: FakeAddress[]; cc?: FakeAddress[]; bcc?: FakeAddress[] } = {},
) {
  const attachments = fakeAttachments();
  return {
    itemType: "message",
    conversationId: null,
    subject: { getAsync: vi.fn(), setAsync: vi.fn() },
    to: fakeRecipients(fields.to),
    cc: fakeRecipients(fields.cc),
    bcc: fakeRecipients(fields.bcc),
    categories: fakeCategories(),
    attachments,
    addFileAttachmentFromBase64Async:
      attachments.addFileAttachmentFromBase64Async,
  };
}

/** Office.js's SeriesTime, as far as a pattern written through it is concerned. */
export class FakeSeriesTime {
  startDate = "";
  endDate: string | null = null;
  startTime = "";
  duration = 0;
  setStartDate(date: string) {
    this.startDate = date;
  }
  setEndDate(date: string) {
    this.endDate = date;
  }
  setStartTime(hours: number, minutes: number) {
    this.startTime = `${hours}:${minutes}`;
  }
  setDuration(minutes: number) {
    this.duration = minutes;
  }
}

export function installSeriesTime() {
  (Office as unknown as Record<string, unknown>).SeriesTime = FakeSeriesTime;
}

export interface FakeAppointmentState {
  start: Date;
  end: Date;
  location: string;
  rooms: { id: string; type: string }[];
  recurrence: unknown;
  sensitivity: string;
}

export function fakeAppointmentCompose(
  fields: {
    required?: FakeAddress[];
    optional?: FakeAddress[];
    state?: Partial<FakeAppointmentState>;
    seriesId?: string;
    organizer?: FakeAddress;
  } = {},
) {
  const organizer = fields.organizer ?? {
    emailAddress: "organizer@example.com",
    displayName: "Organizer",
  };
  const attachments = fakeAttachments();
  const state: FakeAppointmentState = {
    start: new Date("2026-12-09T09:00:00Z"),
    end: new Date("2026-12-09T09:30:00Z"),
    location: "",
    rooms: [],
    // Office.js returns the series' pattern on an occurrence too.
    recurrence: fields.seriesId ? { recurrenceType: "weekly" } : null,
    sensitivity: "normal",
    ...fields.state,
  };
  const value = <T>(get: () => T, set: (next: T) => void) => ({
    getAsync: vi.fn((...args: unknown[]) => succeed(lastCallback(args), get())),
    setAsync: vi.fn((next: T, ...args: unknown[]) => {
      set(next);
      succeed(lastCallback<void>(args), undefined);
    }),
  });
  return {
    state,
    seriesId: fields.seriesId ?? "",
    start: value(
      () => state.start,
      (next: Date) => {
        const duration = state.end.getTime() - state.start.getTime();
        state.start = next;
        state.end = new Date(next.getTime() + duration);
      },
    ),
    end: value(
      () => state.end,
      (next: Date) => {
        state.end = next;
      },
    ),
    location: value(
      () => state.location,
      (next: string) => {
        state.location = next;
      },
    ),
    recurrence: value(
      () => state.recurrence,
      (next: unknown) => {
        state.recurrence = next;
      },
    ),
    sensitivity: value(
      () => state.sensitivity,
      (next: string) => {
        state.sensitivity = next;
      },
    ),
    enhancedLocation: {
      getAsync: vi.fn((...args: unknown[]) =>
        succeed(
          lastCallback(args),
          state.rooms.map((room) => ({
            locationIdentifier: room,
            displayName: room.id,
          })),
        ),
      ),
      addAsync: vi.fn(
        (add: { id: string; type: string }[], ...args: unknown[]) => {
          state.rooms = [...state.rooms, ...add];
          succeed(lastCallback<void>(args), undefined);
        },
      ),
      removeAsync: vi.fn(
        (remove: { id: string; type: string }[], ...args: unknown[]) => {
          state.rooms = state.rooms.filter(
            (room) => !remove.some((gone) => gone.id === room.id),
          );
          succeed(lastCallback<void>(args), undefined);
        },
      ),
    },
    itemType: "appointment",
    subject: { getAsync: vi.fn(), setAsync: vi.fn() },
    organizer: {
      getAsync: vi.fn((...args: unknown[]) =>
        succeed(lastCallback(args), organizer),
      ),
    },
    requiredAttendees: fakeRecipients(fields.required),
    optionalAttendees: fakeRecipients(fields.optional),
    categories: fakeCategories(),
    attachments,
    addFileAttachmentFromBase64Async:
      attachments.addFileAttachmentFromBase64Async,
  };
}

export function fakeMessageRead(
  categories: string[] = [],
  itemId = "read-item-1",
) {
  let refuseFiles = false;
  const opened: unknown[] = [];
  const display = vi.fn((formData: unknown, ...args: unknown[]) => {
    const files =
      typeof formData === "object" &&
      formData !== null &&
      "attachments" in formData;
    if (files && refuseFiles)
      throw new Error("Sys.ArgumentException: attachments");
    opened.push(formData);
    succeed(lastCallback<void>(args), undefined);
  });
  return {
    itemType: "message",
    subject: "Quarterly numbers",
    itemId,
    from: { emailAddress: "dana.park@example.com", displayName: "Dana Park" },
    to: [],
    cc: [],
    categories: fakeCategories(categories),
    opened,
    refuseFilesInReplies: () => {
      refuseFiles = true;
    },
    displayReplyFormAsync: display,
    displayReplyAllFormAsync: display,
  };
}

/** Answers every Mailbox requirement set up to `highest` (e.g. "1.8") as supported. */
export function installMailboxRequirements(highest: string) {
  const minor = (version: string) => Number(version.split(".")[1] ?? 0);
  (Office.context as unknown as Record<string, unknown>).requirements = {
    isSetSupported: vi.fn(
      (name: string, version: string) =>
        name === "Mailbox" && minor(version) <= minor(highest),
    ),
  };
}

export function uninstallMailboxRequirements() {
  delete (Office.context as unknown as Record<string, unknown>).requirements;
}
