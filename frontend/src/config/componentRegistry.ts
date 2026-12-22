/**
 * Component Registry
 *
 * This file provides extension points for customer forks to override
 * specific components without modifying core application code.
 *
 * ## How it works:
 * - Main repo: All values are `null` (use default implementations)
 * - Customer fork: Import custom components and assign them here
 *
 * ## For customer forks:
 * 1. Create your custom component in `/src/customer/components/`
 * 2. Import and assign it in this file
 * 3. The application will use your component instead of the default
 *
 * ## Merge strategy:
 * When pulling upstream changes, keep your version of this file.
 * New upstream override keys will appear as `NewKey: null` — add
 * them to your copy to satisfy the TypeScript interface:
 * ```
 * git checkout --ours src/config/componentRegistry.ts
 * git add src/config/componentRegistry.ts
 * ```
 */

import {
  DEFAULT_COMPONENT_KIT_VERSION_STANCE,
  ERATO_SHARED_SURFACE_MINOR,
  EXTENSION_POINT_REQUIRED_SURFACE_MINOR,
} from "@/shared/surfaceVersion";

import type { AssistantWelcomeScreenProps } from "@/components/ui/Assistant/AssistantWelcomeScreen";
import type { ChatHistoryListProps } from "@/components/ui/Chat/ChatHistoryList";
import type { ChatMessageProps } from "@/components/ui/Chat/ChatMessage";
import type { ChatTopLeftAccessoryProps } from "@/components/ui/Chat/ChatTopLeftAccessory";
import type { ComposerContextChipFaceProps } from "@/components/ui/Chat/ComposerContext/types";
import type { StarterPromptsRendererProps } from "@/components/ui/Chat/StarterPromptsSection";
import type { DetailPaneProps } from "@/components/ui/Container/DetailPane";
import type { SelectableRowProps } from "@/components/ui/Controls/SelectableRow";
import type { AlertProps } from "@/components/ui/Feedback/Alert";
import type { ChatInputAttachmentPreviewProps } from "@/components/ui/FileUpload/FileAttachmentsPreview";
import type { FileSourceSelectorProps } from "@/components/ui/FileUpload/FileSourceSelector";
import type { GroupedFileAttachmentsPreviewProps } from "@/components/ui/FileUpload/GroupedFileAttachmentsPreview";
import type { ActionConfirmationStatus } from "@/components/ui/Message/ActionConfirmationCard";
import type { ApprovalItemPart } from "@/components/ui/Message/approvalItems";
import type { ChainedApplyOutcome } from "@/components/ui/Message/chainedApplyOutcome";
import type { TeamsConversationViewProps } from "@/components/ui/Teams/TeamsConversationView";
import type { WelcomeScreenProps } from "@/components/ui/WelcomeScreen";
import type { ToolApprovalDecision } from "@/lib/generated/v1betaApi/v1betaApiSchemas";
import type { ComponentKitVersionStance } from "@/shared/surfaceVersion";
import type { MessageControlsProps } from "@/types/message-controls";
import type { ComponentType, ReactNode } from "react";

export interface EratoEmailCodeBlockProps {
  /** The raw text content inside the erato-email code block. */
  content: string;
  /** Whether the draft is HTML, as read from the block itself. */
  isHtml?: boolean;
  /** Whether the answer holding the draft is still being written. */
  isStreaming?: boolean;
}

export interface EratoAppointmentCodeBlockProps {
  /**
   * The raw text inside the erato-appointment code block: the JSON appointment
   * payload the model emitted (may be incomplete while streaming).
   */
  content: string;
}

/**
 * Props for a host card fence: a fenced block whose tag the producing host
 * listed in `HostArtifact.cardFenceLanguages` (e.g. a document host's
 * `erato-docx-edits`). One slot serves every such tag, so the renderer
 * receives the tag to dispatch on.
 */
export interface HostCardCodeBlockProps {
  /** The fence tag as written, one of the artifact's `cardFenceLanguages`. */
  language: string;
  /** The raw text inside the fence (may be incomplete while streaming). */
  content: string;
}

/** What a host card sends with its decision, beside the decision itself. */
export interface ApprovalItemDecisionExtras {
  /**
   * The user's choices on the host's own card, such as a tick, sent as the
   * decision's `client_confirmation`. Sent only with an approval of an item
   * that follows an accepted proposal (`item.follows`); opaque to the server,
   * at most 4 KiB of JSON.
   */
  clientConfirmation?: unknown;
  /** For `request_change`: what the user wants different, in their words. */
  changeRequest?: string;
}

