import type { ItemRecipient, RecipientField } from "./outlookItemAccess";
import type { ClientToolValidationIssue } from "@erato/frontend/library";

/** Model-facing names: frozen once a configuration package references them. */
export const OUTLOOK_NAMESPACE = "outlook";
export const OUTLOOK_SUBMIT_ITEM_CHANGES_TOOL = "outlook_submit_item_changes";
export const OUTLOOK_APPLY_ITEM_CHANGES_TOOL = "outlook_apply_item_changes";

/**
 * The facet actions a checked change uses, as the receipt names them: a facet's
 * `client_actions_always_ask` that lists one makes every change that uses it ask.
 */
export const OUTLOOK_ITEM_CHANGE_ACTIONS = {
  recipients: "outlook.change_recipients",
  attachments: "outlook.add_attachments",
  categories: "outlook.change_categories",
  appointment: "outlook.change_appointment",
} as const;

export type OutlookItemChangeAction =
  (typeof OUTLOOK_ITEM_CHANGE_ACTIONS)[keyof typeof OUTLOOK_ITEM_CHANGE_ACTIONS];

export type OutlookItemChange =
  | {
      op: "set_recipients" | "add_recipients";
      field: RecipientField;
      recipients: ItemRecipient[];
    }
  | { op: "remove_recipients"; field: RecipientField; emails: string[] }
  | { op: "add_attachments"; files: ChatFileRef[] }
  | { op: "add_categories" | "remove_categories"; categories: string[] }
  | { op: "set_time"; start: string | null; end: string | null }
  | { op: "set_location"; location: string }
  | { op: "add_locations" | "remove_locations"; locations: ItemLocation[] }
  | { op: "set_recurrence"; recurrence: RecurrenceInput }
  | { op: "set_sensitivity"; sensitivity: AppointmentSensitivity };

export const APPOINTMENT_OPS: ReadonlySet<OutlookItemChange["op"]> = new Set([
  "set_time",
  "set_location",
  "add_locations",
  "remove_locations",
  "set_recurrence",
  "set_sensitivity",
]);

export type AppointmentChange = Extract<
  OutlookItemChange,
  {
    op:
      | "set_time"
      | "set_location"
      | "add_locations"
      | "remove_locations"
      | "set_recurrence"
      | "set_sensitivity";
  }
>;

export const isAppointmentChange = (
  change: OutlookItemChange,
): change is AppointmentChange => APPOINTMENT_OPS.has(change.op);

/** An enhanced location (Mailbox 1.8): a room by its address, or a place by its name. */
export interface ItemLocation {
  type: "room" | "custom";
  id: string;
}

export const SENSITIVITIES = [
  "normal",
  "personal",
  "private",
  "confidential",
] as const;
export type AppointmentSensitivity = (typeof SENSITIVITIES)[number];

export const WEEKDAYS = [
  "mon",
  "tue",
  "wed",
  "thu",
  "fri",
  "sat",
  "sun",
] as const;
export type Weekday = (typeof WEEKDAYS)[number];
const DAY_CHOICES = [...WEEKDAYS, "weekday", "weekendDay", "day"] as const;
export type DayChoice = (typeof DAY_CHOICES)[number];
const WEEK_NUMBERS = ["first", "second", "third", "fourth", "last"] as const;
export type WeekNumber = (typeof WEEK_NUMBERS)[number];
export const MONTHS = [
  "jan",
  "feb",
  "mar",
  "apr",
  "may",
  "jun",
  "jul",
  "aug",
  "sep",
  "oct",
  "nov",
  "dec",
] as const;
export type Month = (typeof MONTHS)[number];
const RECURRENCE_TYPES = [
  "daily",
  "weekday",
  "weekly",
  "monthly",
  "yearly",
] as const;

/** A series pattern in the shape Office.js takes it (Mailbox 1.7), dates and times in its zone. */
export interface RecurrenceInput {
  type: (typeof RECURRENCE_TYPES)[number];
  interval: number;
  days: Weekday[] | null;
  dayOfMonth: number | null;
  weekNumber: WeekNumber | null;
  dayOfWeek: DayChoice | null;
  month: Month | null;
  firstDayOfWeek: Weekday | null;
  startDate: string;
  endDate: string | null;
  startTime: string;
  durationMinutes: number;
  /** A Windows time zone name; null keeps the series' zone, or uses the user's. */
  timeZone: string | null;
}

