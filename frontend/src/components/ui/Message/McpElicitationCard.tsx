import { t } from "@lingui/core/macro";
import { useEffect, useMemo } from "react";

import {
  elicitationIdsOfCall,
  startMcpElicitationAnswer,
  updateMcpElicitation,
  useMcpElicitationStore,
} from "@/hooks/chat/store/mcpElicitationStore";
import {
  fetchAnswerMcpElicitation,
  fetchGetMcpElicitation,
} from "@/lib/generated/v1betaApi/v1betaApiComponents";
import {
  describeElicitationPage,
  describeOrigin,
  mayOpenInline,
  openableUrl,
  registrableDomainOf,
} from "@/lib/mcpElicitation/elicitationUrl";

import { Button } from "../Controls/Button";
import { OpenNewWindowIcon, WarningIcon } from "../icons";

import type {
  ElicitationCardStatus,
  McpElicitationEntry,
} from "@/hooks/chat/store/mcpElicitationStore";
import type {
  CompletionOutcome,
  ElicitationAnswer,
  McpElicitationAnswerResponse,
  ToolElicitationRecord,
} from "@/lib/generated/v1betaApi/v1betaApiSchemas";
import type { ElicitationPageView } from "@/lib/mcpElicitation/elicitationUrl";

// eslint-disable-next-line lingui/no-unlocalized-strings -- status value
const TIMED_OUT: ElicitationCardStatus = "timed_out";

/** How long to wait before asking again after a failed status read. */
const STATUS_RETRY_MS = 2_000;
const MAX_STATUS_FAILURES = 3;

/** The dock item of a request, which the chat's notice points to. */
export const dockItemId = (elicitationId: string) =>
  `mcp-elicitation-${elicitationId}`;

/** The id of one of the item's parts, such as an explanation. */
const partId = (elicitationId: string, part: "here" | "tab") =>
  `${dockItemId(elicitationId)}-${part}`;

/** The host with its registrable domain set apart; never truncated. */
export function ElicitationHost({ page }: { page: ElicitationPageView }) {
  return (
    <span className="break-all" data-testid="mcp-elicitation-host">
      {page.subdomain && (
        <span className="text-theme-fg-secondary">{page.subdomain}</span>
      )}
      <strong
        className="font-semibold text-theme-fg-primary"
        data-testid="mcp-elicitation-domain"
      >
        {page.registrableDomain}
      </strong>
      {page.trailingDot && (
        <span className="text-theme-fg-secondary">{"."}</span>
      )}
      {page.port !== undefined && (
        <span className="text-theme-fg-secondary">{`:${page.port}`}</span>
      )}
    </span>
  );
}

const statusOf = (error: unknown): unknown =>
  typeof error === "object" && error !== null && "status" in error
    ? error.status
    : undefined;

/**
 * Records a new state. A request that ended closes its page, except when
 * the server reported an outcome other than `done`: then the page stays
 * until the person has read why it stopped and closes it.
 */
export function applyStatus(
  elicitationId: string,
  status: ElicitationCardStatus,
  outcome?: CompletionOutcome,
) {
  if (status === "completed" && outcome !== "done") {
    updateMcpElicitation(elicitationId, {
      status,
      outcome: outcome ?? "unreported",
    });
    return;
  }
  const ended = status !== "pending" && status !== "accepted";
  updateMcpElicitation(
    elicitationId,
    ended
      ? { status, outcome, panelOpen: false, pageUrl: undefined }
      : { status },
  );
}

/**
 * Follows a request while it may still change, so the card shows its end
 * (answered elsewhere, timed out, the response stopped) and the inline page
 * closes when the server reports it done.
 */
