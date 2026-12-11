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
} from "@/lib/mcpElicitation/elicitationUrl";

import { Card } from "../Container/Card";
import { Button } from "../Controls/Button";
import { OpenNewWindowIcon, ShieldIcon, WarningIcon } from "../icons";

import type {
  ElicitationCardStatus,
  McpElicitationEntry,
} from "@/hooks/chat/store/mcpElicitationStore";
import type {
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
        if (current?.status === "pending") {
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
            applyStatus(elicitationId, response.status);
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

/** Records a new state; the inline page closes once the request is over. */
function applyStatus(elicitationId: string, status: ElicitationCardStatus) {
  const ended = status !== "pending" && status !== "accepted";
  updateMcpElicitation(
    elicitationId,
    ended ? { status, panelOpen: false, pageUrl: undefined } : { status },
  );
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
    updateMcpElicitation(elicitationId, { answering: false, retry: true });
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
  updateMcpElicitation(elicitationId, { answering: false });
  applyStatus(
    elicitationId,
    response.status === "accepted" ? "unavailable" : response.status,
  );
}

function statusLine(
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
      return t({
        id: "chat.mcpElicitation.status.completed",
        message: `Finished on ${domain}.`,
      });
    case "declined":
      return t({
        id: "chat.mcpElicitation.status.declined",
        message: "You declined. Nothing was opened.",
      });
    case "cancelled":
      return t({
        id: "chat.mcpElicitation.status.cancelled",
        message: "This request ended before you answered.",
      });
    case "timed_out":
      return t({
        id: "chat.mcpElicitation.status.timedOut",
        message: "This request timed out. Nothing was opened.",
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
 * The consent card for one page an MCP server asks the person to open. Drawn
 * by Erato, outside any frame and in Erato's own style, with Erato's lines
 * first (where the page is) and the server's message after them, set apart.
 * It never has the page's URL before the person opens it; nothing opens
 * until they click.
 */
export function McpElicitationCard({
  elicitationId,
}: {
  elicitationId: string;
}) {
  const entry = useMcpElicitationStore((state) => state.entries[elicitationId]);
  // An open panel follows its own request, wherever the person is in the app.
  useFollowElicitation(entry?.panelOpen ? undefined : entry);
  const page = useMemo(
    () => (entry ? describeElicitationPage(entry.request.page) : undefined),
    [entry],
  );
  if (!entry || !page) return null;

  const server = entry.request.server_name;
  const inline = mayOpenInline(page, entry.request.inline_allowed);
  const pending = entry.status === "pending";
  const busy = entry.answering === true;

  const openHere = () => {
    if (!startMcpElicitationAnswer(elicitationId)) return;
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
        opened: "inline",
        panelOpen: true,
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
      if (tab) {
        updateMcpElicitation(elicitationId, {
          answering: false,
          status: response.status,
          opened: "tab",
        });
        // No way back to the app from the page.
        tab.opener = null;
        tab.location.replace(url);
      } else {
        // The browser blocked the tab: one button opens it instead.
        updateMcpElicitation(elicitationId, {
          answering: false,
          status: response.status,
          opened: "tab",
          pageUrl: url,
        });
      }
    })();
  };
  const openBlockedTab = () => {
    const url =
      useMcpElicitationStore.getState().entries[elicitationId]?.pageUrl;
    if (!url) return;
    // Once only: the URL may be good for one load.
    updateMcpElicitation(elicitationId, { pageUrl: undefined });
    // eslint-disable-next-line lingui/no-unlocalized-strings -- window features
    window.open(url, "_blank", "noopener,noreferrer");
  };
  const decline = () => {
    if (!startMcpElicitationAnswer(elicitationId)) return;
    void (async () => {
      const response = await sendAnswer(entry, "decline");
      if (response) settleWithout(elicitationId, response);
    })();
  };

  const status = statusLine(entry, page.registrableDomain);

  return (
    <div
      className="my-2"
      data-testid="mcp-elicitation"
      data-ui="mcp-elicitation"
    >
      <Card
        variant="surface"
        tone="info"
        bordered
        size="sm"
        data-testid="mcp-elicitation-card"
        data-status={entry.status}
      >
        <div className="flex flex-col gap-3 text-sm">
          <p className="flex items-center gap-2 font-medium text-theme-fg-primary">
            <ShieldIcon className="size-4 shrink-0" />
            <span>
              {t({
                id: "chat.mcpElicitation.title",
                message: `${server} asks you to open a page`,
              })}
            </span>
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
            <span
              className="break-all text-xs text-theme-fg-secondary"
              data-testid="mcp-elicitation-address"
            >
              {`${page.scheme}://${page.host}${
                page.port !== undefined ? `:${page.port}` : ""
              }${page.more ? "/…" : "/"}`}
            </span>
            {page.more && (
              <span className="text-xs text-theme-fg-secondary">
                {t({
                  id: "chat.mcpElicitation.hiddenRest",
                  message:
                    "The rest of the address is a one-time link and is not shown.",
                })}
              </span>
            )}
          </div>
          {pending && (page.usesPunycode || page.unencrypted) && (
            <div
              className="flex flex-col gap-1 text-xs text-theme-warning-fg"
              role="note"
              data-testid="mcp-elicitation-warning"
            >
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
                  message: `Message from ${server}:`,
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
          {pending ? (
            <>
              <p className="text-xs text-theme-fg-secondary">
                {t({
                  id: "chat.mcpElicitation.privacy",
                  message:
                    "The assistant does not see this page or what you enter there.",
                })}
              </p>
              <div className="flex flex-wrap gap-2">
                {inline && (
                  <Button
                    variant="secondary"
                    onClick={openHere}
                    disabled={busy}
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
              {entry.retry && (
                <p
                  className="text-xs text-theme-warning-fg"
                  role="status"
                  data-testid="mcp-elicitation-retry"
                >
                  {t({
                    id: "chat.mcpElicitation.retry",
                    message:
                      "Erato could not reach this request just now. Try again.",
                  })}
                </p>
              )}
            </>
          ) : (
            <>
              {status && (
                <p
                  className="text-theme-fg-secondary"
                  role="status"
                  data-testid="mcp-elicitation-status"
                >
                  {status}
                </p>
              )}
              {entry.opened === "tab" && entry.pageUrl && (
                <div>
                  <Button
                    variant="primary"
                    icon={<OpenNewWindowIcon />}
                    onClick={openBlockedTab}
                    data-testid="mcp-elicitation-open-blocked-tab"
                  >
                    {t({
                      id: "chat.mcpElicitation.openBlockedTab",
                      message: "The browser blocked the tab. Open the page",
                    })}
                  </Button>
                </div>
              )}
            </>
          )}
        </div>
      </Card>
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
 * The pages a tool call asked the person to open: live cards for requests
 * this tab received, and what the call kept of the others.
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
        <McpElicitationCard key={id} elicitationId={id} />
      ))}
      {past.map((record) => (
        <McpElicitationRecordRow key={record.elicitation_id} record={record} />
      ))}
    </>
  );
}
