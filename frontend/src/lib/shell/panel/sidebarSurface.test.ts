import { afterEach, describe, expect, it } from "vitest";

import { sidebarBackground, sidebarEdge } from "./sidebarSurface";

/** The page's sidebar as a theme left it. */
function sidebarWith(style: Partial<CSSStyleDeclaration>) {
  const element = document.createElement("aside");
  element.setAttribute("data-ui", "sidebar");
  Object.assign(element.style, style);
  document.body.append(element);
  return element;
}

describe("the sidebar's surface", () => {
  afterEach(() => {
    document.body.replaceChildren();
  });

  it("reads nothing without the sidebar", () => {
    expect(sidebarBackground()).toBeUndefined();
    expect(sidebarEdge("#ffffff")).toBeUndefined();
  });

  it("takes the background the sidebar shows, a see-through one over the app's", () => {
    sidebarWith({ backgroundColor: "rgb(247, 246, 243)" });
    expect(sidebarBackground()).toBe("#f7f6f3");
    document.body.replaceChildren();
    // No app background to read here: the page's white stands under it.
    sidebarWith({ backgroundColor: "rgba(3, 7, 18, 0.5)" });
    expect(sidebarBackground()).toBe("#818389");
  });

  it("takes the line the sidebar draws at its right edge", () => {
    sidebarWith({
      borderRightStyle: "solid",
      borderRightWidth: "1px",
      borderRightColor: "rgb(197, 196, 194)",
    });
    expect(sidebarEdge("#f7f6f3")).toEqual({ color: "#c5c4c2", width: 1 });
  });

  it("lays a see-through line over the background", () => {
    sidebarWith({
      borderRightStyle: "solid",
      borderRightWidth: "0.5px",
      borderRightColor: "rgba(0, 0, 0, 0.5)",
    });
    expect(sidebarEdge("#ffffff")).toEqual({ color: "#808080", width: 0.5 });
  });

  it("finds no line where the theme draws none", () => {
    const sidebar = sidebarWith({
      borderRightStyle: "solid",
      borderRightWidth: "1px",
      borderRightColor: "rgba(0, 0, 0, 0)",
    });
    expect(sidebarEdge("#f7f6f3")).toBeUndefined();
    sidebar.style.borderRightColor = "rgb(247, 246, 243)";
    expect(sidebarEdge("#f7f6f3")).toBeUndefined();
    sidebar.style.borderRightColor = "rgb(197, 196, 194)";
    sidebar.style.borderRightStyle = "none";
    expect(sidebarEdge("#f7f6f3")).toBeUndefined();
    sidebar.style.borderRightStyle = "solid";
    sidebar.style.borderRightWidth = "0px";
    expect(sidebarEdge("#f7f6f3")).toBeUndefined();
  });

  it("keeps a wide line within what the app takes", () => {
    sidebarWith({
      borderRightStyle: "solid",
      borderRightWidth: "12px",
      borderRightColor: "rgb(0, 0, 0)",
    });
    expect(sidebarEdge("#ffffff")).toEqual({ color: "#000000", width: 8 });
  });
});
