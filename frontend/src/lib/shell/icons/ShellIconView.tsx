import { ResolvedIcon } from "@/components/ui/icons/ResolvedIcon";

import { SHELL_ICONS } from "./iconDrawings";

import type { ShellIcon } from "./shellIcon";

/** The page's drawing of an icon a description names. */
export function ShellIconView({
  icon,
  className = "size-4",
}: {
  icon: ShellIcon;
  className?: string;
}) {
  if ("iconId" in icon) {
    return (
      <ResolvedIcon
        iconId={icon.iconId}
        fallbackIcon={icon.fallback && SHELL_ICONS[icon.fallback]}
        className={className}
      />
    );
  }
  const Icon = SHELL_ICONS[icon.name];
  return <Icon className={className} />;
}
