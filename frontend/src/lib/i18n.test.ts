import { detect, fromNavigator } from "@lingui/detect-locale";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

import {
  addCatalog,
  catalogLoaded,
  detectLocale,
  dynamicActivate,
  inLocale,
  getSupportedLocale,
  getValidLocale,
  i18n,
  supportedLocales,
  defaultLocale,
} from "./i18n";

// Mock the @lingui/detect-locale module
vi.mock("@lingui/detect-locale", () => ({
  detect: vi.fn(),
  fromNavigator: vi.fn(),
}));

vi.mock("./bundledLocaleMessages", () => {
  const bundled = new Map<string, Record<string, string>>([
    ["en", { "bundled.only": "Bundled only" }],
    [
      "de",
      {
        "core.title": "Gebündelt",
        "chat.audio.cancel": "Transkription abbrechen",
        "chat.audio.status.transcribing": "Wird transkribiert…",
      },
    ],
  ]);
  return {
    loadBundledLocaleMessages: async (locale: string) =>
      bundled.get(locale) ?? null,
  };
});

// Type the mocked functions
const mockedDetect = detect as ReturnType<typeof vi.fn>;
const mockedFromNavigator = fromNavigator as ReturnType<typeof vi.fn>;

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  delete (window as Window & { ERATO_COMPONENT_KITS?: unknown })
    .ERATO_COMPONENT_KITS;
  delete window.API_ROOT_URL;
  delete window.THEME_CUSTOMER_NAME;
  delete window.THEME_TRANSLATION_LOCALES;
  delete window.TRANSLATION_OVERRIDE_LOCALES;
});