/**
 * Props for a host's own card for one approval item of the turn's own client
 * tool call, shown where the chat asks for decisions. The host dispatches on
 * `${serverId}/${item.tool_name}` and calls `renderDefault()` for any tool it
 * does not draw.
 */
export interface ApprovalItemCardProps {
  /** The item: `approval_id`, `tool_name`, `input`, `display`, `follows`. */
  item: ApprovalItemPart;
  /** The request's `mcp_server_id`: a client tool's namespace. */
  serverId: string;
  messageId: string;
  chatId: string | null;
  /** Whether Always allow may be offered for this item. */
  allowAlways: boolean;
  status: ActionConfirmationStatus;
  /** Text for a card shown resolved, such as an archived chat's. */
  resolvedLabel: string | undefined;
  /** A decision is on its way, or the chat is still settling. */
  isBusy: boolean;
  onDecide: (
    decision: ToolApprovalDecision,
    extras?: ApprovalItemDecisionExtras,
  ) => void;
  /**
   * The generic card, for tools the host does not draw. A host whose own
   * review of the item is gone (its pane reloaded) can show it with a line of
   * its own as `note`; for a chained item it shows the server's title and
   * summary with the same decisions. `busy` keeps the decisions disabled, as
   * while the host's own account of the item (`note`) is not drawn yet.
   */
  renderDefault: (options?: { note?: ReactNode; busy?: boolean }) => ReactNode;
}

/**
 * Props for a host's note under the outcome of a change the server applied after a submission:
 * what the user still has to check by hand, read from the stored answer, so it stays after the
 * decision, without one (Always allow) and after a reload.
 */
export interface ChainedApplyOutcomeNoteProps {
  messageId: string;
  /** The outcome as the row shows it, with the apply's and the submission's call ids. */
  outcome: ChainedApplyOutcome;
}

/**
 * Props for a host's note for a submission its client accepted with nothing to apply (the receipt
 * says `nothing_to_apply: true`): no apply runs and no outcome row shows, so this lists what the
 * user makes by hand. Read from the stored call, so it stays after a reload.
 */
export interface NothingToApplyNoteProps {
  /** The submission's tool, as the stored call names it. */
  toolName: string;
  callId: string;
  /** The stored call's output; `result` is the receipt. */
  output: Record<string, unknown>;
}

/**
 * Props for a host-contributed section rendered inside the unified chat "+"
 * add menu (e.g. the Outlook add-in's email-content sources). The shared menu
 * owns file sources and tools and provides the upload + close plumbing; the
 * host renders its own rows.
 */
export interface ChatAddMenuExtraContentProps {
  /** Upload already-resolved File objects (e.g. an email .eml or attachment). */
  onSelectFiles?: (files: File[]) => Promise<void>;
  /** Close the add menu — call after a selection has been handled. */
  onClose: () => void;
  /** Whether the composer is disabled. */
  disabled?: boolean;
  /**
   * The composer cannot take more files (e.g. the attachment limit is
   * reached). Rows that add files must disable on this — overflow past the
   * limit is silently discarded, not rejected.
   */
  uploadDisabled?: boolean;
  /** Whether an upload/link is currently in flight. */
  isProcessing?: boolean;
}

/** Availability of the Outlook chat view; not a server authorization grant. */
export interface AddinChatAccess {
  /**
   * Only `allowed` permits entering or rendering Chat. `loading` means there
   * is no valid decision for the current user, including after a prior grant.
   * For a background refresh of the same identity, a policy may keep returning
   * its existing decision until it has a replacement.
   */
  readonly status: "loading" | "allowed" | "denied" | "error";
}

/**
 * Optional Outlook chat availability policy. Mounted under ProfileProvider
 * and outside the start/chat switch, so it can keep observing the signed-in
 * user's profile while either view is open. Call children with the current
 * decision, including while loading. This controls UI, not API authorization.
 */
export interface AddinChatAccessProviderProps {
  platform: string;
  children: (access: AddinChatAccess) => ReactNode;
}

/**
 * Props for a kit/customer-provided start view hosted by the Office add-in
 * shell. When registered, the Outlook task pane opens on this view instead of
 * the chat. The shell offers Chat when the optional access policy allows it.
 * Everything the view may need is injected via props — registry components
 * cannot import add-in-internal hooks.
 */
