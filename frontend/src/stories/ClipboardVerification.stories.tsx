import { useEffect, useRef, useState } from "react";

import stories from "./ChatInput.stories";
import { ChatInput } from "../components/ui/Chat/ChatInput";

export default { ...stories, title: "UI/ClipboardVerification" };

function ClipboardTestWindow() {
  const [session, setSession] = useState(() => globalThis.crypto.randomUUID());
  const urls = useRef<string[]>([]);
  useEffect(() => {
    const activeUrls = urls.current;
    return () =>
      activeUrls.splice(0).forEach((url) => URL.revokeObjectURL(url));
  }, [session]);
  return (
    <div className="space-y-4">
      <ChatInput
        key={session}
        chatId={session}
        onSendMessage={() => {}}
        uploadFiles={async (files) =>
          files.map((file) => {
            const url = URL.createObjectURL(file);
            urls.current.push(url);
            return {
              id: globalThis.crypto.randomUUID(),
              filename: file.name,
              download_url: url,
              file_capability: {
                id: file.type.startsWith("image/") ? "image" : "other",
                extensions: [],
                mime_types: [file.type],
                operations: [],
              },
              is_sharepoint_file: false,
              file_contents_unavailable_missing_permissions: false,
            };
          })
        }
      />
      <button
        type="button"
        className="rounded border border-current px-4 py-2 text-theme-fg-primary"
        onClick={() => setSession(globalThis.crypto.randomUUID())}
      >
        Clear
      </button>
    </div>
  );
}

export const Composer = { render: () => <ClipboardTestWindow /> };
