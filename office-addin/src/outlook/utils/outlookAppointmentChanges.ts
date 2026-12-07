import { i18n } from "@lingui/core";
import { plural, t } from "@lingui/core/macro";

import { appointmentWhenText } from "./outlookCreateAppointment";
import {
  ITEM_CALL_TIMEOUT_MS,
  isClassicWindowsOutlook,
  mailboxSupports,
} from "./outlookItemAccess";
import { WEEKDAYS, MONTHS } from "./outlookItemChanges";
import { WINDOWS_TO_IANA } from "./windowsZones";
import { callOfficeAsync } from "../../utils/officeAsync";

import type { LiveOutlookItem } from "./outlookItemAccess";
import type {
  AppointmentChange,
  AppointmentSensitivity,
  DayChoice,
  ItemChangeIssue,
  ItemLocation,
  OutlookItemChange,
  RecurrenceInput,
  WeekNumber,
} from "./outlookItemChanges";

export type AppointmentStep =
  | {
      kind: "time";
      start: string | null;
      end: string | null;
      before: { start: string; end: string };
      after: { start: string; end: string };
    }
  | { kind: "location"; location: string; before: string }
  | { kind: "locations"; add: ItemLocation[]; remove: ItemLocation[] }
  | { kind: "recurrence"; recurrence: RecurrenceInput }
  | {
      kind: "sensitivity";
      sensitivity: AppointmentSensitivity;
      before: string | null;
    };

const NEEDS: Record<AppointmentChange["op"], [string, string]> = {
  set_time: ["1.1", "change the time"],
  set_location: ["1.1", "change the location"],
  add_locations: ["1.8", "change rooms and locations"],
  remove_locations: ["1.8", "change rooms and locations"],
  set_recurrence: ["1.7", "change the series pattern"],
  set_sensitivity: ["1.14", "change the sensitivity"],
};

/** Why the open item cannot take this appointment change, or null when it can. */
export function appointmentRefusal(
  change: AppointmentChange,
  live: LiveOutlookItem,
  path: string,
): ItemChangeIssue | null {
  if (live.kind !== "appointment_compose")
    return {
      path,
      code: "not_appointment",
      message:
        "Appointment fields change only while the user edits an appointment as its organizer.",
    };
  const [version, what] = NEEDS[change.op];
  if (!mailboxSupports(version))
    return {
      path,
      code: "not_supported",
      message: `This Outlook version cannot ${what} from the pane (it lacks Mailbox ${version}). Tell the user to do it in Outlook.`,
    };
  if (
    change.op === "set_sensitivity" &&
    (change.sensitivity === "personal" ||
      change.sensitivity === "confidential") &&
    !isClassicWindowsOutlook()
  )
    return {
      path: `${path}/sensitivity`,
      code: "not_supported_here",
      message:
        "Only normal and private work on this Outlook; personal and confidential exist only in classic Outlook on Windows.",
    };
  return null;
}

type Appointment = Office.AppointmentCompose;

const read = <T>(
  get: (callback: (result: Office.AsyncResult<T>) => void) => void,
) => callOfficeAsync<T>(get, { timeoutMs: ITEM_CALL_TIMEOUT_MS });

const sameLocation = (a: ItemLocation, b: ItemLocation) =>
  a.type === b.type && a.id.trim().toLowerCase() === b.id.trim().toLowerCase();

/**
 * The zones a pattern can name: Office.js's RecurrenceTimeZone, which lacks some Windows zones
 * (Yukon, Volgograd, ...); the Windows names known here where Office.js has no list.
 */
function recurrenceZones(): ReadonlySet<string> {
  const zones = (
    globalThis.Office as
      | { MailboxEnums?: { RecurrenceTimeZone?: Record<string, string> } }
      | undefined
  )?.MailboxEnums?.RecurrenceTimeZone;
  return new Set(zones ? Object.values(zones) : Object.keys(WINDOWS_TO_IANA));
}

/** The user's zone as a pattern can name it, for a new series without one; else none. */
function runtimeWindowsZone(): string | null {
  const iana = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const zones = recurrenceZones();
  return (
    Object.entries(WINDOWS_TO_IANA).find(
      ([windows, zone]) => zone === iana && zones.has(windows),
    )?.[0] ?? null
  );
}

/**
 * The appointment steps of a change, from the open appointment as it is now. The last change of a
 * field wins; locations add and remove in order.
 */
