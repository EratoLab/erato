import { clsx } from "clsx";
import { memo, useCallback, useState } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";

import { useIsNarrowScreen } from "@/hooks/ui/useSidebar";
import {
  isDisclaimersSettingsLink,
  settingsClosedLocation,
} from "@/lib/disclaimersSettingsLink";
import {
  ACCOUNT_MENU_ID,
  describeAccountMenu,
} from "@/lib/shell/menus/describeAccountMenu";
import { menuEntryDropdownItems } from "@/lib/shell/menus/web/dropdownItems";
import { useSystemMenu } from "@/lib/shell/systemMenus/useSystemMenu";
import {
  useAuthFeature,
  useUserPreferencesFeature,
} from "@/providers/FeatureConfigProvider";

import { Button } from "./Button";
import { DropdownMenu } from "./DropdownMenu";
import { Avatar } from "../Feedback/Avatar";
import { UserPreferencesDialog } from "../Settings/UserPreferencesDialog";

import type { UserProfile } from "@/lib/generated/v1betaApi/v1betaApiSchemas";

interface UserProfileDropdownProps {
  userProfile?: UserProfile;
  onSignOut: () => void;
  className?: string;
}

export const UserProfileDropdown = memo<UserProfileDropdownProps>(
  ({ userProfile, onSignOut, className }) => {
    const [searchParams] = useSearchParams();
    const location = useLocation();
    const navigate = useNavigate();
    const [openFromMenu, setOpenFromMenu] = useState(false);
    /* eslint-disable lingui/no-unlocalized-strings -- URL query parameter keys */
    const openFromUrl = searchParams.get("preferencesDialog") === "open";
    const requestedPreferencesTab = searchParams.get("preferencesTab");
    const selectedMcpServerId = searchParams.get("mcpServerId") ?? undefined;
    const closePreferencesDialog = useCallback(() => {
      setOpenFromMenu(false);
      if (openFromUrl) {
        navigate(settingsClosedLocation(location), { replace: true });
      }
    }, [location, navigate, openFromUrl]);
    /* eslint-enable lingui/no-unlocalized-strings */

    // Check if logout should be shown
    const { showLogout } = useAuthFeature();
    // On a phone a tap opens Settings, which ends with Sign out.
    const opensSettings = useIsNarrowScreen();
    const { mcpServersTabEnabled } = useUserPreferencesFeature();
    // Keep supporting legacy OAuth return URLs.
    const openMcpTab =
      mcpServersTabEnabled &&
      (requestedPreferencesTab === "mcpServers" ||
        requestedPreferencesTab === "serversTools");
    const initialTab = isDisclaimersSettingsLink(searchParams)
      ? "disclaimers"
      : openMcpTab
        ? // eslint-disable-next-line lingui/no-unlocalized-strings -- Internal tab id
          "serversTools"
        : undefined;

    const entries = describeAccountMenu({ showLogout });
    const actions: Partial<Record<string, () => void>> = {
      [ACCOUNT_MENU_ID.settings]: () => setOpenFromMenu(true),
      [ACCOUNT_MENU_ID.signOut]: onSignOut,
    };
    const dropdownItems = menuEntryDropdownItems(entries, {
      onSelect: actions,
    });
    const nativeMenu = useSystemMenu({
      id: "account",
      mode: "attach",
      entries: opensSettings ? null : entries,
      onChoose: (id) => actions[id]?.(),
    });
    const avatar = (
      <Avatar
        userProfile={userProfile}
        userOrAssistant={true}
        size="sm"
        className="theme-transition cursor-pointer hover:opacity-80"
      />
    );

    return (
      <div className={clsx("flex items-center", className)}>
        {opensSettings ? (
          <Button
            size="sm"
            variant="ghost"
            geometry="icon"
            className="sidebar-icon-col-geometry sidebar-icon-col-geometry-avatar flex min-w-fit items-center justify-center"
            aria-label={
              entries.find((entry) => entry.id === ACCOUNT_MENU_ID.settings)
                ?.label
            }
            data-testid="user-profile-settings"
            onClick={() => setOpenFromMenu(true)}
          >
            {avatar}
          </Button>
        ) : (
          <DropdownMenu
            items={dropdownItems}
            nativeMenu={nativeMenu}
            align="left"
            data-testid="user-profile-dropdown"
            triggerButtonGeometry="icon"
            triggerButtonClassName="sidebar-icon-col-geometry sidebar-icon-col-geometry-avatar"
            triggerIcon={avatar}
          />
        )}
        <UserPreferencesDialog
          isOpen={openFromMenu || openFromUrl}
          onClose={closePreferencesDialog}
          initialTab={initialTab}
          selectedMcpServerId={selectedMcpServerId}
          userProfile={userProfile}
          onSignOut={showLogout ? onSignOut : undefined}
        />
      </div>
    );
  },
);

// eslint-disable-next-line lingui/no-unlocalized-strings
UserProfileDropdown.displayName = "UserProfileDropdown";
