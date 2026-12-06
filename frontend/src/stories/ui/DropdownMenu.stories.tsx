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
 * sidebar filter and the model picker's "Reasoning effort" do. Its choices
 * are radio rows, ticked by state; a pick closes the whole menu.
 */
export const WithSubmenu: Story = {
  args: {
    items: [
      {
        id: "gpt",
        label: "GPT-6 Astra",
        checked: true,
        onClick: () => console.log("Model picked"),
      },
      {
        id: "mistral",
        label: "Mistral Large 4",
        onClick: () => console.log("Model picked"),
      },
      {
        id: "effort",
        label: "Reasoning effort",
        separatorBefore: true,
        submenu: {
          value: "High",
          items: [
            {
              id: "default",
              label: "Default",
              description: "Medium",
              checkable: "radio",
              onClick: () => console.log("Default picked"),
            },
            {
              id: "low",
              label: "Low",
              checkable: "radio",
              onClick: () => console.log("Low picked"),
            },
            {
              id: "high",
              label: "High",
              checkable: "radio",
              checked: true,
              onClick: () => console.log("High picked"),
            },
          ],
        },
      },
    ],
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("button", { name: /open menu/i }));
    const body = within(canvasElement.ownerDocument.body);
    await userEvent.click(
      body.getByRole("menuitem", { name: /Reasoning effort/ }),
    );
  },
};