export async function appointmentSteps(
  changes: readonly OutlookItemChange[],
  live: LiveOutlookItem,
): Promise<{ steps: AppointmentStep[]; issues: ItemChangeIssue[] }> {
  const item = live.item as Appointment;
  const issues: ItemChangeIssue[] = [];
  const steps: AppointmentStep[] = [];
  const last = <Op extends AppointmentChange["op"]>(op: Op) => {
    const index = changes.findLastIndex((change) => change.op === op);
    return index < 0
      ? null
      : {
          change: changes[index] as Extract<AppointmentChange, { op: Op }>,
          path: `/changes/${index}`,
        };
  };
  const has = (op: AppointmentChange["op"]) =>
    changes.some((change) => change.op === op);
  const series =
    (has("set_time") || has("set_recurrence")) && mailboxSupports("1.7")
      ? await read<Office.Recurrence | null>((callback) =>
          item.recurrence.getAsync(callback),
        )
      : null;

  const time = last("set_time");
  if (time) {
    // An occurrence also has a pattern; its time moves that occurrence only.
    if (series && !item.seriesId)
      issues.push({
        path: time.path,
        code: "series_time",
        message:
          "This appointment is a series: change its times with set_recurrence (startDate, startTime, durationMinutes).",
      });
    const [start, end] = await Promise.all([
      read<Date>((callback) => item.start.getAsync(callback)),
      read<Date>((callback) => item.end.getAsync(callback)),
    ]);
    const { change } = time;
    // Outlook keeps the duration when only the start moves.
    const nextStart = change.start ? Date.parse(change.start) : start.getTime();
    const nextEnd = change.end
      ? Date.parse(change.end)
      : end.getTime() + (nextStart - start.getTime());
    if (nextEnd <= nextStart)
      issues.push({
        path: time.path,
        code: "end_before_start",
        message: "The appointment would end before it starts.",
      });
    else if (nextStart !== start.getTime() || nextEnd !== end.getTime())
      steps.push({
        kind: "time",
        start: change.start,
        end: change.end,
        before: { start: start.toISOString(), end: end.toISOString() },
        after: {
          start: new Date(nextStart).toISOString(),
          end: new Date(nextEnd).toISOString(),
        },
      });
  }

  const location = last("set_location");
  if (location) {
    const before = await read<string>((callback) =>
      item.location.getAsync(callback),
    );
    if ((before ?? "").trim() !== location.change.location)
      steps.push({
        kind: "location",
        location: location.change.location,
        before: before ?? "",
      });
  }

  if (has("add_locations") || has("remove_locations")) {
    const held = (
      await read<Office.LocationDetails[]>((callback) =>
        item.enhancedLocation.getAsync(callback),
      )
    ).map(({ locationIdentifier }) => ({
      type: locationIdentifier.type === "room" ? "room" : "custom",
      id: locationIdentifier.id,
    })) as ItemLocation[];
    let after = [...held];
    for (const change of changes)
      if (change.op === "add_locations")
        for (const wanted of change.locations) {
          if (!after.some((place) => sameLocation(place, wanted)))
            after.push(wanted);
        }
      else if (change.op === "remove_locations")
        after = after.filter(
          (place) =>
            !change.locations.some((gone) => sameLocation(gone, place)),
        );
    const add = after.filter(
      (place) => !held.some((other) => sameLocation(other, place)),
    );
    const remove = held.filter(
      (place) => !after.some((other) => sameLocation(other, place)),
    );
    if (add.length > 0 || remove.length > 0)
      steps.push({ kind: "locations", add, remove });
  }

  const recurrence = last("set_recurrence");
  if (recurrence) {
    if (item.seriesId)
      issues.push({
        path: recurrence.path,
        code: "occurrence",
        message:
          "This is one occurrence of a series; Outlook lets add-ins change the pattern only on the whole series.",
      });
    const zone = recurrence.change.recurrence.timeZone;
    if (zone && !recurrenceZones().has(zone))
      issues.push({
        path: `${recurrence.path}/recurrence/timeZone`,
        code: "unknown_time_zone",
        message:
          'Use a Windows time zone name Outlook offers for a series, such as "W. Europe Standard Time", or null for the series\' own zone.',
      });
    steps.push({
      kind: "recurrence",
      recurrence: {
        ...recurrence.change.recurrence,
        timeZone:
          zone ?? series?.recurrenceTimeZone?.name ?? runtimeWindowsZone(),
      },
    });
  }

  const sensitivity = last("set_sensitivity");
  if (sensitivity) {
    const before = await read<string>((callback) =>
      item.sensitivity.getAsync(callback),
    );
    if (before !== sensitivity.change.sensitivity)
      steps.push({
        kind: "sensitivity",
        sensitivity: sensitivity.change.sensitivity,
        before: before ?? null,
      });
  }
  return { steps, issues };
}

const dayName = (day: string) =>
  new Intl.DateTimeFormat(i18n.locale, {
    weekday: "short",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(2024, 0, 1 + WEEKDAYS.indexOf(day as never))));

