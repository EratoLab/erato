import { t } from "@lingui/core/macro";
import { useEffect, useMemo, useState } from "react";

import {
  updateMcpElicitation,
  useMcpElicitationStore,
  elicitationIdsOfCall,
} from "@/hooks/chat/store/mcpElicitationStore";
import {
  fetchAnswerMcpElicitation,
  fetchGetMcpElicitation,
} from "@/lib/generated/v1betaApi/v1betaApiComponents";
import {
  mayOpenInline,
  parseElicitationUrl,
} from "@/lib/mcpElicitation/elicitationUrl";

import { Card } from "../Container/Card";
import { Button } from "../Controls/Button";
import { OpenNewWindowIcon, WarningIcon } from "../icons";

import type {
  ElicitationCardStatus,
  McpElicitationEntry,
} from "@/hooks/chat/store/mcpElicitationStore";
import type {
  ElicitationAnswer,
  ToolElicitationRecord,
} from "@/lib/generated/v1betaApi/v1betaApiSchemas";
import type { ElicitationUrl } from "@/lib/mcpElicitation/elicitationUrl";

// eslint-disable-next-line lingui/no-unlocalized-strings -- status value
const TIMED_OUT: ElicitationCardStatus = "timed_out";

/** How long to wait before asking again after a failed status read. */
const STATUS_RETRY_MS = 2_000;
const MAX_STATUS_FAILURES = 3;

/** The host with its registrable domain set apart; never truncated. */
export function ElicitationHost({ url }: { url: ElicitationUrl }) {
  return (
    <span className="break-all" data-testid="mcp-elicitation-host">
      {url.subdomain && (
        <span className="text-theme-fg-secondary">{url.subdomain}</span>
      )}
      <strong
        className="font-semibold text-theme-fg-primary"
        data-testid="mcp-elicitation-domain"
      >
        {url.registrableDomain}
      </strong>
      {url.port && (
        <span className="text-theme-fg-secondary">{`:${url.port}`}</span>
      )}
    </span>
  );
}

const isNotFound = (error: unknown) =>
  typeof error === "object" &&
  error !== null &&
  "status" in error &&
  error.status === 404;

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
          if (stopped() || isNotFound(error)) return;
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
    ended ? { status, panelOpen: false } : { status },
  );
}