describe("i18n Locale Detection (No Persistence)", () => {
  beforeEach(() => {
    // Clear all mocks before each test
    vi.clearAllMocks();

    // Mock fromNavigator to return detector function
    mockedFromNavigator.mockReturnValue(() => null);
  });

  describe("getValidLocale", () => {
    it("should return supported locale when valid", () => {
      expect(getValidLocale("en")).toBe("en");
      expect(getValidLocale("de")).toBe("de");
      expect(getValidLocale("fr")).toBe("fr");
      expect(getValidLocale("pl")).toBe("pl");
      expect(getValidLocale("es")).toBe("es");
    });

    it("should return default locale for unsupported locales", () => {
      expect(getValidLocale("ja")).toBe(defaultLocale);
      expect(getValidLocale("invalid")).toBe(defaultLocale);
    });

    it("should handle empty string", () => {
      expect(getValidLocale("")).toBe(defaultLocale);
    });
  });

  describe("getSupportedLocale", () => {
    it.each(["zh", "zh-CN", "zh-Hans", "zh-TW", "zh-Hant", "ZH-hant-HK"])(
      "uses the Simplified Chinese catalog for %s",
      (tag) => expect(getSupportedLocale(tag)).toBe("zh"),
    );

    it("should resolve region-qualified host languages", () => {
      expect(getSupportedLocale("de-DE")).toBe("de");
      expect(getSupportedLocale("en-us")).toBe("en");
      expect(getSupportedLocale("fr")).toBe("fr");
    });

    it("should return null instead of the default locale", () => {
      expect(getSupportedLocale("it-IT")).toBeNull();
      expect(getSupportedLocale("zho")).toBeNull();
      expect(getSupportedLocale("")).toBeNull();
      expect(getSupportedLocale(null)).toBeNull();
      expect(getSupportedLocale(undefined)).toBeNull();
    });
  });

  describe("detectLocale", () => {
    it("should detect locale from browser navigator when available", () => {
      // Mock detect to return German from navigator
      mockedDetect.mockReturnValue("de");

      const result = detectLocale();

      expect(result).toBe("de");
      expect(detect).toHaveBeenCalledWith(
        expect.any(Function), // fromNavigator()
        expect.any(Function), // fallback function
      );
    });

    it("should fall back to default locale when navigator detection fails", () => {
      // Mock detect to return null (no locale detected)
      mockedDetect.mockReturnValue(null);

      const result = detectLocale();

      expect(result).toBe(defaultLocale);
      expect(detect).toHaveBeenCalled();
    });

    it("should validate detected locale against supported locales", () => {
      // Mock detect to return unsupported locale
      mockedDetect.mockReturnValue("ja"); // Japanese not in supportedLocales

      const result = detectLocale();

      expect(result).toBe(defaultLocale); // Should fall back to default
    });

    it("should handle case-insensitive locale codes", () => {
      // Mock detect to return uppercase locale
      mockedDetect.mockReturnValue("DE");

      const result = detectLocale();

      expect(result).toBe("de");
    });

    it("should not use localStorage for detection", () => {
      mockedDetect.mockReturnValue("en");

      detectLocale();

      // Verify that detect was called with only navigator and fallback (no localStorage)
      expect(detect).toHaveBeenCalledTimes(1);
      const [navigatorDetector, fallbackDetector] = mockedDetect.mock.calls[0];

      // Should only have 2 arguments (navigator + fallback), not 3 (no localStorage)
      expect(mockedDetect.mock.calls[0]).toHaveLength(2);
      expect(typeof navigatorDetector).toBe("function");
      expect(typeof fallbackDetector).toBe("function");
    });
  });

  describe("Locale Detection Integration", () => {
    it("should use correct detection strategies in order", () => {
      mockedDetect.mockReturnValue("en");

      detectLocale();

      // Verify that detect was called
      expect(detect).toHaveBeenCalledTimes(1);

      // Verify that only fromNavigator was called (no localStorage)
      expect(fromNavigator).toHaveBeenCalledWith();
    });
  });

  describe("Browser Locale Simulation", () => {
    it("should handle common browser language scenarios", () => {
      const testScenarios = [
        { detected: "en", expected: "en", _description: "English browser" },
        { detected: "de", expected: "de", _description: "German browser" },
        { detected: "fr", expected: "fr", _description: "French browser" },
        { detected: "pl", expected: "pl", _description: "Polish browser" },
        { detected: "es", expected: "es", _description: "Spanish browser" },
        {
          detected: "en-US",
          expected: defaultLocale,
          _description: "Regional locale (not supported)",
        },
        {
          detected: "zh-CN",
          expected: "zh",
          _description: "Simplified Chinese browser",
        },
        {
          detected: null,
          expected: defaultLocale,
          _description: "No detection possible",
        },
      ];

      testScenarios.forEach(({ detected, expected, _description }) => {
        // Clear previous mock calls
        vi.clearAllMocks();

        // Re-setup the detector function mocks
        mockedFromNavigator.mockReturnValue(() => null);

        // Mock the detection result
        mockedDetect.mockReturnValue(detected);

        const result = detectLocale();

        expect(result).toBe(expected);
      });
    });
  });

  describe("Session-Only Behavior", () => {
    it("should not persist locale detection results", () => {
      mockedDetect.mockReturnValue("de");

      detectLocale();

      // Verify no localStorage interaction
      // Since we're not mocking localStorage, any usage would throw or be visible in test output
      expect(detect).toHaveBeenCalledWith(
        expect.any(Function), // fromNavigator only
        expect.any(Function), // fallback only
      );
    });
  });
});

