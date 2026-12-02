import { t, msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react";
import { useMemo, useState, memo } from "react";
import { useDebounce } from "use-debounce";

import { sharingUserDisplayMode } from "@/app/env";
import { Card } from "@/components/ui/Container/Card";
import { Alert } from "@/components/ui/Feedback/Alert";
import { SpinnerIcon } from "@/components/ui/Feedback/SpinnerIcon";
import { Input } from "@/components/ui/Input/Input";
import { useOrganizationMembersSearch } from "@/hooks/sharing";
import {
  recipientLabel,
  ORGANIZATION_SUBJECT_ID,
  ORGANIZATION_SUBJECT_ID_TYPE,
} from "@/types/sharing";

import type { ShareGrant } from "@/lib/generated/v1betaApi/v1betaApiSchemas";
import type { OrganizationMember } from "@/types/sharing";
import type React from "react";

// The results well has never painted a fill of its own — it sits on whatever
// surface the dialog around it draws — and the card skin's default would give
// it one.
const UNFILLED_CARD_STYLE = {
  "--card-bg": "transparent",
} as React.CSSProperties;

/** Filter type for subject selector */
export type SubjectTypeFilter = "all" | "user" | "group";

interface SubjectSelectorProps {
  selectedSubjects: OrganizationMember[];
  onToggleSubject: (subject: OrganizationMember) => void;
  disabled?: boolean;
  className?: string;
  existingGrants?: ShareGrant[];
  /** Filter to show only users, only groups, or all (default: "all") */
  subjectTypeFilter?: SubjectTypeFilter;
  allowOrganizationTarget?: boolean;
}

/**
 * SubjectSelector component for selecting users and groups to share with
 *
 * Provides a searchable list with checkboxes for multi-select.
 * Uses backend search to filter users and groups instead of client-side filtering.
 */
export const SubjectSelector = memo<SubjectSelectorProps>(
  ({
    selectedSubjects,
    onToggleSubject,
    disabled = false,
    className = "",
    existingGrants = [],
    subjectTypeFilter = "all",
    allowOrganizationTarget = true,
  }) => {
    const { _ } = useLingui();
    const selectedIds = useMemo(
      () => new Set(selectedSubjects.map((subject) => subject.id)),
      [selectedSubjects],
    );
    const [searchQuery, setSearchQuery] = useState("");
    // Use use-debounce library for consistent debounce behavior across the app
    // isPending() returns true while the debounce timer is running
    const [debouncedQuery, { isPending }] = useDebounce(searchQuery, 300);

    // Use backend search hook
    const {
      members: searchResults,
      isLoading,
      error: searchError,
      isSearching,
    } = useOrganizationMembersSearch({
      query: debouncedQuery,
      subjectTypeFilter,
      minQueryLength: 0, // Allow empty query to load initial results
    });

    const organizationTarget = useMemo<OrganizationMember>(
      () => ({
        id: ORGANIZATION_SUBJECT_ID,
        display_name: _(
          msg({
            id: "sharing.target.fullOrganization",
            message: "Full organization",
          }),
        ),
        subject_type_id: ORGANIZATION_SUBJECT_ID_TYPE,
        type: "organization",
      }),
      [_],
    );

    // Create a set of subject IDs that already have grants
    const grantedSubjectIds = useMemo(() => {
      return new Set(existingGrants.map((grant) => grant.subject_id));
    }, [existingGrants]);

    // Filter out subjects that already have grants
    const filteredSubjects = useMemo(() => {
      return searchResults.filter(
        (subject) => !grantedSubjectIds.has(subject.id),
      );
    }, [searchResults, grantedSubjectIds]);

    // Group filtered subjects by type (only needed for "all" view)
    const { users, groups } = useMemo(() => {
      if (subjectTypeFilter !== "all") {
        // When filtered, all subjects are the same type
        return subjectTypeFilter === "user"
          ? { users: filteredSubjects, groups: [] }
          : { users: [], groups: filteredSubjects };
      }
      const usersList = filteredSubjects.filter((s) => s.type === "user");
      const groupsList = filteredSubjects.filter((s) => s.type === "group");
      return { users: usersList, groups: groupsList };
    }, [filteredSubjects, subjectTypeFilter]);

    const hasAvailableOrganizationTarget =
      allowOrganizationTarget &&
      subjectTypeFilter !== "user" &&
      !grantedSubjectIds.has(organizationTarget.id);

    // Check if search is still pending (debounce timer is running)
    const isSearchPending = isPending();

    // Get filter-specific labels
    const getAllGrantedLabel = () => {
      switch (subjectTypeFilter) {
        case "user":
          return t({
            id: "sharing.empty.allUsersGranted",
            message: "All users already have access",
          });
        case "group":
          return t({
            id: "sharing.empty.allGroupsGranted",
            message: "All groups already have access",
          });
        default:
          return t({
            id: "sharing.empty.allGranted",
            message: "All users and groups already have access",
          });
      }
    };

    const getSearchPlaceholder = () => {
      if (
        sharingUserDisplayMode() === "name_and_email" &&
        subjectTypeFilter !== "group"
      ) {
        return subjectTypeFilter === "user"
          ? t({
              id: "sharing.searchPlaceholder.usersByEmail",
              message: "Search users by name or email...",
            })
          : t({
              id: "sharing.searchPlaceholder.allByEmail",
              message: "Search by user name, email or group name...",
            });
      }
      switch (subjectTypeFilter) {
        case "user":
          return t({
            id: "sharing.searchPlaceholder.users",
            message: "Search users...",
          });
        case "group":
          return t({
            id: "sharing.searchPlaceholder.groups",
            message: "Search groups...",
          });
        default:
          return t({
            id: "sharing.searchPlaceholder",
            message: "Search users and groups...",
          });
      }
    };

    // Determine which content to show below the search input
    const allGranted =
      filteredSubjects.length === 0 &&
      searchResults.length > 0 &&
      !hasAvailableOrganizationTarget &&
      !isLoading &&
      !isSearching;

    // Render content based on state
    const renderContent = () => {
      // Error state
      if (searchError) {
        return (
          <Alert type="error">
            {t({
              id: "sharing.error.loadMembers",
              message: "Failed to load users and groups",
            })}
          </Alert>
        );
      }

      // All found subjects already have grants
      if (allGranted) {
        return (
          <div className="py-8 text-center">
            <p className="text-sm text-theme-fg-muted">
              {getAllGrantedLabel()}
            </p>
          </div>
        );
      }

      // Results list
      return (
        <Card
          variant="surface"
          size="none"
          className="max-h-64 overflow-y-auto"
          style={UNFILLED_CARD_STYLE}
        >
          {/* Loading state */}
          {(isLoading || isSearching) && filteredSubjects.length === 0 && (
            <div className="py-8 text-center">
              <p className="text-sm text-theme-fg-secondary">
                {t({ id: "sharing.loading", message: "Loading..." })}
              </p>
            </div>
          )}

          {/* Keep the whole-organization target at the top of the list. */}
          {hasAvailableOrganizationTarget && (
            <SubjectRow
              subject={organizationTarget}
              isSelected={selectedIds.has(organizationTarget.id)}
              onToggle={onToggleSubject}
              disabled={disabled}
            />
          )}

          {/* Empty search results */}
          {filteredSubjects.length === 0 &&
            !hasAvailableOrganizationTarget &&
            !isLoading &&
            !isSearching && (
              <div className="py-8 text-center">
                <p className="text-sm text-theme-fg-muted">
                  {t({
                    id: "sharing.empty.noResults",
                    message: "No matches found",
                  })}
                </p>
              </div>
            )}

          {/* Users section - show header only in "all" view */}
          {users.length > 0 && (
            <>
              {subjectTypeFilter === "all" && (
                <div className="bg-theme-bg-secondary px-4 py-2 text-xs font-medium uppercase tracking-wider text-theme-fg-muted">
                  {t({ id: "sharing.section.users", message: "Users" })}
                </div>
              )}
              <div className="divide-y divide-theme-border">
                {users.map((user) => (
                  <SubjectRow
                    key={user.id}
                    subject={user}
                    isSelected={selectedIds.has(user.id)}
                    onToggle={onToggleSubject}
                    disabled={disabled}
                  />
                ))}
              </div>
            </>
          )}

          {/* Groups section - show header only in "all" view */}
          {groups.length > 0 && (
            <>
              {subjectTypeFilter === "all" && (
                <div className="bg-theme-bg-secondary px-4 py-2 text-xs font-medium uppercase tracking-wider text-theme-fg-muted">
                  {t({ id: "sharing.section.groups", message: "Groups" })}
                </div>
              )}
              <div className="divide-y divide-theme-border">
                {groups.map((group) => (
                  <SubjectRow
                    key={group.id}
                    subject={group}
                    isSelected={selectedIds.has(group.id)}
                    onToggle={onToggleSubject}
                    disabled={disabled}
                  />
                ))}
              </div>
            </>
          )}
        </Card>
      );
    };

    // Single return - Input is always the same element, preserving focus
    return (
      <div className={className}>
        {/* Search input - always rendered to preserve focus */}
        <div className="mb-3">
          <div className="relative">
            <Input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={getSearchPlaceholder()}
              disabled={disabled}
            />
            {/* Show subtle loading indicator when search is pending or searching */}
            {(isSearchPending || isSearching) && (
              <div className="absolute right-3 top-1/2 flex -translate-y-1/2">
                <SpinnerIcon size="md" />
              </div>
            )}
          </div>
        </div>

        {/* Content area - varies based on state */}
        {renderContent()}
        {selectedSubjects.length > 0 && (
          <ul
            aria-label={t({
              id: "sharing.selectedRecipients",
              message: "Selected recipients",
            })}
            className="mt-2 flex flex-wrap gap-2 text-sm text-theme-fg-secondary"
          >
            {selectedSubjects.map((subject) => (
              <li key={subject.id} className="max-w-full break-words">
                {recipientLabel(subject)}
              </li>
            ))}
          </ul>
        )}
      </div>
    );
  },
);

// eslint-disable-next-line lingui/no-unlocalized-strings
SubjectSelector.displayName = "SubjectSelector";

// Individual row component
interface SubjectRowProps {
  subject: OrganizationMember;
  isSelected: boolean;
  onToggle: (subject: OrganizationMember) => void;
  disabled: boolean;
}

const SubjectRow = memo<SubjectRowProps>(
  ({ subject, isSelected, onToggle, disabled }) => {
    const { _ } = useLingui();
    const name = recipientLabel(subject);

    return (
      <div className="theme-transition flex items-center gap-3 px-4 py-3 hover:bg-theme-bg-hover">
        {/* Checkbox */}
        <input
          type="checkbox"
          checked={isSelected}
          onChange={() => onToggle(subject)}
          disabled={disabled}
          className="size-4 accent-[var(--theme-fg-accent)] focus:ring-theme-focus disabled:cursor-not-allowed"
          aria-label={_(
            msg({
              id: "sharing.select.ariaLabel",
              message: `Select ${name}`,
            }),
          )}
        />

        {/* Subject info */}
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="min-w-0 break-words font-medium text-theme-fg-primary">
              {name}
            </span>
            <span className="pill-geometry shrink-0 bg-theme-bg-secondary px-2 py-0.5 text-xs text-theme-fg-secondary">
              {subject.type === "user"
                ? t({ id: "sharing.type.user", message: "User" })
                : subject.type === "organization"
                  ? t({
                      id: "sharing.type.organization",
                      message: "Organization",
                    })
                  : t({ id: "sharing.type.group", message: "Group" })}
            </span>
          </div>
        </div>
      </div>
    );
  },
);

// eslint-disable-next-line lingui/no-unlocalized-strings
SubjectRow.displayName = "SubjectRow";
