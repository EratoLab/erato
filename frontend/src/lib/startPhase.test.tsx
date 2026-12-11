import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  COVERED_START_LIMIT_MS,
  START_LIMIT_MS,
  expectStartReport,
  isStartOver,
  markStartOver,
  resetStartPhase,
  useStartIsOver,
} from "./startPhase";

import type { ReactNode } from "react";

/** Lets promises settle and two animation frames pass. */
async function frames() {
  await act(() => vi.advanceTimersByTimeAsync(50));
}

describe("the start phase", () => {
  let queryClient: QueryClient;
  let answer: (() => void)[];

  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );

  /** A query of the first screen, open until the test answers it. */
  const startQuery = (key: string) =>
    void queryClient
      .fetchQuery({
        queryKey: [key],
        queryFn: () =>
          new Promise<string>((resolve) => {
            answer.push(() => resolve(key));
          }),
      })
      // Cancelled when the test ends.
      .catch(() => {});

  beforeEach(() => {
    vi.useFakeTimers();
    queryClient = new QueryClient();
    answer = [];
  });

  afterEach(() => {
    resetStartPhase();
    queryClient.clear();
    vi.useRealTimers();
  });

  it("is over once no query has been fetching for two frames", async () => {
    startQuery("profile");
    const { result } = renderHook(() => useStartIsOver(), { wrapper });
    expect(result.current).toBe(false);

    await frames();
    expect(result.current).toBe(false);

    await act(async () => {
      answer[0]();
      await Promise.resolve();
    });
    await frames();
    expect(result.current).toBe(true);
  });

  it("is over at the latest after its limit", async () => {
    startQuery("never answered");
    const { result } = renderHook(() => useStartIsOver(), { wrapper });

    await act(() => vi.advanceTimersByTimeAsync(START_LIMIT_MS - 100));
    expect(result.current).toBe(false);

    await act(() => vi.advanceTimersByTimeAsync(200));
    expect(result.current).toBe(true);
  });

  it("waits for the report when a host covers the start", async () => {
    expectStartReport();
    const { result } = renderHook(() => useStartIsOver(), { wrapper });

    // No query in flight does not end it: the report does.
    await frames();
    expect(result.current).toBe(false);

    act(() => markStartOver());
    expect(result.current).toBe(true);
  });

  it("does not wait forever for a report that never comes", async () => {
    expectStartReport();
    const { result } = renderHook(() => useStartIsOver(), { wrapper });

    await act(() => vi.advanceTimersByTimeAsync(COVERED_START_LIMIT_MS + 1));
    expect(result.current).toBe(true);
  });

  it("stays over once over", async () => {
    markStartOver();
    startQuery("later");
    const { result } = renderHook(() => useStartIsOver(), { wrapper });
    await frames();
    expect(result.current).toBe(true);
    expect(isStartOver()).toBe(true);
  });

  it("has nothing to wait for without a query cache or a covering host", () => {
    const { result } = renderHook(() => useStartIsOver());
    expect(result.current).toBe(true);
  });
});
