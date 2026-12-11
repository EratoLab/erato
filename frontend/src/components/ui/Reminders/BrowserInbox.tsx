import { Trans, useLingui } from "@lingui/react/macro";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";

import { env } from "@/app/env";
import {
  useProfile,
  fetchGetBrowserInbox,
  fetchDismissBrowserItem,
} from "@/lib/generated/v1betaApi/v1betaApiComponents";
import { useStartIsOver } from "@/lib/startPhase";

import { NoticeMarkdown } from "../Markdown/NoticeMarkdown";
import "./browserInbox.css";

export function BrowserInbox() {
  const enabled = env().browserInboxEnabled;
  const { data: profile, error } = useProfile(
    {},
    { enabled, retry: false, refetchOnWindowFocus: "always" },
  );
  return enabled && profile && !error ? (
    <RecipientInbox key={profile.id} userId={profile.id} />
  ) : null;
}

function RecipientInbox({ userId }: { userId: string }) {
  const key = ["browser-inbox", userId];
  const client = useQueryClient();
  // Reminders arrive like notices, a moment after the first screen: asked
  // during the start, they would hold it.
  const startIsOver = useStartIsOver();
  const { data: items = [], refetch } = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => fetchGetBrowserInbox({}, signal),
    enabled: startIsOver,
    gcTime: 0,
    refetchOnWindowFocus: "always",
    refetchOnMount: "always",
  });
  useEffect(() => {
    if (!startIsOver) return;
    const refresh = () => {
      void refetch();
    };
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [refetch, startIsOver]);
  const { t } = useLingui();
  const count = items.length;
  const buttons = useRef(new Map<string, HTMLButtonElement>());
  const returnFocus = useRef<HTMLElement | null>(null);
  const [pending, setPending] = useState<string>();
  const [failed, setFailed] = useState<string>();
  async function dismiss(id: string) {
    if (pending) return;
    setPending(id);
    setFailed(undefined);
    try {
      await fetchDismissBrowserItem({ pathParams: { id } });
      await client.cancelQueries({ queryKey: key });
      const current = client.getQueryData<typeof items>(key) ?? [];
      if (document.activeElement === buttons.current.get(id)) {
        const index = current.findIndex((item) => item.id === id);
        const adjacent =
          current.at(index + 1) ??
          (index > 0 ? current.at(index - 1) : undefined);
        const target = adjacent
          ? buttons.current.get(adjacent.id)
          : returnFocus.current;
        target?.focus({ preventScroll: true });
      }
      client.setQueryData(
        key,
        current.filter((item) => item.id !== id),
      );
    } catch {
      setFailed(id);
    } finally {
      setPending(undefined);
    }
  }
  return (
    <>
      <span className="sr-only" role="status">
        {items.length > 0 &&
          t({
            id: "inbox.available",
            message: `Unread reminders: ${count}`,
          })}
      </span>
      {items.length > 0 && (
        <aside
          className="browser-inbox"
          aria-label={t({ id: "inbox.label", message: "Reminders" })}
          onFocus={(event) => {
            const previous = event.relatedTarget;
            if (
              previous instanceof HTMLElement &&
              !event.currentTarget.contains(previous)
            )
              returnFocus.current = previous;
          }}
        >
          {items.map((item) => (
            <article key={item.id}>
              <h2>{item.title}</h2>
              <div className="notice-markdown">
                <NoticeMarkdown>{item.body}</NoticeMarkdown>
              </div>
              {failed === item.id && (
                <p role="alert">
                  <Trans id="inbox.retry">
                    Could not dismiss this reminder. Try again.
                  </Trans>
                </p>
              )}
              {item.actions.includes("dismiss") && (
                <button
                  type="button"
                  ref={(button) => {
                    if (button) buttons.current.set(item.id, button);
                    else buttons.current.delete(item.id);
                  }}
                  aria-disabled={Boolean(pending)}
                  onClick={() => void dismiss(item.id)}
                >
                  <Trans id="inbox.dismiss">Dismiss</Trans>
                </button>
              )}
            </article>
          ))}
        </aside>
      )}
    </>
  );
}
