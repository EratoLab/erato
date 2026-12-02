import { t } from "@lingui/core/macro";
import { skipToken, useQueryClient } from "@tanstack/react-query";
import clsx from "clsx";
import { useEffect, useMemo, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";

import { Card } from "@/components/ui/Container/Card";
import { Button } from "@/components/ui/Controls/Button";
import { Alert } from "@/components/ui/Feedback/Alert";
import { SpinnerIcon } from "@/components/ui/Feedback/SpinnerIcon";
import { Textarea } from "@/components/ui/Input";
import { ShareGrantsList } from "@/components/ui/Sharing/ShareGrantsList";
import { toast } from "@/components/ui/Toast";
import { usePageErrorToast } from "@/components/ui/Toast/usePageErrorToast";
import { ArrowLeftIcon } from "@/components/ui/icons";
import { usePageAlignment } from "@/hooks/ui";
import {
  assistantHubConfigQuery,
  assistantPinsQuery,
  listAssistantsQuery,
  frequentAssistantsQuery,
  getAssistantQuery,
  startingAssistantQuery,
  useAssistantHubConfig,
  useGetAssistant,
  useListReviewAssistantHubVersions,
  useReviewAssistantHubVersion,
  useSetAssistantHubVersionCurrent,
  useSetAssistantHubVersionFeatured,
  useSetAssistantHubVersionPublished,
} from "@/lib/generated/v1betaApi/v1betaApiComponents";

import { AssistantHubHistory } from "./AssistantHubHistory";
import {
  ASSISTANT_HUB_CATEGORY_IDS_DIFF_FIELD,
  AssistantHubBreadcrumb,
  AssistantHubDiff,
  AssistantHubVersionCard,
  AssistantHubVersionConfigurationSection,
  AssistantHubVersionOverviewSection,
  EmptyAssistantHubState,
  isAssistantHubReviewAcceptedStatus,
} from "./assistantHubUtils";

import type { AssistantHubVersion } from "@/lib/generated/v1betaApi/v1betaApiSchemas";
import type { QueryClient } from "@tanstack/react-query";

/** Error toasts stay until dismissed, so the next attempt has to replace them. */
const REVIEW_TOAST_KEY = "assistant-hub-review";

type VersionAction = "accept" | "decline" | "publish" | "current" | "feature";

// Publishing also decides the start screen and who may open the version's
// assistant, so those refresh alongside the hub views; the sidebar's frequent
// list too, without holding the row busy.
const refreshAfterVersionChange = (
  queryClient: QueryClient,
  version: AssistantHubVersion,
) => {
  void queryClient.invalidateQueries({
    queryKey: frequentAssistantsQuery({}).queryKey,
  });
  return Promise.all([
    queryClient.invalidateQueries({
      queryKey: assistantHubConfigQuery({}).queryKey.slice(0, -1),
    }),
    queryClient.invalidateQueries({
      queryKey: assistantPinsQuery({}).queryKey,
    }),
    queryClient.invalidateQueries({
      queryKey: listAssistantsQuery({}).queryKey,
    }),
    queryClient.invalidateQueries({
      queryKey: startingAssistantQuery({}).queryKey,
    }),
    queryClient.invalidateQueries({
      queryKey: getAssistantQuery({
        pathParams: { assistantId: version.assistant_id },
      }).queryKey,
    }),
  ]);
};

export default function AssistantHubReviewPage() {
  const showError = usePageErrorToast();
  const navigate = useNavigate();
  const { versionId } = useParams<{ versionId?: string }>();
  const queryClient = useQueryClient();
  const { containerClasses, horizontalPadding } =
    usePageAlignment("assistants");
  const { data: config, isLoading: isLoadingConfig } = useAssistantHubConfig(
    {},
  );
  const { data, isLoading, error } = useListReviewAssistantHubVersions(
    config?.can_review ? {} : skipToken,
  );
  const reviewVersion = useReviewAssistantHubVersion();
  const setPublished = useSetAssistantHubVersionPublished();
  const setCurrent = useSetAssistantHubVersionCurrent();
  const setFeatured = useSetAssistantHubVersionFeatured();
  const [reviewComments, setReviewComments] = useState<
    Partial<Record<string, string>>
  >({});
  const [pendingAction, setPendingAction] = useState<{
    versionId: string;
    action: VersionAction;
  } | null>(null);

  useEffect(() => {
    document.title = `${t({
      id: "assistantHub.review.title",
      message: "Assistant Hub Review",
    })} - ${t({ id: "branding.page_title_suffix" })}`;
  }, []);

  // The busy state lasts until the refreshed list shows the outcome, so a
  // second click cannot act on the stale version.
  const runVersionAction = async (
    version: AssistantHubVersion,
    action: VersionAction,
    mutate: () => Promise<unknown>,
    successTitle?: string,
  ) => {
    if (pendingAction) return;
    toast.dismissKey(REVIEW_TOAST_KEY);
    setPendingAction({ versionId: version.version_id, action });
    try {
      await mutate();
      await refreshAfterVersionChange(queryClient, version);
      if (successTitle) {
        toast.success({ dedupeKey: REVIEW_TOAST_KEY, title: successTitle });
      }
    } catch {
      showError({
        dedupeKey: REVIEW_TOAST_KEY,
        title: t({
          id: "assistantHub.review.error",
          message: "Failed to update assistant hub review state.",
        }),
      });
    } finally {
      setPendingAction(null);
    }
  };

  const isPendingAction = (
    version: AssistantHubVersion,
    action: VersionAction,
  ) =>
    pendingAction?.versionId === version.version_id &&
    pendingAction.action === action;

  const handleReview = async (
    version: AssistantHubVersion,
    accepted: boolean,
  ) => {
    const reviewerReviewComment = reviewComments[version.version_id]?.trim();

    await runVersionAction(
      version,
      accepted ? "accept" : "decline",
      () =>
        reviewVersion.mutateAsync({
          pathParams: { versionId: version.version_id },
          body: {
            accepted,
            reviewer_review_comment:
              reviewerReviewComment && reviewerReviewComment.length > 0
                ? reviewerReviewComment
                : null,
          },
        }),
      accepted
        ? t({
            id: "assistantHub.review.acceptSuccess",
            message: "Version accepted.",
          })
        : t({
            id: "assistantHub.review.declineSuccess",
            message: "Version declined.",
          }),
    );
  };

  const handleSetPublished = async (
    version: AssistantHubVersion,
    isPublished: boolean,
  ) => {
    await runVersionAction(version, "publish", () =>
      setPublished.mutateAsync({
        pathParams: { versionId: version.version_id },
        body: { is_published: isPublished },
      }),
    );
  };

  const handleSetCurrent = async (version: AssistantHubVersion) => {
    await runVersionAction(version, "current", () =>
      setCurrent.mutateAsync({
        pathParams: { versionId: version.version_id },
      }),
    );
  };

  const handleSetFeatured = async (
    version: AssistantHubVersion,
    featured: boolean,
  ) => {
    await runVersionAction(version, "feature", () =>
      setFeatured.mutateAsync({
        pathParams: { versionId: version.version_id },
        body: { featured },
      }),
    );
  };

  const versions = useMemo(() => data?.versions ?? [], [data?.versions]);
  const selectedVersion = useMemo(
    () => versions.find((version) => version.version_id === versionId),
    [versionId, versions],
  );
  const { data: assistantDetails } = useGetAssistant(
    selectedVersion
      ? { pathParams: { assistantId: selectedVersion.assistant_id } }
      : skipToken,
  );

  const renderAcceptedVersionActions = (version: AssistantHubVersion) =>
    isAssistantHubReviewAcceptedStatus(version.status) ? (
      <>
        {(version.is_published
          ? version.can_unpublish
          : version.can_publish) && (
          <Button
            variant="secondary"
            size="sm"
            loading={isPendingAction(version, "publish")}
            disabled={pendingAction !== null}
            onClick={() => {
              void handleSetPublished(version, !version.is_published);
            }}
          >
            {version.is_published
              ? t({
                  id: "assistantHub.review.unpublish",
                  message: "Unpublish",
                })
              : t({
                  id: "assistantHub.review.publish",
                  message: "Publish",
                })}
          </Button>
        )}
        {version.can_make_current && (
          <Button
            variant="secondary"
            size="sm"
            loading={isPendingAction(version, "current")}
            disabled={pendingAction !== null}
            onClick={() => {
              void handleSetCurrent(version);
            }}
          >
            {t({
              id: "assistantHub.review.makeCurrent",
              message: "Make current",
            })}
          </Button>
        )}
        <Button
          variant="secondary"
          size="sm"
          loading={isPendingAction(version, "feature")}
          disabled={pendingAction !== null}
          onClick={() => {
            void handleSetFeatured(version, !version.featured);
          }}
        >
          {version.featured
            ? t({
                id: "assistantHub.review.unfeature",
                message: "Unfeature assistant",
              })
            : t({
                id: "assistantHub.review.feature",
                message: "Feature assistant",
              })}
        </Button>
      </>
    ) : null;

  return (
    <div className="flex h-full flex-col bg-theme-bg-primary">
      <div className={clsx("flex-1 overflow-auto", horizontalPadding)}>
        <div className={clsx("space-y-6 py-6", containerClasses)}>
          <AssistantHubBreadcrumb
            icon={<ArrowLeftIcon className="size-4" />}
            onClick={() =>
              navigate(versionId ? "/assistant-hub/review" : "/assistant-hub")
            }
          >
            {versionId
              ? t({
                  id: "assistantHub.action.backToReviewQueue",
                  message: "Back to review queue",
                })
              : t({
                  id: "assistantHub.action.backToHub",
                  message: "Back to hub",
                })}
          </AssistantHubBreadcrumb>

          {!versionId && (
            <div className="flex justify-center">
              <Button
                variant="secondary"
                size="sm"
                onClick={() => navigate("/assistant-hub/my")}
              >
                {t({
                  id: "assistantHub.action.mySubmissions",
                  message: "My submissions",
                })}
              </Button>
            </div>
          )}

          {isLoadingConfig && (
            <div className="flex items-center justify-center py-12">
              <div className="text-center">
                <SpinnerIcon
                  size="xl"
                  label={t({
                    id: "assistantHub.review.loadingConfig",
                    message: "Loading review permissions...",
                  })}
                />
              </div>
            </div>
          )}

          {config && !config.can_review && (
            <Alert type="error">
              {t({
                id: "assistantHub.review.notAllowed",
                message:
                  "You do not have permission to review assistant hub submissions.",
              })}
            </Alert>
          )}

          {error && (
            <Alert type="error">
              {t({
                id: "assistantHub.review.loadError",
                message: "Could not load the submissions to review.",
              })}
            </Alert>
          )}

          {config?.can_review && isLoading && (
            <div className="flex items-center justify-center py-12">
              <div className="text-center">
                <SpinnerIcon
                  size="xl"
                  label={t({
                    id: "assistantHub.review.loading",
                    message: "Loading review queue...",
                  })}
                />
              </div>
            </div>
          )}

          {config?.can_review && !isLoading && versions.length === 0 && (
            <EmptyAssistantHubState
              title={t({
                id: "assistantHub.review.empty.title",
                message: "No versions to review",
              })}
              description={t({
                id: "assistantHub.review.empty.description",
                message:
                  "Submitted assistant versions will appear here for review.",
              })}
            />
          )}

          {config?.can_review &&
            !isLoading &&
            versionId &&
            !selectedVersion && (
              <EmptyAssistantHubState
                title={t({
                  id: "assistantHub.review.notFound.title",
                  message: "Review item not found",
                })}
                description={t({
                  id: "assistantHub.review.notFound.description",
                  message: "This assistant hub review item is not available.",
                })}
              />
            )}

          {config?.can_review && !isLoading && selectedVersion && (
            <div className="space-y-6">
              <AssistantHubVersionOverviewSection
                version={selectedVersion}
                categories={config.enable_categories ? config.categories : []}
                ratingMode={config.rating_mode}
                onStartChat={() =>
                  navigate(`/a/${selectedVersion.assistant_id}`)
                }
              />

              <AssistantHubVersionConfigurationSection
                version={selectedVersion}
                assistantDetails={assistantDetails}
              />

              <Card variant="surface" as="section" size="lg">
                <h2 className="mb-2 text-lg font-semibold text-theme-fg-primary">
                  {t({
                    id: "assistantHub.review.audience",
                    message: "Sharing audience",
                  })}
                </h2>
                <p className="mb-4 text-sm text-theme-fg-secondary">
                  {t({
                    id: "assistantHub.review.audienceHelp",
                    message:
                      "This assistant was shared with the following people and groups.",
                  })}
                </p>
                <ShareGrantsList
                  grants={selectedVersion.audience_grants}
                  canManage={false}
                />
              </Card>

              <Card variant="surface" as="section" size="lg">
                <div className="mb-5">
                  {(() => {
                    const versionNumber = selectedVersion.version_number;

                    return (
                      <h2 className="text-lg font-semibold text-theme-fg-primary">
                        {t({
                          id: "assistantHub.version.label",
                          message: `Version ${versionNumber}`,
                        })}
                      </h2>
                    );
                  })()}
                  {selectedVersion.version_comment && (
                    <div className="mt-3">
                      <h3 className="mb-2 text-sm font-semibold text-theme-fg-primary">
                        {t({
                          id: "assistantHub.detail.versionComment",
                          message: "Version comment",
                        })}
                      </h3>
                      <p className="whitespace-pre-wrap text-sm text-theme-fg-secondary">
                        {selectedVersion.version_comment}
                      </p>
                    </div>
                  )}
                </div>

                <div className="space-y-5">
                  <AssistantHubHistory
                    hubAssistantId={selectedVersion.hub_assistant_id}
                  />
                  {selectedVersion.creator_review_comment && (
                    <div>
                      <h3 className="mb-1 text-sm font-semibold text-theme-fg-primary">
                        {t({
                          id: "assistantHub.review.creatorComment",
                          message: "Creator note",
                        })}
                      </h3>
                      <p className="whitespace-pre-wrap rounded border border-theme-border bg-theme-bg-secondary p-3 text-sm text-theme-fg-secondary">
                        {selectedVersion.creator_review_comment}
                      </p>
                    </div>
                  )}

                  <details open>
                    <summary className="focus-ring theme-transition cursor-pointer text-lg font-semibold text-theme-fg-primary hover:text-theme-fg-secondary">
                      {t({
                        id: "assistantHub.review.diff",
                        message: "Changes from previous version",
                      })}
                    </summary>
                    <div className="mt-4">
                      <AssistantHubDiff
                        diffSummary={selectedVersion.diff_summary}
                        hiddenFields={
                          config.enable_categories
                            ? []
                            : [ASSISTANT_HUB_CATEGORY_IDS_DIFF_FIELD]
                        }
                      />
                    </div>
                  </details>

                  {selectedVersion.status === "submitted" ? (
                    <div className="space-y-3 border-t border-theme-border pt-5">
                      <label
                        htmlFor="assistant-hub-reviewer-comment"
                        className="block text-sm font-semibold text-theme-fg-primary"
                      >
                        {t({
                          id: "assistantHub.review.comment",
                          message: "Reviewer comment",
                        })}
                      </label>
                      <Textarea
                        id="assistant-hub-reviewer-comment"
                        rows={4}
                        value={reviewComments[selectedVersion.version_id] ?? ""}
                        onChange={(event) =>
                          setReviewComments((current) => ({
                            ...current,
                            [selectedVersion.version_id]: event.target.value,
                          }))
                        }
                      />
                      <div className="flex flex-wrap justify-end gap-2">
                        <Button
                          variant="secondary"
                          size="sm"
                          loading={isPendingAction(selectedVersion, "decline")}
                          disabled={pendingAction !== null}
                          onClick={() => {
                            void handleReview(selectedVersion, false);
                          }}
                        >
                          {t({
                            id: "assistantHub.review.decline",
                            message: "Decline",
                          })}
                        </Button>
                        <Button
                          variant="primary"
                          size="sm"
                          loading={isPendingAction(selectedVersion, "accept")}
                          disabled={pendingAction !== null}
                          onClick={() => {
                            void handleReview(selectedVersion, true);
                          }}
                        >
                          {t({
                            id: "assistantHub.review.accept",
                            message: "Accept",
                          })}
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-4 border-t border-theme-border pt-5">
                      {selectedVersion.reviewer_review_comment && (
                        <div>
                          <h3 className="mb-1 text-sm font-semibold text-theme-fg-primary">
                            {t({
                              id: "assistantHub.review.reviewerComment",
                              message: "Reviewer comment",
                            })}
                          </h3>
                          <p className="whitespace-pre-wrap rounded border border-theme-border bg-theme-bg-secondary p-3 text-sm text-theme-fg-secondary">
                            {selectedVersion.reviewer_review_comment}
                          </p>
                        </div>
                      )}
                      <div className="flex flex-wrap justify-end gap-2">
                        {renderAcceptedVersionActions(selectedVersion)}
                      </div>
                    </div>
                  )}
                </div>
              </Card>
            </div>
          )}

          {config?.can_review &&
            !isLoading &&
            !versionId &&
            versions.map((version) => (
              <AssistantHubVersionCard
                key={version.version_id}
                version={version}
                categories={config.enable_categories ? config.categories : []}
                ratingMode={config.rating_mode}
                showStatusBadge
                onOpen={() =>
                  navigate(`/assistant-hub/review/${version.version_id}`)
                }
                actions={
                  <>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() =>
                        navigate(`/assistant-hub/review/${version.version_id}`)
                      }
                    >
                      {t({
                        id: "assistantHub.review.viewDetails",
                        message: "View details",
                      })}
                    </Button>
                    {renderAcceptedVersionActions(version)}
                  </>
                }
              />
            ))}
        </div>
      </div>
    </div>
  );
}