const monthName = (month: string) =>
  new Intl.DateTimeFormat(i18n.locale, {
    month: "long",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(2024, MONTHS.indexOf(month as never), 1)));

const civilDateText = (date: string) =>
  new Intl.DateTimeFormat(i18n.locale, {
    dateStyle: "medium",
    timeZone: "UTC",
  }).format(new Date(`${date}T00:00:00Z`));

function weekNumberText(weekNumber: WeekNumber): string {
  switch (weekNumber) {
    case "first":
      return t({
        id: "officeAddin.outlook.changes.week.first",
        message: "first",
      });
    case "second":
      return t({
        id: "officeAddin.outlook.changes.week.second",
        message: "second",
      });
    case "third":
      return t({
        id: "officeAddin.outlook.changes.week.third",
        message: "third",
      });
    case "fourth":
      return t({
        id: "officeAddin.outlook.changes.week.fourth",
        message: "fourth",
      });
    case "last":
      return t({
        id: "officeAddin.outlook.changes.week.last",
        message: "last",
      });
  }
}

function dayChoiceText(day: DayChoice): string {
  if (day === "weekday")
    return t({
      id: "officeAddin.outlook.changes.day.weekday",
      message: "weekday",
    });
  if (day === "weekendDay")
    return t({
      id: "officeAddin.outlook.changes.day.weekendDay",
      message: "weekend day",
    });
  if (day === "day")
    return t({ id: "officeAddin.outlook.changes.day.day", message: "day" });
  return dayName(day);
}

/** Where in the month or year a series falls: "day 3", or "the second Tue". */
function dayRuleText(pattern: RecurrenceInput): string {
  if (pattern.dayOfMonth !== null) {
    const day = pattern.dayOfMonth;
    return t({
      id: "officeAddin.outlook.changes.dayOfMonth",
      message: `day ${day}`,
    });
  }
  const week = weekNumberText(pattern.weekNumber!);
  const day = dayChoiceText(pattern.dayOfWeek!);
  return t({
    id: "officeAddin.outlook.changes.nthDay",
    message: `the ${week} ${day}`,
  });
}

function patternText(pattern: RecurrenceInput): string {
  const every = pattern.interval;
  switch (pattern.type) {
    case "daily":
      return t({
        id: "officeAddin.outlook.changes.repeat.daily",
        message: plural(every, { one: "every day", other: "every # days" }),
      });
    case "weekday":
      return t({
        id: "officeAddin.outlook.changes.repeat.weekday",
        message: "every weekday",
      });
    case "weekly": {
      const days = (pattern.days ?? []).map(dayName).join(", ");
      return t({
        id: "officeAddin.outlook.changes.repeat.weekly",
        message: plural(every, {
          one: `every week on ${days}`,
          other: `every # weeks on ${days}`,
        }),
      });
    }
    case "monthly": {
      const day = dayRuleText(pattern);
      return t({
        id: "officeAddin.outlook.changes.repeat.monthly",
        message: plural(every, {
          one: `every month on ${day}`,
          other: `every # months on ${day}`,
        }),
      });
    }
    case "yearly": {
      const day = dayRuleText(pattern);
      const month = monthName(pattern.month!);
      return t({
        id: "officeAddin.outlook.changes.repeat.yearly",
        message: plural(every, {
          one: `every year on ${day} of ${month}`,
          other: `every # years on ${day} of ${month}`,
        }),
      });
    }
  }
}

function recurrenceText(pattern: RecurrenceInput): string {
  const repeats = patternText(pattern);
  const from = civilDateText(pattern.startDate);
  const until = pattern.endDate ? civilDateText(pattern.endDate) : null;
  const time = pattern.startTime;
  const minutes = pattern.durationMinutes;
  const zone = pattern.timeZone ? ` (${pattern.timeZone})` : "";
  return until
    ? t({
        id: "officeAddin.outlook.changes.repeatsUntil",
        message: `Repeats ${repeats}, ${time} for ${minutes} min, from ${from} until ${until}${zone}`,
      })
    : t({
        id: "officeAddin.outlook.changes.repeatsOpen",
        message: `Repeats ${repeats}, ${time} for ${minutes} min, from ${from} with no end date${zone}`,
      });
}

function sensitivityText(value: string | null): string {
  switch (value) {
    case "normal":
      return t({
        id: "officeAddin.outlook.changes.sensitivity.normal",
        message: "Normal",
      });
    case "personal":
      return t({
        id: "officeAddin.outlook.changes.sensitivity.personal",
        message: "Personal",
      });
    case "private":
      return t({
        id: "officeAddin.outlook.changes.sensitivity.private",
        message: "Private",
      });
    case "confidential":
      return t({
        id: "officeAddin.outlook.changes.sensitivity.confidential",
        message: "Confidential",
      });
    default:
      return value ?? "";
  }
}

