import { plural, t } from "@lingui/core/macro";
import clsx from "clsx";
import { useCallback, useEffect, useRef, useState } from "react";
import { defaultUrlTransform } from "react-markdown";

import { AnchoredPopover } from "@/components/ui/Controls/AnchoredPopover";
import { PageIcon, QuoteIcon } from "@/components/ui/icons";

import type { CitationSource } from "./rehypeCitationChips";
import type { PointerEvent as ReactPointerEvent } from "react";

export type CitationItem =
  | { kind: "web"; href: string; title: string; domain: string }
  | { kind: "file"; title: string; detail: string | null; open?: () => void }
  | { kind: "note"; title: string };

export interface CitationFileResolver {
  /** The file a link names, or null when the message does not know it. */
  resolve: (href: string) => { title: string; open?: () => void } | null;
}

// eslint-disable-next-line lingui/no-unlocalized-strings
const FILE_SCHEME = "erato-file://";
const HOVER_OPEN_MS = 120;
const HOVER_CLOSE_MS = 180;

const fileDetail = (href: string): string | null => {
  const page = /[#?&]page=(\d+)/.exec(href)?.[1];
  if (page) return t({ id: "chat.citations.page", message: `Page ${page}` });
  const message = /[#?&]msg=(\d+)/.exec(href)?.[1];
  if (message) {
    return t({ id: "chat.citations.message", message: `Message ${message}` });
  }
  return null;
};

export function toCitationItems(
  sources: CitationSource[],
  files: CitationFileResolver,
): CitationItem[] {
  return sources.map((source): CitationItem => {
    const { href, title } = source;
    if (href?.startsWith(FILE_SCHEME)) {
      const file = files.resolve(href);
      return {
        kind: "file",
        title: file?.title ?? title,
        detail: fileDetail(href),
        open: file?.open,
      };
    }
    const safeHref = href ? defaultUrlTransform(href) : "";
    if (/^https?:\/\//i.test(safeHref)) {
      try {
        const domain = new URL(safeHref).hostname.replace(/^www\./, "");
        const titleIsAddress =
          title === "" || title === href || /^\d+$/.test(title);
        return {
          kind: "web",
          href: safeHref,
          domain,
          title: titleIsAddress ? domain : title,
        };
      } catch {
        // Falls through to a plain note.
      }
    }
    return { kind: "note", title: title || (href ?? "") };
  });
}

/* eslint-disable lingui/no-unlocalized-strings */
const TILE_COLORS = [
  "#2563eb",
  "#0891b2",
  "#059669",
  "#65a30d",
  "#d97706",
  "#dc2626",
  "#db2777",
  "#7c3aed",
  "#4f46e5",
  "#0f766e",
];
/* eslint-enable lingui/no-unlocalized-strings */

/**
 * The part of a domain that names the site: "wikipedia" for
 * "de.wikipedia.org", "bbc" for "news.bbc.co.uk".
 */
export const siteName = (domain: string): string => {
  const labels = domain.split(".");
  const secondLevelSuffix =
    labels.length >= 3 &&
    labels[labels.length - 1].length === 2 &&
    labels[labels.length - 2].length <= 3;
  return labels[labels.length - (secondLevelSuffix ? 3 : 2)] ?? domain;
};

/** A letter and colour that stay the same for a site on every chip. */
export const siteTile = (domain: string): { letter: string; color: string } => {
  const name = siteName(domain);
  let hash = 0x811c9dc5;
  for (const char of name) {
    hash = Math.imul(hash ^ char.charCodeAt(0), 0x01000193);
  }
  return {
    letter: (/[a-z0-9]/i.exec(name)?.[0] ?? "?").toUpperCase(),
    color: TILE_COLORS[(hash >>> 0) % TILE_COLORS.length],
  };
};

function SiteIcon({ domain }: { domain: string }) {
  const { letter, color } = siteTile(domain);
  return (
    <span
      aria-hidden
      className="inline-flex size-3.5 shrink-0 items-center justify-center rounded-sm text-[0.5625rem] font-bold leading-none text-white"
      style={{ backgroundColor: color }}
    >
      {letter}
    </span>
  );
}

function ItemIcon({ item }: { item: CitationItem }) {
  if (item.kind === "web") return <SiteIcon domain={item.domain} />;
  if (item.kind === "file") {
    return <PageIcon className="size-3.5 shrink-0" />;
  }
  return <QuoteIcon className="size-3.5 shrink-0" />;
}

const ROW_CLASS =
  // eslint-disable-next-line lingui/no-unlocalized-strings
  "grid w-full grid-cols-[1rem_minmax(0,1fr)] items-center gap-x-2.5 gap-y-0.5 rounded-md px-2 py-1.5 text-left text-theme-fg-primary";

function ItemRow({ item, onDone }: { item: CitationItem; onDone: () => void }) {
  const detail =
    item.kind === "web"
      ? item.domain === item.title
        ? null
        : item.domain
      : item.kind === "file"
        ? item.detail
        : null;
  const body = (
    <>
      <ItemIcon item={item} />
      <span className="line-clamp-2 text-sm font-medium">{item.title}</span>
      {detail ? (
        <span className="col-start-2 truncate text-xs text-theme-fg-muted">
          {detail}
        </span>
      ) : null}
    </>
  );
  if (item.kind === "web") {
    return (
      <a
        href={item.href}
        target="_blank"
        rel="noopener noreferrer"
        className={clsx(ROW_CLASS, "hover:bg-theme-bg-hover")}
        onClick={onDone}
      >
        {body}
      </a>
    );
  }
  if (item.kind === "file" && item.open) {
    const open = item.open;
    return (
      <button
        type="button"
        className={clsx(ROW_CLASS, "hover:bg-theme-bg-hover")}
        onClick={() => {
          onDone();
          open();
        }}
      >
        {body}
      </button>
    );
  }
  return <div className={ROW_CLASS}>{body}</div>;
}

/**
 * A citation where the answer cites it: the first source's icon, a count of
 * the others, and on hover or tap the list of every source.
 */
export function CitationChip({ items }: { items: CitationItem[] }) {
  const [openedBy, setOpenedBy] = useState<"hover" | "click" | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clearTimer = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  };
  useEffect(() => clearTimer, []);

  const close = useCallback(() => {
    clearTimer();
    setOpenedBy(null);
  }, []);
  const hoverOpen = (event: ReactPointerEvent) => {
    if (event.pointerType !== "mouse") return;
    clearTimer();
    if (openedBy) return;
    timer.current = setTimeout(() => setOpenedBy("hover"), HOVER_OPEN_MS);
  };
  const hoverClose = (event: ReactPointerEvent) => {
    if (event.pointerType !== "mouse") return;
    clearTimer();
    if (openedBy === "click") return;
    timer.current = setTimeout(() => setOpenedBy(null), HOVER_CLOSE_MS);
  };

  if (items.length === 0) return null;
  const first = items[0];
  const count = items.length;
  const more = count - 1;
  const title = first.title;
  const label =
    more === 0
      ? t({ id: "chat.citations.source", message: `Source: ${title}` })
      : t({
          id: "chat.citations.sources",
          message: plural(more, {
            one: `Sources: ${title} and # more`,
            other: `Sources: ${title} and # more`,
          }),
        });

  return (
    <AnchoredPopover
      isOpen={openedBy !== null}
      onOpenChange={(open) => (open ? setOpenedBy("click") : close())}
      manageFocus={openedBy === "click"}
      ariaHasPopup="dialog"
      role="dialog"
      ariaLabel={t({ id: "chat.citations.list", message: "Sources" })}
      preferredOrientation={{ vertical: "bottom", horizontal: "left" }}
      anchorGap={6}
      width="content"
      widthFloor={false}
      panelClassName="w-72 max-w-[calc(100vw-2rem)] p-1"
      dataUi="citation-sources"
      trigger={({ onClick, ...triggerProps }) => (
        <button
          {...triggerProps}
          aria-label={label}
          data-ui="citation-chip"
          onClick={(event) => {
            clearTimer();
            if (openedBy === "hover") setOpenedBy("click");
            else onClick(event);
          }}
          onPointerEnter={hoverOpen}
          onPointerLeave={hoverClose}
          className={clsx(
            "mx-0.5 inline-flex h-5 items-center gap-1 rounded-[var(--theme-radius-pill)] border border-theme-border bg-theme-bg-tertiary px-1 align-[-0.25em] text-xs font-medium leading-none text-theme-fg-secondary",
            "hover:bg-theme-bg-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-theme-border-focus",
            more > 0 && "pr-1.5",
            openedBy && "bg-theme-bg-hover",
          )}
        >
          <ItemIcon item={first} />
          {more > 0 ? (
            <span aria-hidden>
              {t({ id: "chat.citations.more", message: `+${more}` })}
            </span>
          ) : null}
        </button>
      )}
    >
      <div onPointerEnter={hoverOpen} onPointerLeave={hoverClose}>
        {more > 0 ? (
          <p className="px-2 pb-1 pt-1.5 text-xs text-theme-fg-muted">
            {t({
              id: "chat.citations.count",
              message: plural(count, {
                one: "# source",
                other: "# sources",
              }),
            })}
          </p>
        ) : null}
        {items.map((item, index) => (
          <ItemRow key={index} item={item} onDone={close} />
        ))}
      </div>
    </AnchoredPopover>
  );
}
