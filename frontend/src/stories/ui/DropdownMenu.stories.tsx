import { within, userEvent } from "storybook/test";

import { DropdownMenu } from "../../components/ui/Controls/DropdownMenu";
import {
  CloseIcon,
  EditIcon,
  TimerIcon,
  Trash,
} from "../../components/ui/icons";
import { defaultTheme } from "../../config/theme";

import type { Meta, StoryObj } from "@storybook/react";

const meta = {
  title: "UI/DropdownMenu",
  component: DropdownMenu,
  parameters: {
    layout: "centered",
    chromatic: { delay: 300 },
  },
  decorators: [
    (Story) => (
      <div
        style={{ minHeight: "400px", paddingTop: "100px" }}
        className="bg-theme-bg-primary"
        data-theme={defaultTheme}
      >
        <Story />
      </div>
    ),
  ],
  tags: ["autodocs"],
} satisfies Meta<typeof DropdownMenu>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  args: {
    items: [
      {
        label: "Edit",
        icon: <EditIcon className="size-4" />,
        onClick: () => console.log("Edit clicked"),
      },
      {
        label: "Delete",
        icon: <Trash className="size-4" />,
        onClick: () => console.log("Delete clicked"),
        variant: "danger",
      },
    ],
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const button = canvas.getByRole("button", { name: /open menu/i });
    await userEvent.click(button);
  },
};

export const LeftAligned: Story = {
  args: {
    ...Default.args,
    align: "left",
  },
};

/** `separatorBefore` opens a new run of rows with a divider and no label. */
export const DividerWithoutLabel: Story = {
  args: {
    items: [
      {
        label: "Edit",
        icon: <EditIcon className="size-4" />,
        onClick: () => console.log("Edit clicked"),
      },
      {
        label: "Snooze until tomorrow, 9:00",
        icon: <TimerIcon className="size-4" />,
        onClick: () => console.log("Snooze clicked"),
      },
      {
        label: "Cancel",
        icon: <CloseIcon className="size-4" />,
        onClick: () => console.log("Cancel clicked"),
        variant: "danger",
        separatorBefore: true,
      },
    ],
  },
  play: Default.play,
};

export const WithDisabledItem: Story = {
  args: {
    items: [
      {
        label: "Edit",
        icon: <EditIcon className="size-4" />,
        onClick: () => console.log("Edit clicked"),
      },
      {
        label: "Delete",
        icon: <Trash className="size-4" />,
        onClick: () => console.log("Delete clicked"),
        disabled: true,
        variant: "danger",
      },
    ],
  },
};

/**
 * A row that opens a sub-menu beside it, showing its current value, as the
 * sidebar filter's rows do. Its choices are radio rows, ticked by state; a
 * pick closes the whole menu.
 */
export const WithSubmenu: Story = {
  args: {
    items: [
      {
        id: "status",
        label: "Status",
        submenu: {
          value: "Active",
          items: [
            {
              id: "active",
              label: "Active",
              checkable: "radio",
              checked: true,
              onClick: () => console.log("Active picked"),
            },
            {
              id: "all",
              label: "All",
              checkable: "radio",
              onClick: () => console.log("All picked"),
            },
          ],
        },
      },
      {
        id: "reset",
        label: "Reset to defaults",
        separatorBefore: true,
        onClick: () => console.log("Reset"),
      },
    ],
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("button", { name: /open menu/i }));
    const body = within(canvasElement.ownerDocument.body);
    await userEvent.click(body.getByRole("menuitem", { name: /Status/ }));
  },
};

type Effort = "Default" | "None" | "Low" | "High";

/** A model's levels as its sub-menu: picking one picks the model too. */
const effortChoices = (model: string, current: Effort, fallback: string) =>
  (["Default", "None", "Low", "High"] as const).map((level) => ({
    id: `${model}:${level}`,
    label: level,
    ...(level === "Default" ? { description: fallback } : {}),
    checkable: "radio" as const,
    checked: level === current,
    onClick: () => console.log(`${model} with ${level}`),
  }));

/**
 * The model picker's shape: a model that offers reasoning levels is itself a
 * sub-menu row showing its level in the chat, and its sub-menu holds Default
 * (the level it stands for), None, Low and High; picking one picks the model
 * with that level. A model without levels stays a plain row. The selected
 * model is ticked, also where it is a sub-menu row (`checked`); a system menu,
 * which cannot tick one, says "Selected · High" instead.
 */
export const ModelsWithLevels: Story = {
  args: {
    dataUi: "model-selector-menu",
    matchContentWidth: true,
    triggerButtonVariant: "secondary",
    triggerIcon: <span className="text-sm">GPT-6 Astra (OpenAI) · High</span>,
    items: [
      {
        id: "gpt-5.4-mini",
        label: "GPT-5.4 Mini (EU)",
        onClick: () => console.log("GPT-5.4 Mini picked"),
      },
      {
        id: "gpt-5.6-sol",
        label: "GPT-5.6 Sol (Global)",
        onClick: () => console.log("GPT-5.6 Sol picked"),
      },
      {
        id: "gpt-6-astra",
        label: "GPT-6 Astra (OpenAI)",
        checked: true,
        submenu: {
          value: "High",
          items: effortChoices("gpt-6-astra", "High", "Medium"),
        },
      },
      {
        id: "qwen-3.8-max",
        label: "Qwen 3.8 Max (QwenCloud)",
        submenu: {
          value: "Default",
          items: effortChoices("qwen-3.8-max", "Default", "Medium"),
        },
      },
      {
        id: "kimi-k3",
        label: "Kimi K3 (Moonshot)",
        submenu: {
          value: "Low",
          items: effortChoices("kimi-k3", "Low", "High"),
        },
      },
      {
        id: "mistral-large-4",
        label: "Mistral Large 4 (Mistral)",
        onClick: () => console.log("Mistral Large 4 picked"),
      },
    ],
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("button", { name: /open menu/i }));
    const body = within(canvasElement.ownerDocument.body);
    await userEvent.click(body.getByRole("menuitem", { name: /GPT-6 Astra/ }));
  },
};
