import { t } from "@lingui/core/macro";

import { useFileUploadStore } from "@/hooks/files/useFileUploadStore";
import { useConnectivityStatus } from "@/lib/connectivity/useConnectivityStatus";
import { useComposerNotice } from "@/lib/shell/composer/composerNotices";

import { Alert } from "../Alert";

import type React from "react";

export const ConnectionWarning: React.FC = () => {
  const status = useConnectivityStatus();
  const uploadWaiting = useFileUploadStore(
    (state) => state.isWaitingForNetwork,
  );
  const shown = status === "offline" || uploadWaiting;
  const text = uploadWaiting
    ? t({
        id: "upload.waitingForNetwork",
        message:
          "Waiting for the network. The upload continues once the connection is back.",
      })
    : t({
        id: "chat.connection.lost",
        message: "Connection lost. Reconnecting…",
      });
  useComposerNotice(
    "connection",
    shown ? { id: "connection", tone: "warning", text } : null,
  );
  if (!shown) {
    return null;
  }
  return (
    <Alert
      type="warning"
      geometryVariant="message"
      role="status"
      data-testid="connection-warning"
    >
      {text}
    </Alert>
  );
};
