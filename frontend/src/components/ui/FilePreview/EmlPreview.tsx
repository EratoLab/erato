import { t } from "@lingui/core/macro";
import { sanitize } from "lettersanitizer";
import PostalMime from "postal-mime";
import { useEffect, useMemo, useState } from "react";

import { fetchWithAuthRecovery } from "@/auth/authRecovery";
import { Button } from "@/components/ui/Controls/Button";
import { Alert } from "@/components/ui/Feedback/Alert";
import { SpinnerIcon } from "@/components/ui/Feedback/SpinnerIcon";
import { AttachmentTile } from "@/components/ui/FileUpload/AttachmentTile";
import { formatFileSize } from "@/components/ui/FileUpload/FilePreviewBase";
import {
  ArrowLeftIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  MailIcon,
} from "@/components/ui/icons";
import { createLogger } from "@/utils/debugLogger";

import { FilePreviewContent } from "./FilePreviewContent";
import { formatMailbox } from "./email";

import type { ParsedAttachment, ParsedEmail } from "./email";
import type { Address, Attachment, Email } from "postal-mime";

const logger = createLogger("UI", "EmlPreview");

type LoadState =
  | { kind: "loading" }
  | { kind: "unsupported" }
  | { kind: "error"; partial: PartialHeaders }
  | { kind: "ready"; parsed: ParsedEmail };

interface PartialHeaders {
  subject: string | null;
  date: string | null;
}

function formatAddress(addr: Address | undefined): string | null {
  if (!addr) return null;
  if (addr.address !== undefined) return formatMailbox(addr);
  return (
    addr.group
      .map(formatMailbox)
      .filter((s): s is string => Boolean(s))
      .join(", ") || null
  );
}

function formatAddressList(addrs: Address[] | undefined): string | null {
  if (!addrs || addrs.length === 0) return null;
  const parts = addrs.map(formatAddress).filter((s): s is string => Boolean(s));
  return parts.length === 0 ? null : parts.join(", ");
}

// eslint-disable-next-line lingui/no-unlocalized-strings
const OCTET_STREAM = "application/octet-stream";
// eslint-disable-next-line lingui/no-unlocalized-strings
const MESSAGE_RFC822 = "message/rfc822";

// Browsers only render a blob URL inline when its MIME type names a renderable
// format, so an octet-stream PDF downloads as a bare UUID instead of previewing.
const EXT_TO_MIME: Readonly<Record<string, string>> = {
  // eslint-disable-next-line lingui/no-unlocalized-strings
  pdf: "application/pdf",
  eml: MESSAGE_RFC822,
} as const;

function recoverMimeType(
  mimeType: string,
  filename: string | null | undefined,
): string {
  if (mimeType.length > 0 && mimeType !== OCTET_STREAM) return mimeType;
  const ext = filename?.split(".").pop()?.toLowerCase() ?? "";
  return EXT_TO_MIME[ext] ?? OCTET_STREAM;
}

function attachmentBlob(attachment: Attachment): Blob {
  const { content, mimeType, filename } = attachment;
  const type = recoverMimeType(mimeType, filename);
  if (content instanceof ArrayBuffer) return new Blob([content], { type });
  if (content instanceof Uint8Array) {
    const copy = new Uint8Array(content.byteLength);
    copy.set(content);
    return new Blob([copy.buffer], { type });
  }
  if (typeof content === "string") {
    return new Blob([new TextEncoder().encode(content)], { type });
  }
  return new Blob([], { type });
}

function tryDecodeRaw(bytes: ArrayBuffer): PartialHeaders {
  try {
    const text = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
    const headerBlock = text.split(/\r?\n\r?\n/, 1)[0] ?? "";
    const subject = matchHeader(headerBlock, "subject");
    const date = matchHeader(headerBlock, "date");
    return { subject, date };
  } catch {
    return { subject: null, date: null };
  }
}

function matchHeader(headerBlock: string, name: string): string | null {
  // eslint-disable-next-line lingui/no-unlocalized-strings
  const re = new RegExp(`^${name}:\\s*(.+(?:\\r?\\n[\\t ].+)*)`, "im");
  const match = re.exec(headerBlock);
  if (!match) return null;
  return match[1].replace(/\r?\n[\t ]+/g, " ").trim();
}

type ParsedEml = Omit<ParsedEmail, "attachments"> & {
  attachments: ParsedAttachment[];
};

