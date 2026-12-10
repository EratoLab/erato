/**
 * Server-Sent Events (SSE) client utility
 *
 * This utility provides a wrapper around the EventSource API to handle SSE connections
 * with support for custom headers and event handling.
 *
 * Note: The native EventSource API doesn't support custom headers.
 */

import { mergeApiAuthHeaders } from "@/auth/apiRequestAuth";
import {
  fetchWithAuthRecovery,
  isStillSignedIn,
  SignedOutError,
} from "@/auth/authRecovery";
import {
  connectivity,
  isNetworkFailure,
  markNetworkFailure,
  markStalledStream,
} from "@/lib/connectivity/connectivity";
import { sendWhenOnline } from "@/lib/connectivity/sendWhenOnline";
import { FrontendRequestError, sanitizeHeaders } from "@/utils/errorReport";

import { createLogger } from "../debugLogger";

// SSE event interface
export interface SSEEvent {
  data: string;
  type: string;
  id?: string;
}

// Options for SSE connection
export interface SSEOptions {
  headers?: Record<string, string>;
  onMessage?: (event: SSEEvent) => void;
  onError?: (error: Error | Event) => void;
  onOpen?: () => void;
  onClose?: () => void;
  method?: "GET" | "POST"; // HTTP method to use
  body?: string; // Request body for POST requests
  /**
   * Treat the stream as dead when no bytes arrive for this long. Only for
   * endpoints that send keep-alives more often than this; a connection that
   * dropped without closing otherwise never errors.
   */
  idleTimeoutMs?: number;
  /**
   * Treat the request as dead when the response has not started after this
   * long. Only for endpoints that answer right away.
   */
  connectTimeoutMs?: number;
  /**
   * Send the same request again when it got no answer: the fetch failed, a
   * gateway answered in the server's place (502, 504, a 503 page), or the
   * stream broke or stalled before it ended. Each resend waits until the
   * server is reachable and carries `X-Erato-Resend: <n>`. Every other answer
   * goes to `onError`.
   */
  resend?: {
    /**
     * Asked when a send fails and again right before each resend goes out;
     * false hands the last failure to onError as today.
     */
    mayResend: () => boolean;
    /** true while waiting for the network before a resend, false when it goes on or gives up. */
    onWaitingForNetwork?: (waiting: boolean) => void;
    /**
     * true when a failed send is about to be sent again, false once the
     * connection settles: the stream ended, the resends gave up, or it was
     * aborted.
     */
    onResending?: (active: boolean) => void;
  };
}

/** Tries in all for a request with `resend`, the first send included. */
export const RESEND_MAX_ATTEMPTS = 5;

/** Counts the resends of a request (1, 2, …); the first send has none. */
export const RESEND_HEADER = "X-Erato-Resend";

const logger = createLogger("NETWORK", "SSE_CLIENT");

const isAbortError = (error: unknown) =>
  error instanceof Error && error.name === "AbortError";

/**
 * A gateway's error page in place of the server's answer: the request may
 * never have reached the server, so it counts as no answer. Our server's own
 * 503 (plain text or JSON) is an answer.
 */
const isGatewayAnswer = (error: unknown) => {
  const response = error instanceof FrontendRequestError && error.response;
  if (!response) return false;
  const { status, body = "", headers } = response;
  const isPage =
    body.trim().startsWith("<") ||
    (headers?.["content-type"] ?? "").includes("html");
  return status === 502 || status === 504 || (status === 503 && isPage);
};

const gotNoAnswer = (error: unknown) =>
  isNetworkFailure(error) || isGatewayAnswer(error);

const getResponseContext = (response: Response, body?: string) => ({
  status: response.status,
  statusText: response.statusText,
  headers: sanitizeHeaders(response.headers),
  body,
});

/**
 * Creates an SSE connection to the specified URL
 *
 * @param url The URL to connect to
 * @param options Configuration options including headers and event handlers
 * @returns A cleanup function to close the connection
 */
