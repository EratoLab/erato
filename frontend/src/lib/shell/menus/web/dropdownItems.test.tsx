import { describe, expect, it, vi } from "vitest";

import { menuEntryActionItems, menuEntryDropdownItems } from "./dropdownItems";

describe("menuEntryDropdownItems", () => {
  it("draws sections as runs, reasons as descriptions, confirmations as dialogs", () => {
    const archive = vi.fn();
    const items = menuEntryActionItems(
      [
        { id: "first", label: "First", subtitle: "Now" },
        {
          id: "tools",
          inline: true,
          label: "Tools",
          children: [
            {
              id: "web",
              label: "Web",
              state: "on",
              keepOpen: true,
              disabled: true,
              disabledReason: "Locked",
            },
          ],
        },
        {
          id: "end",
          inline: true,
          children: [
            {
              id: "archive",
              label: "Archive",
              confirm: {
                title: "Archive?",
                message: "Still running.",
                confirmLabel: "Confirm",
                cancelLabel: "Cancel",
              },
            },
          ],
        },
      ],
      {
        onSelect: { first: vi.fn(), web: vi.fn(), archive },
        testIds: { archive: "archive-row" },
      },
    );

    expect(
      items.map((item) => [item.id, item.sectionHeader, item.separatorBefore]),
    ).toEqual([
      ["first", undefined, undefined],
      ["web", "Tools", undefined],
      ["archive", undefined, true],
    ]);
    expect(items[0].description).toBe("Now");
    expect(items[1]).toMatchObject({
      checked: true,
      keepOpenOnSelect: true,
      disabled: true,
      description: "Locked",
    });
    expect(items[2]).toMatchObject({
      testId: "archive-row",
      confirmAction: true,
      confirmTitle: "Archive?",
      confirmMessage: "Still running.",
      confirmButtonText: "Confirm",
      confirmCancelButtonText: "Cancel",
    });
    items[2].onClick();
    expect(archive).toHaveBeenCalledOnce();
  });

  it("leaves out an entry nothing handles", () => {
    const items = menuEntryDropdownItems(
      [
        { id: "settings", label: "Settings" },
        { id: "signOut", label: "Sign out" },
      ],
      { onSelect: { settings: vi.fn() } },
    );
    expect(items.map((item) => item.id)).toEqual(["settings"]);
  });

  it("draws a sub-menu as a row with its value that opens its choices", () => {
    const choose = vi.fn();
    const [row, reset] = menuEntryDropdownItems(
      [
        {
          id: "source",
          label: "Source",
          subtitle: "Only: Web",
          children: [
            {
              id: "mode",
              inline: true,
              selection: "single",
              children: [
                { id: "mode:all", label: "All", state: "off", keepOpen: true },
                { id: "mode:only", label: "Only", state: "on", keepOpen: true },
              ],
            },
            {
              id: "sources",
              inline: true,
              label: "Sources",
              selection: "multiple",
              children: [
                { id: "src:web", label: "Web", state: "on", keepOpen: true },
              ],
            },
          ],
        },
        { id: "reset", label: "Reset" },
      ],
      {
        choose,
        testIds: (entry, submenu) =>
          submenu ? `${submenu.id}-${entry.id}` : `row-${entry.id}`,
        submenuTestId: (entry) => `flyout-${entry.id}`,
      },
    );

    expect(row).toMatchObject({
      id: "source",
      testId: "row-source",
      submenu: { value: "Only: Web", label: "Source", testId: "flyout-source" },
    });
    expect(
      row.submenu?.items.map((item) => [
        item.id,
        item.checkable,
        item.checked ?? false,
        item.keepOpenOnSelect,
        item.sectionHeader,
        item.testId,
      ]),
    ).toEqual([
      ["mode:all", "radio", false, true, undefined, "source-mode:all"],
      ["mode:only", "radio", true, true, undefined, "source-mode:only"],
      ["src:web", "checkbox", true, true, "Sources", "source-src:web"],
    ]);
    row.submenu?.items[2].onClick();
    expect(choose).toHaveBeenCalledWith("src:web");
    expect(reset).toMatchObject({ id: "reset", testId: "row-reset" });
  });

  it("keeps a tick outside a choice a mark, and draws a label of the web's own", () => {
    const [model] = menuEntryDropdownItems(
      [{ id: "m", label: "Model", subtitle: "Fast", state: "on" }],
      { choose: vi.fn(), draw: () => "drawn" },
    );
    expect(model).toMatchObject({ label: "drawn", checked: true });
    expect(model).not.toHaveProperty("checkable");
    expect(model).not.toHaveProperty("description");
  });

  it("refuses a sub-menu inside a sub-menu, and any for action rows", () => {
    const nested = {
      id: "more",
      label: "More",
      children: [{ id: "deeper", label: "Deeper", children: [{ id: "a" }] }],
    };
    expect(() => menuEntryDropdownItems([nested], { choose: vi.fn() })).toThrow(
      /sub-menu inside a sub-menu/,
    );
    expect(() =>
      menuEntryActionItems(
        [{ id: "more", label: "More", children: [{ id: "a", label: "A" }] }],
        { choose: vi.fn() },
      ),
    ).toThrow(/sub-menu/);
  });
});
