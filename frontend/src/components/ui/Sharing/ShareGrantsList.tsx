import { t } from "@lingui/core/macro";
import { memo, useMemo } from "react";

import { Card } from "@/components/ui/Container/Card";
import { Button } from "@/components/ui/Controls/Button";
import { SpinnerIcon } from "@/components/ui/Feedback/SpinnerIcon";
import { MessageTimestamp } from "@/components/ui/Message/MessageTimestamp";
import { recipientLabel } from "@/types/sharing";

import type { ShareGrant } from "@/lib/generated/v1betaApi/v1betaApiSchemas";
import type { OrganizationMember } from "@/types/sharing";
import type React from "react";

// The well has never painted a fill of its own — it sits on whatever surface
// the dialog around it draws — and the card skin's default would give it one.
const UNFILLED_CARD_STYLE = {
  "--card-bg": "transparent",
} as React.CSSProperties;

interface ShareGrantsListProps {
  grants: ShareGrant[];
  onChangeRole?: (id: string, role: string) => void;
  onRemove?: (grantId: string) => void;
  canManage: boolean;
  isLoading?: boolean;
  className?: string;
  availableSubjects?: OrganizationMember[];
}

/**
 * ShareGrantsList component for displaying current share grants
 *
 * Shows a list of users/groups who have access to the resource
 */
export const ShareGrantsList = memo<ShareGrantsListProps>(
  ({
    grants,
    onChangeRole,
    onRemove,
    canManage,
    isLoading = false,
    className = "",
    availableSubjects = [],
  }) => {
    // Create a lookup map for subject display names
    // This may be empty if not provided, in which case we'll show subject IDs
    const subjectLookup = useMemo(() => {
      const map = new Map<string, string>();
      availableSubjects.forEach((subject) => {
        map.set(subject.id, recipientLabel(subject));
      });
      return map;
    }, [availableSubjects]);

    // Loading state
    if (isLoading) {
      return (
        <div className={`py-8 text-center ${className}`}>
          <SpinnerIcon
            size="xl"
            label={t({ id: "sharing.loading", message: "Loading..." })}
          />
        </div>
      );
    }

    // Empty state
    if (grants.length === 0) {
      return (
        <div className={`py-8 text-center ${className}`}>
          <p className="text-sm text-theme-fg-muted">
            {t({
              id: "sharing.currentAccess.empty",
              message: "No one has access yet",
            })}
          </p>
        </div>
      );
    }

    return (
      <Card
        variant="surface"
        size="none"
        className={className}
        // The rows are children of the card's body, so the hairlines between
        // them have to be drawn there rather than on the frame.
        bodyClassName="divide-y divide-theme-border"
        style={UNFILLED_CARD_STYLE}
      >
        {grants.map((grant) => (
          <GrantRow
            key={grant.id}
            grant={grant}
            onChangeRole={onChangeRole}
            onRemove={onRemove}
            canManage={canManage}
            subjectLookup={subjectLookup}
          />
        ))}
      </Card>
    );
  },
);

// eslint-disable-next-line lingui/no-unlocalized-strings
ShareGrantsList.displayName = "ShareGrantsList";

// Individual grant row component
interface GrantRowProps {
  grant: ShareGrant;
  onChangeRole?: (id: string, role: string) => void;
  onRemove?: (grantId: string) => void;
  canManage: boolean;
  subjectLookup: Map<string, string>;
}

const GrantRow = memo<GrantRowProps>(
  ({ grant, onChangeRole, onRemove, canManage, subjectLookup }) => {
    const profileDisplayName = grant.user_profile
      ? recipientLabel(grant.user_profile)
      : grant.group_profile?.display_name;
    const displayName =
      profileDisplayName ??
      subjectLookup.get(grant.subject_id) ??
      (grant.subject_type === "organization"
        ? t({
            id: "sharing.target.fullOrganization",
            message: "Full organization",
          })
        : grant.subject_id);
    const isGroup = grant.subject_type === "organization_group";
    const isOrganization = grant.subject_type === "organization";

    return (
      <div className="flex items-start gap-3 px-4 py-3 text-sm sm:items-center">
        {/* Subject info */}
        <div className="min-w-0 flex-1">
          <div className="mb-1 flex flex-wrap items-center gap-2">
            <span className="max-w-full break-words font-medium text-theme-fg-primary">
              {displayName}
            </span>
            <span className="pill-geometry shrink-0 bg-theme-bg-secondary px-2 py-0.5 text-xs text-theme-fg-secondary">
              {isGroup
                ? t({ id: "sharing.type.group", message: "Group" })
                : isOrganization
                  ? t({
                      id: "sharing.type.organization",
                      message: "Organization",
                    })
                  : t({ id: "sharing.type.user", message: "User" })}
            </span>
            {canManage && onChangeRole ? (
              <select
                aria-label={t({
                  id: "sharing.role.change",
                  message: `Access role for ${displayName}`,
                })}
                className="rounded border border-theme-border bg-theme-bg-primary"
                value={grant.role}
                onChange={(event) => onChangeRole(grant.id, event.target.value)}
              >
                <option value="viewer">
                  {t({ id: "sharing.role.viewer", message: "Viewer" })}
                </option>
                <option value="editor">
                  {t({ id: "sharing.role.editor", message: "Editor" })}
                </option>
              </select>
            ) : (
              <span className="pill-geometry shrink-0 bg-theme-bg-secondary px-2 py-0.5 text-xs text-theme-fg-secondary">
                {grant.role === "editor"
                  ? t({ id: "sharing.role.editor", message: "Editor" })
                  : t({ id: "sharing.role.viewer", message: "Viewer" })}
              </span>
            )}
          </div>
          <div className="text-xs text-theme-fg-muted">
            {t({ id: "sharing.currentAccess.created", message: "Added" })}{" "}
            <MessageTimestamp createdAt={new Date(grant.created_at)} />
          </div>
        </div>

        {/* Remove button */}
        {canManage && onRemove && (
          <Button
            variant="danger"
            size="sm"
            onClick={() => onRemove(grant.id)}
            aria-label={t({
              id: "sharing.remove.ariaLabel",
              message: `Remove access for ${displayName}`,
            })}
            confirmAction={true}
            confirmTitle={t({
              id: "sharing.remove.confirm.title",
              message: "Remove Access",
            })}
            confirmMessage={t({
              id: "sharing.remove.confirm.message",
              message:
                "Are you sure you want to remove access for this user/group?",
            })}
          >
            {t({ id: "sharing.remove.button", message: "Remove" })}
          </Button>
        )}
      </div>
    );
  },
);

// eslint-disable-next-line lingui/no-unlocalized-strings
GrantRow.displayName = "GrantRow";
