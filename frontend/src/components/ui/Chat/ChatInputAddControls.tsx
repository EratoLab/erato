import { t } from "@lingui/core/macro";
import { useEffect, useLayoutEffect, useMemo, useRef } from "react";

import { componentRegistry } from "@/config/componentRegistry";
import { useChatFileSources } from "@/hooks/files/useChatFileSources";
import {
  ADD_MENU_ID,
  addMenuEntries,
  describeAddMenu,
  toolChoice,
  uploadChoice,
} from "@/lib/shell/menus/describeAddMenu";
import { effortChoice } from "@/lib/shell/menus/describeEffortMenu";
import { modelChoice } from "@/lib/shell/menus/describeModelMenu";
import { addMenuItems } from "@/lib/shell/menus/web/addMenuItems";
import { useSystemMenu } from "@/lib/shell/systemMenus/useSystemMenu";
import { FILE_MENU_ANCHOR } from "@/lib/shellFileInput";

import { ChatInputAddMenu } from "./ChatInputAddMenu";
import { ModelSelectorOptionContent } from "./ModelSelector";
import { CloudFilePickerModal } from "../FileUpload/CloudFilePickerModal";

import type { UseChatFileSourcesParams } from "@/hooks/files/useChatFileSources";
import type {
  FacetInfo,
  ModelReasoningEffort,
} from "@/lib/generated/v1betaApi/v1betaApiSchemas";
import type { AddMenuState } from "@/lib/shell/menus/describeAddMenu";
import type { MenuDescription } from "@/lib/shell/menus/menuEntry";
import type { CSSProperties } from "react";

/**
 * The "+" as a host app's composer bar takes it: its menu's state, and what
 * a pick in that menu does, as a pick in the page's own menu does it.
 */
export interface ChatInputAddMenuForBar {
  menu: AddMenuState;
  /** The menu's entries, or null where it stays web (`describeAddMenu`). */
  entries: MenuDescription;
  /** A file is being read in. */
  busy: boolean;
  disabled: boolean;
  /** Its cloud picker is open. */
  dialogOpen: boolean;
  choose: (itemId: string) => void;
  toggle: (itemId: string, on: boolean) => void;
}

/** The rows besides uploads and tools, as data; absent ones are not offered. */
export type ChatInputAddMenuData = Pick<
  AddMenuState,
  | "onlySingleFacet"
  | "toolsLocked"
  | "connectors"
  | "assistants"
  | "compaction"
  | "model"
>;

export interface ChatInputAddMenuActions {
  openConnectors: () => void;
  openAssistants: () => void;
  compact: () => void;
  /** A model's reasoning level picked in its page; it picks the model too. */
  chooseEffort?: (
    chatProviderId: string,
    effort: ModelReasoningEffort | null,
  ) => void;
  selectModel: (chatProviderId: string) => void;
}

export interface ChatInputAddControlsProps {
  /** Whether file upload is available (feature flag + handler present). */
  canUpload: boolean;

  /**
   * Upload wiring forwarded verbatim to useChatFileSources. `disabled` is
   * omitted because this container owns the combined gate (general disabled +
   * upload limit + canUpload) below.
   */
  upload: Omit<UseChatFileSourcesParams, "disabled">;

  // --- Tools / facets ---
  facets: FacetInfo[];
  selectedFacetIds: string[];
  onToggleFacet: (facetId: string) => void;

  menu: ChatInputAddMenuData;
  actions: ChatInputAddMenuActions;
  /** Shown on the trigger where the selected tools have no chips. */
  selectedToolCount?: number;

  /** Disable the whole control (general composer-disabled state). */
  disabled?: boolean;
  /** Extra gate for file-source rows (e.g. attachment limit reached). */
  uploadDisabled?: boolean;
  /**
   * A host app's composer bar: told the "+" whenever it changes, or null
   * once gone. While the bar is `active` it draws the "+", so the page's
   * own system menu is not attached.
   */
  composerBar?: {
    active: boolean;
    onAddMenu: (add: ChatInputAddMenuForBar | null) => void;
  };
}

/**
 * The file input lies on the "+", unseen and untouchable. Newer WebKit (main
 * since 2026-09) opens its photo, camera and files menu from the input's own
 * box when that is on screen, so the menu grows from the "+" rather than
 * from the dropzone's pixel at its edge; iOS 27.2 uses the page's last touch.
 * Replaces the dropzone's whole hiding style.
 */
const OVER_THE_TRIGGER: CSSProperties = {
  position: "absolute",
  inset: 0,
  // An input keeps its own size between `left` and `right`.
  width: "100%",
  height: "100%",
  opacity: 0,
  pointerEvents: "none",
};

/**
 * Mobile composer control: a single "+" menu that merges file sources and
 * tool toggles, replacing the separate upload button + Tools dropdown that the
 * desktop layout uses. The menu is one description, drawn by
 * ChatInputAddMenu on the web and by the host app where it offers system
 * menus; this container wires upload behavior and what each row does.
 */