export function useFollowElicitation(entry: McpElicitationEntry | undefined) {
  const elicitationId = entry?.request.elicitation_id;
  const status = entry?.status;
  const answerTimeoutMs = entry?.request.answer_timeout_ms;
  const receivedAt = entry?.receivedAt;

  // A request nobody can read the state of any more (another replica, or a
  // reconnect long after) still ends on this tab's own clock.
  useEffect(() => {
    if (
      !elicitationId ||
      status !== "pending" ||
      answerTimeoutMs === undefined ||
      receivedAt === undefined
    ) {
      return;
    }
    const remaining = receivedAt + answerTimeoutMs - Date.now();
    const timer = setTimeout(
      () => {
        const current =
          useMcpElicitationStore.getState().entries[elicitationId];
        if (current?.status === "pending" && !current.answering) {
          applyStatus(elicitationId, TIMED_OUT);
        }
      },
      Math.max(0, remaining),
    );
    return () => clearTimeout(timer);
  }, [elicitationId, status, answerTimeoutMs, receivedAt]);

  useEffect(() => {
    if (!elicitationId || (status !== "pending" && status !== "accepted")) {
      return;
    }
    const controller = new AbortController();
    // A function, so the check is read again after each await.
    const stopped = () => controller.signal.aborted;
    void (async () => {
      let failures = 0;
      while (!stopped()) {
        try {
          const response = await fetchGetMcpElicitation(
            {
              pathParams: { elicitationId },
              queryParams: { wait_while: status },
            },
            controller.signal,
          );
          failures = 0;
          if (stopped()) return;
          if (response.status !== status) {
            applyStatus(elicitationId, response.status, response.outcome);
            return;
          }
        } catch (error) {
          // Another replica holds the request: the panel keeps its close.
          if (stopped() || statusOf(error) === 404) return;
          failures += 1;
          if (failures >= MAX_STATUS_FAILURES) return;
          await new Promise((resolve) =>
            setTimeout(resolve, STATUS_RETRY_MS * failures),
          );
        }
      }
    })();
    return () => controller.abort();
  }, [elicitationId, status]);
}

/**
 * Sends the person's answer. For `accept`, the response hands over the
 * page's URL, to the request's owner only; the caller opens it and nothing
 * keeps it. A request this replica does not hold, or a failed send, leaves
 * the card as it was, with a note to try again.
 */
async function sendAnswer(
  entry: McpElicitationEntry,
  answer: ElicitationAnswer,
): Promise<McpElicitationAnswerResponse | undefined> {
  const elicitationId = entry.request.elicitation_id;
  if (!entry.chatId) {
    updateMcpElicitation(elicitationId, { answering: false });
    applyStatus(elicitationId, "unavailable");
    return undefined;
  }
  try {
    return await fetchAnswerMcpElicitation({
      pathParams: { elicitationId },
      body: { chat_id: entry.chatId, answer },
    });
  } catch {
    updateMcpElicitation(elicitationId, {
      answering: false,
      retry: true,
      opened: undefined,
      panelOpen: false,
    });
    return undefined;
  }
}

/** The URL an accept handed over, if it is one to open. */
function acceptedUrl(
  response: McpElicitationAnswerResponse,
  page: ElicitationPageView,
): string | undefined {
  return response.taken && response.status === "accepted"
    ? openableUrl(response.url, page)
    : undefined;
}

/** Records an answer that opened nothing. */
function settleWithout(
  elicitationId: string,
  response: McpElicitationAnswerResponse,
) {
  updateMcpElicitation(elicitationId, {
    answering: false,
    opened: undefined,
    panelOpen: false,
  });
  applyStatus(
    elicitationId,
    response.status === "accepted" ? "unavailable" : response.status,
  );
}

/** Why a page the server ended stopped, in the person's words. */
export function outcomeLine(
  outcome: CompletionOutcome | undefined,
  domain: string,
): string {
  switch (outcome) {
    case "done":
      return t({
        id: "chat.mcpElicitation.outcome.done",
        message: `Finished on ${domain}.`,
      });
    case "taken_over":
      return t({
        id: "chat.mcpElicitation.outcome.takenOver",
        message:
          "Stopped: the link was opened somewhere else, so it was stopped for your safety. Ask the assistant to start again.",
      });
    case "cancelled":
      return t({
        id: "chat.mcpElicitation.outcome.cancelled",
        message: "Stopped: the page was cancelled. Nothing more happens there.",
      });
    case "timed_out":
      return t({
        id: "chat.mcpElicitation.outcome.timedOut",
        message:
          "Stopped: the page waited too long. Ask the assistant to start again.",
      });
    case "failed":
      return t({
        id: "chat.mcpElicitation.outcome.failed",
        message:
          "Stopped: the page reported an error. Ask the assistant to start again.",
      });
    default:
      return t({
        id: "chat.mcpElicitation.outcome.unreported",
        message:
          "The page reported that it ended. Check with the assistant whether it worked.",
      });
  }
}

