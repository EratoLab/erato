"use client";

import { plural, t } from "@lingui/core/macro";
import { skipToken } from "@tanstack/react-query";
import clsx from "clsx";
import {
  Fragment,
  memo,
  useRef,
  useState,
  useEffect,
  useCallback,
  useMemo,
} from "react";
import { ErrorBoundary } from "react-error-boundary";
import { useNavigate, useLocation } from "react-router-dom";

import { env } from "@/app/env";
import { useTheme } from "@/components/providers/ThemeProvider";
import {
  componentRegistry,
  resolveComponentOverride,
} from "@/config/componentRegistry";
import { discardComposeDraftsOnUnload } from "@/hooks/chat/composeDraftReloadKeeper";
import {
  hasActiveFilters,
  useChatHistoryFilterFoldback,
} from "@/hooks/chat/store/chatHistoryFilterStore";
import { useGenerationStatusStore } from "@/hooks/chat/store/generationStatusStore";
import { useChatHistoryStore } from "@/hooks/chat/useChatHistory";
import { useGenerationIndicatorCount } from "@/hooks/chat/useGenerationIndicatorCount";
import {
  useGroupedChatSessions,
  useGroupedLoadMorePaused,
} from "@/hooks/chat/useGroupedChatSessions";
import { useScheduledFailureAlertShown } from "@/hooks/scheduled/useScheduledItems";
import {
  useIsNarrowScreen,
  useResponsiveCollapsedMode,
  useThemedIcon,
} from "@/hooks/ui";
import { useMergedRef } from "@/hooks/ui/useMergedRef";
import { usePersistedState } from "@/hooks/usePersistedState";
import { settingsOpenLocation } from "@/lib/disclaimersSettingsLink";
import {
  useAssistantHubConfig,
  useChatDetail,
} from "@/lib/generated/v1betaApi/v1betaApiComponents";
import { claimLeftEdge, LEFT_EDGE_SWIPE_CAPABILITY } from "@/lib/hostLeftEdge";
import { hostShellWithCapability, inHostShell } from "@/lib/hostShell";
import { TOP_BAR_BUTTON_KIND } from "@/lib/shell/contract/topBarButtons";
import { CHAT_LIST_ICONS } from "@/lib/shell/icons/chatListIcons";
import { chatListSections } from "@/lib/shell/panel/chatListSections";
import { useNativeColumn } from "@/lib/shell/panel/nativeColumn";
import { generationSummary, panelTexts } from "@/lib/shell/panel/panelTexts";
import {
  offersChatListColumn,
  useNativeChatListPanel,
} from "@/lib/shell/panel/useNativeChatListPanel";
import { clearSpotlightActionsThen } from "@/lib/shell/spotlightActions/useSpotlightActions";
import {
  NativeTopBarButtons,
  useTopBarButton,
} from "@/lib/shell/topBar/useTopBarButtons";
import { useStartIsOver } from "@/lib/startPhase";
import {
  useAssistantsFeature,
  useScheduledFeature,
  useSidebarFeature,
} from "@/providers/FeatureConfigProvider";
import { mapApiUserProfileToUiProfile } from "@/utils/adapters/userProfileAdapter";
import { UNTITLED_BACKEND_SENTINEL } from "@/utils/chat/recentChatSession";
import { getAssistantUrl } from "@/utils/chat/urlUtils";
import { createLogger } from "@/utils/debugLogger";
import { isImeComposing } from "@/utils/isImeComposing";

import { ChatHistoryFilterMenu } from "./ChatHistoryFilterMenu";
import {
  ChatHistoryList,
  ChatHistoryListSkeleton,
  DEFAULT_PINNED_CHATS_LIMIT,
} from "./ChatHistoryList";
import {
  FREQUENT_ASSISTANTS_LIMIT,
  FrequentAssistantsList,
} from "./FrequentAssistantsList";
import { SidebarBand } from "./SidebarBand";
import {
  parsePersistedBoolean,
  SidebarCollapsibleSection as CollapsibleSection,
  sidebarInsetClassName,
} from "./SidebarCollapsibleSection";
import {
  SidebarNavigationItem,
  sidebarNavigationIconClassName,
} from "./SidebarNavigationItem";
import {
  SidebarResizeHandle,
  useApplySidebarWidth,
} from "./SidebarResizeHandle";
import { SidebarToggle } from "./SidebarToggle";
import { useSidebarPushesPage } from "./sidebarPage";
import { useChatHistoryFilterMenu } from "./useChatHistoryFilterMenu";
import { useSidebarCorner } from "./useSidebarCorner";
import {
  useSidebarDrawerSwipe,
  useSidebarEdgeOpen,
} from "./useSidebarDrawerSwipe";
import { useSidebarFollowsWidth } from "./useSidebarFollowsWidth";
import { Button } from "../Controls/Button";
import { UserProfileThemeDropdown } from "../Controls/UserProfileThemeDropdown";
import { CopyErrorButton } from "../Feedback/CopyErrorButton";
import { SidebarToggleIcon, ResolvedIcon } from "../icons";
import { ERATO_GEOMETRY_CLASS } from "../styles/geometryClassNames";

import type { SidebarToggleSurface } from "./SidebarToggle";
import type { UserProfile } from "@/lib/generated/v1betaApi/v1betaApiSchemas";
import type { NativeChatListPanelInput } from "@/lib/shell/panel/useNativeChatListPanel";
import type { ChatSession } from "@/types/chat";
import type { ReactNode, Ref, RefObject } from "react";

// Create logger for this component
const logger = createLogger("UI", "ChatHistorySidebar");

const RECENT_CHATS_SECTION_EXPANDED_STORAGE_KEY =
  "erato.sidebar.recentChatsSectionExpanded";
const PINNED_CHATS_SECTION_EXPANDED_STORAGE_KEY =
  "erato.sidebar.pinnedChatsSectionExpanded";

const ASSISTANTS_SECTION_EXPANDED_STORAGE_KEY =
  "erato.sidebar.assistantsSectionExpanded";

const GENERATION_ANNOUNCE_DEBOUNCE_MS = 1000;

/**
 * The expand control, wherever the sidebar is collapsed; on the app's corner
 * spot it stays while the sidebar is open too, as its collapse control
 * (`expanded`). It reads the attention count itself so a count change
 * repaints this button rather than the whole sidebar, and says the number
 * aloud because the badge that draws it is aria-hidden.
 */
