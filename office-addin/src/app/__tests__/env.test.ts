import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { injectFrontendEnv } from "../env";

const FLAG_WINDOW_KEYS = [
  "ASSISTANTS_ENABLED",
  "ASSISTANTS_DELEGATION_ENABLED",
  "ASSISTANTS_DELEGATION_ALLOW_BACKGROUND",
  "ASSISTANTS_DELEGATION_DEDICATED_PICKER",
  "DELEGATION_TASKS_ENABLED",
  "DELEGATION_TASKS_ALLOW_ASYNC",
] as const;

describe("injectFrontendEnv assistants flags", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    for (const key of FLAG_WINDOW_KEYS) {
      Reflect.deleteProperty(window, key);
    }
  });

  it("mirrors enabled flags onto window for a bundle packed without them", () => {
    vi.stubEnv("VITE_ASSISTANTS_ENABLED", "true");
    vi.stubEnv("VITE_ASSISTANTS_DELEGATION_ENABLED", "true");
    vi.stubEnv("VITE_ASSISTANTS_DELEGATION_ALLOW_BACKGROUND", "true");
    vi.stubEnv("VITE_ASSISTANTS_DELEGATION_DEDICATED_PICKER", "true");
    vi.stubEnv("VITE_DELEGATION_TASKS_ENABLED", "true");
    vi.stubEnv("VITE_DELEGATION_TASKS_ALLOW_ASYNC", "true");

    injectFrontendEnv();

    expect(window.ASSISTANTS_ENABLED).toBe(true);
    expect(window.ASSISTANTS_DELEGATION_ENABLED).toBe(true);
    expect(window.ASSISTANTS_DELEGATION_ALLOW_BACKGROUND).toBe(true);
    expect(window.ASSISTANTS_DELEGATION_DEDICATED_PICKER).toBe(true);
    expect(window.DELEGATION_TASKS_ENABLED).toBe(true);
    expect(window.DELEGATION_TASKS_ALLOW_ASYNC).toBe(true);
  });

  it("leaves flags unset when the env does not enable them", () => {
    // The test process inherits the developer's real .env.local; force the
    // disabled case explicitly.
    vi.stubEnv("VITE_ASSISTANTS_ENABLED", "");
    vi.stubEnv("VITE_ASSISTANTS_DELEGATION_ENABLED", "");
    vi.stubEnv("VITE_ASSISTANTS_DELEGATION_ALLOW_BACKGROUND", "");
    vi.stubEnv("VITE_ASSISTANTS_DELEGATION_DEDICATED_PICKER", "");
    vi.stubEnv("VITE_DELEGATION_TASKS_ENABLED", "");
    vi.stubEnv("VITE_DELEGATION_TASKS_ALLOW_ASYNC", "");

    injectFrontendEnv();

    for (const key of FLAG_WINDOW_KEYS) {
      expect(window[key]).toBeUndefined();
    }
  });

  it("never overrides values the serving backend already injected", () => {
    vi.stubEnv("VITE_ASSISTANTS_DELEGATION_ENABLED", "true");
    window.ASSISTANTS_DELEGATION_ENABLED = false;

    injectFrontendEnv();

    expect(window.ASSISTANTS_DELEGATION_ENABLED).toBe(false);
  });
});

describe("injectFrontendEnv Word apply overrides", () => {
  const clear = () => {
    vi.unstubAllEnvs();
    Reflect.deleteProperty(window, "WORD_FORCE_IMPORT_APPLY");
    Reflect.deleteProperty(window, "WORD_IN_PLACE_APPLY");
  };
  beforeEach(clear);
  afterEach(clear);

  it("leaves a production build to the deployment's per-host settings", () => {
    vi.stubEnv("PROD", true);
    vi.stubEnv("VITE_WORD_FORCE_IMPORT_APPLY", "");

    injectFrontendEnv();

    expect(window.WORD_FORCE_IMPORT_APPLY).toBeUndefined();
    expect(window.WORD_IN_PLACE_APPLY).toBeUndefined();
  });

  it("forces the import when the build asks for it", () => {
    vi.stubEnv("PROD", true);
    vi.stubEnv("VITE_WORD_FORCE_IMPORT_APPLY", "true");

    injectFrontendEnv();

    expect(window.WORD_FORCE_IMPORT_APPLY).toBe(true);
  });

  it("writes in place everywhere in development only", () => {
    vi.stubEnv("PROD", false);
    vi.stubEnv("VITE_WORD_FORCE_IMPORT_APPLY", "");
    injectFrontendEnv();
    expect(window.WORD_IN_PLACE_APPLY).toBe(true);
    expect(window.WORD_FORCE_IMPORT_APPLY).toBeUndefined();

    Reflect.deleteProperty(window, "WORD_IN_PLACE_APPLY");
    vi.stubEnv("PROD", true);
    vi.stubEnv("VITE_WORD_IN_PLACE_APPLY", "true");
    injectFrontendEnv();
    expect(window.WORD_IN_PLACE_APPLY).toBeUndefined();
  });

  it("keeps values the serving backend injected", () => {
    vi.stubEnv("PROD", false);
    vi.stubEnv("VITE_WORD_FORCE_IMPORT_APPLY", "true");
    window.WORD_FORCE_IMPORT_APPLY = false;
    window.WORD_IN_PLACE_APPLY = false;

    injectFrontendEnv();

    expect(window.WORD_FORCE_IMPORT_APPLY).toBe(false);
    expect(window.WORD_IN_PLACE_APPLY).toBe(false);
  });
});