export interface AddinStartViewProps {
  /** Switch the task pane to the regular chat view. */
  openChat: () => void;
  /** Host decision for any kit-owned chat affordances; openChat is also guarded. */
  chatAccess?: AddinChatAccess;
  /** Host platform identifier (e.g. "outlook"), as stamped on X-Erato-Platform. */
  platform: string;
  /**
   * Acquire an access token for the given scopes via the shell's auth source
   * (MSAL NAA or standard PCA). Custom API resource scopes must be requested
   * alone (MSAL forbids mixing resources in one request), and callers should
   * pass `suppressSignInPrompt` for optional scopes whose absence they degrade
   * on. Absent on hosts without client-side auth (e.g. Exchange on-prem behind
   * oauth2-proxy) — the view MUST render a usable state without it.
   */
  acquireToken?: (
    scopes: string[],
    options?: {
      forceRefresh?: boolean;
      allowInteraction?: boolean;
      suppressSignInPrompt?: boolean;
    },
  ) => Promise<string>;
}

/**
 * Registry of overridable components.
 * Each key maps to either a custom component or null (use default).
 */
export interface ComponentRegistry {
  /**
   * Override for FileSourceSelector in the Assistant form.
   * Used when adding default files to an assistant.
   *
   * Set to a custom component to replace the default dropdown layout.
   * Example: A two-column grid of buttons instead of a dropdown menu.
   */
  AssistantFileSourceSelector: ComponentType<FileSourceSelectorProps> | null;

  /**
   * Override for FileSourceSelector in the Chat input.
   * Used when uploading files to a conversation.
   *
   * Set to a custom component to replace the default dropdown layout.
   */
  ChatFileSourceSelector: ComponentType<FileSourceSelectorProps> | null;

  /**
   * Host-contributed content rendered as an extra section inside the unified
   * chat "+" add menu (e.g. the Outlook add-in's email-content sources).
   * Unlike ChatFileSourceSelector (which overrides the whole selector), this
   * injects rows into the shared menu so file sources and tools stay unified.
   */
  ChatAddMenuExtraContent: ComponentType<ChatAddMenuExtraContentProps> | null;

  /**
   * Override for the staged-attachments region, which the composer renders
   * inside the chat input shell, above the textarea. It receives exactly the
   * props the default preview gets, so a replacement can render its own layout
   * (grouped cards, custom chips) and still handle removal and preview.
   *
   * When null, the default `FileAttachmentsPreview` renders.
   */
  ChatInputAttachmentPreview: ComponentType<ChatInputAttachmentPreviewProps> | null;

  /**
   * Face of a composer context chip (a Word document, an Outlook draft, a
   * Teams transcript). The face draws the chip's content only; the host keeps
   * the lane, roving focus, the always-visible (x)/(+), the detail and the
   * announcements, and renders the face inside the chip's open button, so a
   * face must hold nothing focusable or clickable of its own. Context is
   * drawn by `ChatInput` itself rather than through
   * `ChatInputAttachmentPreview`, so overriding that slot cannot hide what is
   * being sent.
   *
   * When null, `DefaultComposerContextChipFace` renders.
   */
  ComposerContextChipFace: ComponentType<ComposerContextChipFaceProps> | null;

  /**
   * Override for the renderer that shows an attached Teams transcript as a
   * conversation. Customer-visible wherever a transcript is previewed — the
   * composer before sending, the file preview afterwards — so it is one
   * extension point rather than one per surface.
   */
  TeamsConversationView: ComponentType<TeamsConversationViewProps> | null;

  /**
   * Override for the grouped attachments preview.
   * Used by the Office addin's Outlook email-source suggestion and by any
   * callsite that renders grouped attachment cards.
   *
   * When set, replaces the default rounded-md card layout with a theme-specific
   * presentation (e.g. the OpenWebUI chip look) so grouped previews stay visually
   * consistent with composer attachments.
   */
  ChatGroupedAttachmentsPreview: ComponentType<GroupedFileAttachmentsPreviewProps> | null;

  /**
   * Override for the chat history list shown in the sidebar.
   * Used to customize row layout, metadata presentation, and action affordances.
   */
  ChatHistoryList: ComponentType<ChatHistoryListProps> | null;

  /**
   * Override for the default chat welcome/empty state component.
   * Used when a chat has no messages.
   */
  ChatWelcomeScreen: ComponentType<WelcomeScreenProps> | null;

