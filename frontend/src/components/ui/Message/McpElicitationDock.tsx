import { t } from "@lingui/core/macro";
import { useEffect, useId, useMemo, useRef, useState } from "react";

import {
  elicitationEntries,
  updateMcpElicitation,
  useMcpElicitationStore,
} from "@/hooks/chat/store/mcpElicitationStore";
import { describeElicitationPage } from "@/lib/mcpElicitation/elicitationUrl";

import {
  ElicitationHost,
  McpElicitationConsent,
  dockItemId,
  outcomeLine,
  statusLine,
  useFollowElicitation,
} from "./McpElicitationCard";
import { Button } from "../Controls/Button";
import { SpinnerIcon } from "../Feedback/SpinnerIcon";
import { CloseIcon, LockIcon, OpenNewWindowIcon, ShieldIcon } from "../icons";

import type { McpElicitationEntry } from "@/hooks/chat/store/mcpElicitationStore";
import type { ElicitationPageView } from "@/lib/mcpElicitation/elicitationUrl";

/**
 * The sandbox a page shown inside the chat gets: its own origin, scripts and
 * forms, nothing else. No `allow-top-navigation`, no `allow-popups`: the page
 * can neither move the app away nor open windows.
 */
export const INLINE_PAGE_SANDBOX =
  "allow-scripts allow-same-origin allow-forms";

/**
 * How long an ended request stays in the dock before it puts itself away:
 * long enough to read, short enough not to cover the composer on a phone.
 * The chat keeps its notice.
 */
export const ENDED_REQUEST_SHOWN_MS = 10_000;

/** The page's height inside the chat. */
// eslint-disable-next-line lingui/no-unlocalized-strings -- CSS value
const INLINE_PAGE_HEIGHT = "min(60vh, 640px)";

/** The requests the dock shows, as a stable key: all not put away. */
const shownRequests = (
  state: ReturnType<typeof useMcpElicitationStore.getState>,
) =>
  elicitationEntries(state)
    .filter((entry) => !entry.dismissed)
    .sort((a, b) => a.receivedAt - b.receivedAt)
    .map((entry) => entry.request.elicitation_id)
    .join(" ");

/**
 * The page shown inside the chat, below Erato's bar with its domain, a
 * padlock for https only, and buttons to hide and to close it. The frame
 * runs on the page's own origin, so neither the app nor the assistant can
 * read it or what is typed in it. Its URL may be good for one load only, so
 * the frame is created once, when the URL arrives, and never moved: hiding
 * it keeps it, only closing removes it.
 */
