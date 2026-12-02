import {
  ChatInput,
  type AssistantMention,
  type ReasoningEfforts,
  type ChatInputControlsHandle,
  type ChatModel,
  type ComposerContextItem,
  type ComposerMode,
  type ComposerNotice,
  type ComposerSizeLimit,
  type DelegationRunMode,
  type FileType,
  type FileUploadItem,
} from "@erato/frontend/library";
import { forwardRef } from "react";

export interface AddinChatInputCoreProps {
  onSendMessage: (
    message: string,
    inputFileIds?: string[],
    modelId?: string,
    selectedFacetIds?: string[],
    mentionedAssistants?: AssistantMention[],
    delegationRunMode?: DelegationRunMode,
    /**
     * Present only on the first send of a new chat whose writes the user
     * turned off beforehand; every hop must hand it on or the chat row is
     * created with writes on while the switch shows off.
     */
    mcpWriteToolsEnabled?: boolean,
    /** Likewise for the servers switched off before the chat existed. */
    disabledMcpServerIds?: string[],
    /** And for the single tools (`server/tool`) switched off beforehand. */
    disabledMcpTools?: string[],
    reasoningEfforts?: ReasoningEfforts,
  ) => void;
  handleFileAttachments?: (files: FileUploadItem[]) => void;
  isLoading?: boolean;
  disabled?: boolean;
  acceptedFileTypes?: FileType[];
  onFilePreview?: (file: FileUploadItem) => void;
  chatId?: string | null;
  assistantId?: string;
  initialModel?: ChatModel | null;
  initialSelectedFacetIds?: string[];
  onFacetSelectionChange?: (selectedFacetIds: string[]) => void;
  uploadFiles?: (files: File[]) => Promise<FileUploadItem[] | undefined>;
  uploadError?: Error | string | null;
  sizeLimitExceeded?: ComposerSizeLimit | null;
  maxFiles?: number;
  controlledAvailableModels?: ChatModel[];
  controlledSelectedModel?: ChatModel | null;
  onControlledSelectedModelChange?: (model: ChatModel) => void;
  controlledIsModelSelectionReady?: boolean;
  /**
   * Set by a host whose own action proposals the per-chat write switch
   * pauses too, so the switch's description names them. The neutral
   * composer leaves it unset: it proposes no actions of its own.
   */
  pausesHostActionsWhenWritesOff?: boolean;
  /**
   * The host's context chips, built from its send resolver so a chip never
   * says "included" when nothing goes out (ARCHITECTURE "Composer context").
   * Pass a memoized array.
   */
  contextItems?: ComposerContextItem[];
  /** Modes the next send runs in, from the same resolver; drawn next to "+". */
  composerModes?: ComposerMode[];
  /**
   * One-off send prompts, from the host's own send flow; pass `null` when
   * there is none so the notice's live regions stay mounted.
   */
  composerNotice?: ComposerNotice | null;
  /**
   * The files the next send carries, after every change and before paint, for
   * a host whose chips stand for some of them. Pass a stable callback.
   */
  onStagedFilesChange?: (files: FileUploadItem[]) => void;
}

/** Generic add-in composer. Hosts add their context chips and action facets. */
export const AddinChatInputCore = forwardRef<
  ChatInputControlsHandle,
  AddinChatInputCoreProps
>(function AddinChatInputCore(props, ref) {
  return (
    <ChatInput
      ref={ref}
      className="p-2 sm:p-4"
      showControls={true}
      showFileTypes={true}
      {...props}
    />
  );
});
