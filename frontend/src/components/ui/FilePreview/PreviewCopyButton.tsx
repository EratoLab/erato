import { PasteClipboard } from "iconoir-react";
import { useState } from "react";

import { Button } from "@/components/ui/Controls/Button";

export function PreviewCopyButton({
  label,
  errorMessage,
  copy,
}: {
  label: string;
  errorMessage: string;
  copy: () => Promise<boolean>;
}) {
  const [failed, setFailed] = useState(false);

  return (
    <div className="flex items-center justify-end gap-2">
      {failed && (
        <span role="alert" className="text-sm text-theme-fg-secondary">
          {errorMessage}
        </span>
      )}
      <Button
        variant="secondary"
        icon={<PasteClipboard className="size-4" />}
        onClick={() => {
          void copy().then((success) => setFailed(!success));
        }}
      >
        {label}
      </Button>
    </div>
  );
}
