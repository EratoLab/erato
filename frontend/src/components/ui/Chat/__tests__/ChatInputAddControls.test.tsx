import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { componentRegistry } from "@/config/componentRegistry";
import { MODELS } from "@/lib/shell/menus/__fixtures__/modelMenu.fixtures";
import {
  emitHostShellEvent,
  installHostShell,
  removeHostShell,
} from "@/test/hostShellStub";

import { ChatInputAddControls } from "../ChatInputAddControls";

import type {
  ChatInputAddMenuActions,
  ChatInputAddMenuData,
} from "../ChatInputAddControls";
import type { ChatAddMenuExtraContentProps } from "@/config/componentRegistry";
import type { FacetInfo } from "@/lib/generated/v1betaApi/v1betaApiSchemas";

const onSelectDisk = vi.fn();
vi.mock("@/hooks/files/useChatFileSources", () => ({
  useChatFileSources: () => ({
    isProcessing: false,
    fileSources: ["computer"],
    onSelectDisk,
    onSelectCloud: vi.fn(),
    onSelectFiles: vi.fn(),
    dropzoneRootProps: (props: object = {}) => props,
    dropzoneInputProps: (props: object = {}) => props,
    cloudPickerProps: null,
  }),
}));

const seenExtraContentProps: ChatAddMenuExtraContentProps[] = [];
function ProbeExtraContent(props: ChatAddMenuExtraContentProps) {
  seenExtraContentProps.push(props);
  return <div data-testid="probe-extra-content" />;
}

const facets: FacetInfo[] = [
  { id: "web_search", display_name: "Web search", default_enabled: false },
];

function renderControls(
  props: Partial<{
    uploadDisabled: boolean;
    menu: Partial<ChatInputAddMenuData>;
    actions: Partial<ChatInputAddMenuActions>;
    onToggleFacet: (facetId: string) => void;
  }> = {},
) {
  return render(
    <ChatInputAddControls
      canUpload
      upload={{ message: "" }}
      facets={facets}
      selectedFacetIds={[]}
      onToggleFacet={props.onToggleFacet ?? (() => {})}
      menu={{ onlySingleFacet: false, ...props.menu }}
      actions={{
        openConnectors: vi.fn(),
        openAssistants: vi.fn(),
        compact: vi.fn(),
        selectModel: vi.fn(),
        ...props.actions,
      }}
      uploadDisabled={props.uploadDisabled}
    />,
  );
}

const connectors: ChatInputAddMenuData["connectors"] = {
  servers: [
    {
      id: "linear",
      display_name: "Linear",
      connection_status: "SUCCESS",
      authentication_mode: "oauth2",
    },
    {
      id: "jira",
      display_name: "Jira",
      connection_status: "NEEDS_AUTHENTICATION",
      authentication_mode: "oauth2",
    },
  ],
  disabledServerIds: ["linear"],
  writeToolsEnabled: true,
};