function InlinePanel({
  entry,
  page,
  onClosed,
}: {
  entry: McpElicitationEntry;
  page: ElicitationPageView;
  onClosed: () => void;
}) {
  const elicitationId = entry.request.elicitation_id;
  const server = entry.request.server_name;
  const domain = page.registrableDomain;
  const [src, setSrc] = useState<string | undefined>(entry.pageUrl);
  const [loaded, setLoaded] = useState(false);
  const [folded, setFolded] = useState(false);
  const panelRef = useRef<HTMLElement>(null);
  const frameId = useId();

  // The address is set once, the first time the answer hands it over.
  useEffect(() => {
    if (src === undefined && entry.pageUrl !== undefined) {
      setSrc(entry.pageUrl);
      panelRef.current?.focus();
    }
  }, [src, entry.pageUrl]);

  const ended = entry.status === "completed";
  const label = t({
    id: "chat.mcpElicitation.panel.label",
    message: `Page from ${domain}`,
  });
  return (
    <section
      ref={panelRef}
      tabIndex={-1}
      aria-label={label}
      aria-busy={src === undefined || !loaded}
      className="border-t border-theme-border focus:outline-none"
      data-testid="mcp-elicitation-panel"
      data-ui="mcp-elicitation-panel"
    >
      <div className="flex items-center gap-2 bg-theme-bg-secondary px-3 py-2 text-sm">
        {page.encrypted && (
          <LockIcon
            className="size-3.5 shrink-0 text-theme-fg-secondary"
            aria-hidden="true"
            data-testid="mcp-elicitation-panel-lock"
          />
        )}
        <div className="min-w-0 flex-1">
          <ElicitationHost page={page} />
          <p className="text-xs text-theme-fg-secondary">
            {t({
              id: "chat.mcpElicitation.panel.note",
              message:
                "Shown by Erato. The assistant cannot see this page or what you type in it.",
            })}
          </p>
        </div>
        <Button
          variant="ghost"
          onClick={() => setFolded((value) => !value)}
          aria-expanded={!folded}
          aria-controls={frameId}
          data-testid="mcp-elicitation-panel-fold"
        >
          {folded
            ? t({ id: "chat.mcpElicitation.panel.show", message: "Show" })
            : t({ id: "chat.mcpElicitation.panel.hide", message: "Hide" })}
        </Button>
        <Button
          variant="icon-only"
          icon={<CloseIcon />}
          aria-label={t({
            id: "chat.mcpElicitation.panel.close",
            message: `Close the page from ${domain}`,
          })}
          onClick={() => {
            updateMcpElicitation(elicitationId, {
              panelOpen: false,
              pageUrl: undefined,
            });
            onClosed();
          }}
          data-testid="mcp-elicitation-panel-close"
        />
      </div>
      {ended && (
        <p
          role="alert"
          className="border-t border-theme-border bg-theme-bg-accent px-3 py-2 text-sm text-theme-fg-primary"
          data-testid="mcp-elicitation-panel-outcome"
        >
          {outcomeLine(entry.outcome, domain)}
        </p>
      )}
      {src === undefined && (
        <p
          className="flex items-center gap-2 px-3 py-6 text-sm text-theme-fg-secondary"
          data-testid="mcp-elicitation-panel-waiting"
        >
          <SpinnerIcon className="size-4" />
          {t({
            id: "chat.mcpElicitation.panel.waiting",
            message: `Waiting for ${server} to open the page…`,
          })}
        </p>
      )}
      {src !== undefined && !loaded && !folded && (
        <p
          className="flex items-center gap-2 px-3 py-2 text-xs text-theme-fg-secondary"
          data-testid="mcp-elicitation-panel-loading"
        >
          <SpinnerIcon className="size-3.5" />
          {t({
            id: "chat.mcpElicitation.panel.loading",
            message: `Loading the page from ${domain}…`,
          })}
        </p>
      )}
      <div id={frameId} className={folded ? "hidden" : undefined}>
        {src !== undefined && (
          <iframe
            src={src}
            title={label}
            sandbox={INLINE_PAGE_SANDBOX}
            referrerPolicy="no-referrer"
            className="block w-full border-0 bg-theme-bg-primary"
            style={{ height: INLINE_PAGE_HEIGHT }}
            onLoad={() => setLoaded(true)}
            data-testid="mcp-elicitation-frame"
          />
        )}
      </div>
    </section>
  );
}

/**
 * One request in the dock, in Erato's own style: a bar that names Erato and
 * the server that asks, then the consent card while the request waits, its
 * state once answered, and the inline page when the person opened it here.
 */