/** Where a request stands, in the person's words; none while it waits. */
export function statusLine(
  entry: McpElicitationEntry,
  domain: string,
): string | undefined {
  const server = entry.request.server_name;
  switch (entry.status) {
    case "accepted":
      if (entry.opened === "tab") {
        return t({
          id: "chat.mcpElicitation.status.openedInTab",
          message: `Opened in a new tab. ${server} will say when the page is done.`,
        });
      }
      if (entry.opened === "inline" && entry.panelOpen) {
        return t({
          id: "chat.mcpElicitation.status.openedHere",
          message: `Opened in the panel at the bottom of the chat. ${server} will say when the page is done.`,
        });
      }
      return t({
        id: "chat.mcpElicitation.status.closedHere",
        message:
          "You closed the page. It cannot be opened again; ask the assistant to start over if needed.",
      });
    case "completed":
      return outcomeLine(entry.outcome, domain);
    case "declined":
      return t({
        id: "chat.mcpElicitation.status.declined",
        message:
          "You declined. Nothing was opened, and the assistant was told.",
      });
    case "cancelled":
      return t({
        id: "chat.mcpElicitation.status.cancelled",
        message: "This request ended before you answered. Nothing was opened.",
      });
    case "timed_out":
      return t({
        id: "chat.mcpElicitation.status.timedOut",
        message:
          "No answer in time. Nothing was opened, and the assistant was told.",
      });
    case "unavailable":
      return t({
        id: "chat.mcpElicitation.status.unavailable",
        message: "This request is no longer open.",
      });
    default:
      return undefined;
  }
}

/**
 * The consent card's body for one page an MCP server asks the person to
 * open: Erato's lines first (who asks, what happens, the whole address with
 * tokens masked and its domain set apart, where it forwards), the server's
 * message after them, then the choices. Drawn in Erato's dock, outside the
 * message list where apps draw. Nothing opens until the person clicks.
 */
