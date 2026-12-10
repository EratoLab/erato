import { afterEach, describe, expect, it, vi } from "vitest";

import { setAuthRecoveryHandler, SignedOutError } from "@/auth/authRecovery";
import { setIdToken } from "@/auth/tokenStore";
import {
  connectivity,
  isNetworkFailure,
  isStalledStream,
} from "@/lib/connectivity/connectivity";
import { NETWORK_WAIT_MS } from "@/lib/connectivity/sendWhenOnline";
import { FrontendRequestError } from "@/utils/errorReport";

import {
  createSSEConnection,
  RESEND_HEADER,
  RESEND_MAX_ATTEMPTS,
  type SSEEvent,
} from "./sseClient";

const makeStream = (chunks: string[]) => {
  const encoder = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    start(controller) {
      chunks.forEach((chunk) => controller.enqueue(encoder.encode(chunk)));
      controller.close();
    },
  });
};

const makeAbortablePendingStream = (signal: AbortSignal) =>
  new ReadableStream<Uint8Array>({
    start(controller) {
      signal.addEventListener(
        "abort",
        () => {
          controller.error(new DOMException("Aborted", "AbortError"));
        },
        { once: true },
      );
    },
  });

const waitForAsyncWork = async () => {
  await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
};

describe("sseClient fetch parser", () => {
  afterEach(() => {
    setIdToken(null);
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("parses multiline SSE data blocks with event and id", async () => {
    const onMessage = vi.fn();

    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        statusText: "OK",
        body: makeStream([
          "event: custom\nid: 42\ndata: first line\ndata: second line\n\n",
        ]),
      }),
    );

    createSSEConnection("/api/test", {
      method: "POST",
      onMessage,
      onError: vi.fn(),
      onClose: vi.fn(),
    });

    await waitForAsyncWork();

    expect(onMessage).toHaveBeenCalledTimes(1);
    expect(onMessage).toHaveBeenCalledWith({
      data: "first line\nsecond line",
      type: "custom",
      id: "42",
    });
  });

  it("fires onClose only once when stream ends and cleanup is called", async () => {
    const onClose = vi.fn();

    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        statusText: "OK",
        body: makeStream(["data: done\n\n"]),
      }),
    );

    const cleanup = createSSEConnection("/api/test", {
      method: "POST",
      onMessage: vi.fn(),
      onError: vi.fn(),
      onClose,
    });

    await waitForAsyncWork();
    cleanup();
    await waitForAsyncWork();

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("does not fire onError when cleanup aborts an active fetch stream", async () => {
    const onError = vi.fn();
    const onClose = vi.fn();

    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation((_url, init: RequestInit) =>
        Promise.resolve({
          ok: true,
          status: 200,
          statusText: "OK",
          body: makeAbortablePendingStream(init.signal as AbortSignal),
        }),
      ),
    );

    const cleanup = createSSEConnection("/api/test", {
      method: "POST",
      onMessage: vi.fn(),
      onError,
      onClose,
    });

    await waitForAsyncWork();
    cleanup();
    await waitForAsyncWork();

    expect(onError).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("injects bearer auth for fetch-based SSE requests", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      statusText: "OK",
      body: makeStream(["data: done\n\n"]),
    });

    setIdToken("test-id-token");
    vi.stubGlobal("fetch", fetchMock);

    createSSEConnection("/api/test", {
      method: "POST",
      onMessage: vi.fn(),
      onError: vi.fn(),
      onClose: vi.fn(),
    });

    await waitForAsyncWork();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][1]?.headers).toEqual({
      "Content-Type": "application/json",
      Authorization: "Bearer test-id-token",
    });
  });

  it("reopens once after the proxy's sign-in page, with the session renewed", async () => {
    const recover = vi.fn().mockResolvedValue(true);
    setAuthRecoveryHandler(recover);
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response("<html>sign in</html>", {
          status: 403,
          headers: { "content-type": "text/html; charset=utf-8" },
        }),
      )
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        statusText: "OK",
        body: makeStream(["data: done\n\n"]),
      });
    vi.stubGlobal("fetch", fetchMock);
    const onMessage = vi.fn();
    const onError = vi.fn();

    try {
      createSSEConnection("/api/v1beta/me/client-operations/stream", {
        method: "GET",
        headers: { Accept: "text/event-stream" },
        onMessage,
        onError,
        onClose: vi.fn(),
      });
      await waitForAsyncWork();
      await waitForAsyncWork();

      expect(recover).toHaveBeenCalledWith("sse-signed-out");
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(onMessage).toHaveBeenCalled();
      expect(onError).not.toHaveBeenCalled();
    } finally {
      setAuthRecoveryHandler(null);
    }
  });

  it("preserves request and response context for failed SSE requests", async () => {
    const onError = vi.fn();
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: false,
        status: 400,
        statusText: "Bad Request",
        headers: new Headers({ "content-type": "text/plain" }),
        text: vi.fn().mockResolvedValue("invalid stream request"),
      }),
    );
    setIdToken("secret-token");

    createSSEConnection("/api/test", {
      method: "POST",
      body: '{"message":"hello"}',
      onError,
    });

    await waitForAsyncWork();

    expect(onError).toHaveBeenCalledTimes(1);
    const error = onError.mock.calls[0][0];
    expect(error).toBeInstanceOf(FrontendRequestError);
    expect(error.request).toEqual({
      method: "POST",
      url: "/api/test",
      headers: {
        authorization: "<redacted>",
        "content-type": "application/json",
      },
      body: '{"message":"hello"}',
    });
    expect(error.response).toEqual({
      status: 400,
      statusText: "Bad Request",
      headers: { "content-type": "text/plain" },
      body: "invalid stream request",
    });
  });

  it.each([
    [
      "text/html; charset=utf-8",
      "<!DOCTYPE html><html><body>Bad gateway</body></html>",
    ],
    ["text/plain", "<html><body>Sign in</body></html>"],
  ])(
    "names the status, not the page, when a %s error page comes back",
    async (contentType, page) => {
      const onError = vi.fn();
      vi.stubGlobal(
        "fetch",
        vi.fn().mockResolvedValue({
          ok: false,
          status: 502,
          statusText: "Bad Gateway",
          headers: new Headers({ "content-type": contentType }),
          text: vi.fn().mockResolvedValue(page),
        }),
      );

      createSSEConnection("/api/test", { method: "POST", onError });
      await waitForAsyncWork();

      const error = onError.mock.calls[0][0] as FrontendRequestError;
      expect(error.message).toBe("SSE request failed: 502 Bad Gateway");
      expect(error.response?.body).toBe(page);
    },
  );

  it("uses the fetch-based SSE path for GET when auth headers are required", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      statusText: "OK",
      body: makeStream(["data: done\n\n"]),
    });
    const eventSourceSpy = vi.fn();

    setIdToken("test-id-token");
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal("EventSource", eventSourceSpy);

    createSSEConnection("/api/test", {
      method: "GET",
      onMessage: vi.fn(),
      onError: vi.fn(),
      onClose: vi.fn(),
    });

    await waitForAsyncWork();

    expect(eventSourceSpy).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][1]?.headers).toEqual({
      Authorization: "Bearer test-id-token",
    });
  });
});

