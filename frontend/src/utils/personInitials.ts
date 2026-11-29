/**
 * The initials an avatar without a picture shows for a person: the first
 * letters of the first two names. None without a name, so nothing stands
 * for the person that is not theirs.
 */
export function personInitials(name?: string | null): string | undefined {
  const parts = (name ?? "").trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return undefined;
  const first = (part: string | undefined) => (part ? Array.from(part)[0] : "");
  return `${first(parts[0])}${first(parts[1])}`.toUpperCase();
}