function normalizeEml(email: Email, blobUrls: string[]): ParsedEml {
  const cidToBlobUrl = new Map<string, string>();
  const attachments = email.attachments.map((att) => {
    const blob = attachmentBlob(att);
    const blobUrl = URL.createObjectURL(blob);
    blobUrls.push(blobUrl);
    const cid = att.contentId?.replace(/^<|>$/g, "");
    if (cid) cidToBlobUrl.set(cid, blobUrl);
    return {
      filename: nullIfEmpty(att.filename?.trim()) ?? t`attachment`,
      mimeType: recoverMimeType(att.mimeType, att.filename),
      size: blob.size,
      blobUrl,
    };
  });
  return {
    subject: nullIfEmpty(email.subject?.trim()),
    from: formatAddress(email.from),
    to: formatAddressList(email.to),
    cc: formatAddressList(email.cc),
    date: email.date ?? null,
    html: email.html ?? "",
    text: email.text ?? "",
    attachments,
    cidToBlobUrl,
  };
}

interface EmlPreviewProps {
  filename: string;
  url: string;
  format?: "eml" | "msg";
}

export const EmlPreview: React.FC<EmlPreviewProps> = (props) => (
  <EmailPreview key={`${props.format}-${props.url}`} {...props} />
);

const EmailPreview: React.FC<EmlPreviewProps> = ({ url, format = "eml" }) => {
  const [state, setState] = useState<LoadState>({ kind: "loading" });

  useEffect(() => {
    let aborted: boolean = false;
    const blobUrls: string[] = [];

    const load = async () => {
      let bytes: ArrayBuffer;
      try {
        const res = await fetchWithAuthRecovery(
          () => fetch(url),
          "file-preview",
        );
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        bytes = await res.arrayBuffer();
      } catch (err) {
        logger.error("failed to fetch email", err);
        if (!aborted)
          setState({ kind: "error", partial: { subject: null, date: null } });
        return;
      }

      try {
        if (format === "msg") {
          // eslint-disable-next-line lingui/no-unlocalized-strings -- lazy module path
          const { parseMsg } = await import("./parseMsg");
          if (aborted) return;
          const parsed = parseMsg(bytes);
          setState(
            parsed ? { kind: "ready", parsed } : { kind: "unsupported" },
          );
          return;
        }
        const email = await PostalMime.parse(bytes);
        if (aborted) return;
        const parsed = normalizeEml(email, blobUrls);
        // PostalMime can return an empty envelope for garbage input.
        if (
          !parsed.subject &&
          !parsed.from &&
          !parsed.to &&
          !parsed.cc &&
          !parsed.html &&
          !parsed.text &&
          !parsed.attachments.length
        ) {
          setState({ kind: "error", partial: tryDecodeRaw(bytes) });
          return;
        }
        setState({ kind: "ready", parsed });
      } catch (error) {
        logger.warn("Email preview failed", error);
        if (!aborted)
          setState({
            kind: "error",
            partial:
              format === "eml"
                ? tryDecodeRaw(bytes)
                : { subject: null, date: null },
          });
      }
    };

    void load();

    return () => {
      aborted = true;
      for (const objectUrl of blobUrls) URL.revokeObjectURL(objectUrl);
    };
  }, [url, format]);

  if (state.kind === "loading") {
    return (
      <div
        className="flex items-center justify-center py-12"
        aria-live="polite"
        aria-busy="true"
        data-testid="eml-preview-loading"
      >
        <SpinnerIcon size="lg" aria-hidden />
      </div>
    );
  }

  if (state.kind === "unsupported") {
    return (
      <Alert type="warning">{t`Preview unavailable: this Outlook item type is not supported.`}</Alert>
    );
  }

  if (state.kind === "error") {
    return (
      <div data-testid="eml-preview-error">
        <EmlHeader
          subject={state.partial.subject}
          from={null}
          to={null}
          cc={null}
          date={state.partial.date}
        />
        <Alert type="warning" className="mt-4">
          {t`Preview unavailable: this email could not be parsed.`}
        </Alert>
      </div>
    );
  }

  if (format === "eml" && isThreadShape(state.parsed)) {
    return <EmlThreadBody parsed={state.parsed} />;
  }
  return <EmlPreviewBody parsed={state.parsed} />;
};

/**
 * A `.eml` is a thread bundle (per `synthesizeThreadEml` in the office-addin)
 * when the outer body is empty and at least one attachment is itself a
 * `message/rfc822` part. Standalone forwards with an `.eml` attachment still
 * have a non-empty outer body, so they fall through to the normal preview.
 */