describe("i18n Component Kit Catalogs", () => {
  beforeEach(() => {
    window.API_ROOT_URL = "/api/";
  });

  it("loads registered component kit messages into the active catalog", async () => {
    window.ERATO_COMPONENT_KITS = [
      { name: "example", components: [] },
      { name: "customer-kit", components: [] },
      { name: "example", components: [] },
    ];
    const fetchMock = vi.fn(async (url: string) => {
      const catalogs: Partial<
        Record<string, { messages: Record<string, string> }>
      > = {
        "/public/common/locales/en/messages.json": {
          messages: {
            "core.title": "Core",
            "shared.label": "Core shared",
          },
        },
        "/public/component-kits/example/locales/en/messages.json": {
          messages: {
            "example.title": "Example kit",
            "shared.label": "Example shared",
          },
        },
        "/public/component-kits/customer-kit/locales/en/messages.json": {
          messages: {
            "customer.title": "Customer kit",
            "shared.label": "Customer shared",
          },
        },
      };
      const catalog = catalogs[url];

      return {
        ok: !!catalog,
        json: async () => catalog ?? { messages: {} },
      } as Response;
    });
    vi.stubGlobal("fetch", fetchMock);
    const loadAndActivateSpy = vi.spyOn(i18n, "loadAndActivate");

    await dynamicActivate("en");

    expect(fetchMock).toHaveBeenCalledWith(
      "/public/component-kits/example/locales/en/messages.json",
    );
    expect(fetchMock).toHaveBeenCalledWith(
      "/public/component-kits/customer-kit/locales/en/messages.json",
    );
    expect(
      fetchMock.mock.calls.filter(([url]) =>
        url.includes("/public/component-kits/example/"),
      ),
    ).toHaveLength(1);
    expect(loadAndActivateSpy).toHaveBeenLastCalledWith({
      locale: "en",
      messages: {
        "bundled.only": "Bundled only",
        "core.title": "Core",
        "example.title": "Example kit",
        "customer.title": "Customer kit",
        "shared.label": "Customer shared",
      },
    });
  });

  it("loads runtime translation overrides with highest precedence", async () => {
    const fetchMock = vi.fn(async (url: string) => {
      const responses: Partial<
        Record<string, { messages: Record<string, string> }>
      > = {
        "/public/common/locales/en/messages.json": {
          messages: { "shared.label": "Bundled" },
        },
        "/public/common/overrides/en.json": {
          messages: { "shared.label": "Runtime override" },
        },
      };

      if (url === "/public/common/overrides/index.json") {
        return {
          ok: true,
          json: async () => ({ locales: ["en"] }),
        } as Response;
      }

      const response = responses[url];
      return {
        ok: !!response,
        json: async () => response ?? { messages: {} },
      } as Response;
    });
    vi.stubGlobal("fetch", fetchMock);
    const loadAndActivateSpy = vi.spyOn(i18n, "loadAndActivate");

    await dynamicActivate("en");

    expect(fetchMock).toHaveBeenCalledWith(
      "/public/common/overrides/index.json",
    );
    expect(loadAndActivateSpy).toHaveBeenLastCalledWith({
      locale: "en",
      messages: {
        "bundled.only": "Bundled only",
        "shared.label": "Runtime override",
      },
    });
  });
});

describe("i18n start requests", () => {
  beforeEach(() => {
    window.API_ROOT_URL = "/api/";
    window.THEME_CUSTOMER_NAME = "acme";
  });

  /** Answers nothing until every request asked so far has been made. */
  const holdAnswers = () => {
    const pending: Array<() => void> = [];
    const fetchMock = vi.fn(
      (url: string) =>
        new Promise<Response>((resolve) => {
          pending.push(() =>
            resolve({
              ok: true,
              json: async () =>
                url.endsWith("index.json")
                  ? { locales: ["en"] }
                  : { messages: { [url]: url } },
            } as Response),
          );
        }),
    );
    vi.stubGlobal("fetch", fetchMock);
    return {
      fetchMock,
      answerAll: () => pending.splice(0).forEach((answer) => answer()),
    };
  };

  it("asks for every catalog at once instead of one after another", async () => {
    window.ERATO_COMPONENT_KITS = [{ name: "kit", components: [] }];
    window.THEME_TRANSLATION_LOCALES = ["en"];
    window.TRANSLATION_OVERRIDE_LOCALES = ["en"];
    const { fetchMock, answerAll } = holdAnswers();

    const activation = dynamicActivate("en");
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(4));
    expect(fetchMock.mock.calls.map(([url]) => url).sort()).toEqual([
      "/public/common/custom-theme/acme/locales/en/messages.json",
      "/public/common/locales/en/messages.json",
      "/public/common/overrides/en.json",
      "/public/component-kits/kit/locales/en/messages.json",
    ]);
    answerAll();
    await activation;
    expect(i18n.messages["/public/common/overrides/en.json"]).toBe(
      "/public/common/overrides/en.json",
    );
  });

  it("skips the theme and override catalogs the server does not list", async () => {
    window.THEME_TRANSLATION_LOCALES = ["de"];
    window.TRANSLATION_OVERRIDE_LOCALES = [];
    const { fetchMock, answerAll } = holdAnswers();

    const activation = dynamicActivate("en");
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());
    answerAll();
    await activation;

    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      "/public/common/locales/en/messages.json",
    ]);
  });

  it("tries the optional catalogs when the server does not list them", async () => {
    const { fetchMock, answerAll } = holdAnswers();

    const activation = dynamicActivate("en");
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
    answerAll();
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(4));
    answerAll();
    await activation;

    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      "/public/common/locales/en/messages.json",
      "/public/common/custom-theme/acme/locales/en/messages.json",
      "/public/common/overrides/index.json",
      "/public/common/overrides/en.json",
    ]);
  });
});

