/** The initials an avatar without a picture shows for a person. */
export function personInitials(name?: string | null): string {
  if (!name) return "E";
  const parts = name.split(" ");
  return `${parts[0][0]}${parts[1] ? parts[1][0] : ""}`.toUpperCase();
}
