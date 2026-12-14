import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AddinSetupRoute } from "../AddinSetupPage";

describe("AddinSetupRoute host boundary", () => {
  const originalOffice = Object.getOwnPropertyDescriptor(globalThis, "Office");

  beforeEach(() => {
    Reflect.deleteProperty(globalThis, "Office");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        text: async () => "<OfficeApp />",
      })),
    );
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    if (originalOffice) {
      Object.defineProperty(globalThis, "Office", originalOffice);
    }
  });

  it("loads without Office.js or appending its runtime scripts", async () => {
    const appendChild = vi.spyOn(document.head, "appendChild");
    render(<AddinSetupRoute />);

    expect(
      await screen.findByRole("heading", {
        name: "Upload the generated manifest",
      }),
    ).toBeInTheDocument();
    await waitFor(() => expect(globalThis.fetch).toHaveBeenCalled());
    expect(
      appendChild.mock.calls.some(
        ([node]) =>
          node instanceof HTMLScriptElement &&
          URL.canParse(node.src) &&
          /\/(?:office|microsoftajax)\.js$/i.test(new URL(node.src).pathname),
      ),
    ).toBe(false);
  });
});

describe("AddinSetupRoute Word branch", () => {
  const originalOffice = Object.getOwnPropertyDescriptor(globalThis, "Office");

  beforeEach(() => {
    Reflect.deleteProperty(globalThis, "Office");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        text: async () => "<OfficeApp />",
      })),
    );
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    if (originalOffice) {
      Object.defineProperty(globalThis, "Office", originalOffice);
    }
  });

  /** Locale catalogs share the fetch mock, so raw call counts include non-manifest requests. */
  function fetchedManifests(): string[] {
    return vi
      .mocked(globalThis.fetch)
      .mock.calls.map(([url]) => String(url))
      .filter((url) => url.includes("manifest"));
  }

  async function selectWord(
    distribution:
      | "Microsoft 365 admin center"
      | "SharePoint app catalog"
      | null = "Microsoft 365 admin center",
  ) {
    render(<AddinSetupRoute />);
    await waitFor(() => expect(fetchedManifests()).toHaveLength(1));
    fireEvent.click(screen.getByRole("button", { name: "Word" }));
    if (distribution) {
      fireEvent.click(screen.getByRole("button", { name: distribution }));
      await waitFor(() => expect(fetchedManifests()).toHaveLength(2));
      await waitFor(() =>
        expect(
          screen.getByRole("button", { name: "Download Word manifest" }),
        ).toBeEnabled(),
      );
    }
  }

  it("offers Word as a selectable product and refetches the document manifest", async () => {
    await selectWord();

    const requested = fetchedManifests();
    expect(requested.at(0)).toContain("manifest.xml");
    expect(requested.at(0)).not.toContain("manifest-document.xml");
    expect(requested.at(1)).toContain("manifest-document.xml");
    expect(screen.getByRole("button", { name: "Word" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  function stubDownload(): HTMLAnchorElement {
    vi.stubGlobal("URL", {
      ...URL,
      createObjectURL: vi.fn(() => "blob:manifest"),
      revokeObjectURL: vi.fn(),
    });
    const anchor = document.createElement("a");
    vi.spyOn(anchor, "click").mockImplementation(() => undefined);
    vi.spyOn(document, "createElement").mockReturnValue(anchor);
    return anchor;
  }

  it("downloads the document manifest under its own filename", async () => {
    await selectWord();

    const anchor = stubDownload();
    fireEvent.click(
      screen.getByRole("button", { name: "Download Word manifest" }),
    );

    expect(anchor.click).toHaveBeenCalled();
    expect(anchor.download).toBe("manifest-document.xml");
  });

  it("leaves the Outlook download filename alone, on both Exchange variants", async () => {
    render(<AddinSetupRoute />);
    await waitFor(() => expect(fetchedManifests()).toHaveLength(1));
    fireEvent.click(
      screen.getByRole("button", {
        name: "Exchange Server SE / Exchange Server 2016",
      }),
    );
    await waitFor(() => expect(fetchedManifests()).toHaveLength(2));
    expect(fetchedManifests().at(1)).toContain("manifest-exchange-server.xml");

    const anchor = stubDownload();
    fireEvent.click(
      screen.getByRole("button", { name: "Download manifest.xml" }),
    );

    expect(anchor.download).toBe("manifest.xml");
  });

  it("shows no Exchange-setup selector, because Word has no mailbox axis", async () => {
    await selectWord();

    expect(screen.queryByText("Exchange setup")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Exchange Online" }),
    ).not.toBeInTheDocument();
  });

  it("requires an explicit distribution choice before fetching or downloading", async () => {
    await selectWord(null);
    expect(fetchedManifests()).toHaveLength(1);
    expect(
      screen.getByRole("button", { name: "Download Word manifest" }),
    ).toBeDisabled();
    expect(screen.getByLabelText("Manifest preview")).toHaveValue("");
    expect(
      screen.getByText(/eligible Microsoft 365 subscription licences/),
    ).toBeVisible();
    expect(
      screen.queryByRole("button", { name: /Network share/ }),
    ).not.toBeInTheDocument();
  });

  it("shows only integrated deployment instructions and shared authentication prerequisites", async () => {
    await selectWord();
    expect(fetchedManifests().at(-1)).toContain("distribution=integrated-apps");
    expect(
      screen.getByText(/Assign it to the intended users or groups/),
    ).toBeVisible();
    expect(
      screen.queryByText(/Upload the XML to the Apps for Office library/),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: "Open app catalog docs" }),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByText("Authentication prerequisites"));
    expect(
      screen.getByText(`brk-multihub://${window.location.host}`),
    ).toBeVisible();
    expect(
      screen.getByText(`${window.location.origin}/oauth2/callback`),
    ).toBeVisible();
  });

  it("downloads the SharePoint variant and shows its instructions only", async () => {
    await selectWord("SharePoint app catalog");
    expect(fetchedManifests().at(-1)).toContain("distribution=sharepoint");
    expect(
      screen.getByText(/Upload the XML to the Apps for Office library/),
    ).toBeVisible();
    expect(
      screen.queryByText(/Assign it to the intended users or groups/),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: "Open Integrated Apps" }),
    ).not.toBeInTheDocument();
    const anchor = stubDownload();
    fireEvent.click(
      screen.getByRole("button", { name: "Download Word manifest" }),
    );
    expect(anchor.download).toBe("manifest-document-sharepoint.xml");
  });

  it("disables downloads while switching and ignores a superseded response", async () => {
    await selectWord();
    let resolveSharepoint!: (value: string) => void;
    const pending = new Promise<string>((resolve) => {
      resolveSharepoint = resolve;
    });
    vi.mocked(globalThis.fetch).mockImplementation(
      async (url) =>
        ({
          ok: true,
          text: async () =>
            String(url).includes("distribution=sharepoint")
              ? pending
              : "<OfficeApp>integrated</OfficeApp>",
        }) as Response,
    );
    fireEvent.click(
      screen.getByRole("button", { name: "SharePoint app catalog" }),
    );
    expect(
      screen.getByRole("button", { name: "Download Word manifest" }),
    ).toBeDisabled();
    expect(screen.getByLabelText("Manifest preview")).not.toHaveValue(
      "<OfficeApp />",
    );
    await waitFor(() =>
      expect(fetchedManifests().at(-1)).toContain("distribution=sharepoint"),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Microsoft 365 admin center" }),
    );
    await waitFor(() =>
      expect(screen.getByLabelText("Manifest preview")).toHaveValue(
        "<OfficeApp>integrated</OfficeApp>",
      ),
    );
    await act(async () => {
      resolveSharepoint("<OfficeApp>sharepoint</OfficeApp>");
      await pending;
    });
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Download Word manifest" }),
      ).toBeEnabled(),
    );
    expect(screen.getByLabelText("Manifest preview")).toHaveValue(
      "<OfficeApp>integrated</OfficeApp>",
    );
  });
});

