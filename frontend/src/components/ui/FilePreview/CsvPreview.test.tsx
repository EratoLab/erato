import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { ThemeProvider } from "@/components/providers/ThemeProvider";

import { FilePreviewContent } from "./FilePreviewContent";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function preview(text: string) {
  // jsdom has no layout. Give the virtualizer a non-empty viewport and rows.
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(
    function (this: HTMLElement) {
      return this.tagName === "TR" ? 37 : 480;
    },
  );
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(text)),
  );
  return render(
    <ThemeProvider enableCustomTheme={false}>
      <FilePreviewContent filename="orders.csv" url="/orders" />
    </ThemeProvider>,
  );
}

it("shows BOM-prefixed headerless values as literal data and pads shorter rows", async () => {
  const { container } = preview("\uFEFF001;=SUM(A1);<img>\n002;1,20");
  await screen.findByRole("table");
  expect(screen.getAllByRole("cell").map((cell) => cell.textContent)).toEqual([
    "001",
    "=SUM(A1)",
    "<img>",
    "002",
    "1,20",
    "",
  ]);
  expect(container.querySelector("img")).toBeNull();
});

it("falls back to the same source without a second fetch", async () => {
  const text = 'a,b\nx,"missing quote';
  const { container } = preview(text);
  await screen.findByText(/Unable to parse CSV/);
  expect(container.querySelector("pre")?.textContent).toBe(text);
  expect(fetch).toHaveBeenCalledOnce();
});

it("reports multiple limits and keeps the rendered row count small", async () => {
  preview(("a,".repeat(50) + "x\n").repeat(2001));
  expect(await screen.findByText(/Row limit reached/)).toHaveTextContent(
    /Column limit reached/,
  );
  expect(screen.getByRole("table")).toHaveAttribute("aria-rowcount", "2001");
  const count = screen.getAllByRole("row").length;
  expect(count).toBeGreaterThan(2);
  expect(count).toBeLessThan(50);
});

it.each([
  ["row", "x\n".repeat(2001)],
  ["column", "x,".repeat(50) + "last"],
  ["byte", "a,b\nx," + "y".repeat(256 * 1024)],
])("omits Copy table at the %s limit", async (_, input) => {
  preview(input);
  await screen.findByRole("table");
  expect(screen.queryByRole("button", { name: "Copy table" })).toBeNull();
});

it("copies unmounted rows at the exact limit via the Office fallback", async () => {
  const values = new Map<string, string>();
  const command = vi.fn(() => {
    const event = new Event("copy", { cancelable: true });
    Object.defineProperty(event, "clipboardData", {
      value: {
        setData: (type: string, value: string) => values.set(type, value),
      },
    });
    document.dispatchEvent(event);
    return event.defaultPrevented;
  });
  const original = Object.getOwnPropertyDescriptor(document, "execCommand");
  Object.defineProperty(document, "execCommand", {
    configurable: true,
    value: command,
  });
  try {
    preview("a,b\n".repeat(1999) + "last,record");
    const button = await screen.findByRole("button", { name: "Copy table" });
    expect(button.querySelector('[data-slot="icon"] svg')).toBeInTheDocument();
    expect(screen.queryByText("last")).toBeNull();
    fireEvent.click(button);
    expect(screen.queryByText("Copied")).toBeNull();
    expect(values.get("text/html")).toContain("<td>last</td><td>record</td>");
    expect(values.get("text/plain")?.split("\r\n")).toHaveLength(2000);
    command.mockReturnValueOnce(false);
    fireEvent.click(button);
    expect(
      await screen.findByText("Could not copy table."),
    ).toBeInTheDocument();
  } finally {
    if (original) Object.defineProperty(document, "execCommand", original);
    else Reflect.deleteProperty(document, "execCommand");
  }
});
