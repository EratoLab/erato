import { callOfficeAsync } from "./officeAsync";

const LIVE_URL_TIMEOUT_MS = 2000;

interface OfficeDocumentLike {
  url?: string | null;
  getFilePropertiesAsync?: (
    callback: (result: Office.AsyncResult<Office.FileProperties>) => void,
  ) => void;
}

function officeDocument(): OfficeDocumentLike | undefined {
  return (
    globalThis as {
      Office?: { context?: { document?: OfficeDocumentLike } };
    }
  ).Office?.context?.document;
}

/** The open document's URL when the pane loaded; null for one never saved. */
export function officeDocumentUrl(): string | null {
  const url = officeDocument()?.url;
  return typeof url === "string" && url.length > 0 ? url : null;
}

/** `document.url` is fixed at pane load; the file properties also see a later save. */
export async function readLiveOfficeDocumentUrl(): Promise<string | null> {
  const document = officeDocument();
  const getFileProperties = document?.getFilePropertiesAsync;
  if (typeof getFileProperties === "function") {
    try {
      const properties = await callOfficeAsync<Office.FileProperties>(
        (callback) => getFileProperties.call(document, callback),
        { timeoutMs: LIVE_URL_TIMEOUT_MS },
      );
      const url = (properties as { url?: unknown } | null)?.url;
      if (typeof url === "string" && url.length > 0) return url;
    } catch {
      // Hosts without file properties still report the load-time URL.
    }
  }
  return officeDocumentUrl();
}