describe("AddinSetupRoute PowerPoint branch", () => {
  const originalOffice = Object.getOwnPropertyDescriptor(globalThis, "Office");

  beforeEach(() => {
    Reflect.deleteProperty(globalThis, "Office");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        text: async () => "<OfficeApp />",
      })),
    );
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    if (originalOffice) {
      Object.defineProperty(globalThis, "Office", originalOffice);
    }
  });

  function fetchedManifests(): string[] {
    return vi
      .mocked(globalThis.fetch)
      .mock.calls.map(([url]) => String(url))
      .filter((url) => url.includes("manifest"));
  }

  function stubDownload(): HTMLAnchorElement {
    vi.stubGlobal("URL", {
      ...URL,
      createObjectURL: vi.fn(() => "blob:manifest"),
      revokeObjectURL: vi.fn(),
    });
    const anchor = document.createElement("a");
    vi.spyOn(anchor, "click").mockImplementation(() => undefined);
    vi.spyOn(document, "createElement").mockReturnValue(anchor);
    return anchor;
  }

  async function selectPowerPoint(
    distribution: "Microsoft 365 admin center" | "SharePoint app catalog",
  ) {
    render(<AddinSetupRoute />);
    await waitFor(() => expect(fetchedManifests()).toHaveLength(1));
    fireEvent.click(screen.getByRole("button", { name: "PowerPoint" }));
    expect(
      screen.getByRole("button", { name: "Download PowerPoint manifest" }),
    ).toBeDisabled();
    expect(fetchedManifests()).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: distribution }));
    await waitFor(() => expect(fetchedManifests()).toHaveLength(2));
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Download PowerPoint manifest" }),
      ).toBeEnabled(),
    );
  }

  it("offers PowerPoint next to Word and downloads its own manifest", async () => {
    await selectPowerPoint("Microsoft 365 admin center");

    const requested = fetchedManifests().at(-1);
    expect(requested).toContain("manifest-presentation.xml");
    expect(requested).toContain("distribution=integrated-apps");
    expect(screen.getByRole("button", { name: "PowerPoint" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(
      screen.getByText(/restart PowerPoint and open Erato from its ribbon/),
    ).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Download Word manifest" }),
    ).not.toBeInTheDocument();

    const anchor = stubDownload();
    fireEvent.click(
      screen.getByRole("button", { name: "Download PowerPoint manifest" }),
    );
    expect(anchor.download).toBe("manifest-presentation.xml");
  });

  it("downloads the SharePoint variant with PowerPoint instructions", async () => {
    await selectPowerPoint("SharePoint app catalog");

    expect(fetchedManifests().at(-1)).toContain(
      "manifest-presentation.xml?distribution=sharepoint",
    );
    expect(
      screen.getByText(/In PowerPoint on Windows, open File/),
    ).toBeVisible();
    expect(
      screen.getByText(/does not support PowerPoint on Mac/),
    ).toBeVisible();
    fireEvent.click(screen.getByText("Authentication prerequisites"));
    expect(
      screen.getByText(/PowerPoint on the web has no Office sign-in/),
    ).toBeVisible();

    const anchor = stubDownload();
    fireEvent.click(
      screen.getByRole("button", { name: "Download PowerPoint manifest" }),
    );
    expect(anchor.download).toBe("manifest-presentation-sharepoint.xml");
  });

  it("keeps the chosen distribution when switching between Word and PowerPoint", async () => {
    render(<AddinSetupRoute />);
    await waitFor(() => expect(fetchedManifests()).toHaveLength(1));
    fireEvent.click(screen.getByRole("button", { name: "Word" }));
    fireEvent.click(
      screen.getByRole("button", { name: "SharePoint app catalog" }),
    );
    await waitFor(() =>
      expect(fetchedManifests().at(-1)).toContain(
        "manifest-document.xml?distribution=sharepoint",
      ),
    );

    fireEvent.click(screen.getByRole("button", { name: "PowerPoint" }));
    await waitFor(() =>
      expect(fetchedManifests().at(-1)).toContain(
        "manifest-presentation.xml?distribution=sharepoint",
      ),
    );
    expect(
      screen.getByRole("button", { name: "SharePoint app catalog" }),
    ).toHaveAttribute("aria-pressed", "true");
    expect(
      screen.getByText(/In PowerPoint on Windows, open File/),
    ).toBeVisible();
    expect(
      screen.queryByText(/In Word on Windows, open File/),
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Word" }));
    await waitFor(() =>
      expect(fetchedManifests().at(-1)).toContain(
        "manifest-document.xml?distribution=sharepoint",
      ),
    );
    expect(screen.getByText(/In Word on Windows, open File/)).toBeVisible();
    expect(
      screen.queryByText(/In PowerPoint on Windows, open File/),
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "PowerPoint" }));
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Download PowerPoint manifest" }),
      ).toBeEnabled(),
    );
    const anchor = stubDownload();
    fireEvent.click(
      screen.getByRole("button", { name: "Download PowerPoint manifest" }),
    );
    expect(anchor.download).toBe("manifest-presentation-sharepoint.xml");
  });

  it("names the supported PowerPoint versions only under PowerPoint", async () => {
    await selectPowerPoint("Microsoft 365 admin center");
    expect(
      screen.getByText(/Microsoft 365 on Windows, Mac and the web/),
    ).toBeVisible();
    expect(screen.getByText(/Office LTSC 2024/)).toBeVisible();

    fireEvent.click(screen.getByRole("button", { name: "Word" }));
    expect(screen.queryByText(/Office LTSC 2024/)).not.toBeInTheDocument();
  });

  it("shows the load error and keeps the download disabled when the bundle has no PowerPoint manifest", async () => {
    vi.mocked(globalThis.fetch).mockImplementation(
      async (url) =>
        (String(url).includes("manifest-presentation.xml")
          ? { ok: false, status: 404, text: async () => "not found" }
          : { ok: true, text: async () => "<OfficeApp />" }) as Response,
    );
    render(<AddinSetupRoute />);
    await waitFor(() => expect(fetchedManifests()).toHaveLength(1));
    fireEvent.click(screen.getByRole("button", { name: "PowerPoint" }));
    fireEvent.click(
      screen.getByRole("button", { name: "Microsoft 365 admin center" }),
    );

    expect(
      await screen.findByText("Failed to load manifest (404)"),
    ).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Download PowerPoint manifest" }),
    ).toBeDisabled();
    expect(screen.getByLabelText("Manifest preview")).toHaveValue("");
  });

  it("keeps Excel unavailable", async () => {
    render(<AddinSetupRoute />);
    await waitFor(() => expect(fetchedManifests()).toHaveLength(1));
    const excel = screen.getByRole("button", { name: "Excel" });
    expect(excel).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(excel);
    expect(excel).toHaveAttribute("aria-pressed", "false");
    expect(fetchedManifests()).toHaveLength(1);
  });
});

