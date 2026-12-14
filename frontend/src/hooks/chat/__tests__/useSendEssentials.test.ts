import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { useSendEssentials } from "../useSendEssentials";

import type { ChatModel } from "@/lib/generated/v1betaApi/v1betaApiSchemas";

const facets = vi.hoisted((): { data: unknown } => ({ data: undefined }));

vi.mock("@/lib/generated/v1betaApi/v1betaApiComponents", () => ({
  useFacets: () => facets,
}));

const model = { chat_provider_id: "model-1" } as ChatModel;

describe("useSendEssentials", () => {
  it("is ready once a model is picked and the tools are in", () => {
    facets.data = { facets: [] };
    const { result } = renderHook(() =>
      useSendEssentials({
        isSelectionReady: true,
        isModelsLoaded: true,
        availableModels: [model],
      }),
    );
    expect(result.current.ready).toBe(true);
  });

  it("is ready with an empty list of models: the server picks", () => {
    facets.data = { facets: [] };
    const { result } = renderHook(() =>
      useSendEssentials({
        isSelectionReady: false,
        isModelsLoaded: true,
        availableModels: [],
      }),
    );
    expect(result.current.ready).toBe(true);
  });

  it("waits while models are listed but none is picked yet", () => {
    facets.data = { facets: [] };
    const { result } = renderHook(() =>
      useSendEssentials({
        isSelectionReady: false,
        isModelsLoaded: true,
        availableModels: [model],
      }),
    );
    expect(result.current.ready).toBe(false);
  });

  it("waits for the tools", () => {
    facets.data = undefined;
    const { result } = renderHook(() =>
      useSendEssentials({
        isSelectionReady: true,
        isModelsLoaded: true,
        availableModels: [model],
      }),
    );
    expect(result.current).toMatchObject({
      ready: false,
      modelsReady: true,
      facetsReady: false,
    });
  });
});