describe("i18n common catalog", () => {
  beforeEach(() => {
    window.API_ROOT_URL = "/api/";
  });

  const serve = (catalogs: Partial<Record<string, Record<string, string>>>) => {
    const fetchMock = vi.fn(async (url: string) => {
      const messages = catalogs[url];
      return {
        ok: !!messages,
        json: async () => ({ messages: messages ?? {} }),
      } as Response;
    });
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  };

  it("keeps the bundled strings an older public catalog lacks, the public one winning key by key", async () => {
    serve({
      "/public/common/locales/de/messages.json": {
        "core.title": "Öffentlich",
      },
      "/public/component-kits/kit/locales/de/messages.json": {
        "chat.audio.status.transcribing": "Kit-Text",
      },
    });
    window.ERATO_COMPONENT_KITS = [{ name: "kit", components: [] }];
    const loadAndActivateSpy = vi.spyOn(i18n, "loadAndActivate");

    await dynamicActivate("de");

    expect(loadAndActivateSpy).toHaveBeenLastCalledWith({
      locale: "de",
      messages: {
        "core.title": "Öffentlich",
        "chat.audio.cancel": "Transkription abbrechen",
        "chat.audio.status.transcribing": "Kit-Text",
      },
    });
  });

  it("uses the bundled catalog alone when there is no public one", async () => {
    serve({});
    const loadAndActivateSpy = vi.spyOn(i18n, "loadAndActivate");

    await dynamicActivate("de");

    expect(loadAndActivateSpy).toHaveBeenLastCalledWith({
      locale: "de",
      messages: {
        "core.title": "Gebündelt",
        "chat.audio.cancel": "Transkription abbrechen",
        "chat.audio.status.transcribing": "Wird transkribiert…",
      },
    });
  });
});

// Additional test to verify the module exports are correct
describe("i18n Module Exports", () => {
  it("should export expected constants", () => {
    expect(defaultLocale).toBe("en");
    expect(supportedLocales).toEqual(["en", "de", "fr", "pl", "es", "zh"]);
  });

  it("should export detection function", () => {
    expect(typeof detectLocale).toBe("function");
  });
});

// An id in a variable: the catalog extractor reads only literal ids.
const PROBE_ID = ["test", "inLocale"].join(".");

describe("inLocale", () => {
  it("takes the messages of another loaded catalog without switching the interface", () => {
    const previous = i18n.locale;
    addCatalog("de", { "test.inLocale": "Hallo" });
    i18n.load("en", { "test.inLocale": "Hello" });
    i18n.activate("en");
    const changes = vi.fn();
    const unsubscribe = i18n.on("change", changes);
    try {
      expect(catalogLoaded("de")).toBe(true);
      expect(inLocale("de", () => i18n._(PROBE_ID))).toBe("Hallo");
      expect(i18n.locale).toBe("en");
      expect(i18n._(PROBE_ID)).toBe("Hello");
      expect(changes).not.toHaveBeenCalled();
      expect(catalogLoaded("pl")).toBe(false);
      expect(inLocale("pl", () => i18n._(PROBE_ID))).toBe("Hello");
      expect(() =>
        inLocale("de", () => {
          throw new Error("boom");
        }),
      ).toThrow("boom");
      expect(i18n.locale).toBe("en");
    } finally {
      unsubscribe();
      i18n.activate(previous);
    }
  });
});
