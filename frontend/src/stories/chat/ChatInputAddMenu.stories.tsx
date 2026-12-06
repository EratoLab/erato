import { useState } from "react";
import { action } from "storybook/actions";

import { ChatInputAddMenu } from "../../components/ui/Chat/ChatInputAddMenu";
import { buildAssistantMentionSection } from "../../components/ui/Chat/assistantMentionSection";
import { buildMcpToolsSection } from "../../components/ui/Chat/mcpToolsSection";
import {
  BrainIcon,
  CodeIcon,
  ComputerIcon,
  LinkIcon,
  SearchIcon,
} from "../../components/ui/icons";

import type { AddMenuToolItem } from "../../components/ui/Chat/ChatInputAddMenu";
import type { McpServerStatus } from "../../lib/generated/v1betaApi/v1betaApiSchemas";
import type { Meta, StoryObj } from "@storybook/react";

const meta: Meta<typeof ChatInputAddMenu> = {
  title: "Chat/ChatInputAddMenu",
  component: ChatInputAddMenu,
  parameters: {
    layout: "centered",
    docs: {
      description: {
        component:
          "Unified '+' menu for the chat input. Collapses file sources, host-injected sources (e.g. Outlook email content), and tool toggles into a single anchored popover. Presentational — the container wires data and behavior.",
      },
    },
  },
  decorators: [
    (Story) => (
      // The menu opens upward from the trigger, mirroring its position above
      // the chat input — give it room at the bottom of the canvas.
      <div className="flex h-[420px] w-[360px] items-end justify-start bg-theme-bg-primary p-4">
        <Story />
      </div>
    ),
  ],
};

export default meta;
type Story = StoryObj<typeof meta>;

const fileSources = [
  {
    id: "computer",
    label: "Upload from Computer",
    icon: <ComputerIcon className="size-4" />,
    onSelect: action("select: computer"),
  },
  {
    id: "sharepoint",
    label: "Upload from Sharepoint",
    icon: <LinkIcon className="size-4" />,
    onSelect: action("select: sharepoint"),
  },
];

const baseTools = [
  { id: "web", label: "Web search", icon: <SearchIcon className="size-4" /> },
  { id: "research", label: "Research", icon: <BrainIcon className="size-4" /> },
  {
    id: "code",
    label: "Code interpreter",
    icon: <CodeIcon className="size-4" />,
  },
];

/** Stateful wrapper so toggles actually flip in the canvas. */
function InteractiveMenu({
  initialChecked = [],
  onlySingle = false,
  ...rest
}: {
  initialChecked?: string[];
  onlySingle?: boolean;
} & Partial<Parameters<typeof ChatInputAddMenu>[0]>) {
  const [checked, setChecked] = useState<string[]>(initialChecked);

  const tools: AddMenuToolItem[] = baseTools.map((tool) => ({
    ...tool,
    checked: checked.includes(tool.id),
    onToggle: () => {
      action(`toggle: ${tool.id}`)();
      setChecked((prev) => {
        if (prev.includes(tool.id)) {
          return prev.filter((id) => id !== tool.id);
        }
        return onlySingle ? [tool.id] : [...prev, tool.id];
      });
    },
  }));

  return <ChatInputAddMenu fileSources={fileSources} tools={tools} {...rest} />;
}

export const Default: Story = {
  render: () => <InteractiveMenu />,
};

export const WithToolsSelected: Story = {
  name: "With tools selected",
  render: () => <InteractiveMenu initialChecked={["web", "research"]} />,
};

export const SingleFacetMode: Story = {
  name: "Single-tool mode (radio-like)",
  render: () => <InteractiveMenu initialChecked={["web"]} onlySingle />,
};

export const FilesOnly: Story = {
  render: () => <ChatInputAddMenu fileSources={fileSources} />,
};

/**
 * Many tools — the realistic "endless growth" case for a workspace with a long
 * facet list. The popover should cap at the available height and scroll
 * internally rather than overflow the viewport.
 */
export const ManyTools: Story = {
  render: () => (
    <ChatInputAddMenu
      fileSources={fileSources}
      tools={Array.from({ length: 14 }, (_, i) => ({
        id: `tool-${i}`,
        label: `Tool option number ${i + 1}`,
        icon: <CodeIcon className="size-4" />,
        checked: i % 3 === 0,
        onToggle: action(`toggle: tool-${i}`),
      }))}
    />
  ),
};

export const ToolsOnly: Story = {
  render: () => <InteractiveMenu fileSources={[]} />,
};

/**
 * Simulates the Outlook add-in contributing an "Email content" section via
 * the `extraSections` seam — the host supplies item data, the core menu owns
 * the rendering, dividers, and close-on-select while still owning file sources
 * and tools.
 */