  /**
   * Override for the starter prompts section rendered inside the default chat welcome screen.
   * Used to customize only the prompt suggestion presentation while keeping upstream data flow.
   */
  StarterPrompts: ComponentType<StarterPromptsRendererProps> | null;

  /**
   * Override for the assistant chat welcome/empty state component.
   * Used when opening an assistant chat with no messages.
   */
  AssistantWelcomeScreen: ComponentType<AssistantWelcomeScreenProps> | null;

  /**
   * Override for message action controls (copy, edit, feedback buttons, etc.).
   * Used for every message in the chat.
   *
   * Set to a custom component to:
   * - Add custom actions (reactions, share, export, etc.)
   * - Remove unwanted buttons (hide feedback, hide edit, etc.)
   * - Change button styling or positioning
   */
  MessageControls: ComponentType<MessageControlsProps> | null;

  /**
   * Override for the entire chat message renderer.
   * Replaces the full message layout: avatar, bubble, content, controls, etc.
   *
   * Set to a custom component to:
   * - Change message alignment (e.g. right-align user messages)
   * - Use chat bubbles instead of full-width rows
   * - Rearrange avatar, name, content, and controls positioning
   *
   * The component receives the same props as the default ChatMessage,
   * including the resolved `controls` component as a building block.
   */
  ChatMessageRenderer: ComponentType<ChatMessageProps> | null;

  /**
   * Override for chat-level accessory UI positioned by the chat shell.
   * Used for customer-specific chrome such as a floating model selector.
   */
  ChatTopLeftAccessory: ComponentType<ChatTopLeftAccessoryProps> | null;

  /**
   * Override for rendering `erato-email` fenced code blocks in message content.
   * When set, intercepts code blocks with language tag `erato-email` and renders
   * a custom component instead of the default syntax highlighter.
   *
   * Used by the Office addin to render action buttons (Replace Selection, Insert
   * at Cursor) that interact with the Outlook compose body via Office.js APIs.
   *
   * When null, `erato-email` blocks render as plain preformatted text with a
   * Copy button.
   */
  EratoEmailCodeBlock: ComponentType<EratoEmailCodeBlockProps> | null;

  /**
   * Override for rendering `erato-appointment` fenced code blocks (the JSON
   * appointment payload a scheduling facet's confirm step emits).
   *
   * Used by the Office addin to render the appointment summary + confirm
   * card that opens a prefilled Outlook appointment form.
   *
   * When null, `erato-appointment` blocks render as the shared read-only
   * summary card (`DefaultEratoAppointmentCodeBlock`).
   */
  EratoAppointmentCodeBlock: ComponentType<EratoAppointmentCodeBlockProps> | null;

  /**
   * Renderer for host card fences — fenced blocks whose tag the message's
   * `HostArtifact.cardFenceLanguages` names (never `erato-email` or
   * `erato-appointment`, which have their own slots). The shared markdown
   * renderer classifies such a fence as a card (a `<div>` wrapper instead of
   * the `<pre>` code block) only while this slot is registered; when null the
   * fence renders as an ordinary code block, whatever the artifact lists.
   *
   * Consulted only for messages a host stamped with card fence languages —
   * the web app never stamps any, so it never reads this.
   */
  HostCardCodeBlock: ComponentType<HostCardCodeBlockProps> | null;

  /**
   * A host's own card for an approval item of the turn's own client tool
   * call, such as a document change the server applies once the user
   * decides. Rendered where the chat asks for decisions, in place of the
   * generic card; the host calls `renderDefault()` for tools it does not
   * draw. A chained item whose tool cannot run on this device always gets
   * the generic card, which offers no approval there.
   *
   * When null, every item gets the generic card.
   */
  ApprovalItemCard: ComponentType<ApprovalItemCardProps> | null;

  /**
   * A host's note under the outcome row of a chained apply, such as changes it could not make.
   * Rendered for every outcome; the host returns null for tools it does not know. When null, the
   * row shows the change's title, summary and outcome alone.
   */
  ChainedApplyOutcomeNote: ComponentType<ChainedApplyOutcomeNoteProps> | null;

  /**
   * A host's note after the answer for each submission its client accepted with nothing to
   * apply, such as changes the user makes by hand. The host returns null for tools it does not
   * know. When null, such a submission shows only in the trace.
   */
  NothingToApplyNote: ComponentType<NothingToApplyNoteProps> | null;