describe("sseClient network failures", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  // A stream that delivers one chunk and then goes silent without closing,
  // like a connection that died on the way.
  const makeSilentStream = (signal: AbortSignal) =>
    new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode("data: hi\n\n"));
        signal.addEventListener(
          "abort",
          () => controller.error(new DOMException("Aborted", "AbortError")),
          { once: true },
        );
      },
    });

  it("reports a stream that goes silent past idleTimeoutMs as a network failure", async () => {
    vi.useFakeTimers();
    const failure = vi
      .spyOn(connectivity, "reportNetworkFailure")
      .mockImplementation(() => {});
    vi.spyOn(connectivity, "reportNetworkSuccess").mockImplementation(() => {});
    vi.stubGlobal(
      "fetch",
      vi.fn((_url: string, init: RequestInit) =>
        Promise.resolve({
          ok: true,
          status: 200,
          statusText: "OK",
          body: makeSilentStream(init.signal as AbortSignal),
        }),
      ),
    );
    const onError = vi.fn();
    const onClose = vi.fn();

    createSSEConnection("/api/test", {
      method: "POST",
      idleTimeoutMs: 20_000,
      onMessage: vi.fn(),
      onError,
      onClose,
    });

    await vi.advanceTimersByTimeAsync(19_000);
    expect(onError).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1_500);
    expect(onError).toHaveBeenCalledTimes(1);
    const error = onError.mock.calls[0][0] as Error;
    expect(error.message).toBe("SSE stream stalled");
    expect(isNetworkFailure(error)).toBe(true);
    expect(isStalledStream(error)).toBe(true);
    expect(failure).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
  });

  it("marks a request that never got a response", async () => {
    vi.spyOn(connectivity, "reportNetworkFailure").mockImplementation(() => {});
    vi.stubGlobal(
      "fetch",
      vi.fn().mockRejectedValue(new TypeError("Failed to fetch")),
    );
    const onError = vi.fn();

    createSSEConnection("/api/test", { method: "POST", onError });
    await waitForAsyncWork();

    expect(onError).toHaveBeenCalledTimes(1);
    expect(isNetworkFailure(onError.mock.calls[0][0])).toBe(true);
  });

  it("does not mark an HTTP error", async () => {
    const failure = vi
      .spyOn(connectivity, "reportNetworkFailure")
      .mockImplementation(() => {});
    vi.spyOn(connectivity, "reportNetworkSuccess").mockImplementation(() => {});
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: false,
        status: 409,
        statusText: "Conflict",
        headers: new Headers(),
        text: async () => "generation_running",
      }),
    );
    const onError = vi.fn();

    createSSEConnection("/api/test", { method: "POST", onError });
    await waitForAsyncWork();

    expect(onError).toHaveBeenCalledTimes(1);
    expect(isNetworkFailure(onError.mock.calls[0][0])).toBe(false);
    expect(failure).not.toHaveBeenCalled();
  });
  it("gives up on a request whose response never starts within connectTimeoutMs", async () => {
    vi.useFakeTimers();
    vi.spyOn(connectivity, "reportNetworkFailure").mockImplementation(() => {});
    vi.stubGlobal(
      "fetch",
      vi.fn(
        (_url: string, init: RequestInit) =>
          new Promise((_resolve, reject) => {
            init.signal?.addEventListener("abort", () =>
              reject(new DOMException("Aborted", "AbortError")),
            );
          }),
      ),
    );
    const onError = vi.fn();

    createSSEConnection("/api/test", {
      method: "POST",
      connectTimeoutMs: 20_000,
      onError,
    });
    await vi.advanceTimersByTimeAsync(20_000);

    expect(onError).toHaveBeenCalledTimes(1);
    expect(isStalledStream(onError.mock.calls[0][0])).toBe(true);
  });

  it("does not count a session renewal against connectTimeoutMs", async () => {
    vi.useFakeTimers();
    vi.spyOn(connectivity, "reportNetworkFailure").mockImplementation(() => {});
    vi.spyOn(connectivity, "reportNetworkSuccess").mockImplementation(() => {});
    const recover = vi.fn(
      () =>
        new Promise<boolean>((resolve) => {
          setTimeout(() => resolve(true), 25_000);
        }),
    );
    setAuthRecoveryHandler(recover);
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response("<html>sign in</html>", {
          status: 403,
          headers: { "content-type": "text/html" },
        }),
      )
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        statusText: "OK",
        body: makeStream(["data: done\n\n"]),
      });
    vi.stubGlobal("fetch", fetchMock);
    const onMessage = vi.fn();
    const onError = vi.fn();

    try {
      createSSEConnection("/api/test", {
        method: "POST",
        connectTimeoutMs: 20_000,
        onMessage,
        onError,
      });
      await vi.advanceTimersByTimeAsync(26_000);

      expect(recover).toHaveBeenCalledTimes(1);
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(onMessage).toHaveBeenCalled();
      expect(onError).not.toHaveBeenCalled();
    } finally {
      setAuthRecoveryHandler(null);
    }
  });
});

