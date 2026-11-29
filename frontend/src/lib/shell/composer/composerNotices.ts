import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
} from "react";

import type { ComposerNotice } from "@/components/ui/Chat/ComposerContext/types";

/**
 * Where a warning the composer draws as its own component tells the
 * composer what it shows, so a host app's bar can carry it as a notice.
 * Absent outside a composer that offers the bar.
 */
export const ComposerNoticesContext = createContext<
  ((source: string, notice: ComposerNotice | null) => void) | null
>(null);

/** The notice's data: what decides whether it is told again. */
const dataOf = (notice: ComposerNotice | null) =>
  notice &&
  JSON.stringify({
    ...notice,
    actions: notice.actions?.map(({ id, label }) => ({ id, label })),
    dismissible: Boolean(notice.onDismiss),
  });

/**
 * Tells the composer this warning's notice, or `null` while it shows none,
 * whenever its texts or actions change. Its actions run the warning's latest
 * handlers.
 */
export function useComposerNotice(
  source: string,
  notice: ComposerNotice | null,
): void {
  const report = useContext(ComposerNoticesContext);
  const latest = useRef(notice);
  useLayoutEffect(() => {
    latest.current = notice;
  });
  const data = dataOf(notice);
  useEffect(() => {
    if (!report) return;
    const current = latest.current;
    report(
      source,
      current && {
        ...current,
        actions: current.actions?.map(({ id, label }) => ({
          id,
          label,
          onSelect: () =>
            latest.current?.actions
              ?.find((action) => action.id === id)
              ?.onSelect(),
        })),
        onDismiss: current.onDismiss && (() => latest.current?.onDismiss?.()),
      },
    );
    // `data` is what changes; the handlers are read when they run.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [report, source, data]);
  useEffect(() => () => report?.(source, null), [report, source]);
}