function isThreadShape(parsed: ParsedEmail): parsed is ParsedEml {
  if (parsed.html.length > 0 || parsed.text.length > 0) return false;
  return (
    parsed.attachments.every((a) => "blobUrl" in a) &&
    parsed.attachments.some((attachment) =>
      attachment.mimeType.toLowerCase().includes(MESSAGE_RFC822),
    )
  );
}

// Set the sandbox in JSX before srcDoc loads. The empty sandbox isolates
// scripts and origin, while CSP also blocks resource loads from CSS and markup.
function useEmailHtml({
  html,
  cidToBlobUrl,
}: Pick<ParsedEmail, "html" | "cidToBlobUrl">) {
  return useMemo(() => {
    if (!html.trim()) return "";
    try {
      const safe = sanitize(html, undefined, {
        rewriteExternalResources(url) {
          if (!url.startsWith("cid:")) return "";
          return cidToBlobUrl.get(url.slice(4).replace(/^<|>$/g, "")) ?? "";
        },
      });
      const template = document.createElement("template");
      template.innerHTML = safe;
      template.content
        .querySelectorAll("style")
        .forEach((style) => style.remove());

      if (
        !template.content.textContent.trim() &&
        // eslint-disable-next-line lingui/no-unlocalized-strings -- selector for inline images
        !template.content.querySelector('img[src^="blob:"]')
      )
        return "";
      // eslint-disable-next-line lingui/no-unlocalized-strings -- iframe resource policy
      return `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src blob:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">${safe}`;
    } catch {
      return "";
    }
  }, [html, cidToBlobUrl]);
}

const EmlPreviewBody: React.FC<{
  parsed: ParsedEmail;
}> = ({ parsed }) => {
  const [selected, setSelected] = useState<ParsedAttachment | null>(null);

  const sanitizedHtml = useEmailHtml(parsed);

  return (
    <div data-testid="eml-preview" className="flex flex-col gap-4">
      <EmlHeader
        subject={parsed.subject}
        from={parsed.from}
        to={parsed.to}
        cc={parsed.cc}
        date={parsed.date}
      />
      {selected ? (
        <div
          data-testid="eml-attachment-preview"
          className="flex flex-col gap-3"
        >
          <Button
            type="button"
            variant="ghost"
            size="sm"
            icon={<ArrowLeftIcon className="size-4" aria-hidden="true" />}
            onClick={() => setSelected(null)}
            className="w-fit"
          >
            {t`Back to email`}
          </Button>
          <div className="truncate text-sm text-[var(--theme-fg-muted)]">
            {selected.filename}
          </div>
          <FilePreviewContent
            filename={selected.filename}
            url={selected.blobUrl}
            mimeType={selected.mimeType}
          />
        </div>
      ) : (
        <>
          {sanitizedHtml ? (
            <iframe
              data-testid="eml-preview-html"
              title={parsed.subject ?? t`Email preview`}
              sandbox=""
              srcDoc={sanitizedHtml}
              className="card-geometry h-[60vh] w-full border border-[var(--theme-border-attachment)] bg-white"
            />
          ) : (
            <pre
              data-testid="eml-preview-text"
              className="card-geometry max-h-[60vh] overflow-auto whitespace-pre-wrap border border-[var(--theme-border-attachment)] bg-[var(--theme-bg-accent)] p-3 text-sm text-[var(--theme-fg-primary)]"
            >
              {parsed.text ||
                (parsed.bodyUnavailable || parsed.html
                  ? t`This email body cannot be displayed.`
                  : t`(no body)`)}
            </pre>
          )}
          {parsed.attachments.length > 0 && (
            <EmlAttachmentList
              attachments={parsed.attachments}
              onSelect={setSelected}
            />
          )}
        </>
      )}
    </div>
  );
};

interface ThreadMessage {
  /** Stable per-thread identifier: parsed Message-ID when available, else a content-derived fallback. */
  id: string;
  subject: string | null;
  from: string | null;
  date: string | null;
  html: string;
  text: string;
  attachments: ParsedAttachment[];
  cidToBlobUrl: Map<string, string>;
}