  /**
   * Start view hosted by the Office add-in shell (Outlook task pane). When a
   * kit registers it, the task pane opens on this view first and the shell
   * shows a toggle to switch to the regular chat and back. When null, the
   * add-in opens directly in chat (default behavior).
   *
   * Consulted only by the Outlook add-in shell — the web app and the Teams
   * tab never read it.
   */
  AddinStartView: ComponentType<AddinStartViewProps> | null;
  /**
   * Optional Outlook chat availability policy, independent of AddinStartView.
   * With no policy, chat remains available unless the deployment requires one.
   */
  AddinChatAccessProvider: ComponentType<AddinChatAccessProviderProps> | null;

  /**
   * Override for one row of the desktop review window's list. Receives the
   * props of `SelectableRow`, the default. The selection stays the host's:
   * render the checkbox and report through `onSelectedChange`.
   */
  DesktopReviewItemRow: ComponentType<SelectableRowProps> | null;

  /**
   * Override for the notice above the desktop review window's list. Receives
   * the props of `Alert`, the default. The text is the host's, render it.
   */
  DesktopReviewNotice: ComponentType<AlertProps> | null;

  /**
   * Override for the frame of the desktop review window's preview. Receives
   * the props of `DetailPane`, the default. The content is the host's and
   * includes what sharing the item exports, so render `children` unchanged.
   */
  DesktopReviewPreview: ComponentType<DetailPaneProps> | null;
}

type ComponentRegistryComponent<TKey extends keyof ComponentRegistry> = Exclude<
  ComponentRegistry[TKey],
  null
>;

export type ComponentKitComponentRegistration = {
  [TKey in keyof ComponentRegistry]: {
    extensionPoint: TKey;
    component: ComponentRegistryComponent<TKey>;
    priority: number;
    /**
     * Overrides the kit-level claim for this point alone.
     */
    builtAgainstSharedSurfaceMinor?: number;
  };
}[keyof ComponentRegistry];

export interface ComponentKitRegistration {
  name: string;
  components: ComponentKitComponentRegistration[];
  /**
   * The `ERATO_SHARED_SURFACE_MINOR` the kit was built against, written as a
   * literal: the import map resolves the constant itself to the *running*
   * host, so reading it at runtime would only ever agree with itself.
   */
  builtAgainstSharedSurfaceMinor?: number;
}

declare global {
  interface Window {
    ERATO_COMPONENT_KITS?: ComponentKitRegistration[];
    /**
     * What this deployment does about a kit that is behind an extension
     * point's contract. Set alongside the kit bundles, before the app entry
     * runs; anything but `"enforce"` leaves the built-in default in place.
     */
    ERATO_COMPONENT_KIT_VERSION_STANCE?: ComponentKitVersionStance;
    /**
     * Require an Outlook chat policy even if its kit fails to load. Inject via
     * frontend.additional_environment. Defaults to false; any value other than
     * false, "false", or undefined requires a policy (malformed values fail shut).
     */
    ERATO_ADDIN_CHAT_ACCESS_POLICY_REQUIRED?: boolean | string;
  }
}

const resolveComponentKitVersionStance = (): ComponentKitVersionStance =>
  typeof window !== "undefined" &&
  window.ERATO_COMPONENT_KIT_VERSION_STANCE === "enforce"
    ? "enforce"
    : DEFAULT_COMPONENT_KIT_VERSION_STANCE;

export const resolveComponentOverride = <TProps>(
  override: ComponentType<TProps> | null,
  fallback: ComponentType<TProps>,
): ComponentType<TProps> => override ?? fallback;

const emptyComponentRegistry = (): ComponentRegistry => ({
  AssistantFileSourceSelector: null,
  ChatFileSourceSelector: null,
  ChatAddMenuExtraContent: null,
  ChatInputAttachmentPreview: null,
  ComposerContextChipFace: null,
  TeamsConversationView: null,
  ChatGroupedAttachmentsPreview: null,
  ChatHistoryList: null,
  ChatWelcomeScreen: null,
  StarterPrompts: null,
  AssistantWelcomeScreen: null,
  MessageControls: null,
  ChatMessageRenderer: null,
  ChatTopLeftAccessory: null,
  EratoEmailCodeBlock: null,
  EratoAppointmentCodeBlock: null,
  HostCardCodeBlock: null,
  ApprovalItemCard: null,
  ChainedApplyOutcomeNote: null,
  NothingToApplyNote: null,
  AddinStartView: null,
  AddinChatAccessProvider: null,
  DesktopReviewItemRow: null,
  DesktopReviewNotice: null,
  DesktopReviewPreview: null,
});