describe("AddinSetupRoute Teams bot section", () => {
  const originalOffice = Object.getOwnPropertyDescriptor(globalThis, "Office");
  const botId = "11111111-2222-3333-4444-555555555555";

  function stubTeamsManifest(manifest: object, setupInfo?: object) {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => ({
        ok: !String(url).includes("teams/bot-setup.json") || !!setupInfo,
        text: async () =>
          String(url).includes("teams/manifest.json")
            ? JSON.stringify(manifest)
            : String(url).includes("teams/bot-setup.json")
              ? JSON.stringify(setupInfo)
              : "<OfficeApp />",
      })),
    );
  }

  async function selectTeams() {
    render(<AddinSetupRoute />);
    fireEvent.click(await screen.findByRole("button", { name: "Teams" }));
    const preview = screen.getByLabelText<HTMLTextAreaElement>(
      "Teams manifest preview (JSON)",
    );
    await waitFor(() => expect(preview.value).toContain("webApplicationInfo"));
  }

  beforeEach(() => {
    Reflect.deleteProperty(globalThis, "Office");
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    if (originalOffice) {
      Object.defineProperty(globalThis, "Office", originalOffice);
    }
  });

  it("says when the deployment's settings could not be read", async () => {
    stubTeamsManifest({
      bots: [{ botId }],
      webApplicationInfo: { id: authAppId, resource: `api://${authAppId}` },
    });
    await selectTeams();
    expect(
      screen.getByText(/could not read the deployment’s Teams bot settings/),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/This package also contains the Teams bot/),
    ).toBeVisible();
  });

  it("stays hidden when the manifest has no bot", async () => {
    stubTeamsManifest({
      webApplicationInfo: { id: "tab", resource: "api://tab" },
    });
    await selectTeams();

    expect(
      screen.queryByRole("heading", { name: "Teams bot" }),
    ).not.toBeInTheDocument();
  });

  const authAppId = "22222222-2222-2222-2222-222222222222";
  const tenantId = "33333333-3333-3333-3333-333333333333";
  const subscriptionId = "44444444-4444-4444-4444-444444444444";

  async function prepareCommands() {
    stubTeamsManifest({
      bots: [{ botId }],
      webApplicationInfo: { id: authAppId, resource: `api://${authAppId}` },
    });
    await selectTeams();
    fireEvent.change(screen.getByLabelText("Tenant ID"), {
      target: { value: tenantId },
    });
    fireEvent.change(screen.getByLabelText("Subscription ID"), {
      target: { value: subscriptionId },
    });
  }

  it("offers Cloud Shell and reviewable source without a local download/upload", async () => {
    stubTeamsManifest({
      bots: [{ botId }],
      webApplicationInfo: { id: authAppId, resource: `api://${authAppId}` },
    });
    await selectTeams();
    expect(screen.getByRole("heading", { name: "Teams bot" })).toBeVisible();
    expect(
      screen.getByText(/The first command only reads Azure and Entra/),
    ).toBeVisible();
    expect(
      screen.getByRole("link", { name: "Open Azure Cloud Shell" }),
    ).toHaveAttribute("href", "https://shell.azure.com/powershell");
    expect(screen.getByRole("button", { name: "View script" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Copy command" })).toBeDisabled();
    expect(
      screen.queryByRole("button", { name: "Download Cloud Shell helper" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("link", {
        name: "Manual setup and troubleshooting guide",
      }),
    ).toHaveAttribute("href", "https://erato.chat/docs/integrations/ms_teams");
    fireEvent.click(screen.getByRole("button", { name: "View script" }));
    expect(
      screen.getByLabelText<HTMLTextAreaElement>("PowerShell source").value,
    ).toContain("SupportsShouldProcess");
  });

  it("copies a check command only after target details are valid", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    await prepareCommands();
    fireEvent.click(screen.getByRole("button", { name: "Copy command" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledOnce());
    const command = writeText.mock.calls[0][0] as string;
    expect(command).toContain(tenantId);
    expect(command).toContain(subscriptionId);
    expect(command).toContain(`api://${window.location.host}/botid-${botId}`);
    expect(command).toContain("Get-FileHash");
    expect(command).not.toContain("-Apply");
    expect(screen.getByRole("button", { name: "Copied!" })).toBeVisible();
    fireEvent.change(screen.getByLabelText("Tenant ID"), {
      target: { value: "wrong" },
    });
    expect(screen.getByRole("button", { name: "Copy command" })).toBeDisabled();
    // No interruption while typing; the error appears once the field is left.
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    fireEvent.blur(screen.getByLabelText("Tenant ID"));
    expect(screen.getByRole("alert")).toHaveTextContent("Enter complete IDs");
    expect(screen.getByLabelText("Tenant ID")).toHaveAttribute(
      "aria-describedby",
      "teams-target-error",
    );
  });

  it("provides a selectable command if clipboard permission is denied", async () => {
    vi.stubGlobal("navigator", {
      ...navigator,
      clipboard: { writeText: vi.fn().mockRejectedValue(new Error("denied")) },
    });
    await prepareCommands();
    fireEvent.click(screen.getByRole("button", { name: "Copy command" }));
    expect(await screen.findByRole("status")).toHaveTextContent(
      "Clipboard access is unavailable",
    );
    expect(screen.getByLabelText("Copy command")).toBeVisible();
  });

  it("keeps apply separate and blocks reuse of the existing connection name", async () => {
    await prepareCommands();
    fireEvent.click(screen.getByText("Preview and apply changes"));
    expect(
      screen.getByRole("button", { name: "Copy preview command" }),
    ).toBeEnabled();
    expect(
      screen.getByRole("button", { name: "Copy apply command" }),
    ).toBeEnabled();
    expect(
      screen.getByLabelText<HTMLTextAreaElement>("Copy preview command").value,
    ).toContain("-WhatIf");
    expect(
      screen.getByLabelText<HTMLTextAreaElement>("Copy apply command").value,
    ).toContain("-Apply");
    fireEvent.change(screen.getByLabelText("SSO connection name"), {
      target: { value: "GRAPH" },
    });
    expect(
      screen.getByRole("button", { name: "Copy apply command" }),
    ).toBeDisabled();
    expect(screen.getByRole("status")).toHaveTextContent(
      "The check can use the current connection",
    );
    expect(screen.getByRole("button", { name: "Copy command" })).toBeEnabled();
  });

  describe("with the deployment's setup info", () => {
    const publicEndpoint =
      "https://teams-bot.example.com/api/integrations/ms_teams/messages";
    const setupInfo = {
      botAppId: botId,
      authAppId,
      tenantId,
      connectionName: "graph-sso",
      ssoResource: `api://${window.location.host}/botid-${botId}`,
      messagingEndpoint: publicEndpoint,
      messagingEndpointConfigured: true,
      status: { activityReceived: false, credential: "unknown" },
    };

    async function selectTeamsWithInfo(info: object = setupInfo) {
      stubTeamsManifest(
        {
          bots: [{ botId }],
          webApplicationInfo: {
            id: authAppId,
            resource: `api://${window.location.host}/botid-${botId}`,
          },
        },
        info,
      );
      await selectTeams();
      await waitFor(() =>
        expect(screen.getByLabelText<HTMLInputElement>("Tenant ID").value).toBe(
          tenantId,
        ),
      );
    }

    it("lists prerequisites with the configured public endpoint", async () => {
      await selectTeamsWithInfo();
      expect(
        screen.getByRole("heading", { name: "Before you start" }),
      ).toBeVisible();
      expect(screen.getAllByText(publicEndpoint)[0]).toBeVisible();
      expect(
        screen.queryByText(/This is the address this page was opened at/),
      ).not.toBeInTheDocument();
      expect(
        screen.getByText(/No Teams message has reached Erato yet/),
      ).toBeVisible();
      // Erato already uses these values: no redeploy step for its administrator.
      expect(
        screen.queryByText("Settings for your Erato administrator"),
      ).not.toBeInTheDocument();
    });

    it("passes the endpoint and a new bot to the helper command", async () => {
      await selectTeamsWithInfo();
      fireEvent.change(screen.getByLabelText("Subscription ID"), {
        target: { value: subscriptionId },
      });
      fireEvent.change(screen.getByLabelText("Resource group"), {
        target: { value: "rg-erato" },
      });
      fireEvent.blur(screen.getByLabelText("Resource group"));
      expect(screen.getByLabelText("Bot name")).toHaveAttribute(
        "aria-invalid",
        "true",
      );
      expect(screen.getByLabelText("Resource group")).toHaveAttribute(
        "aria-invalid",
        "false",
      );
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Enter both a resource group and a bot name",
      );
      expect(
        screen.getByRole("button", { name: "Copy command" }),
      ).toBeDisabled();
      fireEvent.change(screen.getByLabelText("Bot name"), {
        target: { value: "erato-teams-bot" },
      });
      const command =
        screen.getByLabelText<HTMLTextAreaElement>("Copy command").value;
      expect(command).toContain(`MessagingEndpoint = '${publicEndpoint}'`);
      expect(command).toContain("ResourceGroup = 'rg-erato'");
      expect(command).toContain("BotName = 'erato-teams-bot'");
      expect(command).toContain(`TenantId = '${tenantId}'`);
    });

    it("shows what Erato has seen and refreshes it", async () => {
      await selectTeamsWithInfo({
        ...setupInfo,
        messagingEndpointConfigured: false,
        status: { activityReceived: true, credential: "rejected" },
      });
      expect(
        screen.getByText(/This is the address this page was opened at/),
      ).toBeVisible();
      expect(
        screen.getByText(/A Teams message from this tenant arrived/),
      ).toBeVisible();
      expect(
        screen.getByText(/Entra rejected Erato’s bot credential/),
      ).toBeVisible();
      const requests = () =>
        vi
          .mocked(globalThis.fetch)
          .mock.calls.filter(([url]) => String(url).includes("bot-setup.json"))
          .length;
      const before = requests();
      fireEvent.click(screen.getByRole("button", { name: "Refresh status" }));
      await waitFor(() => expect(requests()).toBe(before + 1));
    });

    it("explains a bot app unknown to the tenant", async () => {
      await selectTeamsWithInfo({
        ...setupInfo,
        status: { activityReceived: false, credential: "app_not_in_tenant" },
      });
      expect(
        screen.getByText(/Entra does not find Erato’s bot app in this tenant/),
      ).toBeVisible();
    });

    it("asks to turn single sign-on on when the deployment keeps it off", async () => {
      await selectTeamsWithInfo({ ...setupInfo, ssoEnabled: false });
      expect(
        screen.getByText(/Single sign-on is turned off in this deployment/),
      ).toBeInTheDocument();
      expect(screen.getByText(/sso_enabled = true/)).toBeInTheDocument();
    });

    it("asks for Erato settings when a different connection is chosen", async () => {
      await selectTeamsWithInfo();
      fireEvent.change(screen.getByLabelText("SSO connection name"), {
        target: { value: "teams-sso" },
      });
      expect(
        screen.getByText("Settings for your Erato administrator"),
      ).toBeInTheDocument();
    });
  });
});