const EmlThreadBody: React.FC<{ parsed: ParsedEml }> = ({ parsed }) => {
  const [messages, setMessages] = useState<ThreadMessage[] | null>(null);
  const [selected, setSelected] = useState<ParsedAttachment | null>(null);

  useEffect(() => {
    let aborted = false;
    const blobUrls: string[] = [];

    const parseNested = async () => {
      const out: ThreadMessage[] = [];
      const nestedAttachments = parsed.attachments.filter((attachment) =>
        attachment.mimeType.toLowerCase().includes(MESSAGE_RFC822),
      );
      for (const attachment of nestedAttachments) {
        try {
          const response = await fetch(attachment.blobUrl);
          const bytes = await response.arrayBuffer();
          const message = await PostalMime.parse(bytes);
          if (aborted) return;
          const fallbackId = `thread-msg-${out.length}-${(message.subject ?? "").slice(0, 32)}`;
          out.push({
            id: message.messageId ?? fallbackId,
            ...normalizeEml(message, blobUrls),
          });
        } catch (error) {
          logger.warn("postal-mime failed to parse nested message", error);
        }
      }
      if (aborted) return;
      setMessages(out);
    };

    void parseNested();
    return () => {
      aborted = true;
      for (const objectUrl of blobUrls) URL.revokeObjectURL(objectUrl);
    };
  }, [parsed.attachments]);

  if (messages === null) {
    return (
      <div
        className="flex items-center justify-center py-12"
        aria-live="polite"
        aria-busy="true"
        data-testid="eml-thread-loading"
      >
        <SpinnerIcon size="lg" aria-hidden />
      </div>
    );
  }

  if (selected) {
    return (
      <div data-testid="eml-thread" className="flex flex-col gap-4">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          icon={<ArrowLeftIcon className="size-4" aria-hidden="true" />}
          onClick={() => setSelected(null)}
          className="w-fit"
        >
          {t`Back to thread`}
        </Button>
        <div className="truncate text-sm text-[var(--theme-fg-muted)]">
          {selected.filename}
        </div>
        <FilePreviewContent
          filename={selected.filename}
          url={selected.blobUrl}
          mimeType={selected.mimeType}
        />
      </div>
    );
  }

  return (
    <div data-testid="eml-thread" className="flex flex-col gap-3">
      <EmlHeader
        subject={parsed.subject}
        from={null}
        to={null}
        cc={null}
        date={null}
      />
      <div className="flex flex-col gap-2">
        {messages.map((message, index) => (
          <ThreadMessageSection
            key={message.id}
            message={message}
            defaultExpanded={index === messages.length - 1}
            onSelectAttachment={setSelected}
            panelId={`eml-thread-panel-${message.id.replace(/[^a-zA-Z0-9_-]/g, "_")}`}
          />
        ))}
      </div>
    </div>
  );
};

const ThreadMessageSection: React.FC<{
  message: ThreadMessage;
  defaultExpanded: boolean;
  onSelectAttachment: (attachment: ParsedAttachment) => void;
  panelId: string;
}> = ({ message, defaultExpanded, onSelectAttachment, panelId }) => {
  const [expanded, setExpanded] = useState(defaultExpanded);

  const sanitizedHtml = useEmailHtml(message);

  return (
    <div
      data-testid="eml-thread-message"
      className="card-geometry border border-[var(--theme-border-attachment)] bg-[var(--theme-bg-primary)]"
    >
      <button
        type="button"
        onClick={() => setExpanded((value) => !value)}
        className="card-section focus-ring-inset flex w-full items-start gap-2 p-3 text-left"
        aria-expanded={expanded}
        aria-controls={panelId}
      >
        <span
          className="mt-0.5 inline-flex shrink-0 items-center text-[var(--theme-fg-muted)]"
          aria-hidden="true"
        >
          {expanded ? (
            <ChevronDownIcon className="size-4" />
          ) : (
            <ChevronRightIcon className="size-4" />
          )}
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium text-[var(--theme-fg-primary)]">
            {message.from ?? t`Unknown sender`}
          </p>
          <p className="truncate text-xs text-[var(--theme-fg-muted)]">
            {[message.date, message.subject]
              .filter((part): part is string => Boolean(part))
              .join(" · ")}
          </p>
        </div>
        {message.attachments.length > 0 &&
          (() => {
            const count = message.attachments.length;
            return (
              <span className="shrink-0 text-xs text-[var(--theme-fg-muted)]">
                {count === 1 ? t`1 file` : t`${count} files`}
              </span>
            );
          })()}
      </button>
      {expanded && (
        <div
          id={panelId}
          role="region"
          className="flex flex-col gap-3 px-3 pb-3"
        >
          {sanitizedHtml ? (
            <iframe
              data-testid="eml-thread-message-html"
              title={message.subject ?? t`Email`}
              sandbox=""
              srcDoc={sanitizedHtml}
              className="card-geometry h-[40vh] w-full border border-[var(--theme-border-attachment)] bg-white"
            />
          ) : message.text ? (
            <pre
              data-testid="eml-thread-message-text"
              className="card-geometry max-h-[40vh] overflow-auto whitespace-pre-wrap border border-[var(--theme-border-attachment)] bg-[var(--theme-bg-accent)] p-3 text-sm text-[var(--theme-fg-primary)]"
            >
              {message.text}
            </pre>
          ) : null}
          {message.attachments.length > 0 && (
            <EmlAttachmentList
              attachments={message.attachments}
              onSelect={onSelectAttachment}
            />
          )}
        </div>
      )}
    </div>
  );
};

