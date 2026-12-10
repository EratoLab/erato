import { useSpotlightActions } from "@/lib/shell/spotlightActions/useSpotlightActions";
import { useOptionalChatSession } from "@/providers/ChatProvider";
import { useOptionalFeatureConfig } from "@/providers/FeatureConfigProvider";

import type { SpotlightFeatures } from "@/lib/shell/spotlightActions/describeSpotlightActions";

/**
 * Mounted with the app's layout, inside the chat: offers in the phone's
 * search the starts the server has switched on, and opens what the person
 * chooses there.
 */
export function ShellSpotlightActions() {
  const config = useOptionalFeatureConfig();
  const session = useOptionalChatSession();
  const features: SpotlightFeatures = {
    voice: Boolean(config?.audioConversational.enabled),
    dictate: Boolean(config?.audioDictation.enabled),
    transcribe: Boolean(config?.audioTranscription.enabled),
  };
  useSpotlightActions({
    features,
    openNewChat: () => session?.createNewChat(),
  });
  return null;
}