export function McpElicitationConsent({
  entry,
  page,
}: {
  entry: McpElicitationEntry;
  page: ElicitationPageView;
}) {
  const elicitationId = entry.request.elicitation_id;
  const server = entry.request.server_name;
  const inline = mayOpenInline(page, entry.request.inline_allowed);
  const busy = entry.answering === true;
  const forwards = entry.request.page.forwards_to ?? [];

  const openHere = () => {
    if (!startMcpElicitationAnswer(elicitationId)) return;
    // The panel shows at once, waiting for the server's page.
    updateMcpElicitation(elicitationId, { opened: "inline", panelOpen: true });
    void (async () => {
      const response = await sendAnswer(entry, "accept");
      if (!response) return;
      const url = acceptedUrl(response, page);
      if (!url) {
        settleWithout(elicitationId, response);
        return;
      }
      updateMcpElicitation(elicitationId, {
        answering: false,
        status: response.status,
        pageUrl: url,
      });
    })();
  };
  const openInNewTab = () => {
    if (!startMcpElicitationAnswer(elicitationId)) return;
    // The tab opens with the click, blank; the URL comes with the answer.
    // eslint-disable-next-line lingui/no-unlocalized-strings -- window target
    const tab = window.open("", "_blank");
    void (async () => {
      const response = await sendAnswer(entry, "accept");
      const url = response && acceptedUrl(response, page);
      if (!response || !url) {
        tab?.close();
        if (response) settleWithout(elicitationId, response);
        return;
      }
      updateMcpElicitation(elicitationId, {
        answering: false,
        status: response.status,
        opened: "tab",
        // The browser blocked the tab: one button opens it instead.
        pageUrl: tab ? undefined : url,
      });
      if (tab) {
        // No way back to the app from the page.
        tab.opener = null;
        tab.location.replace(url);
      }
    })();
  };
  const decline = () => {
    if (!startMcpElicitationAnswer(elicitationId)) return;
    void (async () => {
      const response = await sendAnswer(entry, "decline");
      if (response) settleWithout(elicitationId, response);
    })();
  };

  return (
    <div className="flex flex-col gap-3 text-sm">
      <p className="text-theme-fg-secondary">
        {t({
          id: "chat.mcpElicitation.lead",
          message: `${server} needs you to do something on a page of its own, such as signing in. Check where it is before you open it.`,
        })}
      </p>
      <div className="flex flex-col gap-1">
        <span className="text-xs text-theme-fg-secondary">
          {t({
            id: "chat.mcpElicitation.domain",
            message: "The page is on",
          })}
        </span>
        <span className="text-base">
          <ElicitationHost page={page} />
        </span>
        <span className="text-xs text-theme-fg-secondary">
          {t({
            id: "chat.mcpElicitation.fullAddress",
            message: "Full address:",
          })}
        </span>
        <code
          className="break-all text-xs text-theme-fg-primary"
          data-testid="mcp-elicitation-address"
        >
          {entry.request.page.display_url}
        </code>
        {entry.request.page.masked && (
          <span className="text-xs text-theme-fg-secondary">
            {t({
              id: "chat.mcpElicitation.masked",
              message:
                "Parts that look like one-time codes are hidden as ••••.",
            })}
          </span>
        )}
      </div>
      {(forwards.length > 0 || page.usesPunycode || page.unencrypted) && (
        <div
          className="flex flex-col gap-1 text-xs text-theme-warning-fg"
          role="note"
          data-testid="mcp-elicitation-warning"
        >
          {forwards.map((origin) => {
            const target = registrableDomainOf(
              describeOrigin(origin)?.host ?? origin,
            );
            return (
              <span
                key={origin}
                className="flex items-start gap-2"
                data-testid="mcp-elicitation-forward"
              >
                <WarningIcon className="mt-0.5 size-4 shrink-0" />
                <span>
                  {t({
                    id: "chat.mcpElicitation.warning.forwards",
                    message: `This link forwards to ${target}. Check that you expect to end up there.`,
                  })}
                </span>
              </span>
            );
          })}
          {page.usesPunycode && (
            <span className="flex items-start gap-2">
              <WarningIcon className="mt-0.5 size-4 shrink-0" />
              {t({
                id: "chat.mcpElicitation.warning.punycode",
                message:
                  "This address uses international characters (xn--) and may imitate another site. Check it before you open it.",
              })}
            </span>
          )}
          {page.unencrypted && (
            <span className="flex items-start gap-2">
              <WarningIcon className="mt-0.5 size-4 shrink-0" />
              {t({
                id: "chat.mcpElicitation.warning.unencrypted",
                message:
                  "This page is not encrypted (http). Do not enter a password there unless you trust the network.",
              })}
            </span>
          )}
        </div>
      )}
      {entry.request.message && (
        <figure className="flex flex-col gap-1 border-t border-theme-border pt-3">
          <figcaption className="text-xs text-theme-fg-secondary">
            {t({
              id: "chat.mcpElicitation.messageFrom",
              message: `Message from ${server}, in its own words:`,
            })}
          </figcaption>
          <blockquote
            className="whitespace-pre-wrap break-words border-l-2 border-theme-border pl-3 italic text-theme-fg-primary"
            data-testid="mcp-elicitation-message"
          >
            {entry.request.message}
          </blockquote>
        </figure>
      )}
      <p className="text-xs text-theme-fg-secondary">
        {t({
          id: "chat.mcpElicitation.privacy",
          message:
            "What you type on that page goes to the page only. Erato and the assistant do not see it; the assistant only learns whether you opened the page.",
        })}
      </p>
      <div className="flex flex-wrap gap-2">
        {inline && (
          <Button
            variant="secondary"
            onClick={openHere}
            disabled={busy}
            loading={busy && entry.opened === "inline"}
            aria-describedby={partId(elicitationId, "here")}
            data-testid="mcp-elicitation-open-here"
          >
            {t({
              id: "chat.mcpElicitation.openHere",
              message: "Open here",
            })}
          </Button>
        )}
        <Button
          variant="primary"
          icon={<OpenNewWindowIcon />}
          onClick={openInNewTab}
          disabled={busy}
          aria-describedby={partId(elicitationId, "tab")}
          data-testid="mcp-elicitation-open-tab"
        >
          {t({
            id: "chat.mcpElicitation.openInNewTab",
            message: "Open in a new tab",
          })}
        </Button>
        <Button
          variant="ghost"
          onClick={decline}
          disabled={busy}
          data-testid="mcp-elicitation-decline"
        >
          {t({
            id: "chat.mcpElicitation.decline",
            message: "Decline",
          })}
        </Button>
      </div>
      <ul className="flex flex-col gap-0.5 text-xs text-theme-fg-secondary">
        {inline && (
          <li id={partId(elicitationId, "here")}>
            {t({
              id: "chat.mcpElicitation.explainHere",
              message:
                "Open here: the page shows in this panel, under Erato's bar with its domain.",
            })}
          </li>
        )}
        <li id={partId(elicitationId, "tab")}>
          {t({
            id: "chat.mcpElicitation.explainTab",
            message:
              "New tab: the page opens as a normal browser tab with its own address bar.",
          })}
        </li>
      </ul>
      {entry.retry && (
        <p
          className="text-xs text-theme-warning-fg"
          role="status"
          data-testid="mcp-elicitation-retry"
        >
          {t({
            id: "chat.mcpElicitation.retry",
            message: "Erato could not reach this request just now. Try again.",
          })}
        </p>
      )}
    </div>
  );
}