async function sendAnswer(
  entry: McpElicitationEntry,
  answer: ElicitationAnswer,
): Promise<void> {
  const elicitationId = entry.request.elicitation_id;
  if (!entry.chatId) {
    applyStatus(elicitationId, "unavailable");
    return;
  }
  try {
    const response = await fetchAnswerMcpElicitation({
      pathParams: { elicitationId },
      body: { chat_id: entry.chatId, answer },
    });
    if (response.status) {
      applyStatus(elicitationId, response.status);
    }
  } catch {
    applyStatus(elicitationId, "unavailable");
  }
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
      return entry.panelOpen
        ? t({
            id: "chat.mcpElicitation.status.openedHere",
            message: `Opened in the panel at the bottom of the chat. ${server} will say when the page is done.`,
          })
        : t({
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
 * by Erato, outside any frame: which server asks, its message (marked as the
 * server's words), the page's domain set apart and its whole URL. Nothing
 * opens until the person clicks.
 */
export function McpElicitationCard({
  elicitationId,
}: {
  elicitationId: string;
}) {
  const entry = useMcpElicitationStore((state) => state.entries[elicitationId]);
  // An open panel follows its own request, wherever the person is in the app.
  useFollowElicitation(entry?.panelOpen ? undefined : entry);
  const url = useMemo(
    () => (entry ? parseElicitationUrl(entry.request.url) : undefined),
    [entry],
  );
  const [busy, setBusy] = useState(false);
  if (!entry) return null;

  const server = entry.request.server_name;
  const inline = url ? mayOpenInline(url, entry.request.inline_allowed) : false;
  const pending = entry.status === "pending";

  const answer = async (
    answer: ElicitationAnswer,
    opened?: McpElicitationEntry["opened"],
  ) => {
    // One choice per request: the page's URL may be good for one load only.
    const current = useMcpElicitationStore.getState().entries[elicitationId];
    if (current?.status !== "pending" || current.opened) return;
    if (opened) {
      updateMcpElicitation(elicitationId, {
        opened,
        panelOpen: opened === "inline",
        status: "accepted",
      });
    } else {
      updateMcpElicitation(elicitationId, {
        status: answer === "decline" ? "declined" : "cancelled",
      });
    }
    setBusy(true);
    try {
      await sendAnswer(entry, answer);
    } finally {
      setBusy(false);
    }
  };

  const openHere = () => {
    void answer("accept", "inline");
  };
  const openInNewTab = () => {
    const current = useMcpElicitationStore.getState().entries[elicitationId];
    if (!url || current?.status !== "pending" || current.opened) return;
    // Opened by the click itself, with no way back to the app.
    // eslint-disable-next-line lingui/no-unlocalized-strings -- window features
    window.open(url.href, "_blank", "noopener,noreferrer");
    void answer("accept", "tab");
  };
  const decline = () => {
    void answer("decline");
  };

  const status = url ? statusLine(entry, url.registrableDomain) : undefined;

  return (
    <div
      className="my-2"
      data-testid="mcp-elicitation"
      data-ui="mcp-elicitation"
    >
      <Card
        variant="surface"
        bordered
        size="sm"
        data-testid="mcp-elicitation-card"
        data-status={entry.status}
      >
        <div className="flex flex-col gap-3 text-sm">
          <p className="font-medium text-theme-fg-primary">
            {t({
              id: "chat.mcpElicitation.title",
              message: `${server} asks you to open a page`,
            })}
          </p>
          {entry.request.message && (
            <figure className="flex flex-col gap-1">
              <figcaption className="text-xs text-theme-fg-secondary">
                {t({
                  id: "chat.mcpElicitation.messageFrom",
                  message: `Message from ${server}:`,
                })}
              </figcaption>
              <blockquote
                className="whitespace-pre-wrap break-words border-l-2 border-theme-border pl-3 text-theme-fg-primary"
                data-testid="mcp-elicitation-message"
              >
                {entry.request.message}
              </blockquote>
            </figure>
          )}
          {url ? (
            <>
              <div className="flex flex-col gap-1">
                <span className="text-xs text-theme-fg-secondary">
                  {t({
                    id: "chat.mcpElicitation.domain",
                    message: "The page is on",
                  })}
                </span>
                <span className="text-base">
                  <ElicitationHost url={url} />
                </span>
                <span className="text-xs text-theme-fg-secondary">
                  {t({
                    id: "chat.mcpElicitation.fullAddress",
                    message: "Full address:",
                  })}{" "}
                  <code
                    className="break-all text-theme-fg-primary"
                    data-testid="mcp-elicitation-url"
                  >
                    {url.href}
                  </code>
                </span>
              </div>
              {(url.usesPunycode || url.unencrypted) && pending && (
                <div
                  className="flex items-start gap-2 text-xs text-theme-warning-fg"
                  role="note"
                  data-testid="mcp-elicitation-warning"
                >
                  <WarningIcon className="mt-0.5 size-4 shrink-0" />
                  <span>
                    {url.usesPunycode
                      ? t({
                          id: "chat.mcpElicitation.warning.punycode",
                          message:
                            "This address uses international characters (xn--) and may imitate another site. Check it before you open it.",
                        })
                      : t({
                          id: "chat.mcpElicitation.warning.unencrypted",
                          message:
                            "This page is not encrypted (http). Do not enter a password there unless you trust the network.",
                        })}
                  </span>
                </div>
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
                </>
              ) : (
                status && (
                  <p
                    className="text-theme-fg-secondary"
                    role="status"
                    data-testid="mcp-elicitation-status"
                  >
                    {status}
                  </p>
                )
              )}
            </>
          ) : (
            <p className="text-theme-error-fg" role="note">
              {t({
                id: "chat.mcpElicitation.invalidUrl",
                message:
                  "This request names an address Erato does not open. Nothing was opened.",
              })}
            </p>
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
  const url = parseElicitationUrl(record.origin);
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
      {url ? <ElicitationHost url={url} /> : <span>{record.origin}</span>}
      <span aria-hidden="true">{"\u00B7"}</span>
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