function DockItem({ elicitationId }: { elicitationId: string }) {
  const entry = useMcpElicitationStore((state) => state.entries[elicitationId]);
  useFollowElicitation(entry);
  const page = useMemo(
    () => (entry ? describeElicitationPage(entry.request.page) : undefined),
    [entry],
  );
  const titleId = useId();
  const statusRef = useRef<HTMLParagraphElement>(null);
  const ended =
    entry !== undefined &&
    entry.status !== "pending" &&
    entry.status !== "accepted" &&
    !(entry.opened === "inline" && entry.panelOpen) &&
    entry.pageUrl === undefined;
  useEffect(() => {
    if (!ended) return;
    const timer = setTimeout(() => {
      updateMcpElicitation(elicitationId, { dismissed: true });
    }, ENDED_REQUEST_SHOWN_MS);
    return () => clearTimeout(timer);
  }, [ended, elicitationId]);
  if (!entry || !page) return null;

  const server = entry.request.server_name;
  const pending = entry.status === "pending";
  const panel = entry.opened === "inline" && entry.panelOpen;
  const status = statusLine(entry, page.registrableDomain);
  const blockedTab = entry.opened === "tab" && entry.pageUrl !== undefined;
  const finished = !pending && !panel && !entry.answering;

  return (
    <section
      id={dockItemId(elicitationId)}
      tabIndex={-1}
      aria-labelledby={titleId}
      className="pointer-events-auto overflow-hidden rounded-[var(--theme-radius-base)] border-2 border-theme-border-focus bg-theme-bg-primary shadow-lg focus:outline-none focus-visible:ring-2 focus-visible:ring-theme-fg-accent"
      data-testid="mcp-elicitation-card"
      data-ui="mcp-elicitation"
      data-status={entry.status}
    >
      <header className="flex items-center gap-2 bg-theme-action-primary-bg px-3 py-2 text-sm text-theme-action-primary-fg">
        <ShieldIcon className="size-4 shrink-0" aria-hidden="true" />
        <h2 id={titleId} className="min-w-0 flex-1 font-medium">
          {t({
            id: "chat.mcpElicitation.title",
            message: `Erato · ${server} asks you to open a page`,
          })}
        </h2>
        {finished && (
          <Button
            variant="ghost"
            className="text-theme-action-primary-fg"
            onClick={() =>
              updateMcpElicitation(elicitationId, { dismissed: true })
            }
            data-testid="mcp-elicitation-dismiss"
          >
            {t({ id: "chat.mcpElicitation.dismiss", message: "Dismiss" })}
          </Button>
        )}
      </header>
      {pending && (
        <div className="p-3">
          <McpElicitationConsent entry={entry} page={page} />
        </div>
      )}
      {!pending && status && (
        <div className="flex flex-col gap-2 p-3 text-sm">
          <p
            ref={statusRef}
            tabIndex={-1}
            role="status"
            className="text-theme-fg-secondary focus:outline-none"
            data-testid="mcp-elicitation-status"
          >
            {status}
          </p>
          {blockedTab && (
            <div>
              <Button
                variant="primary"
                icon={<OpenNewWindowIcon />}
                onClick={() => {
                  const url =
                    useMcpElicitationStore.getState().entries[elicitationId]
                      ?.pageUrl;
                  if (!url) return;
                  // Once only: the URL may be good for one load.
                  updateMcpElicitation(elicitationId, { pageUrl: undefined });
                  // eslint-disable-next-line lingui/no-unlocalized-strings -- window features
                  window.open(url, "_blank", "noopener,noreferrer");
                }}
                data-testid="mcp-elicitation-open-blocked-tab"
              >
                {t({
                  id: "chat.mcpElicitation.openBlockedTab",
                  message: "The browser blocked the tab. Open the page",
                })}
              </Button>
            </div>
          )}
        </div>
      )}
      {panel && (
        <InlinePanel
          entry={entry}
          page={page}
          onClosed={() => statusRef.current?.focus()}
        />
      )}
    </section>
  );
}

/**
 * Erato's own place for pages MCP servers ask the person to open: a dock
 * fixed to the bottom of the window, mounted once with the app, outside the
 * message list where MCP App views draw, so that no app can draw over or
 * imitate it, and nothing in the chat reloads a page opened in it.
 */
export function McpElicitationDock() {
  const ids = useMcpElicitationStore(shownRequests);
  const waiting = useMcpElicitationStore(
    (state) =>
      elicitationEntries(state).filter(
        (entry) => entry.status === "pending" && !entry.dismissed,
      ).length,
  );
  return (
    <div
      className="pointer-events-none fixed inset-x-2 bottom-2 z-50 flex max-h-[calc(100dvh-1rem)] flex-col gap-2 overflow-y-auto sm:inset-x-auto sm:bottom-4 sm:right-4 sm:w-[min(36rem,calc(100vw-2rem))]"
      data-testid="mcp-elicitation-dock"
      data-ui="mcp-elicitation-dock"
    >
      <p className="sr-only" aria-live="polite">
        {waiting > 0
          ? t({
              id: "chat.mcpElicitation.dock.waiting",
              message: `Requests to open a page waiting for your answer: ${waiting}`,
            })
          : ""}
      </p>
      {ids
        ? ids.split(" ").map((id) => <DockItem key={id} elicitationId={id} />)
        : null}
    </div>
  );
}