/** A file of the chat, by the id the chat shows, and the name it gets in Outlook. */
export interface ChatFileRef {
  fileId: string;
  name: string | null;
}

export type ItemChangeIssue = ClientToolValidationIssue;

export const MAX_CHANGES = 20;
const MAX_RECIPIENTS = 100;
const MAX_EMAIL_CHARS = 320;
const MAX_NAME_CHARS = 255;
export const MAX_FILES = 10;
const MAX_FILE_ID_CHARS = 200;
const MAX_CATEGORIES = 20;
const MAX_LOCATIONS = 10;
const MAX_LOCATION_CHARS = 255;
const ISO_TIME =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/;
const CIVIL_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const CLOCK = /^([01]\d|2[0-3]):([0-5]\d)$/;
const EMAIL_PATTERN = /^[^\s@<>()",;:]+@[^\s@<>()",;:]+\.[^\s@<>()",;:]+$/;
const RECIPIENT_FIELDS: readonly RecipientField[] = [
  "to",
  "cc",
  "bcc",
  "required_attendees",
  "optional_attendees",
];

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

class Reader {
  readonly issues: ItemChangeIssue[] = [];

  fail(path: string, code: string, message: string): null {
    this.issues.push({ path, code, message });
    return null;
  }

  object(
    value: unknown,
    path: string,
    required: readonly string[],
    optional: readonly string[] = [],
  ): Record<string, unknown> | null {
    if (!isObject(value)) return this.fail(path, "type", "Expected an object.");
    const known = new Set([...required, ...optional]);
    for (const key of Object.keys(value))
      if (!known.has(key))
        this.fail(`${path}/${key}`, "unknown_field", `Unknown field "${key}".`);
    for (const key of required)
      if (!(key in value))
        this.fail(`${path}/${key}`, "missing", `"${key}" is required.`);
    return value;
  }

  array(
    value: unknown,
    path: string,
    min: number,
    max: number,
  ): unknown[] | null {
    if (!Array.isArray(value))
      return this.fail(path, "type", "Expected an array.");
    if (value.length < min)
      return this.fail(path, "too_few", `At least ${min} expected.`);
    if (value.length > max)
      return this.fail(path, "too_many", `At most ${max} allowed.`);
    return value;
  }

  text(value: unknown, path: string, max: number): string | null {
    if (typeof value !== "string")
      return this.fail(path, "type", "Expected a string.");
    const trimmed = value.trim();
    if (!trimmed) return this.fail(path, "empty", "Must not be empty.");
    if (trimmed.length > max)
      return this.fail(path, "too_long", `At most ${max} characters.`);
    return trimmed;
  }

  oneOf<T extends string>(
    value: unknown,
    path: string,
    allowed: readonly T[],
  ): T | null {
    return typeof value === "string" && allowed.includes(value as T)
      ? (value as T)
      : this.fail(path, "invalid", `Expected one of: ${allowed.join(", ")}.`);
  }

  email(value: unknown, path: string): string | null {
    const email = this.text(value, path, MAX_EMAIL_CHARS);
    if (email === null) return null;
    return EMAIL_PATTERN.test(email)
      ? email
      : this.fail(path, "invalid_email", `"${email}" is not an email address.`);
  }

  files(value: unknown, path: string): ChatFileRef[] | null {
    const list = this.array(value, path, 1, MAX_FILES);
    const files = (list ?? []).map((entry, index) => {
      const file = this.object(entry, `${path}/${index}`, ["fileId"], ["name"]);
      if (!file) return null;
      const fileId = this.text(
        file.fileId,
        `${path}/${index}/fileId`,
        MAX_FILE_ID_CHARS,
      );
      const name =
        file.name === undefined || file.name === null
          ? null
          : this.text(file.name, `${path}/${index}/name`, MAX_NAME_CHARS);
      return fileId ? { fileId, name } : null;
    });
    return list && files.every((file) => file !== null) ? files : null;
  }

  /** Absent and null both mean "not given". */
  maybe<T>(
    value: unknown,
    read: (value: unknown) => T | null,
  ): T | null | undefined {
    return value === undefined || value === null ? undefined : read(value);
  }

  int(value: unknown, path: string, min: number, max: number): number | null {
    return Number.isInteger(value) &&
      (value as number) >= min &&
      (value as number) <= max
      ? (value as number)
      : this.fail(path, "invalid", `Expected a whole number ${min}–${max}.`);
  }

  isoTime(value: unknown, path: string): string | null {
    return typeof value === "string" &&
      ISO_TIME.test(value) &&
      !Number.isNaN(Date.parse(value))
      ? value
      : this.fail(
          path,
          "invalid_time",
          "Expected an ISO 8601 date and time with its UTC offset, like 2026-12-09T10:00:00+01:00.",
        );
  }

  civilDate(value: unknown, path: string): string | null {
    const match = typeof value === "string" ? CIVIL_DATE.exec(value) : null;
    const [year, month, day] = match ? match.slice(1).map(Number) : [];
    const date = match ? new Date(Date.UTC(year, month - 1, day)) : null;
    return date &&
      date.getUTCMonth() === month - 1 &&
      date.getUTCDate() === day &&
      year >= 1601
      ? (value as string)
      : this.fail(path, "invalid_date", "Expected a date like 2026-12-09.");
  }

  clock(value: unknown, path: string): string | null {
    return typeof value === "string" && CLOCK.test(value)
      ? value
      : this.fail(path, "invalid_time", "Expected a time of day like 09:30.");
  }

  recipient(value: unknown, path: string): ItemRecipient | null {
    const entry = this.object(value, path, ["email"], ["name"]);
    if (!entry) return null;
    const email = this.email(entry.email, `${path}/email`);
    const name =
      entry.name === undefined || entry.name === null
        ? null
        : this.text(entry.name, `${path}/name`, MAX_NAME_CHARS);
    // Outlook's recipient wells show the name alone, so it must not read as another address.
    if (
      email &&
      name &&
      /[@<>]/.test(name) &&
      name.toLowerCase() !== email.toLowerCase()
    )
      return this.fail(
        `${path}/name`,
        "name_looks_like_address",
        "A display name must not contain an address; send the name alone or null.",
      );
    return email ? { email, name } : null;
  }
}

function readChange(
  reader: Reader,
  value: unknown,
  path: string,
): OutlookItemChange | null {
  const op = isObject(value) ? value.op : undefined;
  switch (op) {
    case "set_recipients":
    case "add_recipients": {
      const change = reader.object(value, path, ["op", "field", "recipients"]);
      if (!change) return null;
      const field = reader.oneOf(
        change.field,
        `${path}/field`,
        RECIPIENT_FIELDS,
      );
      const list = reader.array(
        change.recipients,
        `${path}/recipients`,
        op === "add_recipients" ? 1 : 0,
        MAX_RECIPIENTS,
      );
      const recipients = (list ?? []).map((entry, index) =>
        reader.recipient(entry, `${path}/recipients/${index}`),
      );
      return field && list && recipients.every((entry) => entry !== null)
        ? { op, field, recipients }
        : null;
    }
    case "remove_recipients": {
      const change = reader.object(value, path, ["op", "field", "emails"]);
      if (!change) return null;
      const field = reader.oneOf(
        change.field,
        `${path}/field`,
        RECIPIENT_FIELDS,
      );
      const list = reader.array(
        change.emails,
        `${path}/emails`,
        1,
        MAX_RECIPIENTS,
      );
      const emails = (list ?? []).map((entry, index) =>
        reader.text(entry, `${path}/emails/${index}`, MAX_EMAIL_CHARS),
      );
      return field && list && emails.every((entry) => entry !== null)
        ? { op, field, emails }
        : null;
    }
    case "add_attachments": {
      const change = reader.object(value, path, ["op", "files"]);
      if (!change) return null;
      const files = reader.files(change.files, `${path}/files`);
      return files ? { op, files } : null;
    }
    case "add_categories":
    case "remove_categories": {
      const change = reader.object(value, path, ["op", "categories"]);
      if (!change) return null;
      const list = reader.array(
        change.categories,
        `${path}/categories`,
        1,
        MAX_CATEGORIES,
      );
      const categories = (list ?? []).map((entry, index) =>
        reader.text(entry, `${path}/categories/${index}`, MAX_NAME_CHARS),
      );
      return list && categories.every((entry) => entry !== null)
        ? { op, categories }
        : null;
    }
    case "set_time": {
      const change = reader.object(value, path, ["op"], ["start", "end"]);
      if (!change) return null;
      const start = reader.maybe(change.start, (v) =>
        reader.isoTime(v, `${path}/start`),
      );
      const end = reader.maybe(change.end, (v) =>
        reader.isoTime(v, `${path}/end`),
      );
      if (start === null || end === null) return null;
      if (start === undefined && end === undefined)
        return reader.fail(path, "missing", "Give start, end or both.");
      return { op, start: start ?? null, end: end ?? null };
    }
    case "set_location": {
      const change = reader.object(value, path, ["op", "location"]);
      if (!change) return null;
      if (typeof change.location !== "string")
        return reader.fail(`${path}/location`, "type", "Expected a string.");
      const location = change.location.trim();
      return location.length > MAX_LOCATION_CHARS
        ? reader.fail(
            `${path}/location`,
            "too_long",
            `At most ${MAX_LOCATION_CHARS} characters.`,
          )
        : { op, location };
    }
    case "add_locations":
    case "remove_locations": {
      const change = reader.object(value, path, ["op", "locations"]);
      if (!change) return null;
      const list = reader.array(
        change.locations,
        `${path}/locations`,
        1,
        MAX_LOCATIONS,
      );
      const locations = (list ?? []).map((entry, index) => {
        const at = `${path}/locations/${index}`;
        const location = reader.object(entry, at, ["type", "id"]);
        if (!location) return null;
        const type = reader.oneOf(location.type, `${at}/type`, [
          "room",
          "custom",
        ] as const);
        const id =
          type === "room"
            ? reader.email(location.id, `${at}/id`)
            : reader.text(location.id, `${at}/id`, MAX_LOCATION_CHARS);
        return type && id ? { type, id } : null;
      });
      return list && locations.every((entry) => entry !== null)
        ? { op, locations }
        : null;
    }
    case "set_recurrence": {
      const change = reader.object(value, path, ["op", "recurrence"]);
      if (!change) return null;
      const recurrence = readRecurrence(
        reader,
        change.recurrence,
        `${path}/recurrence`,
      );
      return recurrence ? { op, recurrence } : null;
    }
    case "set_sensitivity": {
      const change = reader.object(value, path, ["op", "sensitivity"]);
      if (!change) return null;
      const sensitivity = reader.oneOf(
        change.sensitivity,
        `${path}/sensitivity`,
        SENSITIVITIES,
      );
      return sensitivity ? { op, sensitivity } : null;
    }
    default:
      return reader.fail(
        `${path}/op`,
        "unknown_op",
        "Unknown op. Use one of the ops the tool describes.",
      );
  }
}

const RECURRENCE_FIELDS = {
  daily: ["interval"],
  weekday: [],
  weekly: ["interval", "days", "firstDayOfWeek"],
  monthly: ["interval", "dayOfMonth", "weekNumber", "dayOfWeek"],
  yearly: ["interval", "month", "dayOfMonth", "weekNumber", "dayOfWeek"],
} as const;

/** The pattern fields each type takes, as Office.js checks them; anything else is refused. */
function readRecurrence(
  reader: Reader,
  value: unknown,
  path: string,
): RecurrenceInput | null {
  const pattern = reader.object(
    value,
    path,
    ["type", "startDate", "startTime", "durationMinutes"],
    [
      "interval",
      "days",
      "dayOfMonth",
      "weekNumber",
      "dayOfWeek",
      "month",
      "firstDayOfWeek",
      "endDate",
      "timeZone",
    ],
  );
  if (!pattern) return null;
  const type = reader.oneOf(pattern.type, `${path}/type`, RECURRENCE_TYPES);
  if (!type) return null;
  const allowed: readonly string[] = RECURRENCE_FIELDS[type];
  for (const key of [
    "interval",
    "days",
    "dayOfMonth",
    "weekNumber",
    "dayOfWeek",
    "month",
    "firstDayOfWeek",
  ])
    if (
      !allowed.includes(key) &&
      pattern[key] !== undefined &&
      pattern[key] !== null
    )
      reader.fail(
        `${path}/${key}`,
        "not_for_type",
        `A ${type} pattern takes no ${key}.`,
      );
  const interval =
    type === "weekday"
      ? 1
      : reader.int(pattern.interval, `${path}/interval`, 1, 99);
  const list =
    type === "weekly" ? reader.array(pattern.days, `${path}/days`, 1, 7) : null;
  const days = list
    ? list.map((day, index) =>
        reader.oneOf(day, `${path}/days/${index}`, WEEKDAYS),
      )
    : null;
  const dayOfMonth = reader.maybe(pattern.dayOfMonth, (v) =>
    reader.int(v, `${path}/dayOfMonth`, 1, 31),
  );
  const weekNumber = reader.maybe(pattern.weekNumber, (v) =>
    reader.oneOf(v, `${path}/weekNumber`, WEEK_NUMBERS),
  );
  const dayOfWeek = reader.maybe(pattern.dayOfWeek, (v) =>
    reader.oneOf(v, `${path}/dayOfWeek`, DAY_CHOICES),
  );
  const month =
    type === "yearly"
      ? reader.oneOf(pattern.month, `${path}/month`, MONTHS)
      : null;
  const firstDayOfWeek = reader.maybe(pattern.firstDayOfWeek, (v) =>
    reader.oneOf(v, `${path}/firstDayOfWeek`, WEEKDAYS),
  );
  if (
    (type === "monthly" || type === "yearly") &&
    (dayOfMonth === undefined) ===
      (weekNumber === undefined || dayOfWeek === undefined)
  )
    reader.fail(
      path,
      "day_rule",
      "Give either dayOfMonth, or weekNumber together with dayOfWeek.",
    );
  const startDate = reader.civilDate(pattern.startDate, `${path}/startDate`);
  const endDate = reader.maybe(pattern.endDate, (v) =>
    reader.civilDate(v, `${path}/endDate`),
  );
  if (startDate && endDate && endDate < startDate)
    reader.fail(
      `${path}/endDate`,
      "end_before_start",
      "Ends before it starts.",
    );
  const startTime = reader.clock(pattern.startTime, `${path}/startTime`);
  const durationMinutes = reader.int(
    pattern.durationMinutes,
    `${path}/durationMinutes`,
    1,
    1440,
  );
  const timeZone = reader.maybe(pattern.timeZone, (v) =>
    reader.text(v, `${path}/timeZone`, 64),
  );
  if (
    interval === null ||
    (days && !days.every((day) => day !== null)) ||
    dayOfMonth === null ||
    weekNumber === null ||
    dayOfWeek === null ||
    (type === "yearly" && !month) ||
    firstDayOfWeek === null ||
    !startDate ||
    endDate === null ||
    !startTime ||
    durationMinutes === null ||
    timeZone === null
  )
    return null;
  return {
    type,
    interval,
    days: days,
    dayOfMonth: dayOfMonth ?? null,
    weekNumber: weekNumber ?? null,
    dayOfWeek: dayOfWeek ?? null,
    month,
    firstDayOfWeek: firstDayOfWeek ?? null,
    startDate,
    endDate: endDate ?? null,
    startTime,
    durationMinutes,
    timeZone: timeZone ?? null,
  };
}

export type ParsedItemChanges =
  | { ok: true; changes: OutlookItemChange[] }
  | { ok: false; issues: ItemChangeIssue[] };

export function parseOutlookItemChanges(input: unknown): ParsedItemChanges {
  const reader = new Reader();
  const root = reader.object(input, "", ["changes"]);
  const list = root
    ? reader.array(root.changes, "/changes", 1, MAX_CHANGES)
    : null;
  const changes = (list ?? []).map((value, index) =>
    readChange(reader, value, `/changes/${index}`),
  );
  return reader.issues.length === 0 && list
    ? { ok: true, changes: changes as OutlookItemChange[] }
    : { ok: false, issues: reader.issues.slice(0, 16) };
}

/** The input of outlook_attach_to_reply: the chat files the reply this answer opens takes along. */
export function parseReplyAttachments(
  input: unknown,
):
  | { ok: true; files: ChatFileRef[] }
  | { ok: false; issues: ItemChangeIssue[] } {
  const reader = new Reader();
  const root = reader.object(input, "", ["files"]);
  const files = root ? reader.files(root.files, "/files") : null;
  return files && reader.issues.length === 0
    ? { ok: true, files }
    : { ok: false, issues: reader.issues.slice(0, 16) };
}
