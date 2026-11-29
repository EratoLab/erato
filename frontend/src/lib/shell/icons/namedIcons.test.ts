import { describe, expect, it } from "vitest";

import { drawIcons, namedIcons } from "./namedIcons";

import type { Named } from "./namedIcons";
import type { DrawnIcon, ShellIcon } from "./shellIcon";

interface Piece {
  label: string;
  icon?: DrawnIcon;
  rowIcon?: DrawnIcon;
  picture?: DrawnIcon;
  items: {
    id: string;
    icon?: DrawnIcon;
    children?: { id: string; icon?: DrawnIcon }[];
  }[];
}

const named: Named<Piece> = {
  label: "Chats",
  icon: { name: "pin" },
  rowIcon: { iconId: "chat", fallback: "share" },
  picture: { png: "iVBORw0KGgoAAAA" },
  items: [
    { id: "a", icon: { name: "pin" } },
    { id: "b", children: [{ id: "c", icon: { name: "archive" } }] },
  ],
};

const drawnAs = (icon: ShellIcon): DrawnIcon => ({
  png: "name" in icon ? icon.name : icon.iconId,
});

describe("namedIcons", () => {
  it("lists each icon of a description once, in its icon fields only", () => {
    expect(namedIcons(named)).toEqual([
      { name: "pin" },
      { iconId: "chat", fallback: "share" },
      { name: "archive" },
    ]);
  });
});

describe("drawIcons", () => {
  it("puts each drawing in its place and leaves every other field as it is", () => {
    expect(drawIcons(named, drawnAs)).toEqual({
      label: "Chats",
      icon: { png: "pin" },
      rowIcon: { png: "chat" },
      picture: { png: "iVBORw0KGgoAAAA" },
      items: [
        { id: "a", icon: { png: "pin" } },
        { id: "b", children: [{ id: "c", icon: { png: "archive" } }] },
      ],
    });
  });

  it("leaves a field named like an icon as it is when it holds no named icon", () => {
    const drawn = { png: "iVBORw0KGgoBBBB" };
    expect(namedIcons({ icon: drawn, menuIcon: "a" })).toEqual([]);
    expect(drawIcons({ icon: drawn, menuIcon: "a" }, drawnAs)).toEqual({
      icon: drawn,
      menuIcon: "a",
    });
  });

  it("gives the wire's type with every icon optional", () => {
    const wire = drawIcons(named, drawnAs);
    const piece: Piece = wire;
    const required = drawIcons<Named<{ icon: DrawnIcon }>>(
      { icon: { name: "pin" } },
      drawnAs,
    );
    // @ts-expect-error -- a drawing may not be ready, so no icon is required
    const strict: { icon: DrawnIcon } = required;
    // A field that may be absent stays so.
    const optional = drawIcons<Named<{ status?: string }>>({}, drawnAs);
    // @ts-expect-error -- `status` is optional, so it may be undefined
    const status: string = optional.status;
    expect([piece, strict, status]).toHaveLength(3);
  });

  it("leaves out an icon that is not drawn, rather than sending it empty", () => {
    const wire = drawIcons(named, (icon) =>
      "name" in icon && icon.name === "pin" ? undefined : drawnAs(icon),
    );
    expect(wire).not.toHaveProperty("icon");
    expect(wire.items[0]).toEqual({ id: "a" });
    expect(wire.rowIcon).toEqual({ png: "chat" });
  });
});