const UNDECLARED_SURFACE_MINOR = 0;

const buildComponentRegistry = (
  componentKits: ComponentKitRegistration[] | undefined,
): ComponentRegistry => {
  const stance = resolveComponentKitVersionStance();
  const registry = emptyComponentRegistry();
  const selectedPriorities: Partial<Record<keyof ComponentRegistry, number>> =
    {};

  for (const componentKit of componentKits ?? []) {
    // Advisory only: the per-point requirements below cannot describe a
    // contract this host has never seen, so there is nothing to decide.
    if (
      (componentKit.builtAgainstSharedSurfaceMinor ??
        UNDECLARED_SURFACE_MINOR) > ERATO_SHARED_SURFACE_MINOR
    ) {
      console.error(
        `component kit "${componentKit.name}" was built against shared surface 1.${componentKit.builtAgainstSharedSurfaceMinor}, but this host ships 1.${ERATO_SHARED_SURFACE_MINOR}: the host is older than the kit.`,
      );
    }

    for (const registration of componentKit.components) {
      // Runtime kits can be newer than this host (or simply misspell a key).
      // Check own keys so names such as __proto__ cannot mutate the registry.
      if (
        !Object.prototype.hasOwnProperty.call(
          registry,
          registration.extensionPoint,
        )
      ) {
        console.error(
          `component kit "${componentKit.name}" registers unknown extension point "${registration.extensionPoint}". This host cannot use it; skipping the registration.`,
        );
        continue;
      }
      const declared =
        registration.builtAgainstSharedSurfaceMinor ??
        componentKit.builtAgainstSharedSurfaceMinor;
      const required =
        EXTENSION_POINT_REQUIRED_SURFACE_MINOR[registration.extensionPoint];

      if (
        required !== undefined &&
        (declared ?? UNDECLARED_SURFACE_MINOR) < required
      ) {
        const declaredText =
          declared === undefined
            ? "declares none, which counts as the oldest contract"
            : `declares 1.${declared}`;

        console.error(
          `component kit "${componentKit.name}" overrides ${registration.extensionPoint}, whose contract needs shared surface 1.${required}, and ${declaredText}. Rebuild the kit against this host and set builtAgainstSharedSurfaceMinor: ${ERATO_SHARED_SURFACE_MINOR}. ` +
            (stance === "enforce"
              ? `Rendering the host's own ${registration.extensionPoint} instead.`
              : `Installing the override anyway: this deployment's stance is "warn". Set window.ERATO_COMPONENT_KIT_VERSION_STANCE = "enforce" to render the host's own component instead.`),
        );

        if (stance === "enforce") {
          continue;
        }
      }

      const currentPriority = selectedPriorities[registration.extensionPoint];

      if (
        currentPriority === undefined ||
        registration.priority <= currentPriority
      ) {
        // Written through a widened view: indexing the registry by the key
        // union makes TypeScript intersect every slot's component type, which
        // grows past its union limit as slots are added.
        (registry as Record<keyof ComponentRegistry, unknown>)[
          registration.extensionPoint
        ] = registration.component;
        selectedPriorities[registration.extensionPoint] = registration.priority;
      }
    }
  }

  return registry;
};

/**
 * The component registry instance.
 *
 * In the main repo, values default to null (use defaults). Runtime component
 * kits can register replacements in `window.ERATO_COMPONENT_KITS` before this
 * module evaluates.
 *
 * E2E test overrides are applied at startup via `initE2EOverrides()`
 * in `componentRegistryE2E.ts` (called from `main.tsx`).
 */
export const componentRegistry: ComponentRegistry = buildComponentRegistry(
  typeof window === "undefined" ? undefined : window.ERATO_COMPONENT_KITS,
);

/**
 * Re-applies runtime kit registrations from `window.ERATO_COMPONENT_KITS`.
 *
 * Kits that import the shared surface evaluate this module as part of their
 * own dependency graph — before their top-level registration push runs, so
 * the initial build above sees an empty kit list. Entry points must call this
 * after kit scripts have executed and before the first render (and before any
 * entry-point-specific registry assignments).
 */
export const applyComponentKitRegistrations = (): void => {
  if (typeof window === "undefined") {
    return;
  }
  Object.assign(
    componentRegistry,
    buildComponentRegistry(window.ERATO_COMPONENT_KITS),
  );
};
