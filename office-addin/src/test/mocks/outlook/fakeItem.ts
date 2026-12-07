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
        list = next.map(toAddress);
        succeed(lastCallback<void>(args), undefined);
      },
    ),
    addAsync: vi.fn(
      (add: (Office.EmailUser | string)[], ...args: unknown[]) => {
        if (failure) return failWith(lastCallback<void>(args), failure);
        list = [...list, ...add.map(toAddress)];
        succeed(lastCallback<void>(args), undefined);
      },
    ),
  };
}

export type FakeRecipients = ReturnType<typeof fakeRecipients>;

export function fakeMessageCompose(
  fields: { to?: FakeAddress[]; cc?: FakeAddress[]; bcc?: FakeAddress[] } = {},
) {
  return {
    itemType: "message",
    conversationId: null,
    subject: { getAsync: vi.fn(), setAsync: vi.fn() },
    to: fakeRecipients(fields.to),
    cc: fakeRecipients(fields.cc),
    bcc: fakeRecipients(fields.bcc),
  };
}

export function fakeAppointmentCompose(
  fields: { required?: FakeAddress[]; optional?: FakeAddress[] } = {},
) {
  return {
    itemType: "appointment",
    subject: { getAsync: vi.fn(), setAsync: vi.fn() },
    requiredAttendees: fakeRecipients(fields.required),
    optionalAttendees: fakeRecipients(fields.optional),
  };
}

export function fakeMessageRead() {
  return {
    itemType: "message",
    subject: "Quarterly numbers",
    itemId: "read-item-1",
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