export const WithEmailSection: Story = {
  name: "With host email section (Outlook)",
  render: () => (
    <InteractiveMenu
      extraSections={[
        {
          id: "email-content",
          header: "Email content",
          items: [
            {
              id: "email-thread",
              label: "Email thread",
              description: "Re: Q3 rollout (3 messages).eml · 42 KB",
              onSelect: action("select: email thread"),
            },
            {
              id: "attachment-proposal",
              label: "proposal.pdf",
              description: "application/pdf · 1.2 MB",
              onSelect: action("select: attachment"),
            },
          ],
        },
      ]}
    />
  ),
};

const CONNECTOR_SERVERS: McpServerStatus[] = [
  {
    id: "linear",
    display_name: "Linear",
    connection_status: "SUCCESS",
    authentication_mode: "oauth2",
  },
  {
    id: "github",
    display_name: "GitHub",
    connection_status: "SUCCESS",
    authentication_mode: "oauth2",
  },
  {
    id: "jira",
    display_name: "Jira",
    connection_status: "NEEDS_AUTHENTICATION",
    authentication_mode: "oauth2",
  },
  {
    id: "wiki",
    display_name: "Wiki",
    connection_status: "FAILURE",
    authentication_mode: "none",
  },
];

/**
 * The connectors and the assistants below the tools, one row each. The
 * connectors row says their state in one line and opens the connectors
 * dialog; the assistants row opens the assistant dialog. Neither group has a
 * header: the row names it, and the menu draws a divider.
 */
function DialogRowsMenu({
  writeToolsEnabled = true,
}: {
  writeToolsEnabled?: boolean;
}) {
  return (
    <InteractiveMenu
      extraSections={[
        buildMcpToolsSection({
          servers: CONNECTOR_SERVERS,
          disabledServerIds: ["github"],
          writeToolsEnabled,
          onOpen: action("open connectors dialog"),
        }),
        buildAssistantMentionSection({
          suggested: [
            { id: "researcher", name: "Researcher" },
            { id: "editor", name: "Editor" },
          ],
          onOpen: action("open assistant dialog"),
        }),
      ]}
    />
  );
}

export const WithConnectorsAndAssistants: Story = {
  name: "With connectors and assistants rows",
  render: () => <DialogRowsMenu />,
};

export const WithConnectorsReadOnly: Story = {
  name: "With connectors row while changes are off",
  render: () => <DialogRowsMenu writeToolsEnabled={false} />,
};

export const Processing: Story = {
  render: () => <InteractiveMenu isProcessing />,
};

export const Disabled: Story = {
  render: () => <InteractiveMenu disabled />,
};

export const Mobile: Story = {
  render: () => <InteractiveMenu initialChecked={["web", "research"]} />,
  globals: {
    viewport: { value: "mobile", isRotated: false },
  },
};

const MODELS = [
  "GPT-5.4 Mini (EU)",
  "GPT-5.6 Sol (Global)",
  "GPT-6 Astra (OpenAI)",
  "Qwen 3.8 Max (QwenCloud)",
  "Qwen 3.8 Flash (QwenCloud)",
  "Kimi K3 (Moonshot)",
  "Mistral Large 4 (Mistral)",
];
// The models that offer reasoning levels, with the level "Default" stands for.
const LEVELS: Record<string, string> = {
  "GPT-6 Astra (OpenAI)": "Medium",
  "Qwen 3.8 Max (QwenCloud)": "Medium",
  "Kimi K3 (Moonshot)": "High",
};

function ModelSubmenuMenu() {
  const [model, setModel] = useState("GPT-6 Astra (OpenAI)");
  const [levels, setLevels] = useState<Record<string, string>>({
    "GPT-6 Astra (OpenAI)": "High",
  });
  const levelOf = (name: string) => levels[name] ?? "Default";
  const summary = LEVELS[model] ? `${model} · ${levelOf(model)}` : model;
  return (
    <InteractiveMenu
      initialChecked={["web"]}
      extraSections={[
        {
          id: "model",
          header: "Model",
          placement: "belowTools",
          submenu: { summary },
          // A model with levels opens them as a page of its own, one level
          // deeper; picking a level picks the model.
          items: MODELS.map((name) =>
            LEVELS[name]
              ? {
                  id: `model-${name}`,
                  label: name,
                  checked: name === model,
                  page: {
                    header: name,
                    summary: levelOf(name),
                    items: ["Default", "None", "Low", "High"].map((level) => ({
                      id: `effort-${level}-${name}`,
                      label: level,
                      ...(level === "Default"
                        ? { description: LEVELS[name] }
                        : {}),
                      checked: levelOf(name) === level,
                      exclusive: true,
                      onToggle: () => {
                        setLevels((current) => ({ ...current, [name]: level }));
                        setModel(name);
                      },
                    })),
                  },
                }
              : {
                  id: `model-${name}`,
                  label: name,
                  checked: name === model,
                  exclusive: true,
                  onToggle: () => setModel(name),
                },
          ),
        },
      ]}
    />
  );
}

export const ModelSubmenu: Story = {
  name: "Model as a sub-menu",
  render: () => <ModelSubmenuMenu />,
  globals: {
    viewport: { value: "mobile", isRotated: false },
  },
};
