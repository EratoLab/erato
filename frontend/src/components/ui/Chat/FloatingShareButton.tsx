import clsx from "clsx";
import { useRef } from "react";

import { TOP_BAR_BUTTON_KIND } from "@/lib/shell/contract/topBarButtons";
import { useTopBarButton } from "@/lib/shell/topBar/useTopBarButtons";

import { Button } from "../Controls/Button";
import { ShareIcon } from "../icons";

/**
 * A chat's Share as a round button floating over its top, which a host app
 * may draw as its own glass button while this one keeps its place unseen.
 */
export function FloatingShareButton({
  label,
  shared,
  onShare,
}: {
  /** "Share", or "Shared" while the chat's link is live. */
  label: string;
  shared: boolean;
  onShare: () => void;
}) {
  const element = useRef<HTMLButtonElement>(null);
  const appDraws = useTopBarButton(TOP_BAR_BUTTON_KIND.share, element, {
    label,
    active: shared,
    onTap: onShare,
  });

  return (
    <Button
      ref={element}
      variant="secondary"
      size="sm"
      geometry="icon"
      className={clsx(
        "floating-control-skin relative border",
        appDraws && "invisible",
      )}
      // A shared chat's link is live: the glyph takes the accent, as the
      // word "Shared" did.
      iconClassName={shared ? "text-theme-fg-accent" : undefined}
      icon={<ShareIcon />}
      aria-label={label}
      title={label}
      data-ui="chat-share-button"
      onClick={onShare}
    />
  );
}