function nullIfEmpty(value: string | undefined): string | null {
  if (value === undefined) return null;
  return value.trim().length === 0 ? null : value;
}

const EmlHeader: React.FC<{
  subject: string | null;
  from: string | null;
  to: string | null;
  cc: string | null;
  date: string | null;
}> = ({ subject, from, to, cc, date }) => {
  return (
    <div className="card-geometry flex items-start gap-3 border border-[var(--theme-border-attachment)] bg-[var(--theme-bg-primary)] p-3">
      <div className="mt-0.5 shrink-0 text-[var(--theme-fg-muted)]">
        <MailIcon className="size-5" aria-hidden="true" />
      </div>
      <dl className="grid min-w-0 flex-1 grid-cols-[auto,1fr] gap-x-3 gap-y-1 text-sm">
        {subject && (
          <>
            <dt className="font-medium text-[var(--theme-fg-muted)]">{t`Subject`}</dt>
            <dd className="truncate font-medium text-[var(--theme-fg-primary)]">
              {subject}
            </dd>
          </>
        )}
        {from && (
          <>
            <dt className="font-medium text-[var(--theme-fg-muted)]">{t`From`}</dt>
            <dd className="truncate text-[var(--theme-fg-primary)]">{from}</dd>
          </>
        )}
        {to && (
          <>
            <dt className="font-medium text-[var(--theme-fg-muted)]">{t`To`}</dt>
            <dd className="truncate text-[var(--theme-fg-primary)]">{to}</dd>
          </>
        )}
        {cc && (
          <>
            <dt className="font-medium text-[var(--theme-fg-muted)]">{t`Cc`}</dt>
            <dd className="truncate text-[var(--theme-fg-primary)]">{cc}</dd>
          </>
        )}
        {date && (
          <>
            <dt className="font-medium text-[var(--theme-fg-muted)]">{t`Date`}</dt>
            <dd className="truncate text-[var(--theme-fg-primary)]">{date}</dd>
          </>
        )}
      </dl>
    </div>
  );
};

const EmlAttachmentList: React.FC<{
  attachments: ParsedEmail["attachments"];
  onSelect: (attachment: ParsedAttachment) => void;
}> = ({ attachments, onSelect }) => {
  return (
    <ul
      data-testid="eml-preview-attachments"
      className="flex flex-wrap gap-2"
      aria-label={t`Attachments`}
    >
      {attachments.map((att, index) => (
        <li key={`${att.filename}-${index}`} className="min-w-0">
          {"blobUrl" in att ? (
            <AttachmentTile
              file={{ id: `${att.filename}-${index}`, filename: att.filename }}
              // The line under the name is the MIME type the message declared,
              // not the extension, and the two disagree often enough here (the
              // octet-stream PDFs below) that a per-type glyph would contradict
              // it. One neutral page keeps them from arguing.
              // eslint-disable-next-line lingui/no-unlocalized-strings -- Icon registry key
              icon="Page"
              metaLabel={
                att.size > 0
                  ? `${att.mimeType} · ${formatFileSize(att.size)}`
                  : att.mimeType
              }
              onActivate={() => onSelect(att)}
            />
          ) : (
            <span className="block break-all rounded-md border border-[var(--theme-border-attachment)] px-3 py-2 text-sm">
              {att.filename}
            </span>
          )}
        </li>
      ))}
    </ul>
  );
};

// eslint-disable-next-line lingui/no-unlocalized-strings
EmlPreview.displayName = "EmlPreview";
