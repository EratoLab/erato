import { t } from "@lingui/core/macro";
import { useMemo, useState } from "react";

import {
  updateMcpElicitation,
  useMcpElicitationStore,
} from "@/hooks/chat/store/mcpElicitationStore";
import { describeElicitationPage } from "@/lib/mcpElicitation/elicitationUrl";

import { ElicitationHost, useFollowElicitation } from "./McpElicitationCard";
import { Button } from "../Controls/Button";
import { CloseIcon, LockIcon, ShieldIcon } from "../icons";

/**
 * The sandbox a page shown inside the chat gets: its own origin, scripts and
 * forms, nothing else. No `allow-top-navigation`, no `allow-popups`: the page
 * can neither move the app away nor open windows.
 */
export const INLINE_PAGE_SANDBOX =
  "allow-scripts allow-same-origin allow-forms";

/** The page's height inside the chat. */
// eslint-disable-next-line lingui/no-unlocalized-strings -- CSS value
const INLINE_PAGE_HEIGHT = "min(65vh, 640px)";

/** The requests the person opened here and has not closed, as a stable key. */
const openPanels = (
  state: ReturnType<typeof useMcpElicitationStore.getState>,
) =>
  Object.values(state.entries)
    .filter(
      (entry) =>
        entry?.opened === "inline" &&
        entry.panelOpen &&
        entry.pageUrl !== undefined,
    )
    .map((entry) => entry?.request.elicitation_id)
    .join(" ");

/**
 * One page shown inside the chat, below a header Erato draws: the domain it
 * comes from, a button to fold it and one to close it. The frame runs on
 * the page's own origin, so neither the app nor the assistant can read it or
 * what is typed in it. Its URL may be good for one load only, so the frame is
 * created once and never moved: folding hides it, only closing removes it.
 */
function InlinePage({ elicitationId }: { elicitationId: string }) {
  const entry = useMcpElicitationStore((state) => state.entries[elicitationId]);
  // Closes the panel when the server reports the page done.
  useFollowElicitation(entry);
  const pageParts = entry?.request.page;
  const page = useMemo(
    () => (pageParts ? describeElicitationPage(pageParts) : undefined),
    [pageParts],
  );
  // The frame's address is set once: the URL may be good for one load.
  const [src] = useState(entry?.pageUrl);
  const [folded, setFolded] = useState(false);
  if (!page || !src) return null;
  const domain = page.registrableDomain;
  const label = t({
    id: "chat.mcpElicitation.panel.label",
    message: `Page from ${domain}`,
  });
  return (
    <section
      aria-label={label}
      className="pointer-events-auto overflow-hidden rounded-[var(--theme-radius-base)] border border-theme-border bg-theme-bg-primary shadow-lg"
      data-testid="mcp-elicitation-panel"
      data-ui="mcp-elicitation-panel"
    >
      <header className="flex items-center gap-2 border-b border-theme-border bg-theme-bg-secondary px-3 py-2 text-sm">
        <ShieldIcon className="size-4 shrink-0 text-theme-fg-secondary" />
        <div className="min-w-0 flex-1">
          <span className="flex items-center gap-1">
            {page.encrypted && (
              <LockIcon
                className="size-3.5 shrink-0 text-theme-fg-secondary"
                data-testid="mcp-elicitation-panel-lock"
              />
            )}
            <ElicitationHost page={page} />
          </span>
          <p className="text-xs text-theme-fg-secondary">
            {t({
              id: "chat.mcpElicitation.panel.note",
              message:
                "Shown by Erato inside the chat. The assistant cannot see this page or what you type in it.",
            })}
          </p>
        </div>
        <Button
          variant="ghost"
          onClick={() => setFolded((value) => !value)}
          aria-expanded={!folded}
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
            message: "Close page",
          })}
          onClick={() =>
            updateMcpElicitation(elicitationId, { panelOpen: false })
          }
          data-testid="mcp-elicitation-panel-close"
        />
      </header>
      <iframe
        src={src}
        title={label}
        sandbox={INLINE_PAGE_SANDBOX}
        referrerPolicy="no-referrer"
        className={
          folded ? "hidden" : "block w-full border-0 bg-theme-bg-primary"
        }
        style={{ height: INLINE_PAGE_HEIGHT }}
        data-testid="mcp-elicitation-frame"
      />
    </section>
  );
}

/**
 * Where pages the person chose to open here show: a panel at the bottom of
 * the chat window, mounted once with the app, so that neither a re-rendered
 * or replaced message nor moving to another page of the app reloads them.
 */
export function McpElicitationDock() {
  const ids = useMcpElicitationStore(openPanels);
  if (!ids) return null;
  return (
    <div
      className="pointer-events-none fixed bottom-4 right-4 z-40 flex w-[min(36rem,calc(100vw-2rem))] flex-col gap-2"
      data-testid="mcp-elicitation-dock"
    >
      {ids.split(" ").map((id) => (
        <InlinePage key={id} elicitationId={id} />
      ))}
    </div>
  );
}