export function createSSEConnection(url: string, options: SSEOptions = {}) {
  const {
    onMessage,
    onError,
    onOpen,
    onClose,
    headers = {},
    method = "GET",
    body,
    idleTimeoutMs,
    connectTimeoutMs,
    resend,
  } = options;

  const effectiveHeaders = mergeApiAuthHeaders({
    ...(method === "POST" && { "Content-Type": "application/json" }),
    ...headers,
  });

  logger.log(`Creating ${method} connection to: ${url}`);

  let abortController: AbortController | null = null;
  let isConnected = false;
  let isClosed = false;
  let resending = false;
  const setResending = (active: boolean) => {
    if (resending === active) return;
    resending = active;
    resend?.onResending?.(active);
  };
  // Set when the caller's own handler threw: its bug, not a lost connection.
  let callerThrew = false;
  // Read through a call, like isStalled.
  const didCallerThrow = () => callerThrew;
  const callCaller = (handler: () => void) => {
    try {
      handler();
    } catch (error) {
      callerThrew = true;
      throw error;
    }
  };

  const closeOnce = () => {
    if (isClosed) {
      return;
    }
    isClosed = true;
    callCaller(() => onClose?.());
  };

  // For GET requests, use the native EventSource
  if (
    method === "GET" &&
    typeof EventSource !== "undefined" &&
    Object.keys(effectiveHeaders).length === 0
  ) {
    logger.log("Using native EventSource for GET");
    // Create URL with query params if there's a body for GET
    const requestUrl = body
      ? `${url}?${new URLSearchParams({ data: body }).toString()}`
      : url;

    const eventSource = new EventSource(requestUrl);

    eventSource.onopen = () => {
      logger.log("Native EventSource connection opened");
      isConnected = true;
      onOpen?.();
    };

    eventSource.onerror = (event: Event) => {
      logger.log("Native EventSource error:", event);
      isConnected = false;
      onError?.(
        new FrontendRequestError("SSE connection error", {
          method,
          url: requestUrl,
          body,
        }),
      );
    };

    eventSource.onmessage = (event: MessageEvent) => {
      if (onMessage && event.data) {
        const sseEvent: SSEEvent = {
          data: event.data,
          type: event.type || "message",
          id: event.lastEventId,
        };

        onMessage(sseEvent);
      }
    };

    // Return cleanup function
    return () => {
      if (isConnected) {
        logger.log("Closing native EventSource connection");
        eventSource.close();
        isConnected = false;
        closeOnce();
      }
    };
  }

  // For POST requests or environments without EventSource, use fetch
  logger.log("Using fetch-based approach for", method);
  abortController = new AbortController();
  const { signal } = abortController;
  // Each send has its own signal, ended by the caller's abort or a stall, so
  // a stalled send can be given up and the request sent again.
  let attempt = new AbortController();
  let stalled = false;
  // Read through a call: the flag is set from a timer, which flow analysis
  // can't see.
  const isStalled = () => stalled;
  let idleTimer: ReturnType<typeof setTimeout> | null = null;
  const clearIdleTimer = () => {
    if (idleTimer !== null) {
      clearTimeout(idleTimer);
      idleTimer = null;
    }
  };
  const armStallTimer = (timeoutMs: number | undefined) => {
    if (!timeoutMs) {
      return;
    }
    clearIdleTimer();
    idleTimer = setTimeout(() => {
      logger.log(
        `Nothing received for ${timeoutMs}ms, treating stream as dead`,
      );
      stalled = true;
      attempt.abort();
    }, timeoutMs);
  };
  const armIdleTimer = () => armStallTimer(idleTimeoutMs);

  // Async generator over the stream reader
  async function* streamAsyncIterator(
    reader: ReadableStreamDefaultReader<Uint8Array>,
  ) {
    try {
      let result = await reader.read();
      while (!result.done) {
        yield result.value;
        result = await reader.read();
      }
    } finally {
      reader.releaseLock();
    }
  }

  // Function to parse SSE stream from fetch
  const readSSEStream = async (
    stream: ReadableStream<Uint8Array>,
    attemptSignal: AbortSignal,
  ) => {
    let buffer = "";
    const decoder = new TextDecoder();
    const reader = stream.getReader();

    try {
      logger.log("Stream connected, starting to read using async generator");
      isConnected = true;
      callCaller(() => onOpen?.());
      armIdleTimer();

      for await (const value of streamAsyncIterator(reader)) {
        armIdleTimer();
        const chunk = decoder.decode(value, { stream: true });
        buffer += chunk;

        // Process any complete events in the buffer
        const lines = buffer.split("\n\n");

        // Last element might be incomplete, so keep it in the buffer
        buffer = lines.pop() ?? "";

        if (lines.length > 0) {
          logger.log(`Received ${lines.length} events`);
        }

        for (const block of lines) {
          if (block.trim() === "") continue;

          const eventDataLines: string[] = [];
          let eventType = "message";
          let eventId: string | undefined;

          for (const rawLine of block.split("\n")) {
            const parsedLine = rawLine.replace(/\r$/, "");
            if (parsedLine === "" || parsedLine.startsWith(":")) {
              continue;
            }

            const colonIndex = parsedLine.indexOf(":");
            const field =
              colonIndex === -1
                ? parsedLine.trim()
                : parsedLine.slice(0, colonIndex).trim();
            const rawValue =
              colonIndex === -1 ? "" : parsedLine.slice(colonIndex + 1);
            const value = rawValue.startsWith(" ")
              ? rawValue.slice(1)
              : rawValue;

            if (field === "data") {
              eventDataLines.push(value);
            } else if (field === "event" && value) {
              eventType = value;
            } else if (field === "id") {
              eventId = value;
            }
          }

          const eventData: SSEEvent = {
            data: eventDataLines.join("\n"),
            type: eventType,
            id: eventId,
          };

          // Only invoke callback if we have valid data
          if (eventData.data && eventData.data.trim() !== "") {
            callCaller(() => onMessage?.(eventData));
          } else {
            logger.log("Skipping event with empty data");
          }
        }
      }
      // Generator finishes when stream ends, reader lock released in generator's finally
      logger.log("Stream ended (async generator)");
      clearIdleTimer();
      isConnected = false;
      closeOnce();
    } catch (err) {
      clearIdleTimer();
      if (isStalled()) {
        throw err;
      }
      if (attemptSignal.aborted || isAbortError(err)) {
        logger.log("Stream aborted");
        isConnected = false;
        closeOnce();
        return;
      }

      // Let the fetch-level handler attach request and response context.
      throw err;
    }
  };

  // One send of the request: resolves when the stream ends or is aborted,
  // rejects with the error for onError. `resendNumber` marks a resend.
  const sendOnce = async (resendNumber?: number) => {
    const resendHeaders: Record<string, string> = resendNumber
      ? { [RESEND_HEADER]: String(resendNumber) }
      : {};
    const requestContext = {
      method,
      url,
      headers: sanitizeHeaders({ ...effectiveHeaders, ...resendHeaders }),
      body: method === "POST" ? body : undefined,
    };
    let response: Response | undefined;
    const current = new AbortController();
    attempt = current;
    stalled = false;
    callerThrew = false;
    const attemptSignal = current.signal;
    const endAttempt = () => current.abort(signal.reason);
    signal.addEventListener("abort", endAttempt, { once: true });

    try {
      logger.log(`Initiating ${method} fetch request`);

      // Add a guard to check if already aborted
      if (signal.aborted) {
        logger.log("Request already aborted before fetch");
        return;
      }

      // Built fresh per attempt so an auth-recovery retry picks up the
      // refreshed session cookie / Authorization header.
      const buildInit = (): RequestInit => ({
        method,
        headers: mergeApiAuthHeaders({
          ...(method === "POST" && { "Content-Type": "application/json" }),
          ...headers,
          ...resendHeaders,
        }),
        body: method === "POST" ? body : undefined,
        signal: attemptSignal,
        // SSE needs these options
        cache: "no-store",
        credentials: "same-origin",
      });

      // Turned away as signed out at connect time (the proxy rejected the request before it reached
      // the backend/stream): recover the session and reopen ONCE. Safe to replay — nothing was
      // processed. No-op for the web app, which registers no recovery handler.
      // The connect timeout covers each send, not the session renewal between them.
      const send = async () => {
        armStallTimer(connectTimeoutMs);
        try {
          return await fetch(url, buildInit());
        } finally {
          clearIdleTimer();
        }
      };
      response = await fetchWithAuthRecovery(send, "sse-signed-out");
      connectivity.reportNetworkSuccess();

      if (!response.ok) {
        // Read the body so the caller can surface the validation reason
        // (e.g. action-facet arg size). Falls back to status text when the
        // server returns an empty body.
        let bodyText = "";
        try {
          bodyText = await response.text();
        } catch {
          // ignore — fall through to status text
        }
        const trimmedBody = bodyText.trim();
        // A sign-in gate or a proxy answers with a whole HTML page, which
        // would otherwise show up as the error text.
        const isPage =
          trimmedBody.startsWith("<") ||
          (response.headers.get("content-type") ?? "").includes("html");
        const detail =
          trimmedBody.length > 0 && !isPage
            ? trimmedBody
            : `${response.status} ${response.statusText}`.trim();
        const errorMsg = `SSE request failed: ${detail}`;
        logger.log("Fetch error:", errorMsg);
        throw new FrontendRequestError(
          errorMsg,
          requestContext,
          getResponseContext(response, bodyText),
        );
      }

      if (!response.body) {
        logger.log("Error: Response has no body");
        throw new FrontendRequestError(
          "Response has no body",
          requestContext,
          getResponseContext(response),
        );
      }

      // Check if connection was aborted while fetching
      if (attemptSignal.aborted) {
        logger.log("Connection aborted after fetch but before reading stream");
        return;
      }

      logger.log("Fetch successful, processing stream");
      // Read the stream using the updated function with the async generator
      await readSSEStream(response.body, attemptSignal); // Pass the stream directly
    } catch (err) {
      clearIdleTimer();
      if (!isStalled() && (attemptSignal.aborted || isAbortError(err))) {
        // This is just a normal abort, not an error
        logger.log("Request aborted");
        isConnected = false;
        closeOnce();
        return;
      }

      const cause = err instanceof Error ? err : new Error(String(err));
      const error =
        cause instanceof FrontendRequestError
          ? cause
          : new FrontendRequestError(
              isStalled() ? "SSE stream stalled" : cause.message,
              requestContext,
              response ? getResponseContext(response) : undefined,
              { cause },
            );
      // Our own FrontendRequestErrors carry an HTTP response; anything else
      // means the connection itself failed, before or during the stream.
      // With `resend`, a throw from the caller's handler is not that: it
      // must not be sent again. (Without it, it is reported as before.)
      if (
        !(cause instanceof FrontendRequestError) &&
        !(resend && didCallerThrow())
      ) {
        if (isStalled()) {
          markStalledStream(error);
        } else {
          markNetworkFailure(error);
        }
        connectivity.reportNetworkFailure();
      }
      logger.log("Fetch error:", error.message);
      isConnected = false;
      throw error;
    } finally {
      signal.removeEventListener("abort", endAttempt);
    }
  };

  // The first send goes out at once, as without `resend`; only a send that
  // got no answer waits for the server before the request goes out again.
  // Rejects with the last send's error, or SignedOutError.
  const sendWithResend = async ({
    mayResend,
    onWaitingForNetwork,
  }: NonNullable<SSEOptions["resend"]>) => {
    let lastError: unknown;
    try {
      await sendOnce();
      return;
    } catch (error) {
      if (signal.aborted || !gotNoAnswer(error) || !mayResend()) throw error;
      lastError = error;
    }
    setResending(true);
    let resends = 0;
    const resendOnce = async () => {
      // sendWhenOnline checks the sign-in before its own resends only.
      if (resends === 0 && !(await isStillSignedIn())) {
        throw new SignedOutError();
      }
      // Asked again after the wait: the caller may have given up meanwhile.
      // Not a network failure, so sendWhenOnline stops; ends with lastError.
      if (!mayResend()) throw new Error("Resend no longer wanted");
      resends += 1;
      try {
        await sendOnce(resends);
      } catch (error) {
        lastError = error;
        // sendWhenOnline sends again after a network failure only.
        throw isGatewayAnswer(error)
          ? markNetworkFailure(new Error("Gateway answered"))
          : error;
      }
    };
    try {
      await sendWhenOnline(resendOnce, {
        signal,
        onWaitingForNetwork,
        mayResend,
        maxAttempts: RESEND_MAX_ATTEMPTS - 1,
      });
    } catch (error) {
      // An abort is the caller's; it is handled below.
      if (error instanceof SignedOutError) throw error;
      throw lastError;
    } finally {
      setResending(false);
    }
  };

  // Execute the fetch request
  void (async () => {
    try {
      await (resend ? sendWithResend(resend) : sendOnce());
    } catch (err) {
      if (resend && signal.aborted) {
        logger.log("Request aborted");
        closeOnce();
        return;
      }
      onError?.(err as Error);
    }
  })();

  // Return cleanup function
  return () => {
    clearIdleTimer();
    if (abortController) {
      logger.log("Aborting fetch request");
      abortController.abort();
      abortController = null;
      isConnected = false;
      setResending(false);
      closeOnce();
    }
  };
}
