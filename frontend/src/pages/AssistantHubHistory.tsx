import { i18n } from "@lingui/core";
import { t } from "@lingui/core/macro";
import { useInfiniteQuery } from "@tanstack/react-query";
import { useState } from "react";

import { Button } from "@/components/ui/Controls/Button";
import { Alert } from "@/components/ui/Feedback/Alert";
import {
  fetchListAssistantHubHistory,
  listAssistantHubHistoryQuery,
} from "@/lib/generated/v1betaApi/v1betaApiComponents";
import { useV1betaApiContext } from "@/lib/generated/v1betaApi/v1betaApiContext";

function actionLabel(action: string) {
  switch (action) {
    case "submitted":
      return t({
        id: "assistantHub.history.submitted",
        message: "Submitted to the Hub",
      });
    case "version_submitted":
      return t({
        id: "assistantHub.history.versionSubmitted",
        message: "Submitted a new version",
      });
    case "accepted":
      return t({ id: "assistantHub.history.accepted", message: "Accepted" });
    case "rejected":
      return t({ id: "assistantHub.history.rejected", message: "Rejected" });
    case "withdrawn":
      return t({
        id: "assistantHub.history.withdrawn",
        message: "Withdrew submission",
      });
    case "published":
      return t({ id: "assistantHub.history.published", message: "Published" });
    case "unpublished":
      return t({
        id: "assistantHub.history.unpublished",
        message: "Unpublished",
      });
    case "made_current":
      return t({ id: "assistantHub.history.current", message: "Made current" });
    case "featured":
      return t({
        id: "assistantHub.history.featured",
        message: "Featured assistant",
      });
    case "unfeatured":
      return t({
        id: "assistantHub.history.unfeatured",
        message: "Removed from featured assistants",
      });
    default:
      return action;
  }
}

function HistoryEvents({ hubAssistantId }: { hubAssistantId: string }) {
  const { fetcherOptions } = useV1betaApiContext();
  const pathParams = { hubAssistantId };
  const query = useInfiniteQuery({
    queryKey: listAssistantHubHistoryQuery({ pathParams }).queryKey,
    queryFn: ({ pageParam, signal }) =>
      fetchListAssistantHubHistory(
        {
          ...fetcherOptions,
          pathParams,
          queryParams: { before: pageParam },
        },
        signal,
      ),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page) => page.next_cursor ?? undefined,
    retry: false,
    gcTime: 0,
  });
  if (query.isError)
    return (
      <Alert type="error">
        {t({
          id: "assistantHub.history.error",
          message: "Could not load this assistant’s history.",
        })}
      </Alert>
    );
  if (!query.data)
    return (
      <p>
        {t({ id: "assistantHub.history.loading", message: "Loading history…" })}
      </p>
    );
  const events = query.data.pages.flatMap((page) => page.events);
  if (!events.length)
    return (
      <p>
        {t({
          id: "assistantHub.history.empty",
          message: "No activity recorded yet.",
        })}
      </p>
    );
  return (
    <>
      <ol className="divide-y divide-theme-border">
        {events.map((event) => {
          const versionNumber = event.version_number;
          return (
            <li
              key={event.id}
              className="flex flex-wrap gap-x-3 gap-y-1 py-2 text-sm"
            >
              <strong>{actionLabel(event.action)}</strong>
              <span>{event.actor_display_name}</span>
              {versionNumber && (
                <span>
                  {t({
                    id: "assistantHub.version.label",
                    message: `Version ${versionNumber}`,
                  })}
                </span>
              )}
              <time dateTime={event.created_at}>
                {new Date(event.created_at).toLocaleString(
                  i18n.locale || undefined,
                )}
              </time>
            </li>
          );
        })}
      </ol>
      {query.hasNextPage && (
        <Button
          variant="secondary"
          size="sm"
          disabled={query.isFetching}
          onClick={() => void query.fetchNextPage()}
        >
          {t({ id: "assistantHub.history.more", message: "Load more history" })}
        </Button>
      )}
    </>
  );
}

export function AssistantHubHistory({
  hubAssistantId,
}: {
  hubAssistantId: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <section className="my-3 space-y-3">
      <Button
        size="sm"
        variant="secondary"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {t({ id: "assistantHub.history.title", message: "History" })}
      </Button>
      {open && <HistoryEvents hubAssistantId={hubAssistantId} />}
    </section>
  );
}
