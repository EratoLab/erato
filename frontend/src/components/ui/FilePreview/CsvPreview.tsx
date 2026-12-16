import { t } from "@lingui/core/macro";
import { useVirtualizer } from "@tanstack/react-virtual";
import { useMemo, useRef } from "react";

import { Alert } from "@/components/ui/Feedback/Alert";

import { PreviewCopyButton } from "./PreviewCopyButton";
import { TextDisplay } from "./TextPreview";
import { copyCsvTable } from "./copyCsvTable";
import { parseCsvPreview } from "./parseCsvPreview";

import type { TextSource } from "./readTextPreview";

export default function CsvPreview({ source }: { source: TextSource }) {
  const result = useMemo(() => parseCsvPreview(source), [source]);
  if (!result?.rows.length) {
    return (
      <div className="flex min-h-0 flex-col gap-2">
        <Alert type="warning">
          {result
            ? t`No complete row fits in the preview. Showing text instead.`
            : t`Unable to parse CSV. Showing text instead.`}
        </Alert>
        <TextDisplay source={source} />
      </div>
    );
  }
  const { rows, columns, moreRows, moreColumns } = result;
  const rowCount = rows.length;
  return (
    <div className="flex min-h-0 min-w-0 flex-col gap-2">
      {moreRows || moreColumns || source.truncated ? (
        <div role="status" className="text-sm text-theme-fg-secondary">
          {t`Showing only part of the file (${rowCount} × ${columns}).`}{" "}
          {moreRows && t`Row limit reached.`}{" "}
          {moreColumns && t`Column limit reached.`}{" "}
          {source.truncated && t`Only the first 256 KiB were read.`}
        </div>
      ) : (
        <PreviewCopyButton
          label={t`Copy table`}
          errorMessage={t`Could not copy table.`}
          copy={() => copyCsvTable(rows, columns)}
        />
      )}
      <CsvTable rows={rows} columns={columns} />
    </div>
  );
}

function CsvTable({ rows, columns }: { rows: string[][]; columns: number }) {
  const viewport = useRef<HTMLDivElement>(null);
  // Row one stays mounted as data, even for files without a header.
  const virtual = useVirtualizer({
    count: rows.length - 1,
    getScrollElement: () => viewport.current,
    estimateSize: () => 37,
    overscan: 5,
    useAnimationFrameWithResizeObserver: true,
  });
  const items = virtual.getVirtualItems();
  const top = items[0]?.start ?? 0;
  const bottom = virtual.getTotalSize() - (items.at(-1)?.end ?? 0);
  const indices = Array.from({ length: columns }, (_, i) => i);

  function cells(row: string[]) {
    return indices.map((i) => (
      <td
        key={i}
        className="border-b border-r border-theme-border px-3 py-2 align-top"
      >
        <div className="max-h-[15vh] overflow-auto whitespace-pre-wrap [overflow-wrap:anywhere]">
          {row[i]}
        </div>
      </td>
    ));
  }
  return (
    <div
      ref={viewport}
      role="region"
      aria-label={t`CSV preview`}
      // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- keyboard scrolling
      tabIndex={0}
      data-ui="csv-preview-scroll"
      className="max-h-[60vh] overflow-auto"
    >
      <table
        className="min-w-full table-fixed border-separate border-spacing-0 text-left text-sm"
        style={{ width: columns * 160 }}
        aria-rowcount={rows.length + 1}
      >
        <thead className="sticky top-0 z-10 bg-theme-bg-primary">
          <tr>
            {indices.map((i) => (
              <th
                key={i}
                scope="col"
                className="border-b border-r border-theme-border px-3 py-1 text-theme-fg-secondary"
              >
                {i + 1}
              </th>
            ))}
          </tr>
          <tr>{cells(rows[0])}</tr>
        </thead>
        <tbody>
          {top > 0 && <tr aria-hidden="true" style={{ height: top }} />}
          {items.map(({ index, key }) => (
            <tr
              key={key}
              ref={virtual.measureElement}
              data-index={index}
              aria-rowindex={index + 3}
            >
              {cells(rows[index + 1])}
            </tr>
          ))}
          {bottom > 0 && <tr aria-hidden="true" style={{ height: bottom }} />}
        </tbody>
      </table>
    </div>
  );
}