const SidebarExpandToggle = ({
  ref,
  surface,
  expanded = false,
  corner = false,
  onToggle,
  className,
  children,
}: {
  ref?: Ref<HTMLButtonElement>;
  surface: SidebarToggleSurface;
  expanded?: boolean;
  /** On the app's corner spot (`useSidebarCorner`). */
  corner?: boolean;
  onToggle?: () => void;
  className?: string;
  children?: ReactNode;
}) => {
  const generationCount = useGenerationIndicatorCount();
  // The open sidebar shows the chats themselves.
  const attentionCount = expanded ? 0 : generationCount;
  const own = useRef<HTMLButtonElement | null>(null);
  const element = useMergedRef(own, ref);
  const label = expanded
    ? t`collapse sidebar`
    : attentionCount > 0
      ? t({
          id: "chat.history.generation.expandWithAttention",
          message: plural(attentionCount, {
            one: "expand sidebar, # chat needs attention",
            other: "expand sidebar, # chats need attention",
          }),
        })
      : t`expand sidebar`;
  // The floating one a host app may draw as its own glass button; this one
  // then keeps its place unseen. On the corner spot it stays in reach of the
  // keyboard, for the open sidebar has no other collapse control there.
  const appDraws = useTopBarButton(
    TOP_BAR_BUTTON_KIND.panel,
    own,
    surface === "floating" && onToggle
      ? { label, badge: attentionCount, onTap: onToggle }
      : null,
  );

  return (
    <SidebarToggle
      ref={element}
      surface={surface}
      expanded={expanded}
      onClick={onToggle}
      label={label}
      attentionCount={attentionCount}
      badgeTestId="sidebar-generation-badge"
      className={clsx(
        className,
        appDraws && (corner ? "opacity-0" : "invisible"),
      )}
    >
      {children}
    </SidebarToggle>
  );
};

export interface ChatHistorySidebarProps {
  className?: string;
  /**
   * Whether the sidebar is collapsed
   * @default false
   */
  collapsed?: boolean;
  onNewChat?: () => void;
  onToggleCollapse?: () => void;
  showTitle?: boolean;
  /**
   * Whether to show timestamps for chats
   * @default true
   */
  showTimestamps?: boolean;
  sessions: ChatSession[];
  currentSessionId: string | null;
  onSessionSelect: (sessionId: string) => void;
  onSessionArchive: (sessionId: string) => void;
  onSessionUnarchive: (sessionId: string) => void;
  onSessionEditTitle?: (sessionId: string) => void;
  onSessionShare?: (sessionId: string) => void;
  pinnedSessions?: ChatSession[];
  onSessionPin?: (sessionId: string, isPinned: boolean) => void;
  pinnedChatsLimit?: number;
  isLoading: boolean;
  error?: Error;
  userProfile?: UserProfile;
  hasMoreSessions?: boolean;
  isLoadingMoreSessions?: boolean;
  onLoadMoreSessions?: () => void;
  /**
   * The page rendered beside the sidebar (see `useSidebarPage`). On a narrow
   * screen a drag moves it with the sidebar.
   */
  pageRef?: RefObject<HTMLElement | null>;
}

const SidebarLogo = memo<{
  logoPath: string;
  onToggle?: () => void;
}>(({ logoPath, onToggle }) => {
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [logoPath]);

  if (imgFailed) {
    return (
      <SidebarExpandToggle
        surface="flush"
        onToggle={onToggle}
        className="sidebar-icon-col-geometry"
      />
    );
  }

  return (
    // A named group: the primitive passes no pointer handlers through, and an
    // unnamed one would fire on any ancestor that happens to be a `group`.
    <SidebarExpandToggle
      surface="flush"
      onToggle={onToggle}
      className="group/logo sidebar-icon-col-geometry sidebar-icon-col-geometry-logo relative"
    >
      <img
        src={logoPath}
        alt={t`Logo`}
        className="max-h-8 max-w-8 transition-opacity group-hover/logo:opacity-30"
        onError={() => setImgFailed(true)}
      />
      <div className="absolute inset-0 flex items-center justify-center opacity-0 group-hover/logo:opacity-100">
        {/* Load-bearing: the geometry probe aligns the rail on the button's
            first aria-hidden node, and the badge is aria-hidden too. */}
        <SidebarToggleIcon aria-hidden="true" className="size-5" />
      </div>
    </SidebarExpandToggle>
  );
});

// eslint-disable-next-line lingui/no-unlocalized-strings
SidebarLogo.displayName = "SidebarLogo";

const ChatHistoryHeader = memo<{
  collapseToggleRef?: Ref<HTMLButtonElement>;
  collapsed: boolean;
  /** The corner spot's button stands over this one's place instead. */
  corner: boolean;
  isSlimMode: boolean;
  onToggleCollapse?: () => void;
  showTitle?: boolean;
  sidebarLogoPath?: string | null;
}>(
  ({
    collapseToggleRef,
    collapsed,
    corner,
    isSlimMode,
    onToggleCollapse,
    showTitle,
    sidebarLogoPath,
  }) => (
    <SidebarBand edge="header">
      {/* In slim mode, show logo with hover toggle or just toggle button */}
      {isSlimMode && (
        <div
          className={clsx(
            "flex w-full items-center",
            // The corner's toggle stands over this one's place.
            corner && "invisible",
          )}
        >
          {sidebarLogoPath ? (
            <SidebarLogo
              logoPath={sidebarLogoPath}
              onToggle={onToggleCollapse}
            />
          ) : (
            <SidebarExpandToggle
              surface="flush"
              onToggle={onToggleCollapse}
              className="sidebar-icon-col-geometry"
            />
          )}
        </div>
      )}
      {/* In expanded mode, show toggle button and title */}
      {/* Keep content rendered but use opacity transition to avoid header height jump */}
      {/* Only show when not in slim mode to prevent both buttons appearing simultaneously */}
      {!isSlimMode && (
        <div
          className={clsx(
            "flex w-full items-center transition-opacity duration-300",
            collapsed ? "pointer-events-none opacity-0" : "opacity-100",
          )}
        >
          <SidebarToggle
            ref={collapseToggleRef}
            surface="flush"
            expanded
            onClick={onToggleCollapse}
            label={t`collapse sidebar`}
            className={clsx("sidebar-icon-col-geometry", corner && "invisible")}
            tabIndex={collapsed ? -1 : 0}
          />
          <div className="flex flex-1 items-center">
            {showTitle && (
              <h2 className="font-semibold text-theme-fg-primary">
                {t`Chat History`}
              </h2>
            )}
          </div>
        </div>
      )}
    </SidebarBand>
  ),
);

// eslint-disable-next-line lingui/no-unlocalized-strings
ChatHistoryHeader.displayName = "ChatHistoryHeader";

const useNewChatIconId = () =>
  // eslint-disable-next-line lingui/no-unlocalized-strings -- Internal theme icon identifiers, not user-facing text
  useThemedIcon("navigation", "newChat");