const recordOutcome = (record: ToolElicitationRecord): string => {
  switch (record.outcome) {
    case "accepted":
      return t({
        id: "chat.mcpElicitation.record.accepted",
        message: "Opened",
      });
    case "declined":
      return t({
        id: "chat.mcpElicitation.record.declined",
        message: "Declined",
      });
    case "timed_out":
      return t({
        id: "chat.mcpElicitation.record.timedOut",
        message: "Timed out",
      });
    default:
      return t({
        id: "chat.mcpElicitation.record.cancelled",
        message: "Ended without an answer",
      });
  }
};

/** What a call kept of a request, shown again in a reopened chat. */
function McpElicitationRecordRow({
  record,
}: {
  record: ToolElicitationRecord;
}) {
  const page = describeOrigin(record.origin);
  const outcome = recordOutcome(record);
  return (
    <div
      className="my-1 flex flex-wrap items-center gap-x-2 text-sm text-theme-fg-secondary"
      data-testid="mcp-elicitation-record"
    >
      <span>
        {t({
          id: "chat.mcpElicitation.record.page",
          message: "Page on",
        })}
      </span>
      {page ? <ElicitationHost page={page} /> : <span>{record.origin}</span>}
      <span aria-hidden="true">{"·"}</span>
      <span>{outcome}</span>
    </div>
  );
}

/**
 * The chat's notice of a request it showed: where the page is and where the
 * request stands. The request itself is answered in Erato's dock, never in
 * the message list, where apps draw.
 */
function McpElicitationNotice({ elicitationId }: { elicitationId: string }) {
  const entry = useMcpElicitationStore((state) => state.entries[elicitationId]);
  const page = useMemo(
    () => (entry ? describeElicitationPage(entry.request.page) : undefined),
    [entry],
  );
  if (!entry || !page) return null;
  const server = entry.request.server_name;
  const domain = page.registrableDomain;
  const status = statusLine(entry, domain);
  return (
    <div
      className="my-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-theme-fg-secondary"
      data-testid="mcp-elicitation-notice"
      data-status={entry.status}
    >
      <span>
        {t({
          id: "chat.mcpElicitation.notice",
          message: `${server} asked you to open a page on ${domain}.`,
        })}
      </span>
      {entry.status === "pending" && !entry.dismissed ? (
        <Button
          variant="link"
          onClick={() => {
            document.getElementById(dockItemId(elicitationId))?.focus();
          }}
          data-testid="mcp-elicitation-notice-go"
        >
          {t({
            id: "chat.mcpElicitation.notice.answer",
            message: "Answer in Erato's box at the bottom of the window",
          })}
        </Button>
      ) : (
        status && <span>{status}</span>
      )}
    </div>
  );
}

/**
 * What the chat shows of the pages a tool call asked the person to open:
 * notices of the requests this tab received, and what the call kept of the
 * others.
 */
export function McpElicitationCards({
  toolCallId,
  records,
}: {
  toolCallId: string;
  records?: ToolElicitationRecord[];
}) {
  const ids = useMcpElicitationStore((state) =>
    elicitationIdsOfCall(state, toolCallId),
  );
  const live = ids ? ids.split(" ") : [];
  const past = (records ?? []).filter(
    (record) => !live.includes(record.elicitation_id),
  );
  if (live.length === 0 && past.length === 0) return null;
  return (
    <>
      {live.map((id) => (
        <McpElicitationNotice key={id} elicitationId={id} />
      ))}
      {past.map((record) => (
        <McpElicitationRecordRow key={record.elicitation_id} record={record} />
      ))}
    </>
  );
}
