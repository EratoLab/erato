import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { Collapse, DeferUntilOpened } from "./Collapse";

const gridOf = (text: string) =>
  screen.getByText(text).closest("div.grid") as HTMLElement;

describe("Collapse", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("animates by default", () => {
    render(<Collapse isOpen={false}>Body</Collapse>);
    expect(gridOf("Body").className).toContain(
      "transition-[grid-template-rows]",
    );
  });

  it("opens and closes at once while its content is taller than the viewport", () => {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(private readonly callback: () => void) {}
        observe() {
          this.callback();
        }
        disconnect() {}
      },
    );
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(
      window.innerHeight * 3,
    );

    render(
      <Collapse isOpen instantWhenTall>
        Long body
      </Collapse>,
    );
    expect(gridOf("Long body").className).not.toContain(
      "transition-[grid-template-rows]",
    );
  });

  it("leaves deferred content out until the first open and keeps it after", () => {
    const view = (isOpen: boolean) => (
      <Collapse isOpen={isOpen}>
        <span>Always</span>
        <DeferUntilOpened>
          <span>Deferred</span>
        </DeferUntilOpened>
      </Collapse>
    );
    const { rerender } = render(view(false));
    expect(screen.getByText("Always")).toBeInTheDocument();
    expect(screen.queryByText("Deferred")).toBeNull();

    rerender(view(true));
    expect(screen.getByText("Deferred")).toBeInTheDocument();
    rerender(view(false));
    expect(screen.getByText("Deferred")).toBeInTheDocument();
  });

  it("opens tall deferred content at once, measured before it is painted", () => {
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(
      function (this: HTMLElement) {
        return this.textContent.includes("Deferred")
          ? window.innerHeight * 3
          : 0;
      },
    );
    const view = (isOpen: boolean) => (
      <Collapse isOpen={isOpen} instantWhenTall>
        <DeferUntilOpened>Deferred</DeferUntilOpened>
      </Collapse>
    );
    const { container, rerender } = render(view(false));
    const grid = container.querySelector("div.grid") as HTMLElement;
    expect(grid.className).toContain("transition-[grid-template-rows]");

    rerender(view(true));
    expect(grid.className).not.toContain("transition-[grid-template-rows]");
    expect(grid.style.gridTemplateRows).toBe("1fr");
  });
});