describe("sseClient resend", () => {
  let signedIn = true;

  afterEach(() => {
    signedIn = true;
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  const BODY = '{"message":"hello","client_id":"c-1"}';

  // The shared monitor, driven by the test: a failed send finds the server
  // unreachable, as the monitor's probe would.
  const fakeNetwork = () => {
    let status: "online" | "offline" = "online";
    const listeners = new Set<() => void>();
    const setStatus = (next: "online" | "offline") => {
      status = next;
      listeners.forEach((listener) => listener());
    };
    vi.spyOn(connectivity, "getStatus").mockImplementation(() => status);
    vi.spyOn(connectivity, "subscribe").mockImplementation((listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    });
    vi.spyOn(connectivity, "waitUntilOnline").mockImplementation(
      (signal) =>
        new Promise<void>((resolve, reject) => {
          const done = () => {
            listeners.delete(check);
            signal?.removeEventListener("abort", onAbort);
          };
          const check = () => {
            if (status === "online") {
              done();
              resolve();
            }
          };
          const onAbort = () => {
            done();
            reject(signal?.reason);
          };
          if (signal?.aborted) {
            reject(signal.reason);
            return;
          }
          listeners.add(check);
          signal?.addEventListener("abort", onAbort, { once: true });
          check();
        }),
    );
    vi.spyOn(connectivity, "reportNetworkFailure").mockImplementation(() =>
      setStatus("offline"),
    );
    vi.spyOn(connectivity, "reportNetworkSuccess").mockImplementation(() => {});
    return {
      comeBack: () => setStatus("online"),
      goOffline: () => setStatus("offline"),
    };
  };

  type Answer = (init: RequestInit) => Promise<unknown>;

  // Answers each send of the stream request in turn; the sign-in check
  // before a resend finds the session valid unless `signedIn` is false.
  const answerSends = (...answers: Answer[]) => {
    const sends: RequestInit[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string, init: RequestInit) => {
        if (url === "/api/v1beta/me/profile") {
          return Promise.resolve(
            new Response("{}", { status: signedIn ? 200 : 401 }),
          );
        }
        sends.push(init);
        const answer = answers.shift();
        return answer
          ? answer(init)
          : Promise.reject(new Error(`unexpected send to ${url}`));
      }),
    );
    return sends;
  };

  const noAnswer: Answer = () =>
    Promise.reject(new TypeError("Failed to fetch"));
  const streamOf =
    (...chunks: string[]): Answer =>
    () =>
      Promise.resolve({
        ok: true,
        status: 200,
        statusText: "OK",
        body: makeStream(chunks),
      });
  const status =
    (code: number, text: string, contentType: string): Answer =>
    () =>
      Promise.resolve(
        new Response(text, {
          status: code,
          headers: { "content-type": contentType },
        }),
      );
  // Delivers its chunks, then breaks like a dropped connection.
  const brokenStreamOf =
    (...chunks: string[]): Answer =>
    () => {
      const encoder = new TextEncoder();
      return Promise.resolve({
        ok: true,
        status: 200,
        statusText: "OK",
        body: new ReadableStream<Uint8Array>({
          pull(controller) {
            const chunk = chunks.shift();
            if (chunk === undefined) {
              controller.error(new TypeError("network error"));
            } else {
              controller.enqueue(encoder.encode(chunk));
            }
          },
        }),
      });
    };

  const connect = (
    resend?: { mayResend: () => boolean } | false,
    extra: { idleTimeoutMs?: number } = {},
  ) => {
    const handlers = {
      onMessage: vi.fn(),
      onError: vi.fn(),
      onOpen: vi.fn(),
      onClose: vi.fn(),
    };
    const waiting: boolean[] = [];
    const resending: boolean[] = [];
    const cleanup = createSSEConnection("/api/test", {
      method: "POST",
      body: BODY,
      ...extra,
      ...handlers,
      ...(resend !== false && {
        resend: {
          mayResend: resend?.mayResend ?? (() => true),
          onWaitingForNetwork: (value: boolean) => waiting.push(value),
          onResending: (value: boolean) => resending.push(value),
        },
      }),
    });
    const received = () =>
      handlers.onMessage.mock.calls.map(([event]) => (event as SSEEvent).data);
    return { ...handlers, waiting, resending, cleanup, received };
  };

  it("without the option, hands a failed send to onError as before", async () => {
    vi.useFakeTimers();
    fakeNetwork();
    const sends = answerSends(noAnswer, streamOf("data: late\n\n"));

    const sse = connect(false);
    await vi.advanceTimersByTimeAsync(NETWORK_WAIT_MS);

    expect(sends).toHaveLength(1);
    expect(sse.onError).toHaveBeenCalledTimes(1);
    expect(isNetworkFailure(sse.onError.mock.calls[0][0])).toBe(true);
    expect(sse.onClose).not.toHaveBeenCalled();
  });

  it("sends the first time at once, even while the monitor thinks the server is down", async () => {
    vi.useFakeTimers();
    fakeNetwork().goOffline();
    const sends = answerSends(streamOf("data: one\n\n"));

    const sse = connect();
    expect(sends).toHaveLength(1);

    await vi.advanceTimersByTimeAsync(0);
    expect(sse.received()).toEqual(["one"]);
    expect(sse.waiting).toEqual([]);
    expect(sse.resending).toEqual([]);
    expect(sse.onError).not.toHaveBeenCalled();
    expect(sse.onClose).toHaveBeenCalledTimes(1);
  });

  it("gives up with the first send's own error when no resend got out", async () => {
    vi.useFakeTimers();
    fakeNetwork().goOffline();
    const sends = answerSends(noAnswer, streamOf("data: one\n\n"));

    const sse = connect();
    await vi.advanceTimersByTimeAsync(NETWORK_WAIT_MS);

    expect(sends).toHaveLength(1);
    expect(sse.waiting).toEqual([true, false]);
    expect(sse.onError).toHaveBeenCalledTimes(1);
    const error = sse.onError.mock.calls[0][0] as FrontendRequestError;
    expect(error).toBeInstanceOf(FrontendRequestError);
    expect(error.message).toBe("Failed to fetch");
    expect(error.request.body).toBe(BODY);
    expect(isNetworkFailure(error)).toBe(true);
  });

  it("does not send again once the session has ended", async () => {
    vi.useFakeTimers();
    const network = fakeNetwork();
    const sends = answerSends(noAnswer, streamOf("data: one\n\n"));
    signedIn = false;

    const sse = connect();
    await vi.advanceTimersByTimeAsync(0);
    network.comeBack();
    await vi.advanceTimersByTimeAsync(NETWORK_WAIT_MS);

    expect(sends).toHaveLength(1);
    expect(sse.onError).toHaveBeenCalledTimes(1);
    expect(sse.onError.mock.calls[0][0]).toBeInstanceOf(SignedOutError);
  });

  it.each(["onMessage", "onOpen"] as const)(
    "hands a throw from the caller's %s to onError once, without sending again",
    async (handler) => {
      vi.useFakeTimers();
      fakeNetwork();
      const sends = answerSends(
        streamOf("data: one\n\n"),
        streamOf("data: one\n\n"),
      );
      const mayResend = vi.fn(() => true);

      const sse = connect({ mayResend });
      sse[handler].mockImplementation(() => {
        throw new Error("handler bug");
      });
      await vi.advanceTimersByTimeAsync(NETWORK_WAIT_MS);

      expect(sends).toHaveLength(1);
      expect(mayResend).not.toHaveBeenCalled();
      expect(connectivity.reportNetworkFailure).not.toHaveBeenCalled();
      expect(sse.onError).toHaveBeenCalledTimes(1);
      const error = sse.onError.mock.calls[0][0] as FrontendRequestError;
      expect(error.message).toBe("handler bug");
      expect(isNetworkFailure(error)).toBe(false);
    },
  );

  it("without the option, reports a throw from the caller's onMessage as before", async () => {
    vi.useFakeTimers();
    fakeNetwork();
    answerSends(streamOf("data: one\n\n"));

    const sse = connect(false);
    sse.onMessage.mockImplementation(() => {
      throw new Error("handler bug");
    });
    await vi.advanceTimersByTimeAsync(0);

    expect(sse.onError).toHaveBeenCalledTimes(1);
    const error = sse.onError.mock.calls[0][0] as FrontendRequestError;
    expect(error.message).toBe("handler bug");
    expect(isNetworkFailure(error)).toBe(true);
    expect(connectivity.reportNetworkFailure).toHaveBeenCalledTimes(1);
  });

  it("waits for the network after a send got no answer, then sends the same request again", async () => {
    vi.useFakeTimers();
    const network = fakeNetwork();
    const sends = answerSends(
      noAnswer,
      streamOf("data: one\n\n", "data: two\n\n"),
    );

    const sse = connect();
    await vi.advanceTimersByTimeAsync(0);
    expect(sends).toHaveLength(1);
    expect(sse.waiting).toEqual([true]);
    expect(sse.resending).toEqual([true]);

    network.comeBack();
    await vi.advanceTimersByTimeAsync(1_100);

    expect(sends).toHaveLength(2);
    expect(sse.resending).toEqual([true, false]);
    expect(sends.map((init) => init.body)).toEqual([BODY, BODY]);
    expect(sends[1]).not.toBe(sends[0]);
    expect(sends[1].signal?.aborted).toBe(false);
    expect(sse.waiting).toEqual([true, false]);
    expect(sse.received()).toEqual(["one", "two"]);
    expect(sse.onError).not.toHaveBeenCalled();
    expect(sse.onClose).toHaveBeenCalledTimes(1);
  });

  it.each([
    [502, "<html>Bad gateway</html>", "text/html"],
    [504, "", "text/plain"],
    [503, "<html>Service unavailable</html>", "text/plain"],
    [503, "Service unavailable", "text/html"],
  ])(
    "sends again after a gateway's %i (%s, %s)",
    async (code, text, contentType) => {
      vi.useFakeTimers();
      fakeNetwork();
      const sends = answerSends(
        status(code, text, contentType),
        streamOf("data: one\n\n"),
      );

      const sse = connect();
      await vi.advanceTimersByTimeAsync(1_100);

      expect(sends).toHaveLength(2);
      expect(sse.received()).toEqual(["one"]);
      expect(sse.onError).not.toHaveBeenCalled();
      // The server answered the probe all along: nothing to wait for.
      expect(sse.waiting).toEqual([]);
      expect(sse.resending).toEqual([true, false]);
    },
  );

  it.each([
    [503, '{"detail":"overloaded"}', "application/json"],
    [503, "cannot verify spending", "text/plain"],
    [400, "invalid request", "text/plain"],
    [409, '{"detail":"generation_running"}', "application/json"],
  ])(
    "hands the server's own %i (%s) to onError without sending again",
    async (code, text, contentType) => {
      vi.useFakeTimers();
      fakeNetwork();
      const sends = answerSends(
        status(code, text, contentType),
        streamOf("data: one\n\n"),
      );

      const sse = connect();
      await vi.advanceTimersByTimeAsync(NETWORK_WAIT_MS);

      expect(sends).toHaveLength(1);
      expect(sse.onError).toHaveBeenCalledTimes(1);
      const error = sse.onError.mock.calls[0][0] as FrontendRequestError;
      expect(error.response?.status).toBe(code);
      expect(isNetworkFailure(error)).toBe(false);
      expect(sse.resending).toEqual([]);
    },
  );

  it("sends again after the stream broke, feeding both sends to onMessage", async () => {
    vi.useFakeTimers();
    const network = fakeNetwork();
    const sends = answerSends(
      brokenStreamOf("data: one\n\n"),
      streamOf("data: two\n\n"),
    );
    const mayResend = vi.fn(() => true);

    const sse = connect({ mayResend });
    await vi.advanceTimersByTimeAsync(0);
    expect(sse.received()).toEqual(["one"]);
    expect(sse.waiting).toEqual([true]);

    network.comeBack();
    await vi.advanceTimersByTimeAsync(1_100);

    expect(sends).toHaveLength(2);
    // When the stream broke, and again right before the resend.
    expect(mayResend).toHaveBeenCalledTimes(2);
    expect(sse.received()).toEqual(["one", "two"]);
    expect(sse.onOpen).toHaveBeenCalledTimes(2);
    expect(sse.onError).not.toHaveBeenCalled();
    expect(sse.onClose).toHaveBeenCalledTimes(1);
  });

  it("sends again after the stream went silent past idleTimeoutMs", async () => {
    vi.useFakeTimers();
    const network = fakeNetwork();
    const sends = answerSends(
      (init) =>
        Promise.resolve({
          ok: true,
          status: 200,
          statusText: "OK",
          body: new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(new TextEncoder().encode("data: one\n\n"));
              init.signal?.addEventListener("abort", () =>
                controller.error(new DOMException("Aborted", "AbortError")),
              );
            },
          }),
        }),
      streamOf("data: two\n\n"),
    );

    const sse = connect(undefined, { idleTimeoutMs: 20_000 });
    await vi.advanceTimersByTimeAsync(20_000);
    expect(sends[0].signal?.aborted).toBe(true);
    network.comeBack();
    await vi.advanceTimersByTimeAsync(1_100);

    expect(sends).toHaveLength(2);
    expect(sse.received()).toEqual(["one", "two"]);
    expect(sse.onError).not.toHaveBeenCalled();
    expect(sse.onClose).toHaveBeenCalledTimes(1);
  });

  it("hands the failure to onError as before when mayResend says no", async () => {
    vi.useFakeTimers();
    fakeNetwork();
    const sends = answerSends(noAnswer, streamOf("data: one\n\n"));
    const mayResend = vi.fn(() => false);

    const sse = connect({ mayResend });
    await vi.advanceTimersByTimeAsync(NETWORK_WAIT_MS);

    expect(mayResend).toHaveBeenCalledTimes(1);
    expect(sends).toHaveLength(1);
    expect(sse.waiting).toEqual([]);
    expect(sse.resending).toEqual([]);
    expect(sse.onError).toHaveBeenCalledTimes(1);
    const error = sse.onError.mock.calls[0][0] as FrontendRequestError;
    expect(error).toBeInstanceOf(FrontendRequestError);
    expect(error.message).toBe("Failed to fetch");
    expect(error.request.body).toBe(BODY);
    expect(isNetworkFailure(error)).toBe(true);
  });

  it("stops waiting at once when aborted, without onError or another send", async () => {
    vi.useFakeTimers();
    const network = fakeNetwork();
    const sends = answerSends(noAnswer, streamOf("data: one\n\n"));

    const sse = connect();
    await vi.advanceTimersByTimeAsync(0);
    expect(sse.waiting).toEqual([true]);

    expect(sse.resending).toEqual([true]);
    sse.cleanup();
    expect(sse.resending).toEqual([true, false]);
    await vi.advanceTimersByTimeAsync(0);
    expect(sse.waiting).toEqual([true, false]);
    expect(sse.onClose).toHaveBeenCalledTimes(1);

    network.comeBack();
    await vi.advanceTimersByTimeAsync(NETWORK_WAIT_MS);
    expect(sends).toHaveLength(1);
    expect(sse.onError).not.toHaveBeenCalled();
    expect(sse.onClose).toHaveBeenCalledTimes(1);
    expect(sse.resending).toEqual([true, false]);
  });

  it("gives up with the last error once the server stays out of reach", async () => {
    vi.useFakeTimers();
    fakeNetwork();
    const sends = answerSends(noAnswer, streamOf("data: one\n\n"));

    const sse = connect();
    await vi.advanceTimersByTimeAsync(NETWORK_WAIT_MS - 1_000);
    expect(sse.onError).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1_000);
    expect(sends).toHaveLength(1);
    expect(sse.waiting).toEqual([true, false]);
    expect(sse.resending).toEqual([true, false]);
    expect(sse.onError).toHaveBeenCalledTimes(1);
    const error = sse.onError.mock.calls[0][0] as FrontendRequestError;
    expect(error.message).toBe("Failed to fetch");
    expect(isNetworkFailure(error)).toBe(true);
  });

  it("asks mayResend again after the wait and gives up with the last error when it says no", async () => {
    vi.useFakeTimers();
    const network = fakeNetwork();
    const sends = answerSends(noAnswer, streamOf("data: one\n\n"));
    let wanted = true;
    const mayResend = vi.fn(() => wanted);

    const sse = connect({ mayResend });
    await vi.advanceTimersByTimeAsync(0);
    expect(sse.waiting).toEqual([true]);

    // Stop pressed during the wait.
    wanted = false;
    network.comeBack();
    await vi.advanceTimersByTimeAsync(NETWORK_WAIT_MS);

    expect(mayResend).toHaveBeenCalledTimes(2);
    expect(sends).toHaveLength(1);
    expect(sse.onError).toHaveBeenCalledTimes(1);
    const error = sse.onError.mock.calls[0][0] as FrontendRequestError;
    expect(error.message).toBe("Failed to fetch");
    expect(error.request.body).toBe(BODY);
    expect(isNetworkFailure(error)).toBe(true);
    expect(sse.waiting).toEqual([true, false]);
    expect(sse.resending).toEqual([true, false]);
  });

  it("numbers each resend in a header; the first send has none", async () => {
    vi.useFakeTimers();
    const network = fakeNetwork();
    const sends = answerSends(noAnswer, noAnswer, streamOf("data: one\n\n"));

    const sse = connect();
    await vi.advanceTimersByTimeAsync(0);
    network.comeBack();
    await vi.advanceTimersByTimeAsync(0);
    network.comeBack();
    await vi.advanceTimersByTimeAsync(2_000);

    expect(sends).toHaveLength(3);
    const resendHeaders = sends.map(
      (init) => (init.headers as Record<string, string>)[RESEND_HEADER],
    );
    expect(resendHeaders).toEqual([undefined, "1", "2"]);
    expect(sends[0].headers).toEqual({ "Content-Type": "application/json" });
    expect(sse.received()).toEqual(["one"]);
    expect(sse.onError).not.toHaveBeenCalled();
    expect(sse.resending).toEqual([true, false]);
  });

  it("gives up after its tries with the gateway's answer, as before", async () => {
    vi.useFakeTimers();
    fakeNetwork();
    const gateway = status(502, "<html>Bad gateway</html>", "text/html");
    const sends = answerSends(
      ...Array.from({ length: RESEND_MAX_ATTEMPTS }, () => gateway),
    );

    const sse = connect();
    await vi.advanceTimersByTimeAsync(60_000);

    expect(sends).toHaveLength(RESEND_MAX_ATTEMPTS);
    expect(sse.onError).toHaveBeenCalledTimes(1);
    const error = sse.onError.mock.calls[0][0] as FrontendRequestError;
    expect(error).toBeInstanceOf(FrontendRequestError);
    expect(error.message).toBe("SSE request failed: 502");
    expect(error.response?.body).toBe("<html>Bad gateway</html>");
    expect(isNetworkFailure(error)).toBe(false);
  });
});
