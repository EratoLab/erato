import { waitingForConnectionText } from "@erato/frontend/library";

/**
 * The note on an answer's thinking placeholder, as the web shows it: while
 * the send waits for the network to go again, that; else what the host is
 * still preparing. Only the newest answer's placeholder carries one.
 */
export function placeholderContext(
  messageId: string,
  pendingLabel: string | null,
  waitingForNetwork: boolean,
): string | null {
  if (!messageId.startsWith("temp-assistant-")) return null;
  if (waitingForNetwork) return waitingForConnectionText();
  return pendingLabel;
}