export function ChatInputAddControls({
  canUpload,
  upload,
  facets,
  selectedFacetIds,
  onToggleFacet,
  menu,
  actions,
  selectedToolCount,
  disabled = false,
  uploadDisabled = false,
  composerBar,
}: ChatInputAddControlsProps) {
  const {
    isProcessing,
    fileSources,
    onSelectDisk,
    onSelectCloud,
    onSelectFiles,
    dropzoneRootProps,
    dropzoneInputProps,
    cloudPickerProps,
  } = useChatFileSources({
    ...upload,
    // When upload is off, keep the hook inert (no estimation/dropzone work).
    disabled: disabled || uploadDisabled || !canUpload,
  });

  // A host (e.g. the Outlook add-in) can inject its own rows — email content,
  // attachments — into the shared menu instead of overriding the whole selector.
  const ExtraContent = componentRegistry.ChatAddMenuExtraContent;

  const selectedFacetIdSet = useMemo(
    () => new Set(selectedFacetIds),
    [selectedFacetIds],
  );

  const state: AddMenuState = {
    ...menu,
    fileSources: canUpload ? fileSources : [],
    uploadLimitReached: uploadDisabled,
    facets,
    selectedFacetIds,
    hostContent: ExtraContent != null,
  };
  const choose = (itemId: string) => {
    const source = uploadChoice(itemId);
    if (source === "computer") return onSelectDisk();
    if (source) return onSelectCloud(source);
    switch (itemId) {
      case ADD_MENU_ID.connectors:
        return actions.openConnectors();
      case ADD_MENU_ID.assistants:
        return actions.openAssistants();
      case ADD_MENU_ID.compact:
        return actions.compact();
    }
    const effort = effortChoice(itemId);
    if (effort) {
      return actions.chooseEffort?.(effort.chatProviderId, effort.effort);
    }
    const chatProviderId = modelChoice(itemId);
    if (chatProviderId) actions.selectModel(chatProviderId);
  };
  const toggle = (itemId: string, on: boolean) => {
    const facetId = toolChoice(itemId);
    if (facetId && selectedFacetIdSet.has(facetId) !== on) {
      onToggleFacet(facetId);
    }
  };
  const {
    fileSources: sourceRows,
    tools,
    extraSections,
  } = addMenuItems(addMenuEntries(state), {
    choose,
    toggle,
    // A model row draws the model as the composer's picker does.
    draw: (entry) => {
      const chatProviderId = modelChoice(entry.id);
      const model = menu.model?.models.find(
        (candidate) => candidate.chat_provider_id === chatProviderId,
      );
      return model ? (
        <ModelSelectorOptionContent model={model} compact />
      ) : undefined;
    },
    // The rows' own ids, which the menu's test ids carry; a tool's is the
    // facet's, as its chip's is.
    webId: (entry) => {
      const chatProviderId = modelChoice(entry.id);
      return (
        toolChoice(entry.id) ??
        uploadChoice(entry.id) ??
        (chatProviderId ? `model-${chatProviderId}` : entry.id)
      );
    },
  });

  // While the composer waits, its "+" does nothing, as the web one is off.
  const waiting = disabled || isProcessing;
  const nativeMenu = useSystemMenu({
    id: "chat-input-add",
    mode: "attach",
    entries: waiting || composerBar?.active ? null : describeAddMenu(state),
    onChoose: choose,
    onToggle: toggle,
  });

  // The bar hears of the "+" when its data changes; a pick runs this
  // render's handlers.
  const latest = useRef({ state, choose, toggle });
  useLayoutEffect(() => {
    latest.current = { state, choose, toggle };
  });
  const onAddMenu = composerBar?.onAddMenu;
  const cloudPickerOpen = cloudPickerProps?.isOpen === true;
  const reported = onAddMenu
    ? JSON.stringify([state, isProcessing, disabled, cloudPickerOpen])
    : "";
  useEffect(() => {
    if (!onAddMenu) return;
    const add: ChatInputAddMenuForBar = {
      menu: latest.current.state,
      entries: describeAddMenu(latest.current.state),
      busy: isProcessing,
      disabled,
      dialogOpen: cloudPickerOpen,
      choose: (itemId) => latest.current.choose(itemId),
      toggle: (itemId, on) => latest.current.toggle(itemId, on),
    };
    onAddMenu(add);
    // `reported` is the data, read from `latest`; the handlers are read when
    // a pick runs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onAddMenu, reported]);
  useEffect(() => () => onAddMenu?.(null), [onAddMenu]);

  return (
    <>
      <ChatInputAddMenu
        triggerOverlay={
          canUpload && (
            <div {...dropzoneRootProps({ className: "contents" })}>
              <input
                {...dropzoneInputProps({ style: OVER_THE_TRIGGER })}
                // A host app's file menu grows from it, unless its composer
                // bar draws the "+" (`installShellFileInputs`).
                {...(composerBar?.active ? {} : { [FILE_MENU_ANCHOR]: "" })}
                // The menu's own row uploads; the "+" keeps its own label.
                aria-hidden="true"
                aria-label={t({
                  id: "fileUpload.disk.ariaLabel",
                  message: "Upload files from disk",
                })}
              />
            </div>
          )
        }
        fileSources={sourceRows}
        tools={tools}
        extraSections={extraSections.length > 0 ? extraSections : undefined}
        extraContent={
          ExtraContent
            ? ({ close }) => (
                <ExtraContent
                  onSelectFiles={onSelectFiles}
                  onClose={close}
                  disabled={disabled}
                  uploadDisabled={uploadDisabled}
                  isProcessing={isProcessing}
                />
              )
            : undefined
        }
        isProcessing={isProcessing}
        selectedToolCount={selectedToolCount}
        disabled={disabled}
        nativeMenu={nativeMenu}
      />

      {canUpload && cloudPickerProps && (
        <CloudFilePickerModal {...cloudPickerProps} />
      )}
    </>
  );
}
