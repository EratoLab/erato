import type { ReactNode } from "react";

/** A chained change's title and summary, as its card and its outcome row show them. */
export function ChainedChangeHeading({
  title,
  summary,
  aside,
}: {
  title: string;
  summary?: string;
  /** Shown beside the title, such as the outcome's status. */
  aside?: ReactNode;
}) {
  const heading = (
    <p
      dir="auto"
      className="min-w-0 text-sm font-medium text-theme-fg-primary [overflow-wrap:anywhere]"
    >
      {title}
    </p>
  );
  return (
    <>
      {aside ? (
        <div className="flex flex-wrap items-start justify-between gap-x-2 gap-y-1">
          {heading}
          {aside}
        </div>
      ) : (
        heading
      )}
      {summary ? (
        <p
          dir="auto"
          className="text-sm text-theme-fg-secondary [overflow-wrap:anywhere]"
        >
          {summary}
        </p>
      ) : null}
    </>
  );
}
