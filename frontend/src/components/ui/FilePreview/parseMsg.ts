import MsgReader from "@kenjiuno/msgreader";
import { t } from "@lingui/core/macro";

import { formatMailbox } from "./email";

import type { ParsedEmail } from "./email";
import type { FieldsData } from "@kenjiuno/msgreader";

function firstNonEmpty(...values: (string | undefined)[]): string | null {
  return values.map((value) => value?.trim()).find(Boolean) ?? null;
}

function decodeHtml(message: FieldsData): string {
  if (message.bodyHtml?.trim()) return message.bodyHtml;
  if (!message.html?.length) return "";
  const codepage = message.internetCodepage ?? message.messageCodepage;

  const encoding =
    !codepage || codepage === 65001
      ? "utf-8"
      : codepage === 1200
        ? "utf-16le"
        : codepage === 932
          ? // eslint-disable-next-line lingui/no-unlocalized-strings -- TextDecoder encoding
            "shift_jis"
          : `windows-${codepage}`;
  try {
    return new TextDecoder(encoding, { fatal: true })
      .decode(message.html)
      .replace(/\0+$/, "");
  } catch {
    return "";
  }
}

export function parseMsg(bytes: ArrayBuffer): ParsedEmail | null {
  const reader = new MsgReader(bytes);
  reader.parserConfig = { ansiEncoding: "windows-1252" };
  const message = reader.getFileData();
  if (message.error || message.dataType !== "msg")
    throw new Error("Invalid MSG");
  const itemClass = message.messageClass?.trim().toLowerCase();
  if (itemClass && itemClass !== "ipm.note") return null;

  const recipients = (type: "to" | "cc") =>
    firstNonEmpty(
      message.recipients
        ?.filter((r) => (r.recipType ?? "to") === type)
        .map((r) =>
          formatMailbox({ name: r.name, address: r.smtpAddress ?? r.email }),
        )
        .filter(Boolean)
        .join(", "),
    );
  const subject = firstNonEmpty(message.subject);
  const from = formatMailbox({
    name: message.senderName,
    address: message.senderSmtpAddress ?? message.senderEmail,
  });
  const to = recipients("to");
  const cc = recipients("cc");
  const html = decodeHtml(message);
  const text = message.body ?? "";
  const attachments =
    message.attachments?.map((a) => ({
      filename:
        firstNonEmpty(a.fileName, a.fileNameShort, a.name) ?? t`attachment`,
    })) ?? [];
  const bodyUnavailable =
    Boolean(message.compressedRtf?.length) || Boolean(message.html?.length);
  if (
    !subject &&
    !from &&
    !to &&
    !cc &&
    !html &&
    !text &&
    !bodyUnavailable &&
    !attachments.length
  ) {
    throw new Error("Empty MSG");
  }
  return {
    subject,
    from,
    to,
    cc,
    html,
    text,
    attachments,
    bodyUnavailable,
    date: firstNonEmpty(message.clientSubmitTime, message.messageDeliveryTime),
    cidToBlobUrl: new Map(),
  };
}
