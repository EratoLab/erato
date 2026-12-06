import type { ChatReasoningEffort } from "@/hooks/chat/useChatReasoningEffort";
import type { ChatModel } from "@/lib/generated/v1betaApi/v1betaApiSchemas";

export interface ChatTopLeftAccessoryProps {
  availableModels: ChatModel[];
  selectedModel: ChatModel | null;
  onModelChange: (model: ChatModel) => void;
  isModelSelectionReady: boolean;
  /**
   * The selected model's reasoning effort, for `ModelSelector`'s
   * `reasoningEffort`. The composer hides its own picker while this point is
   * overridden, so an accessory that draws the models offers the levels too.
   * Passed from shared surface minor 35 on.
   */
  reasoningEffort?: ChatReasoningEffort;
}