const logNewChat = () => logger.log("[CHAT_FLOW] New chat item clicked");

/** Exported for the add-in's history drawer, which renders the same row. */
export const NewChatItem = memo<{
  onNewChat?: () => void;
  isSlimMode?: boolean;
}>(({ onNewChat, isSlimMode = false }) => {
  const newChatIconId = useNewChatIconId();

  return (
    <SidebarNavigationItem
      label={panelTexts.newChat()}
      // eslint-disable-next-line lingui/no-unlocalized-strings -- Internal route path
      href="/chat/new"
      data-ui="sidebar-new-chat-item"
      icon={
        <ResolvedIcon
          iconId={newChatIconId}
          fallbackIcon={CHAT_LIST_ICONS.newChat}
          className={sidebarNavigationIconClassName}
        />
      }
      isSlimMode={isSlimMode}
      onClick={() => {
        logNewChat();
        onNewChat?.();
      }}
    />
  );
});

// eslint-disable-next-line lingui/no-unlocalized-strings
NewChatItem.displayName = "NewChatItem";

const SearchNavigationItem = memo<{
  onSearch?: () => void;
  isOnSearchPage?: boolean;
  isSlimMode?: boolean;
}>(({ onSearch, isOnSearchPage, isSlimMode = false }) => {
  const searchIconId = useThemedIcon("navigation", "search");

  return (
    <SidebarNavigationItem
      label={panelTexts.search()}
      icon={
        <ResolvedIcon
          iconId={searchIconId}
          fallbackIcon={CHAT_LIST_ICONS.search}
          className={sidebarNavigationIconClassName}
        />
      }
      // eslint-disable-next-line lingui/no-unlocalized-strings -- Internal route path
      href="/search"
      active={isOnSearchPage}
      isSlimMode={isSlimMode}
      onClick={() => {
        logger.log("[CHAT_FLOW] Search navigation item clicked");
        onSearch?.();
      }}
      data-ui="sidebar-search-item"
    />
  );
});

// eslint-disable-next-line lingui/no-unlocalized-strings
SearchNavigationItem.displayName = "SearchNavigationItem";

const AssistantsNavigationItem = memo<{
  href: string;
  onAssistants?: () => void;
  isOnAssistantsPage?: boolean;
  isSlimMode?: boolean;
}>(({ href, onAssistants, isOnAssistantsPage, isSlimMode = false }) => {
  const assistantsIconId = useThemedIcon("navigation", "assistants");

  return (
    <SidebarNavigationItem
      label={panelTexts.assistants()}
      icon={
        <ResolvedIcon
          iconId={assistantsIconId}
          fallbackIcon={CHAT_LIST_ICONS.assistants}
          className={sidebarNavigationIconClassName}
        />
      }
      href={href}
      active={isOnAssistantsPage}
      isSlimMode={isSlimMode}
      onClick={() => {
        logger.log("[ASSISTANTS_FLOW] Assistants navigation item clicked");
        onAssistants?.();
      }}
      data-ui="sidebar-assistants-item"
    />
  );
});

// eslint-disable-next-line lingui/no-unlocalized-strings
AssistantsNavigationItem.displayName = "AssistantsNavigationItem";

const ScheduledNavigationItem = memo<{
  onScheduled?: () => void;
  isOnScheduledPage?: boolean;
  isSlimMode?: boolean;
}>(({ onScheduled, isOnScheduledPage, isSlimMode = false }) => {
  const scheduledIconId = useThemedIcon("navigation", "scheduled");
  const failureAlertShown = useScheduledFailureAlertShown();

  return (
    <SidebarNavigationItem
      label={panelTexts.scheduled()}
      warning={failureAlertShown ? panelTexts.scheduledFailed() : undefined}
      icon={
        <ResolvedIcon
          iconId={scheduledIconId}
          fallbackIcon={CHAT_LIST_ICONS.scheduled}
          className={sidebarNavigationIconClassName}
        />
      }
      // eslint-disable-next-line lingui/no-unlocalized-strings -- Internal route path
      href="/scheduled"
      active={isOnScheduledPage}
      isSlimMode={isSlimMode}
      onClick={() => onScheduled?.()}
      data-ui="sidebar-scheduled-item"
    />
  );
});

// eslint-disable-next-line lingui/no-unlocalized-strings
ScheduledNavigationItem.displayName = "ScheduledNavigationItem";

/**
 * New Chat where a thumb reaches it, for the drawer on a narrow screen; the
 * row at the top stays for the sidebar beside the page.
 */
const NewChatButton = ({ onNewChat }: { onNewChat: () => void }) => {
  const newChatIconId = useNewChatIconId();
  return (
    <Button
      variant="primary"
      shape="pill"
      icon={
        <ResolvedIcon
          iconId={newChatIconId}
          fallbackIcon={CHAT_LIST_ICONS.newChat}
          className="size-4"
        />
      }
      onClick={() => {
        logNewChat();
        onNewChat();
      }}
      data-ui="sidebar-new-chat-button"
    >
      {panelTexts.newChat()}
    </Button>
  );
};

const ChatHistoryFooter = memo<{
  userProfile?: UserProfile;
  onSignOut: () => void;
  onNewChat?: () => void;
  isSlimMode?: boolean;
}>(({ userProfile, onSignOut, onNewChat }) => (
  <SidebarBand edge="footer" className="items-center gap-2">
    {onNewChat && <NewChatButton onNewChat={onNewChat} />}
    {/* The trigger's rail-column margin holds in both modes, so the slim
        rail needs no extra centering here. */}
    <UserProfileThemeDropdown
      userProfile={userProfile}
      onSignOut={onSignOut}
      className={clsx("flex items-center", onNewChat ? "ml-auto" : "w-full")}
    />
  </SidebarBand>
));

// eslint-disable-next-line lingui/no-unlocalized-strings
ChatHistoryFooter.displayName = "ChatHistoryFooter";

/** Exported for the add-in's history drawer, which shows the same row. */
export const NoFilterMatchesRow = () => (
  <p
    className="sidebar-content-col-geometry py-2 pr-3 text-xs text-theme-fg-muted"
    data-testid="chat-history-no-filter-matches"
  >
    {panelTexts.noFilterMatches()}
  </p>
);

const ErrorDisplay = ({ error }: { error: Error }) => (
  <div className="flex flex-col items-center justify-center p-4 text-theme-error-fg">
    <p className="font-medium">{panelTexts.failed()}</p>
    <p className="text-sm">{error.message}</p>
    <CopyErrorButton error={error} className="mt-3" />
  </div>
);