const locationText = (place: ItemLocation) => place.id;

/** What the card says for one step; `add`/`remove` phrase a list change. */
export function appointmentPhrase(
  step: AppointmentStep,
  addRemove: (label: string, added: string, removed: string) => string,
): string {
  switch (step.kind) {
    case "time": {
      const when = appointmentWhenText({
        ...step.after,
        subject: "",
        attendees: [],
      });
      const was = appointmentWhenText({
        ...step.before,
        subject: "",
        attendees: [],
      });
      return t({
        id: "officeAddin.outlook.changes.time",
        message: `Time: ${when} (was ${was})`,
      });
    }
    case "location": {
      const location =
        step.location ||
        t({ id: "officeAddin.outlook.changes.none", message: "none" });
      const was =
        step.before ||
        t({ id: "officeAddin.outlook.changes.none", message: "none" });
      return t({
        id: "officeAddin.outlook.changes.location",
        message: `Location: ${location} (was ${was})`,
      });
    }
    case "locations":
      return addRemove(
        t({
          id: "officeAddin.outlook.changes.locations",
          message: "Rooms and locations",
        }),
        step.add.map(locationText).join(", "),
        step.remove.map(locationText).join(", "),
      );
    case "recurrence":
      return recurrenceText(step.recurrence);
    case "sensitivity": {
      const value = sensitivityText(step.sensitivity);
      const was = sensitivityText(step.before);
      return t({
        id: "officeAddin.outlook.changes.sensitivity",
        message: `Sensitivity: ${value} (was ${was})`,
      });
    }
  }
}

export function appointmentStepName(step: AppointmentStep): string {
  return step.kind === "locations" ? "rooms and locations" : step.kind;
}

const write = (
  set: (callback: (result: Office.AsyncResult<void>) => void) => void,
) => callOfficeAsync<void>(set, { timeoutMs: ITEM_CALL_TIMEOUT_MS });

function recurrencePattern(pattern: RecurrenceInput): Office.Recurrence {
  // Office.js checks `instanceof` its own SeriesTime class, so a plain object is refused.
  const SeriesTime = (
    Office as unknown as { SeriesTime: new () => Office.SeriesTime }
  ).SeriesTime;
  const seriesTime = new SeriesTime();
  seriesTime.setStartDate(pattern.startDate);
  if (pattern.endDate) seriesTime.setEndDate(pattern.endDate);
  const [hours, minutes] = pattern.startTime.split(":").map(Number);
  seriesTime.setStartTime(hours, minutes);
  seriesTime.setDuration(pattern.durationMinutes);
  const properties: Record<string, unknown> = { interval: pattern.interval };
  if (pattern.days) properties.days = pattern.days;
  if (pattern.firstDayOfWeek)
    properties.firstDayOfWeek = pattern.firstDayOfWeek;
  if (pattern.month) properties.month = pattern.month;
  if (pattern.dayOfMonth !== null) properties.dayOfMonth = pattern.dayOfMonth;
  else if (pattern.weekNumber && pattern.dayOfWeek) {
    properties.weekNumber = pattern.weekNumber;
    properties.dayOfWeek = pattern.dayOfWeek;
  }
  return {
    seriesTime,
    recurrenceType: pattern.type,
    ...(pattern.type === "weekday" ? {} : { recurrenceProperties: properties }),
    ...(pattern.timeZone
      ? { recurrenceTimeZone: { name: pattern.timeZone } }
      : {}),
  } as unknown as Office.Recurrence;
}

export async function writeAppointmentStep(
  live: LiveOutlookItem,
  step: AppointmentStep,
): Promise<void> {
  const item = live.item as Appointment;
  switch (step.kind) {
    case "time":
      // Moving the start keeps the duration, so the end goes second.
      if (step.start) {
        const start = new Date(step.start);
        await write((callback) => item.start.setAsync(start, callback));
      }
      if (step.end) {
        const end = new Date(step.end);
        await write((callback) => item.end.setAsync(end, callback));
      }
      return;
    case "location":
      await write((callback) =>
        item.location.setAsync(step.location, callback),
      );
      return;
    case "locations":
      if (step.add.length > 0)
        await write((callback) =>
          item.enhancedLocation.addAsync(step.add, callback),
        );
      if (step.remove.length > 0)
        await write((callback) =>
          item.enhancedLocation.removeAsync(step.remove, callback),
        );
      return;
    case "recurrence": {
      const pattern = recurrencePattern(step.recurrence);
      await write((callback) => item.recurrence.setAsync(pattern, callback));
      return;
    }
    case "sensitivity":
      await write((callback) =>
        item.sensitivity.setAsync(step.sensitivity, callback),
      );
  }
}
