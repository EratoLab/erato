import {
  officeDocumentUrl,
  readLiveOfficeDocumentUrl,
} from "../../utils/officeDocumentUrl";

/** Document identity stays in pane memory; do not persist tracking IDs into the DOCX. */

/** Mint once per pane load; minting per send would invalidate earlier cards. */
export function resolveWordDocumentIdentity(): string {
  return (
    officeDocumentUrl() ?? `pane-session:${globalThis.crypto.randomUUID()}`
  );
}

let paneIdentity: string | null = null;

/** The pane's identity, shared by the session controller and the chat host. */
export function getWordDocumentIdentity(): string {
  paneIdentity ??= resolveWordDocumentIdentity();
  return paneIdentity;
}

export function resetWordDocumentIdentityForTests(): void {
  paneIdentity = null;
}

export const readLiveWordDocumentUrl = readLiveOfficeDocumentUrl;

/** Use the URL filename: properties.title is optional metadata. Local paths may use either separator. */
export function resolveWordDocumentName(): string {
  const url = officeDocumentUrl();
  if (url === null) return "";
  const withoutQuery = url.split(/[?#]/, 1)[0] ?? url;
  const lastSegment = withoutQuery.split(/[/\\]/).pop() ?? "";
  try {
    return decodeURIComponent(lastSegment);
  } catch {
    // A stray "%" in a local file name makes decodeURIComponent throw.
    return lastSegment;
  }
}