describe("ChatInputAddControls", () => {
  const previousExtraContent = componentRegistry.ChatAddMenuExtraContent;

  afterEach(() => {
    componentRegistry.ChatAddMenuExtraContent = previousExtraContent;
    seenExtraContentProps.length = 0;
    removeHostShell();
  });

  // Newer WebKit opens its photo and files menu from the file input's box,
  // so the input lies where the "+" is.
  it("lays the file input over the + without hiding or blocking it", () => {
    renderControls();

    const input = screen.getByLabelText("Upload files from disk");
    const trigger = screen.getByTestId("chat-input-add-menu-trigger");
    expect(input.parentElement?.parentElement).toBe(trigger.parentElement);
    expect(trigger.parentElement).toHaveClass("relative");
    expect(input).toHaveAttribute("aria-hidden", "true");
    expect(input).toHaveStyle({
      position: "absolute",
      width: "100%",
      height: "100%",
      opacity: "0",
      pointerEvents: "none",
    });
    // A host app's own file menu grows from it too.
    expect(input).toHaveAttribute("data-file-menu-anchor");
  });

  it("leaves the file menu's place to a host's composer bar that draws the +", () => {
    render(
      <ChatInputAddControls
        canUpload
        upload={{ message: "" }}
        facets={facets}
        selectedFacetIds={[]}
        onToggleFacet={() => {}}
        menu={{ onlySingleFacet: false }}
        actions={{
          openConnectors: vi.fn(),
          openAssistants: vi.fn(),
          compact: vi.fn(),
          selectModel: vi.fn(),
        }}
        composerBar={{ active: true, onAddMenu: vi.fn() }}
      />,
    );
    expect(screen.getByLabelText("Upload files from disk")).not.toHaveAttribute(
      "data-file-menu-anchor",
    );
  });

  // Host rows add files through onSelectFiles, so they must see the
  // attachment-limit state — overflow past the limit is silently discarded
  // by the composer merge, not rejected.
  it("forwards the upload-limit state to host extra content", () => {
    componentRegistry.ChatAddMenuExtraContent = ProbeExtraContent;

    renderControls({ uploadDisabled: true });
    fireEvent.click(screen.getByTestId("chat-input-add-menu-trigger"));

    expect(screen.getByTestId("probe-extra-content")).toBeInTheDocument();
    const props = seenExtraContentProps.at(-1);
    expect(props?.uploadDisabled).toBe(true);
    expect(props?.disabled).toBe(false);
  });

  it("leaves host extra content enabled below the limit", () => {
    componentRegistry.ChatAddMenuExtraContent = ProbeExtraContent;

    renderControls();
    fireEvent.click(screen.getByTestId("chat-input-add-menu-trigger"));

    const props = seenExtraContentProps.at(-1);
    expect(props?.uploadDisabled).toBe(false);
    expect(props?.disabled).toBe(false);
  });

  // Both rows open a dialog that focuses itself: the menu's usual delayed
  // close would return focus to the "+" trigger behind the overlay.
  it("renders the assistants as one row that opens their dialog at once", () => {
    const openAssistants = vi.fn();
    renderControls({
      menu: { assistants: { suggested: [{ id: "a-1", name: "Researcher" }] } },
      actions: { openAssistants },
    });
    fireEvent.click(screen.getByTestId("chat-input-add-menu-trigger"));

    const row = screen.getByTestId("chat-input-add-menu-extra-ask-assistant");
    expect(row).toHaveTextContent("Ask an assistant…");
    expect(row).toHaveTextContent("Researcher");

    fireEvent.click(row);
    expect(openAssistants).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });

  it("renders the connectors as one row with their summary that opens their dialog at once", () => {
    const openConnectors = vi.fn();
    renderControls({ menu: { connectors }, actions: { openConnectors } });
    fireEvent.click(screen.getByTestId("chat-input-add-menu-trigger"));

    const row = screen.getByTestId("chat-input-add-menu-extra-connectors");
    expect(row).toHaveAttribute("role", "menuitem");
    expect(row).toHaveTextContent("Connectors…");
    expect(row).toHaveTextContent("Off: Linear · 1 to connect");

    fireEvent.click(row);
    expect(openConnectors).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });

  it("orders the connectors before the assistants, without group headers", () => {
    renderControls({
      menu: {
        assistants: { suggested: [{ id: "a-1", name: "Researcher" }] },
        connectors: { servers: [], writeToolsEnabled: false },
      },
    });
    fireEvent.click(screen.getByTestId("chat-input-add-menu-trigger"));

    const rows = screen
      .getAllByTestId(/^chat-input-add-menu-extra-/)
      .map((row) => row.dataset.testid);
    expect(rows).toEqual([
      "chat-input-add-menu-extra-connectors",
      "chat-input-add-menu-extra-ask-assistant",
    ]);
    expect(screen.queryByText("Assistants")).not.toBeInTheDocument();
  });

  it("says under each locked tool why it is set", () => {
    renderControls({
      menu: { toolsLocked: { reason: "Set by the assistant." } },
    });
    fireEvent.click(screen.getByTestId("chat-input-add-menu-trigger"));

    const tool = screen.getByTestId("chat-input-add-menu-tool-web_search");
    expect(tool).toHaveTextContent("Set by the assistant.");
    expect(tool).toHaveAttribute("aria-disabled", "true");
  });

  it("draws the web menu from the description the app gets", () => {
    renderControls({ menu: { connectors } });

    fireEvent.click(screen.getByTestId("chat-input-add-menu-trigger"));
    expect(screen.getByText("Upload from Computer")).toBeInTheDocument();
    for (const facet of facets) {
      expect(
        screen.getByTestId(`chat-input-add-menu-tool-${facet.id}`),
      ).toBeInTheDocument();
    }
    expect(
      screen.getByTestId("chat-input-add-menu-extra-connectors"),
    ).toBeInTheDocument();
  });

  it("keeps the web rows' own ids, and picks a model from its page", () => {
    const selectModel = vi.fn();
    const [first, second] = MODELS;
    renderControls({
      menu: {
        model: {
          models: MODELS,
          selectedId: first.chat_provider_id,
          ready: true,
        },
      },
      actions: { selectModel },
    });

    fireEvent.click(screen.getByTestId("chat-input-add-menu-trigger"));
    expect(
      screen.getByTestId("chat-input-add-menu-source-computer"),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("chat-input-add-menu-page-model"));
    fireEvent.click(
      screen.getByTestId(
        `chat-input-add-menu-extra-model-${second.chat_provider_id}`,
      ),
    );
    expect(selectModel).toHaveBeenCalledWith(second.chat_provider_id);
  });

  describe("models with reasoning levels", () => {
    const [first, second] = MODELS;
    const solver = {
      ...second,
      reasoning_effort_default: "medium" as const,
      reasoning_effort_options: ["low", "high"] as ("low" | "high")[],
    };

    it("opens a model's levels as a page inside the models, and back again", () => {
      const chooseEffort = vi.fn();
      const selectModel = vi.fn();
      renderControls({
        menu: {
          model: {
            models: [first, solver],
            selectedId: solver.chat_provider_id,
            ready: true,
            effort: {
              values: { [solver.chat_provider_id]: "high" },
              ready: true,
            },
          },
        },
        actions: { chooseEffort, selectModel },
      });

      fireEvent.click(screen.getByTestId("chat-input-add-menu-trigger"));
      const modelsRow = screen.getByTestId("chat-input-add-menu-page-model");
      expect(modelsRow).toHaveTextContent(
        `${solver.model_display_name} · High`,
      );
      fireEvent.click(modelsRow);

      // The plain model is picked at once; the one with levels opens them.
      expect(
        screen.getByTestId(
          `chat-input-add-menu-extra-model-${first.chat_provider_id}`,
        ),
      ).toHaveAttribute("role", "menuitemradio");
      const solverRow = screen.getByTestId(
        `chat-input-add-menu-page-model-${solver.chat_provider_id}`,
      );
      expect(solverRow).toHaveTextContent("High");
      expect(solverRow.querySelector("svg")).not.toBeNull();
      fireEvent.click(solverRow);

      expect(
        screen.getByTestId("chat-input-add-menu-page-back"),
      ).toHaveTextContent(solver.model_display_name);
      expect(
        screen.getByTestId(
          `chat-input-add-menu-extra-effort:high:${solver.chat_provider_id}`,
        ),
      ).toHaveAttribute("aria-checked", "true");

      // Back goes one page up, to the models.
      fireEvent.click(screen.getByTestId("chat-input-add-menu-page-back"));
      expect(
        screen.getByTestId(
          `chat-input-add-menu-page-model-${solver.chat_provider_id}`,
        ),
      ).toBeInTheDocument();
      fireEvent.click(
        screen.getByTestId(
          `chat-input-add-menu-page-model-${solver.chat_provider_id}`,
        ),
      );
      fireEvent.click(
        screen.getByTestId(
          `chat-input-add-menu-extra-effort:low:${solver.chat_provider_id}`,
        ),
      );
      expect(chooseEffort).toHaveBeenCalledWith(solver.chat_provider_id, "low");
      expect(selectModel).not.toHaveBeenCalled();
    });

    it("opens the levels of a sole model from its row", () => {
      const chooseEffort = vi.fn();
      renderControls({
        menu: {
          model: {
            models: [solver],
            selectedId: solver.chat_provider_id,
            ready: true,
            effort: { values: {}, ready: true },
          },
        },
        actions: { chooseEffort },
      });

      fireEvent.click(screen.getByTestId("chat-input-add-menu-trigger"));
      fireEvent.click(
        screen.getByTestId(
          `chat-input-add-menu-page-model-${solver.chat_provider_id}`,
        ),
      );
      fireEvent.click(
        screen.getByTestId(
          `chat-input-add-menu-extra-effort:default:${solver.chat_provider_id}`,
        ),
      );
      expect(chooseEffort).toHaveBeenCalledWith(solver.chat_provider_id, null);
    });
  });

  describe("in an app with system menus", () => {
    const answers = (show: unknown = { shown: true, chosen: null }) =>
      vi.fn((method: string) =>
        Promise.resolve(
          method === "systemMenus.attach"
            ? { attached: true }
            : method === "systemMenus.show"
              ? show
              : { updated: true },
        ),
      );

    it("hands the app the same rows and does what a pick asks", async () => {
      const request = installHostShell({ systemMenus: 1 }, answers());
      const onToggleFacet = vi.fn();
      const openConnectors = vi.fn();
      renderControls({
        menu: { connectors },
        actions: { openConnectors },
        onToggleFacet,
      });

      await waitFor(
        () =>
          expect(request).toHaveBeenCalledWith(
            "systemMenus.attach",
            expect.objectContaining({ id: "chat-input-add" }),
          ),
        { timeout: 2000 },
      );
      const params = request.mock.calls.find(
        ([method]) => method === "systemMenus.attach",
      )?.[1] as { items: { id: string; children?: { id: string }[] }[] };
      expect(params.items.map((section) => section.id)).toEqual([
        "section:uploads",
        "section:tools",
        "section:connectors",
      ]);

      emitHostShellEvent("systemMenus.toggled", {
        id: "chat-input-add",
        itemId: "tool:web_search",
        on: true,
      });
      expect(onToggleFacet).toHaveBeenCalledWith("web_search");
      emitHostShellEvent("systemMenus.chosen", {
        id: "chat-input-add",
        itemId: "connectors",
      });
      await waitFor(() => expect(openConnectors).toHaveBeenCalledTimes(1));
      emitHostShellEvent("systemMenus.chosen", {
        id: "chat-input-add",
        itemId: "upload:computer",
      });
      await waitFor(() => expect(onSelectDisk).toHaveBeenCalledTimes(1));
    });

    it("keeps the web menu while a host draws rows of its own", async () => {
      componentRegistry.ChatAddMenuExtraContent = ProbeExtraContent;
      const request = installHostShell({ systemMenus: 1 }, answers());
      renderControls();

      fireEvent.click(screen.getByTestId("chat-input-add-menu-trigger"));
      expect(screen.getByTestId("probe-extra-content")).toBeInTheDocument();
      expect(request).not.toHaveBeenCalled();
    });

    it("opens the web menu where the app cannot draw this one", async () => {
      installHostShell(
        { systemMenus: 1 },
        answers({ shown: false, unsupported: ["items[1].badge"] }),
      );
      renderControls();

      fireEvent.click(screen.getByTestId("chat-input-add-menu-trigger"));
      expect(
        await screen.findByRole("menu", {}, { timeout: 2000 }),
      ).toBeInTheDocument();
    });
  });
});
