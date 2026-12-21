import {
  installAudioCaptureAccessPolicy,
  toast,
  saveComposeDraftForReload,
} from "@erato/frontend/library";
import { t } from "@lingui/core/macro";
import { createContext, useContext, useEffect, useState } from "react";

import {
  createOfficeAudioAccess,
  isOfficeAudioCaptureSupported,
} from "./officeAudioAccess";
import { activateHostLocale } from "../utils/activateHostLocale";
import { detectExchangeOnPrem } from "../utils/detectExchangeOnPrem";
import { officeRuntimePath } from "../utils/officeRuntimePath";

interface MailboxUser {
  emailAddress: string;
  displayName: string;
  accountType: string;
}

interface OfficeContextValue {
  isReady: boolean;
  host: string | null;
  platform: string | null;
  mailboxUser: MailboxUser | null;
  /** Whether audio capture is enabled by the Office host policy. */
  supportsAudioCapture: boolean;
  /**
   * True when the task pane only follows mail navigation while pinned AND a
   * pin control actually exists. New Outlook on Mac never delivers
   * `ItemChanged` to an unpinned pane (office-js #5575), so pinning is the
   * only tracking mechanism there. The Exchange SE manifest also opts into
   * pinning, but the on-prem hint stays disabled until the pin control is
   * verified on supported clients. Windows/OWA panes track without pinning.
   */
  itemTrackingRequiresPin: boolean;
}

const OfficeContext = createContext<OfficeContextValue>({
  isReady: false,
  host: null,
  platform: null,
  mailboxUser: null,
  supportsAudioCapture: false,
  itemTrackingRequiresPin: false,
});

let officeJsPromise: Promise<void> | null = null;

function loadRuntimeScript(filename: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = `${import.meta.env.BASE_URL}${officeRuntimePath}/${filename}`;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error(`Failed to load ${filename}`));
    document.head.appendChild(script);
  });
}

// Microsoft Ajax replaces these with versions that ignore a start position.
const AJAX_STRING_METHODS = [
  "startsWith",
  "endsWith",
  "trim",
  "trimStart",
  "trimEnd",
] as const;

function loadMicrosoftAjax(): Promise<void> {
  const native = AJAX_STRING_METHODS.map(
    (name) => [name, String.prototype[name]] as const,
  );
  return loadRuntimeScript("microsoftajax.js").then(() => {
    for (const [name, method] of native) {
      Object.defineProperty(String.prototype, name, { value: method });
    }
  });
}

export function loadOfficeJs(): Promise<void> {
  if (officeJsPromise) return officeJsPromise;
  if (typeof Office !== "undefined" && typeof Office.onReady === "function") {
    return Promise.resolve();
  }

  // Older Office builds (2016 MSI, older classic Outlook) fetch Microsoft Ajax
  // from a public CDN unless it is already there when Office.js starts.
  const { Sys } = window as Window & {
    Sys?: { Serialization?: { JavaScriptSerializer?: unknown } };
  };
  const ajaxReady = Sys?.Serialization?.JavaScriptSerializer
    ? Promise.resolve()
    : loadMicrosoftAjax();
  officeJsPromise = ajaxReady.then(() => loadRuntimeScript("office.js"));
  return officeJsPromise;
}

export function useOffice() {
  return useContext(OfficeContext);
}

export function OfficeProvider({ children }: { children: React.ReactNode }) {
  const [context, setContext] = useState<OfficeContextValue>({
    isReady: false,
    host: null,
    platform: null,
    mailboxUser: null,
    supportsAudioCapture: false,
    itemTrackingRequiresPin: false,
  });

  useEffect(() => {
    let disposed = false;
    let disposeAudioAccess: (() => void) | undefined;
    void loadOfficeJs()
      .then(() => {
        return Office.onReady().then(async (info) => {
          const host = info.host ? String(info.host) : null;
          const platform = info.platform ? String(info.platform) : null;

          // Children render in the host's language from their first paint.
          let displayLanguage: string | null = null;
          try {
            displayLanguage = Office.context.displayLanguage;
          } catch (error) {
            console.warn("Failed to read Office displayLanguage", error);
          }
          await activateHostLocale(displayLanguage);

          let mailboxUser: MailboxUser | null = null;
          if (host === "Outlook") {
            try {
              const profile = Office.context.mailbox.userProfile;
              mailboxUser = {
                emailAddress: profile.emailAddress,
                displayName: profile.displayName,
                accountType: profile.accountType,
              };
            } catch (error) {
              console.warn("Failed to read mailbox userProfile", error);
            }
          }

          if (disposed) return;
          const supportsAudioCapture = isOfficeAudioCaptureSupported();
          disposeAudioAccess = installAudioCaptureAccessPolicy(
            createOfficeAudioAccess({
              host,
              supported: supportsAudioCapture,
              beforeReload: () => {
                try {
                  // The draft keeper installed in main.tsx brings it back.
                  saveComposeDraftForReload();
                } catch (error) {
                  // Sticky, and every microphone click retries the reload.
                  toast.error({
                    dedupeKey: "office-audio-reload",
                    title:
                      error instanceof Error &&
                      error.name === "ComposeReloadBlockedError"
                        ? t({
                            id: "officeAddin.audio.pendingAttachments",
                            message:
                              "Microphone access needs a reload. Finish uploading and send or remove staged attachments, then try again.",
                          })
                        : t({
                            id: "officeAddin.audio.draftSaveFailed",
                            message:
                              "Your draft could not be saved for the microphone permission reload. Please send your draft and try again.",
                          }),
                  });
                  throw error;
                }
              },
            }),
          );
          setContext({
            isReady: true,
            host,
            platform,
            mailboxUser,
            supportsAudioCapture,
            itemTrackingRequiresPin:
              platform === "Mac" && !detectExchangeOnPrem(),
          });
        });
      })
      .catch(() => {
        if (disposed) return;
        disposeAudioAccess = installAudioCaptureAccessPolicy(
          createOfficeAudioAccess({
            host: null,
            supported: false,
            beforeReload: () => {},
          }),
        );
        setContext({
          isReady: true,
          host: null,
          platform: null,
          mailboxUser: null,
          supportsAudioCapture: isOfficeAudioCaptureSupported(),
          itemTrackingRequiresPin: false,
        });
      });
    return () => {
      disposed = true;
      disposeAudioAccess?.();
    };
  }, []);

  if (!context.isReady) {
    return (
      <div className="office-shell office-shell--centered">
        <p className="office-status">
          {t({
            id: "officeAddin.office.loading",
            message: "Loading Office Add-in...",
          })}
        </p>
      </div>
    );
  }

  return (
    <OfficeContext.Provider value={context}>{children}</OfficeContext.Provider>
  );
}
