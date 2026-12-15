import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { StaticFeatureConfigProvider } from "@/providers/FeatureConfigProvider";
import { FileTypeUtil } from "@/utils/fileTypes";

import { MessageContent } from "../MessageContent";
import { siteName, siteTile } from "./CitationChip";

import type {
  ContentPart,
  FileUploadItem,
} from "@/lib/generated/v1betaApi/v1betaApiSchemas";
import type { CitationStyle } from "@/providers/FeatureConfigProvider";

const file: FileUploadItem = {
  id: "file_123",
  filename: "Travel policy 2026.pdf",
  download_url: "https://files.example.com/travel-policy.pdf",
  preview_url: "https://files.example.com/preview/travel-policy.pdf",
  file_contents_unavailable_missing_permissions: false,
  is_sharepoint_file: false,
  file_capability: FileTypeUtil.createMockFileCapability(
    "Travel policy 2026.pdf",
  ),
};

const ANSWER = [
  "First class is allowed on long trips.[^1]",
  "",
  "Many companies draw the line at four hours.[^2][^3] [^4]",
  "",
  "[^1]: [Travel policy](erato-file://file_123#page=4)",
  "[^2]: [When first class pays off](https://www.travel-weekly.example/first-class)",
  "[^3]: [Rail rules survey](https://hr-journal.example/rail)",
  "[^4]: Internal note from the travel team",
].join("\n");

const renderAnswer = (
  style: CitationStyle,
  onFileLinkPreview = vi.fn(),
  text = ANSWER,
) =>
  render(
    <I18nProvider i18n={i18n}>
      <StaticFeatureConfigProvider config={{ citations: { style } }}>
        <MessageContent
          content={[{ content_type: "text", text }] as ContentPart[]}
          filesById={{ [file.id]: file }}
          onFileLinkPreview={onFileLinkPreview}
        />
      </StaticFeatureConfigProvider>
    </I18nProvider>,
  );

const chips = () => screen.getAllByRole("button", { name: /^Sources?: / });

describe("citation chips", () => {
  beforeEach(() => {
    i18n.loadAndActivate({ locale: "en", messages: {} });
  });

  it("keeps footnotes when the style is footnotes", () => {
    const { container } = renderAnswer("footnotes");

    expect(container.querySelector("section[data-footnotes]")).not.toBeNull();
    expect(screen.queryByRole("button", { name: /^Sources?: / })).toBeNull();
  });

  it("puts one chip where markers follow each other and drops the list", () => {
    const { container } = renderAnswer("inline_chips");

    expect(container.querySelector("section[data-footnotes]")).toBeNull();
    expect(container.querySelector("a[data-footnote-ref]")).toBeNull();
    expect(chips().map((chip) => chip.getAttribute("aria-label"))).toEqual([
      "Source: Travel policy 2026.pdf",
      "Sources: When first class pays off and 2 more",
    ]);
    expect(chips()[1]).toHaveTextContent("+2");
  });

  it("lists every source of a chip and opens a cited file at its page", () => {
    const onFileLinkPreview = vi.fn();
    renderAnswer("inline_chips", onFileLinkPreview);

    fireEvent.click(chips()[1]);
    const list = screen.getByRole("dialog", { name: "Sources" });
    const site = within(list).getByRole("link", {
      name: /When first class pays off/,
    });
    expect(site).toHaveAttribute(
      "href",
      "https://www.travel-weekly.example/first-class",
    );
    expect(site).toHaveTextContent("travel-weekly.example");
    expect(within(list).getByText("Rail rules survey")).toBeInTheDocument();
    expect(
      within(list).getByText("Internal note from the travel team"),
    ).toBeInTheDocument();

    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Sources" })).toBeNull();

    fireEvent.click(chips()[0]);
    const fileRow = within(
      screen.getByRole("dialog", { name: "Sources" }),
    ).getByRole("button", { name: /Travel policy 2026\.pdf/ });
    expect(fileRow).toHaveTextContent("Page 4");
    fireEvent.click(fileRow);
    expect(onFileLinkPreview).toHaveBeenCalledWith(
      expect.objectContaining({
        preview_url:
          "https://files.example.com/preview/travel-policy.pdf#page=4",
      }),
    );
  });

  it("gives each site the same tile on every chip", () => {
    renderAnswer(
      "inline_chips",
      vi.fn(),
      [
        "One.[^1] Two.[^2] Three.[^3]",
        "",
        "[^1]: [Survey](https://hr-journal.example/rail)",
        "[^2]: [Archive](https://archive.hr-journal.example/2025)",
        "[^3]: [Weekly](https://travel-weekly.example/)",
      ].join("\n"),
    );

    const tiles = chips().map((chip) =>
      chip.querySelector("span[aria-hidden]"),
    );
    expect(tiles.map((tile) => tile?.textContent)).toEqual(["H", "H", "T"]);
    expect(tiles[0]?.getAttribute("style")).toBe(
      tiles[1]?.getAttribute("style"),
    );
  });

  it("names a site by its own label", () => {
    expect(siteName("de.wikipedia.org")).toBe("wikipedia");
    expect(siteName("news.bbc.co.uk")).toBe("bbc");
    expect(siteName("example.com")).toBe("example");
    expect(siteTile("de.wikipedia.org")).toEqual(siteTile("en.wikipedia.org"));
  });

  it("leaves markers alone while their footnote is not written yet", () => {
    renderAnswer("inline_chips", vi.fn(), "Still writing.[^1]");

    expect(screen.queryByRole("button", { name: /^Sources?: / })).toBeNull();
    expect(screen.getByText(/Still writing\./)).toBeInTheDocument();
  });

  it("keeps a chip on the line of the word or short element it cites", () => {
    const { container } = renderAnswer(
      "inline_chips",
      vi.fn(),
      [
        "Trips over four hours each way[^1] may go first class.",
        "",
        "It applies from **2 August 2026**[^1].",
        "",
        "[^1]: [Travel policy](erato-file://file_123#page=4)",
      ].join("\n"),
    );

    const kept = [...container.querySelectorAll("span.whitespace-nowrap")];
    expect(kept.map((span) => span.textContent?.trim())).toEqual([
      "way",
      "2 August 2026",
    ]);
    kept.forEach((span) =>
      expect(
        span.querySelector('[data-ui="citation-chip"]'),
      ).toBeInTheDocument(),
    );
    expect(container.querySelector("p")?.textContent).toMatch(
      /^Trips over four hours each way\s*may go first class\.$/,
    );
  });
});