export const ChatHistorySidebar = memo<ChatHistorySidebarProps>(
  ({
    className,
    collapsed: collapsedAsSet = false,
    onNewChat,
    onToggleCollapse,
    showTitle = false,
    showTimestamps = true,
    sessions,
    currentSessionId,
    onSessionSelect,
    onSessionArchive,
    onSessionUnarchive,
    onSessionEditTitle,
    onSessionShare,
    pinnedSessions = [],
    onSessionPin,
    pinnedChatsLimit = DEFAULT_PINNED_CHATS_LIMIT,
    isLoading,
    error,
    userProfile,
    hasMoreSessions = false,
    isLoadingMoreSessions = false,
    onLoadMoreSessions,
    pageRef,
  }) => {
    const ref = useRef<HTMLElement>(null);
    const navigate = useNavigate();
    const location = useLocation();
    const isOnSearchPage = location.pathname === "/search";
    // eslint-disable-next-line lingui/no-unlocalized-strings -- Internal route path
    const assistantsRoute = "/assistants";
    // eslint-disable-next-line lingui/no-unlocalized-strings -- Internal route path
    const assistantHubRoute = "/assistant-hub";
    const isOnAssistantsPage =
      location.pathname.startsWith(assistantsRoute) ||
      location.pathname.startsWith(assistantHubRoute);
    // eslint-disable-next-line lingui/no-unlocalized-strings -- Internal route path
    const scheduledRoute = "/scheduled";
    const isOnScheduledPage = location.pathname.startsWith(scheduledRoute);
    const { enabled: scheduledEnabled } = useScheduledFeature();

    // Get sidebar configuration
    // Logo env overrides are resolved by ThemeProvider, which also decides
    // whether the file exists; only the collapse mode is read here.
    const { collapsedMode, chatHistorySources, chatHistoryFiltersEnabled } =
      useSidebarFeature();

    // Get responsive collapsed mode (forces hidden on mobile even if config is slim)
    const effectiveCollapsedMode = useResponsiveCollapsedMode(collapsedMode);

    // On a narrow screen the open sidebar pushes the page aside; after a
    // pick in it the person wants to see where they went.
    const isNarrowScreen = useIsNarrowScreen();
    // Rendered as it is about to be for the width, so nothing of the other
    // state shows at the new width for a frame.
    const collapsed = useSidebarFollowsWidth({
      enabled: inHostShell(),
      narrow: isNarrowScreen,
      collapsed: collapsedAsSet,
      toggle: onToggleCollapse,
    });
    const corner = useSidebarCorner({
      wide: !isNarrowScreen,
      toggles: Boolean(onToggleCollapse),
    });
    // On a wide page the app may draw the list as a column beside it: the
    // web sidebar then stays out of sight, open or not, and `collapsed` is
    // whether the column is closed.
    const besideDrawn = useNativeColumn().drawn;

    // Memoize slim/hidden mode calculations using effective mode
    const isSlimMode = useMemo(
      () => !besideDrawn && collapsed && effectiveCollapsedMode === "slim",
      [besideDrawn, collapsed, effectiveCollapsedMode],
    );
    const isHiddenMode = useMemo(
      () => besideDrawn || (collapsed && effectiveCollapsedMode === "hidden"),
      [besideDrawn, collapsed, effectiveCollapsedMode],
    );

    const isDrawerOpen = useSidebarPushesPage(collapsed);
    const closeDrawerAfterPick = useCallback(() => {
      if (isDrawerOpen) {
        onToggleCollapse?.();
      }
    }, [isDrawerOpen, onToggleCollapse]);

    const expandToggleRef = useRef<HTMLButtonElement>(null);
    const collapseToggleRef = useRef<HTMLButtonElement>(null);
    const dismissDrawer = useCallback(
      () => onToggleCollapse?.(),
      [onToggleCollapse],
    );
    // Phone browsers keep the left edge for their own back swipe; a host app
    // can hand it to the page, and then a drag from it opens the drawer.
    const [edgeShell] = useState(() =>
      hostShellWithCapability(LEFT_EDGE_SWIPE_CAPABILITY, 1),
    );
    const scrimRef = useRef<HTMLDivElement>(null);
    const edgeRef = useRef<HTMLDivElement>(null);
    const openDrawer = useCallback(
      () => onToggleCollapse?.(),
      [onToggleCollapse],
    );
    // The open drawer makes the page inert, so focus goes into the drawer;
    // once it closes, focus left in it (or dropped to the body by inert)
    // would sit on a control that has slid out of view, so it goes to the
    // control that opens the drawer again. Focus elsewhere stays.
    const wasDrawerOpenRef = useRef(isDrawerOpen);
    useEffect(() => {
      if (wasDrawerOpenRef.current === isDrawerOpen) {
        return;
      }
      wasDrawerOpenRef.current = isDrawerOpen;
      const active = document.activeElement;
      const inDrawer = Boolean(active && ref.current?.contains(active));
      if (isDrawerOpen) {
        if (!inDrawer) {
          collapseToggleRef.current?.focus({ preventScroll: true });
        }
      } else if (inDrawer || !active || active === document.body) {
        expandToggleRef.current?.focus({ preventScroll: true });
      }
    }, [isDrawerOpen]);
    useEffect(() => {
      if (!isDrawerOpen) {
        return;
      }
      const handleKeyDown = (event: KeyboardEvent) => {
        if (
          event.key !== "Escape" ||
          event.defaultPrevented ||
          isImeComposing(event)
        ) {
          return;
        }
        // A menu or dialog over the drawer takes its Escape first; its own
        // document listener may run after this one.
        if (
          event.target instanceof Element &&
          event.target.closest(
            '[role="menu"], [role="dialog"], [role="alertdialog"], [role="listbox"]',
          )
        ) {
          return;
        }
        dismissDrawer();
      };
      document.addEventListener("keydown", handleKeyDown);
      return () => document.removeEventListener("keydown", handleKeyDown);
    }, [isDrawerOpen, dismissDrawer]);
    const handleNewChatPick = useCallback(() => {
      onNewChat?.();
      closeDrawerAfterPick();
    }, [onNewChat, closeDrawerAfterPick]);
    const handleSessionPick = useCallback(
      (sessionId: string) => {
        onSessionSelect(sessionId);
        closeDrawerAfterPick();
      },
      [onSessionSelect, closeDrawerAfterPick],
    );

    // Get theme information
    const { assetPaths } = useTheme();
    const sidebarLogoPath = assetPaths.sidebarLogo;

    // Apply any user-dragged sidebar width as the width-token override.
    useApplySidebarWidth();

    // Get assistants feature flag
    const {
      enabled: assistantsEnabled,
      delegationEnabled,
      showRecentItems: assistantsShowRecent,
      showRecentItemsCollapsible: assistantsShowRecentCollapsible,
    } = useAssistantsFeature();
    // With assistants on, the hub's configuration only decides where the
    // entry leads, so it is asked once the start is over, or when the entry
    // is picked before then. With them off it decides whether the entry
    // shows at all, and is asked at once.
    const startIsOver = useStartIsOver();
    const [assistantsPickedEarly, setAssistantsPickedEarly] = useState(false);
    const {
      data: assistantHubConfig,
      isLoading: isLoadingAssistantHubConfig,
      isError: assistantHubConfigFailed,
    } = useAssistantHubConfig(
      assistantsEnabled && !startIsOver && !assistantsPickedEarly
        ? skipToken
        : {},
    );
    const assistantsLandingRoute = assistantHubConfig?.enabled
      ? assistantHubRoute
      : assistantsRoute;
    const showAssistantsNavigation =
      assistantsEnabled ||
      (!isLoadingAssistantHubConfig && assistantHubConfig?.enabled === true);
    const [isRecentChatsExpanded, setIsRecentChatsExpanded] = usePersistedState(
      RECENT_CHATS_SECTION_EXPANDED_STORAGE_KEY,
      true,
      {
        parse: parsePersistedBoolean,
      },
    );
    const [isPinnedChatsExpanded, setIsPinnedChatsExpanded] = usePersistedState(
      PINNED_CHATS_SECTION_EXPANDED_STORAGE_KEY,
      true,
      { parse: parsePersistedBoolean },
    );
    const [isAssistantsExpanded, setIsAssistantsExpanded] = usePersistedState(
      ASSISTANTS_SECTION_EXPANDED_STORAGE_KEY,
      true,
      {
        parse: parsePersistedBoolean,
      },
    );

    const generationStatusByChatId = useGenerationStatusStore(
      (state) => state.statusByChatId,
    );

    // The same object while its values hold: the app's panel describes the
    // list again whenever it changes.
    const filterCapabilities = useMemo(
      () => ({
        enabled: chatHistoryFiltersEnabled,
        assistantsEnabled,
        delegationEnabled,
        availableSources: chatHistorySources,
      }),
      [
        chatHistoryFiltersEnabled,
        assistantsEnabled,
        delegationEnabled,
        chatHistorySources,
      ],
    );
    useChatHistoryFilterFoldback(filterCapabilities);

    const { filters: chatHistoryFilters, pick: pickFilter } =
      useChatHistoryFilterMenu(filterCapabilities);
    const filterMenu = chatHistoryFiltersEnabled ? (
      <ChatHistoryFilterMenu
        assistantsEnabled={assistantsEnabled}
        delegationEnabled={delegationEnabled}
        availableSources={chatHistorySources}
      />
    ) : undefined;
    // Grouped-mode collapse state is per-mount on purpose: date-bucket keys
    // churn daily, so persisting them would accumulate stale entries.
    const [collapsedGroupKeys, setCollapsedGroupKeys] = useState<
      ReadonlySet<string>
    >(() => new Set());
    const setGroupExpanded = useCallback((key: string, expanded: boolean) => {
      setCollapsedGroupKeys((previous) => {
        const next = new Set(previous);
        if (expanded) {
          next.delete(key);
        } else {
          next.add(key);
        }
        return next;
      });
    }, []);
    const recentChatGroups = useGroupedChatSessions(
      sessions,
      chatHistoryFilters.groupBy,
    );

    const isLoadMorePaused = useGroupedLoadMorePaused(
      recentChatGroups,
      collapsedGroupKeys,
      isLoadingMoreSessions,
    );
    const chatList = useMemo(
      (): NativeChatListPanelInput["list"] => ({
        pinned: onSessionPin ? pinnedSessions : null,
        recent:
          chatHistoryFilters.groupBy === "none"
            ? { chats: sessions, folded: !isRecentChatsExpanded }
            : {
                groups: recentChatGroups.map((group) => ({
                  key: group.key,
                  label: group.label,
                  chats: group.sessions,
                  folded: collapsedGroupKeys.has(group.key),
                })),
              },
      }),
      [
        onSessionPin,
        pinnedSessions,
        chatHistoryFilters.groupBy,
        sessions,
        isRecentChatsExpanded,
        recentChatGroups,
        collapsedGroupKeys,
      ],
    );
    const listSections = chatListSections({
      ...chatList,
      filters: filterMenu !== undefined,
      filtered: hasActiveFilters(chatHistoryFilters),
      loadMorePaused: isLoadMorePaused,
    });

    // Tab title is owned here rather than by ChatHistoryList: several list
    // instances render at once (pinned + one per group), and an instance not
    // containing the current chat cannot tell "not mine" from "no title yet".
    const currentTitleHint = useChatHistoryStore((state) =>
      currentSessionId ? state.titleHintByChatId[currentSessionId] : undefined,
    );
    const currentSession = useMemo(
      () =>
        currentSessionId
          ? (sessions.find((s) => s.id === currentSessionId) ??
            pinnedSessions.find((s) => s.id === currentSessionId))
          : undefined,
      [sessions, pinnedSessions, currentSessionId],
    );
    // Delegated runs and chats hidden by filters may have no listing row.
    // Fetch their own details so a direct link still gets a browser title.
    const { data: currentChatDetail } = useChatDetail(
      currentSessionId && !currentSession
        ? { pathParams: { chatId: currentSessionId } }
        : skipToken,
    );
    const rawCurrentTitle =
      currentSession?.titleResolved ??
      currentSession?.title ??
      currentChatDetail?.title_resolved;
    const currentSessionTitle =
      rawCurrentTitle && rawCurrentTitle !== UNTITLED_BACKEND_SENTINEL
        ? rawCurrentTitle
        : (currentTitleHint ?? rawCurrentTitle);

    useEffect(() => {
      if (typeof currentSessionTitle === "undefined") {
        return;
      }
      const pageTitle = t({ id: "branding.page_title_suffix" });
      document.title = `${currentSessionTitle} - ${pageTitle}`;
    }, [currentSessionTitle]);

    const generationLiveSummary = useMemo(
      () => generationSummary(generationStatusByChatId, currentSessionId),
      [generationStatusByChatId, currentSessionId],
    );

    // Debounced so a burst of transitions produces one announcement.
    const [generationAnnouncement, setGenerationAnnouncement] = useState("");
    const generationAnnounceTimeoutRef = useRef<ReturnType<
      typeof setTimeout
    > | null>(null);

    useEffect(() => {
      if (generationAnnounceTimeoutRef.current) {
        clearTimeout(generationAnnounceTimeoutRef.current);
      }
      generationAnnounceTimeoutRef.current = setTimeout(() => {
        setGenerationAnnouncement(generationLiveSummary);
      }, GENERATION_ANNOUNCE_DEBOUNCE_MS);
      return () => {
        if (generationAnnounceTimeoutRef.current) {
          clearTimeout(generationAnnounceTimeoutRef.current);
        }
      };
    }, [generationLiveSummary]);

    // Only use ResizeObserver in the browser
    const isBrowser = typeof window !== "undefined";

    // Memoize event handlers to prevent unnecessary re-renders of child components
    const handleSignOut = useCallback(() => {
      if (!isBrowser) return;

      // The app forgets the actions before the page leaves.
      clearSpotlightActionsThen(() => {
        try {
          const signOutUrl = "/oauth2/sign_out"; // eslint-disable-line lingui/no-unlocalized-strings
          discardComposeDraftsOnUnload();
          window.location.href = signOutUrl;

          setTimeout(() => {
            const fullUrl = `${env().apiRootUrl}${signOutUrl}`;
            window.location.href = fullUrl;
          }, 1000);
        } catch (error) {
          logger.log("Failed to sign out:", error);
        }
      });
    }, [isBrowser]);

    const handleSearchClick = useCallback(() => {
      logger.log("[CHAT_FLOW] Navigating to search page");
      navigate("/search");
      closeDrawerAfterPick();
    }, [navigate, closeDrawerAfterPick]);

    const assistantsLandingKnown =
      assistantHubConfig !== undefined || assistantHubConfigFailed;
    const handleAssistantsClick = useCallback(() => {
      logger.log("[ASSISTANTS_FLOW] Navigating to assistants page");
      if (assistantsLandingKnown) navigate(assistantsLandingRoute);
      else setAssistantsPickedEarly(true);
      closeDrawerAfterPick();
    }, [
      assistantsLandingKnown,
      assistantsLandingRoute,
      navigate,
      closeDrawerAfterPick,
    ]);
    // Picked before the hub's configuration was known: go once it is.
    useEffect(() => {
      if (!assistantsPickedEarly || !assistantsLandingKnown) return;
      setAssistantsPickedEarly(false);
      navigate(assistantsLandingRoute);
    }, [
      assistantsPickedEarly,
      assistantsLandingKnown,
      assistantsLandingRoute,
      navigate,
    ]);

    const handleScheduledClick = useCallback(() => {
      navigate(scheduledRoute);
      closeDrawerAfterPick();
    }, [navigate, closeDrawerAfterPick]);

    const handleRecentAssistantPick = useCallback(
      (assistantId: string) => {
        navigate(getAssistantUrl(assistantId));
        closeDrawerAfterPick();
      },
      [navigate, closeDrawerAfterPick],
    );

    // The column follows `collapsed`, and a swipe that opens it, or a fold
    // that closes it, comes back as the same state.
    const columnFollows = useRef({ wide: !isNarrowScreen, collapsed });
    columnFollows.current = { wide: !isNarrowScreen, collapsed };
    const followColumn = useCallback(
      (open: boolean) => {
        const { wide, collapsed: closed } = columnFollows.current;
        if (wide && open === closed) onToggleCollapse?.();
      },
      [onToggleCollapse],
    );
    const nativePanel = useNativeChatListPanel({
      enabled:
        (isNarrowScreen || offersChatListColumn()) &&
        onToggleCollapse !== undefined &&
        componentRegistry.ChatHistoryList == null,
      beside: !isNarrowScreen,
      onOpenChange: followColumn,
      list: chatList,
      folds: {
        pinned: !isPinnedChatsExpanded,
        assistants: !isAssistantsExpanded,
      },
      setFolded: {
        pinned: (folded) => setIsPinnedChatsExpanded(!folded),
        recent: (folded) => setIsRecentChatsExpanded(!folded),
        assistants: (folded) => setIsAssistantsExpanded(!folded),
        group: (key, folded) => setGroupExpanded(key, !folded),
      },
      filter: chatHistoryFiltersEnabled
        ? {
            values: chatHistoryFilters,
            capabilities: filterCapabilities,
            pick: pickFilter,
          }
        : null,
      more: {
        hasMore: hasMoreSessions,
        loading: isLoadingMoreSessions,
        paused: isLoadMorePaused,
      },
      isLoading,
      error,
      currentSessionId: currentSessionId === "" ? null : currentSessionId,
      showTimestamps,
      rows: {
        onSessionArchive,
        onSessionUnarchive,
        onSessionEditTitle,
        onSessionShare,
        onSessionPin,
        pinnedChatsCount: pinnedSessions.length,
        pinnedChatsLimit,
      },
      navigation: {
        activePage: isOnSearchPage
          ? "search"
          : isOnAssistantsPage
            ? "assistants"
            : isOnScheduledPage
              ? "scheduled"
              : null,
        assistants: showAssistantsNavigation,
        scheduled: scheduledEnabled,
        recentAssistants: {
          shown: assistantsEnabled && assistantsShowRecent,
          collapsible: assistantsShowRecentCollapsible,
        },
      },
      accountName: mapApiUserProfileToUiProfile(userProfile)?.name,
      on: {
        selectSession: handleSessionPick,
        newChat: handleNewChatPick,
        header: {
          search: handleSearchClick,
          assistants: handleAssistantsClick,
          scheduled: handleScheduledClick,
        },
        assistant: handleRecentAssistantPick,
        loadMore: onLoadMoreSessions,
        // The settings dialog stays the web account menu's, mounted while
        // its drawer is out of view.
        settings: () =>
          navigate(settingsOpenLocation(location), { replace: true }),
        signOut: handleSignOut,
      },
    });
    // While the app draws the list as its own panel, the left edge and the
    // gesture for a side panel are the app's, and the web drawer stays shut.
    const drawerEdgeShell =
      isNarrowScreen && onToggleCollapse && !nativePanel.drawn
        ? edgeShell
        : null;
    const edgeOpensDrawer = drawerEdgeShell !== null;
    // On a wide screen the sidebar stands beside the page; in a host app a
    // drag from the left edge opens it there too, instead of going back.
    // Only where it hides entirely: a slim sidebar keeps its rail at the
    // edge, and the host's back swipe keeps the edge.
    const besideEdgeShell =
      !isNarrowScreen &&
      onToggleCollapse &&
      effectiveCollapsedMode === "hidden" &&
      !nativePanel.drawn
        ? edgeShell
        : null;
    const edgeOpensBeside = besideEdgeShell !== null;
    // One shell either way, so a fold between widths keeps the claim.
    const claimedEdgeShell = drawerEdgeShell ?? besideEdgeShell;
    useEffect(
      () => (claimedEdgeShell ? claimLeftEdge(claimedEdgeShell) : undefined),
      [claimedEdgeShell],
    );
    useSidebarEdgeOpen({
      enabled: edgeOpensBeside && isHiddenMode,
      edgeRef,
      onOpen: openDrawer,
    });
    useSidebarDrawerSwipe({
      enabled:
        isNarrowScreen && Boolean(onToggleCollapse) && !nativePanel.drawn,
      isOpen: isDrawerOpen,
      drawerRef: ref,
      scrimRef,
      edgeRef,
      pageRef,
      onOpen: openDrawer,
      onClose: dismissDrawer,
    });
    useEffect(() => {
      if (nativePanel.drawn && isDrawerOpen) dismissDrawer();
    }, [nativePanel.drawn, isDrawerOpen, dismissDrawer]);
    // The column beside a wide page opens and closes with `collapsed`.
    const columnShown = besideDrawn && nativePanel.drawn;
    const {
      isOpen: columnOpen,
      open: openColumn,
      close: closeColumn,
    } = nativePanel;
    useEffect(() => {
      if (!columnShown) return;
      if (!collapsed && !columnOpen) openColumn();
      else if (collapsed && columnOpen) closeColumn();
    }, [columnShown, collapsed, columnOpen, openColumn, closeColumn]);

    // Width is runtime state (slim vs expanded); the surface lives in
    // .sidebar-skin so [data-ui="sidebar"] stays themeable. The override
    // variable carries a user-dragged width; the theme token stays untouched
    // because the theme pipeline clears root inline values for every
    // --theme-* variable when it applies.
    const sidebarShellStyle = useMemo(
      () => ({
        width: isSlimMode
          ? "var(--theme-layout-sidebar-slim-width)"
          : "var(--sidebar-width-override, var(--theme-layout-sidebar-width))",
        // A large text size scales the rem width past a narrow screen; a
        // strip beside the drawer stays to tap it closed.
        maxWidth: "calc(100vw - 3rem)",
      }),
      [isSlimMode],
    );

    const ResolvedChatHistoryList = useMemo(
      () =>
        resolveComponentOverride(
          componentRegistry.ChatHistoryList,
          ChatHistoryList,
        ),
      [],
    );

    return (
      <ErrorBoundary FallbackComponent={ErrorDisplay}>
        <div className="relative h-auto">
          <div
            role="status"
            className="sr-only"
            data-testid="sidebar-generation-live-region"
          >
            {generationAnnouncement}
          </div>
          {(edgeOpensDrawer || edgeOpensBeside) && (
            <div
              ref={edgeRef}
              aria-hidden="true"
              className={clsx(
                "viewport-layer fixed inset-y-0 left-0 z-[43] w-[calc(var(--safe-area-left,0px)+20px)] touch-none",
                !isHiddenMode && "pointer-events-none",
              )}
              data-ui="sidebar-edge"
              data-testid="sidebar-edge"
            />
          )}
          {/* The round buttons over the page's top, Share among them, for a
              host app that draws them: mounted with the sidebar, which every
              page with the floating toggle has. A kit's own content in that
              row on a chat keeps the row the page's on every page, so it
              looks the same everywhere. */}
          <NativeTopBarButtons
            kitRow={componentRegistry.ChatTopLeftAccessory != null}
          />
          {/* Placement stays here: the add-in's floating trigger disagrees
              about the z-index. */}
          {/* On the app's corner spot it stays while the sidebar is open,
              as its collapse control: one button that never moves, which
              the app draws as the same glass button in both states. One
              expression, so the button is kept across widths and states. */}
          {(isHiddenMode || corner) && (
            <SidebarExpandToggle
              ref={expandToggleRef}
              surface="floating"
              expanded={!collapsed}
              corner={corner}
              onToggle={
                nativePanel.drawn && isNarrowScreen
                  ? nativePanel.open
                  : onToggleCollapse
              }
              className="absolute left-2 top-2 z-[43] touch-phone:left-[var(--phone-edge-inset)]"
            />
          )}

          {/* On a narrow screen the open sidebar pushes the page aside, and
              this lies over what stays in view of it. Stacking there: the
              sidebar 40, the page 41, this 42, the edge strip and the
              floating toggle 43. A tap here only closes the sidebar; the
              control underneath never gets that tap. */}
          {isNarrowScreen && (
            <div
              ref={scrimRef}
              role="presentation"
              // A press here leaves focus where it is, so the close sees it
              // was in the drawer even where a browser keeps a focused page
              // control out of the inert rule.
              onMouseDown={(event) => event.preventDefault()}
              onClick={dismissDrawer}
              className={clsx(
                "viewport-layer fixed inset-0 z-[42] touch-pan-y",
                ERATO_GEOMETRY_CLASS.sidebarScrimGeometry,
                ERATO_GEOMETRY_CLASS.sidebarScrimSkin,
                "transition-[opacity,transform] duration-300 ease-in-out motion-reduce:transition-none",
                isDrawerOpen ? "opacity-100" : "pointer-events-none opacity-0",
              )}
              data-sidebar-pushed={isDrawerOpen ? "" : undefined}
              data-ui="sidebar-scrim"
              data-testid="sidebar-scrim"
            />
          )}

          <aside
            ref={ref}
            className={clsx(
              "flex h-full flex-col",
              // On a narrow screen the pushed page's shadow is the edge.
              !isNarrowScreen && "border-r",
              // Fixed, so the app's safe-area padding does not reach it. It
              // starts beside the left inset, where the page's margin for it
              // starts too.
              "viewport-layer fixed inset-y-0 left-[var(--safe-area-left)] z-40",
              // A sideways drag stays the drawer's to cancel; see
              // useSidebarDrawerSwipe.
              isNarrowScreen && "touch-pan-y",
              "pb-[var(--safe-area-bottom)] pt-[var(--safe-area-top)]",
              "transition-[width,transform,opacity] duration-300 ease-in-out motion-reduce:transition-none",
              // Hidden mode: slide completely off-screen
              isHiddenMode && "pointer-events-none -translate-x-full opacity-0",
              // Slim and expanded modes stay visible
              !isHiddenMode && "translate-x-0 opacity-100",
              "sidebar-skin",
              className,
            )}
            style={sidebarShellStyle}
            data-pushes-page={isNarrowScreen ? "" : undefined}
            // Slid out of view on a narrow screen: out of reach for Tab and
            // screen readers too.
            inert={
              (isNarrowScreen || besideDrawn) && isHiddenMode ? true : undefined
            }
            data-ui="sidebar"
            data-sidebar-mode={
              isHiddenMode ? "hidden" : isSlimMode ? "slim" : "expanded"
            }
          >
            <ChatHistoryHeader
              collapseToggleRef={collapseToggleRef}
              collapsed={collapsed}
              corner={corner}
              isSlimMode={isSlimMode}
              onToggleCollapse={onToggleCollapse}
              showTitle={showTitle}
              sidebarLogoPath={sidebarLogoPath}
            />
            <div className="flex min-h-0 flex-1 flex-col">
              {/* New Chat Item */}
              {!isNarrowScreen && (
                <NewChatItem
                  onNewChat={handleNewChatPick}
                  isSlimMode={isSlimMode}
                />
              )}

              {/* Search Navigation Item */}
              <SearchNavigationItem
                onSearch={handleSearchClick}
                isOnSearchPage={isOnSearchPage}
                isSlimMode={isSlimMode}
              />

              {showAssistantsNavigation && (
                <AssistantsNavigationItem
                  href={assistantsLandingRoute}
                  onAssistants={handleAssistantsClick}
                  isOnAssistantsPage={isOnAssistantsPage}
                  isSlimMode={isSlimMode}
                />
              )}

              {scheduledEnabled && (
                <ScheduledNavigationItem
                  onScheduled={handleScheduledClick}
                  isOnScheduledPage={isOnScheduledPage}
                  isSlimMode={isSlimMode}
                />
              )}

              {/* Divider separating navigation items from content lists */}
              <div
                className={clsx(
                  "mx-[var(--theme-spacing-shell-compact-padding-x)] my-1 border-t border-[var(--theme-border-divider)] transition-opacity duration-200",
                  isSlimMode && "pointer-events-none opacity-0",
                )}
                data-ui="sidebar-nav-divider"
              />

              {/* Optional recent assistants section */}
              {showAssistantsNavigation &&
                !collapsed &&
                (assistantsShowRecent && assistantsShowRecentCollapsible ? (
                  <CollapsibleSection
                    title={panelTexts.assistants()}
                    defaultExpanded={true}
                    expanded={isAssistantsExpanded}
                    onExpandedChange={setIsAssistantsExpanded}
                    className={clsx(
                      "transition-opacity duration-200",
                      isSlimMode &&
                        "pointer-events-none overflow-hidden opacity-0",
                    )}
                  >
                    <FrequentAssistantsList
                      showRecent={assistantsEnabled && assistantsShowRecent}
                      limit={FREQUENT_ASSISTANTS_LIMIT}
                      showBottomDivider={true}
                      onAssistantSelect={handleRecentAssistantPick}
                    />
                  </CollapsibleSection>
                ) : (
                  <div
                    className={clsx(
                      sidebarInsetClassName,
                      "transition-opacity duration-200",
                      isSlimMode &&
                        "pointer-events-none overflow-hidden opacity-0",
                    )}
                  >
                    <FrequentAssistantsList
                      showRecent={assistantsEnabled && assistantsShowRecent}
                      limit={FREQUENT_ASSISTANTS_LIMIT}
                      showBottomDivider={true}
                      onAssistantSelect={handleRecentAssistantPick}
                    />
                  </div>
                ))}

              {/* Chat History - fade in/out with staggered timing */}
              <div
                className={clsx(
                  "flex-1 transition-opacity duration-200",
                  isSlimMode
                    ? "pointer-events-none overflow-hidden opacity-0"
                    : "overflow-y-auto",
                )}
              >
                {error ? (
                  <ErrorDisplay error={error} />
                ) : isLoading ? (
                  <div className={sidebarInsetClassName}>
                    <ChatHistoryListSkeleton />
                  </div>
                ) : (
                  listSections.map((section) => {
                    const list = (chats: ChatSession[], loadsMore: boolean) => (
                      <ResolvedChatHistoryList
                        sessions={chats}
                        currentSessionId={currentSessionId}
                        onSessionSelect={handleSessionPick}
                        onSessionArchive={onSessionArchive}
                        onSessionUnarchive={onSessionUnarchive}
                        onSessionEditTitle={onSessionEditTitle}
                        onSessionShare={onSessionShare}
                        onSessionPin={onSessionPin}
                        pinnedChatsCount={pinnedSessions.length}
                        pinnedChatsLimit={pinnedChatsLimit}
                        showTimestamps={showTimestamps}
                        hasMore={loadsMore ? hasMoreSessions : false}
                        isLoadingMore={
                          loadsMore ? isLoadingMoreSessions : false
                        }
                        onLoadMore={loadsMore ? onLoadMoreSessions : undefined}
                      />
                    );
                    switch (section.kind) {
                      case "pinned":
                        return (
                          <CollapsibleSection
                            key={section.kind}
                            title={panelTexts.pinned()}
                            defaultExpanded={true}
                            expanded={isPinnedChatsExpanded}
                            onExpandedChange={setIsPinnedChatsExpanded}
                          >
                            {list(section.chats, false)}
                          </CollapsibleSection>
                        );
                      case "recent":
                        return (
                          <CollapsibleSection
                            key={section.kind}
                            title={panelTexts.recent()}
                            defaultExpanded={true}
                            expanded={isRecentChatsExpanded}
                            onExpandedChange={setIsRecentChatsExpanded}
                            actions={section.filter ? filterMenu : undefined}
                          >
                            {section.noMatches ? (
                              <NoFilterMatchesRow />
                            ) : (
                              list(section.chats, section.loadsMore)
                            )}
                          </CollapsibleSection>
                        );
                      case "filterRow":
                        return (
                          <Fragment key={section.kind}>
                            <div
                              className={clsx(
                                sidebarInsetClassName,
                                "sidebar-trailing-col-geometry flex items-center justify-end py-1",
                              )}
                              data-ui="chat-history-filter-row"
                            >
                              {section.filter ? filterMenu : undefined}
                            </div>
                            {section.noMatches && (
                              <div className={sidebarInsetClassName}>
                                <NoFilterMatchesRow />
                              </div>
                            )}
                          </Fragment>
                        );
                      case "group":
                        return (
                          <div
                            key={section.group.key}
                            data-ui="chat-history-group"
                          >
                            <CollapsibleSection
                              title={section.group.label ?? ""}
                              expanded={!section.group.folded}
                              onExpandedChange={(expanded) =>
                                setGroupExpanded(section.group.key, expanded)
                              }
                              actions={section.filter ? filterMenu : undefined}
                            >
                              {list(section.group.chats, section.loadsMore)}
                            </CollapsibleSection>
                          </div>
                        );
                    }
                  })
                )}
              </div>
            </div>
            <ChatHistoryFooter
              userProfile={userProfile}
              onSignOut={handleSignOut}
              onNewChat={isNarrowScreen ? handleNewChatPick : undefined}
              isSlimMode={isSlimMode}
            />
            {!collapsed && <SidebarResizeHandle />}
          </aside>
        </div>
      </ErrorBoundary>
    );
  },
);

// eslint-disable-next-line lingui/no-unlocalized-strings
ChatHistorySidebar.displayName = "ChatHistorySidebar";
