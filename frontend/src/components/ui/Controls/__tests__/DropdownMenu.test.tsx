import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { act } from "react";
import { describe, expect, it, vi } from "vitest";

import { DropdownMenu } from "../DropdownMenu";

describe("DropdownMenu", () => {
  it("renders a stable dropdown panel hook when opened", async () => {
    render(
      <DropdownMenu
        items={[
          {
            label: "Rename",
            onClick: vi.fn(),
          },
        ]}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Open menu" }));

    await waitFor(() => {
      expect(document.querySelector('[data-ui="dropdown-panel"]')).toBeTruthy();
    });

    const menuItem = screen.getByRole("menuitem", { name: "Rename" });

    expect(screen.getByRole("menu")).toHaveAttribute(
      "data-ui",
      "dropdown-panel",
    );
    const panel = screen.getByRole("menu");
    // Surface and shape both come from the stylesheet; nothing but runtime
    // positioning stays inline.
    expect(panel).toHaveClass("anchored-popover-skin");
    expect(panel).toHaveAttribute("data-popover-width", "min");
    expect(panel).toHaveAttribute("data-popover-position", "fixed");
    const inlineStyle = panel.getAttribute("style") ?? "";
    for (const property of [
      "background-color",
      "border-color",
      "border-radius",
      "box-shadow",
      "width",
      "position",
    ]) {
      expect(inlineStyle).not.toContain(property);
    }
    // Active row uses the soft light highlight, not the old 2px dark ring.
    expect(menuItem.className).not.toContain("focus-ring-inset");
    expect(menuItem.className).toContain("focus:bg-theme-bg-hover");
    expect(menuItem.className).toContain("focus:ring-1");
    expect(screen.getByRole("menu").firstElementChild).toHaveClass(
      "dropdown-panel-chrome-geometry",
    );
  });

  it("does not autofocus the first item when autoFocusFirstItem is disabled", async () => {
    render(
      <DropdownMenu
        autoFocusFirstItem={false}
        items={[
          {
            label: "Rename",
            onClick: vi.fn(),
          },
          {
            label: "Delete",
            onClick: vi.fn(),
          },
        ]}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Open menu" }));

    const firstItem = await screen.findByRole("menuitem", { name: "Rename" });

    await waitFor(() => {
      expect(firstItem).not.toHaveFocus();
    });
  });

  it("positions before reveal and contains its own scroll (ERMAIN-464)", async () => {
    render(<DropdownMenu items={[{ label: "Rename", onClick: vi.fn() }]} />);

    fireEvent.click(screen.getByRole("button", { name: "Open menu" }));

    const menu = await screen.findByRole("menu");

    // Panel is revealed only after the layout-effect positioning ran; the
    // visibility guard is set explicitly (would be "hidden" if unpositioned).
    expect(menu.style.visibility).toBe("visible");
    // updatePosition clamped the panel to a pixel max-height.
    expect(menu.style.maxHeight).toMatch(/^\d+px$/);
    // Panel is a flex column that owns max-height; the inner list scrolls
    // within it instead of overflowing the viewport.
    expect(menu).toHaveClass("flex", "flex-col");
    expect(menu.firstElementChild).toHaveClass(
      "dropdown-panel-chrome-geometry",
      "min-h-0",
      "flex-1",
      "overflow-y-auto",
      "overscroll-contain",
    );
  });

  it("focuses the panel (no item) on a pointer-open (ERMAIN-467)", async () => {
    render(
      <DropdownMenu
        items={[
          { label: "Rename", onClick: vi.fn() },
          { label: "Delete", onClick: vi.fn() },
        ]}
      />,
    );

    // A real pointer click carries detail >= 1; keyboard-triggered clicks have
    // detail 0. Simulate a pointer click here.
    fireEvent.click(screen.getByRole("button", { name: "Open menu" }), {
      detail: 1,
    });

    const menu = await screen.findByRole("menu");

    await waitFor(() => {
      expect(menu).toHaveFocus();
    });
    expect(screen.getByRole("menuitem", { name: "Rename" })).not.toHaveFocus();
  });

  it("focuses the first item on a keyboard-open (ERMAIN-467)", async () => {
    render(
      <DropdownMenu
        items={[
          { label: "Rename", onClick: vi.fn() },
          { label: "Delete", onClick: vi.fn() },
        ]}
      />,
    );

    // Keyboard activation (Enter/Space) dispatches a synthetic click with
    // detail 0.
    fireEvent.click(screen.getByRole("button", { name: "Open menu" }), {
      detail: 0,
    });

    const firstItem = await screen.findByRole("menuitem", { name: "Rename" });

    await waitFor(() => {
      expect(firstItem).toHaveFocus();
    });
  });

  it("opens and focuses the first item on ArrowDown on the trigger (ERMAIN-467)", async () => {
    render(
      <DropdownMenu
        items={[
          { label: "Rename", onClick: vi.fn() },
          { label: "Delete", onClick: vi.fn() },
        ]}
      />,
    );

    const trigger = screen.getByRole("button", { name: "Open menu" });
    fireEvent.keyDown(trigger, { key: "ArrowDown" });

    const firstItem = await screen.findByRole("menuitem", { name: "Rename" });

    await waitFor(() => {
      expect(firstItem).toHaveFocus();
    });
  });

  it("wraps arrow-key navigation and jumps with Home/End (ERMAIN-467)", async () => {
    render(
      <DropdownMenu
        items={[
          { label: "Rename", onClick: vi.fn() },
          { label: "Share", onClick: vi.fn() },
          { label: "Delete", onClick: vi.fn() },
        ]}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Open menu" }), {
      detail: 1,
    });
    const menu = await screen.findByRole("menu");
    const [rename, share, del] = screen.getAllByRole("menuitem");

    fireEvent.keyDown(menu, { key: "ArrowDown" });
    expect(rename).toHaveFocus();

    fireEvent.keyDown(rename, { key: "ArrowUp" });
    expect(del).toHaveFocus();

    fireEvent.keyDown(del, { key: "Home" });
    expect(rename).toHaveFocus();

    fireEvent.keyDown(rename, { key: "End" });
    expect(del).toHaveFocus();

    fireEvent.keyDown(del, { key: "ArrowDown" });
    expect(rename).toHaveFocus();

    // sanity: middle item reachable
    fireEvent.keyDown(rename, { key: "ArrowDown" });
    expect(share).toHaveFocus();
  });

  it("skips disabled items during arrow-key navigation (ERMAIN-467)", async () => {
    render(
      <DropdownMenu
        items={[
          { label: "Rename", onClick: vi.fn() },
          { label: "Share", onClick: vi.fn(), disabled: true },
          { label: "Delete", onClick: vi.fn() },
        ]}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Open menu" }), {
      detail: 1,
    });
    const menu = await screen.findByRole("menu");

    fireEvent.keyDown(menu, { key: "ArrowDown" });
    expect(screen.getByRole("menuitem", { name: "Rename" })).toHaveFocus();

    fireEvent.keyDown(menu, { key: "ArrowDown" });
    expect(screen.getByRole("menuitem", { name: "Delete" })).toHaveFocus();
  });

  it("closes on an outside pointerdown so tap-outside dismisses on touch (ERMAIN-465)", async () => {
    render(<DropdownMenu items={[{ label: "Rename", onClick: vi.fn() }]} />);

    const trigger = screen.getByRole("button", { name: "Open menu" });
    fireEvent.click(trigger);
    await screen.findByRole("menu");
    expect(trigger).toHaveAttribute("aria-expanded", "true");

    fireEvent.pointerDown(document.body);

    await waitFor(() => {
      expect(document.querySelector('[data-ui="dropdown-panel"]')).toBeNull();
    });
    expect(trigger).toHaveAttribute("aria-expanded", "false");
  });

  it("exposes a section header as the label of a menu group", async () => {
    render(
      <DropdownMenu
        items={[
          { id: "tool", label: "Web search", onClick: vi.fn() },
          {
            id: "researcher",
            label: "Researcher",
            onClick: vi.fn(),
            sectionHeader: "Assistants",
          },
          { id: "browse", label: "Browse assistants…", onClick: vi.fn() },
        ]}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Open menu" }));

    const group = await screen.findByRole("group", { name: "Assistants" });
    expect(
      within(group)
        .getAllByRole("menuitem")
        .map((item) => item.textContent),
    ).toEqual(["Researcher", "Browse assistants…"]);
    expect(screen.getByRole("separator")).toBeInTheDocument();
  });

  it("names the confirmation buttons by their labels for a row whose action is Cancel", async () => {
    const onCancel = vi.fn();
    render(
      <DropdownMenu
        items={[
          {
            id: "cancel",
            label: "Cancel",
            onClick: onCancel,
            variant: "danger",
            confirmAction: true,
            confirmTitle: "Cancel this item?",
            confirmButtonText: "Cancel it",
            confirmCancelButtonText: "Keep it",
          },
        ]}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Open menu" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Cancel" }));

    expect(
      await screen.findByRole("button", { name: "Keep it" }),
    ).toBeInTheDocument();
    const confirm = screen.getByRole("button", { name: "Cancel it" });
    expect(onCancel).not.toHaveBeenCalled();

    fireEvent.click(confirm);
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("draws a divider without a label for a row that asks for one", async () => {
    render(
      <DropdownMenu
        items={[
          {
            id: "edit",
            label: "Edit",
            onClick: vi.fn(),
            separatorBefore: true,
          },
          { id: "snooze", label: "Snooze", onClick: vi.fn() },
          {
            id: "cancel",
            label: "Cancel",
            onClick: vi.fn(),
            variant: "danger",
            separatorBefore: true,
          },
        ]}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Open menu" }));

    const separator = await screen.findByRole("separator");
    // The first row's request is moot: nothing sits above it to divide.
    expect(screen.getAllByRole("separator")).toHaveLength(1);
    expect(screen.queryByRole("group")).not.toBeInTheDocument();
    expect(separator.previousElementSibling).toHaveTextContent("Snooze");
    expect(separator.nextElementSibling).toHaveTextContent("Cancel");
  });

  it("closes without the select delay for a row that opens a dialog", async () => {
    const onClick = vi.fn();
    render(
      <DropdownMenu
        items={[
          {
            id: "browse",
            label: "Browse assistants…",
            onClick,
            closesImmediately: true,
          },
        ]}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Open menu" }));
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Browse assistants…" }),
    );

    expect(onClick).toHaveBeenCalledTimes(1);
    // A dialog opened by the row focuses itself immediately; the menu must not
    // still be open over it.
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });

  // Picking an assistant moves focus into the composer. The delayed close must
  // not take it back to the trigger and swallow what the user types next.
  it("leaves focus where the selected action moved it", async () => {
    render(
      <>
        <textarea aria-label="Composer" />
        <DropdownMenu
          items={[
            {
              label: "Mention",
              onClick: () =>
                screen.getByRole("textbox", { name: "Composer" }).focus(),
            },
          ]}
        />
      </>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Open menu" }));
    const row = await screen.findByRole("menuitem", { name: "Mention" });
    // The panel takes focus one frame after opening.
    await act(async () => {
      await new Promise((resolve) => requestAnimationFrame(resolve));
    });
    fireEvent.click(row);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 150));
    });

    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Composer" })).toHaveFocus();
  });

  it("takes its geometry from the shared control token, not a caller override", () => {
    render(
      <DropdownMenu
        items={[{ label: "Rename", onClick: vi.fn() }]}
        triggerButtonVariant="secondary"
        triggerButtonClassName="min-w-[10rem] justify-between gap-2"
      />,
    );

    const trigger = screen.getByRole("button", { name: "Open menu" });

    // btn-geometry-sm resolves --theme-radius-control, so a theme scoping that
    // token to a surface reaches this trigger like any other button.
    expect(trigger.className).toContain("btn-geometry-sm");
    expect(trigger).toHaveAttribute("data-geometry", "sm");
    // Layout is the caller's business; skin is not.
    expect(trigger.className).toContain("justify-between");
    expect(trigger.className).not.toMatch(/rounded-\[/);
    expect(trigger.className).not.toMatch(/\bshadow-sm\b/);
    expect(trigger.className).not.toMatch(/\bpx-3\b|\bpy-2\b/);
  });

  it("puts an item's test id on the row itself", async () => {
    render(
      <DropdownMenu
        items={[{ label: "Rename", onClick: vi.fn(), testId: "row-rename" }]}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Open menu" }));

    expect(await screen.findByTestId("row-rename")).toHaveAttribute(
      "role",
      "menuitem",
    );
  });

  describe("with a sub-menu", () => {
    const renderWithSubmenu = (onSort = vi.fn(), onToggle = vi.fn()) => {
      render(
        <DropdownMenu
          dataUi="sort-menu"
          items={[
            {
              id: "sort",
              label: "Sort",
              testId: "sort-row",
              submenu: {
                value: "Newest",
                testId: "sort-flyout",
                items: [
                  {
                    id: "newest",
                    label: "Newest",
                    checkable: "radio",
                    checked: true,
                    onClick: vi.fn(),
                  },
                  {
                    id: "oldest",
                    label: "Oldest",
                    checkable: "radio",
                    onClick: onSort,
                  },
                  {
                    id: "unread",
                    label: "Unread first",
                    checkable: "checkbox",
                    keepOpenOnSelect: true,
                    sectionHeader: "Also",
                    onClick: onToggle,
                  },
                ],
              },
            },
            { id: "reset", label: "Reset", onClick: vi.fn() },
          ]}
        />,
      );
      fireEvent.click(screen.getByRole("button", { name: "Open menu" }));
      return screen.getByTestId("sort-row");
    };

    it("names its parts after the panel and shows the row's value", () => {
      const row = renderWithSubmenu();
      expect(
        document.querySelector('[data-ui="sort-menu-content"]'),
      ).toHaveClass("dropdown-panel-chrome-geometry");
      expect(row).toHaveAttribute("aria-haspopup", "menu");
      expect(row).toHaveTextContent("SortNewest");

      fireEvent.click(row);
      const flyout = screen.getByTestId("sort-flyout");
      expect(flyout).toHaveAttribute("data-ui", "sort-menu-submenu");
      expect(flyout).toHaveClass("anchored-popover-skin");
      expect(flyout).toHaveAccessibleName("Sort");
      expect(
        within(flyout).getByRole("menuitemradio", { name: "Newest" }),
      ).toHaveAttribute("aria-checked", "true");
      expect(
        within(flyout).getByRole("group", { name: "Also" }),
      ).toContainElement(
        within(flyout).getByRole("menuitemcheckbox", { name: "Unread first" }),
      );
    });

    it("keeps the menu open for a toggle and closes it after a choice", () => {
      vi.useFakeTimers();
      try {
        const onSort = vi.fn();
        const onToggle = vi.fn();
        const row = renderWithSubmenu(onSort, onToggle);
        fireEvent.click(row);

        fireEvent.click(
          screen.getByRole("menuitemcheckbox", { name: "Unread first" }),
        );
        expect(onToggle).toHaveBeenCalledOnce();
        expect(screen.getByTestId("sort-flyout")).toBeInTheDocument();

        fireEvent.click(screen.getByRole("menuitemradio", { name: "Oldest" }));
        expect(onSort).toHaveBeenCalledOnce();
        act(() => {
          vi.advanceTimersByTime(100);
        });
        expect(screen.queryByTestId("sort-row")).not.toBeInTheDocument();
      } finally {
        vi.useRealTimers();
      }
    });

    it("walks one level at a time: ArrowRight in, Escape out, Escape closes", () => {
      const row = renderWithSubmenu();
      row.focus();

      fireEvent.keyDown(row, { key: "ArrowRight" });
      const checked = screen.getByRole("menuitemradio", { name: "Newest" });
      expect(checked).toHaveFocus();
      // The arrow keys stay inside the flyout while it is open.
      fireEvent.keyDown(checked, { key: "ArrowDown" });
      expect(
        screen.getByRole("menuitemradio", { name: "Oldest" }),
      ).toHaveFocus();

      fireEvent.keyDown(document.activeElement!, { key: "Escape" });
      expect(screen.queryByTestId("sort-flyout")).not.toBeInTheDocument();
      expect(row).toHaveFocus();

      fireEvent.keyDown(row, { key: "Escape" });
      expect(screen.queryByTestId("sort-row")).not.toBeInTheDocument();
    });

    it("opens on hover after a moment and closes when the pointer moves on", () => {
      vi.useFakeTimers();
      try {
        const row = renderWithSubmenu();
        fireEvent.pointerEnter(row);
        act(() => {
          vi.advanceTimersByTime(150);
        });
        expect(screen.getByTestId("sort-flyout")).toBeInTheDocument();

        fireEvent.pointerLeave(row);
        fireEvent.pointerEnter(screen.getByRole("menuitem", { name: "Reset" }));
        act(() => {
          vi.advanceTimersByTime(150);
        });
        expect(screen.queryByTestId("sort-flyout")).not.toBeInTheDocument();
      } finally {
        vi.useRealTimers();
      }
    });
  });
});
