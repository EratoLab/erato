import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ThemeProvider } from "@/components/providers/ThemeProvider";
import { DecisionPlaceContext } from "@/components/ui/Message/decisionPlace";

import { WordProposalCard } from "../WordProposalCard";

import type {
  WordAuthoringSnapshot,
  WordDocumentPlan,
} from "@/lib/wordReview/wordDocumentPlan";
import type { WordHistorySnapshot } from "@/lib/wordReview/wordHistory";
import type { PropsWithChildren } from "react";

const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";

const wrapper = ({ children }: PropsWithChildren) => (
  <ThemeProvider
    enableCustomTheme={false}
    initialThemeMode="light"
    persistThemeMode={false}
    persistTextSize={false}
  >
    {children}
  </ThemeProvider>
);

const paragraph = (ref: string, text: string) => ({
  ref,
  text,
  type: "paragraph" as const,
  protected: false,
  xml: `<w:p xmlns:w="${W}"><w:r><w:t>${text}</w:t></w:r></w:p>`,
});

const snapshot = (): WordAuthoringSnapshot => ({
  token: "snap-1",
  identity: "doc-A",
  ooxml: "",
  fingerprint: "word-body-v2:test",
  blocks: [paragraph("b1", "Context"), paragraph("b2", "Old ending.")],
  styles: [],
  read: new Set(["b1", "b2"]),
  revoked: false,
  used: false,
});

const plan: WordDocumentPlan = {
  version: 1,
  snapshot: "snap-1",
  readToken: "read-proof",
  scope: "body",
  entries: [
    { kind: "keep", source: ["b1"] },
    {
      kind: "replace",
      source: ["b2"],
      blocks: [{ id: "n1", type: "paragraph", text: "New ending." }],
    },
  ],
  deleted: [],
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("WordProposalCard", () => {
  it("is read-only without an adapter and copies the planned text", async () => {
    const writeText = vi.fn(() => Promise.resolve());
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    render(
      <WordProposalCard
        plan={plan}
        snapshot={snapshot()}
        documentName="Q3 report.docx"
      />,
      { wrapper },
    );

    expect(
      screen.getByRole("region", { name: "Proposed document changes" }),
    ).toBeInTheDocument();
    expect(screen.getByText("From Word · Q3 report.docx")).toBeInTheDocument();
    expect(
      screen.getByText("Open this chat in Word with the document to apply."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Show in Word/ })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Copy text" }));
    expect(writeText).toHaveBeenCalledWith("Context\nNew ending.");
    expect(await screen.findByText("Text copied.")).toBeInTheDocument();
  });

  it("lists the changes it did not stage under Check this, with what was proposed", () => {
    render(
      <WordProposalCard
        plan={plan}
        snapshot={snapshot()}
        flags={[
          {
            kind: "field-result",
            ref: "b2",
            field: "REF",
            excerpt: "4.2",
            proposed: "See section 3.2",
          },
          { kind: "tracked-change", ref: "b1", change: "delete" },
        ]}
      />,
      { wrapper },
    );

    const list = screen.getByTestId("word-plan-check-this");
    expect(list).toHaveTextContent("Check this");
    expect(list).toHaveTextContent(
      "“4.2”: Word works out this REF field itself, so the new text was not typed in.",
    );
    expect(list).toHaveTextContent("Proposed: See section 3.2");
    expect(list).toHaveTextContent("Proposed: delete it");
  });

  it("keeps Check this in view when the card folds after a decision", () => {
    render(
      <WordProposalCard
        plan={plan}
        snapshot={snapshot()}
        flags={[
          {
            kind: "chart",
            ref: "b2",
            excerpt: "Revenue by quarter",
            proposed: "Q3 revenue 238.6",
          },
        ]}
        adapter={{
          status: {
            collapsed: true,
            onToggleDetails: () => {},
            receipt: <p data-testid="receipt">Applied.</p>,
          },
        }}
      />,
      { wrapper },
    );

    expect(screen.getByTestId("receipt")).toBeVisible();
    const list = screen.getByTestId("word-plan-check-this");
    expect(list).toBeVisible();
    expect(list).toHaveTextContent("Proposed: Q3 revenue 238.6");
    expect(screen.getAllByTestId("word-plan-check-this")).toHaveLength(1);
  });

  it("names a place in words where a change shows no text, never its ref", () => {
    render(
      <WordProposalCard
        plan={plan}
        snapshot={snapshot()}
        flags={[
          { kind: "tracked-change", ref: "story_header1", change: "story" },
          { kind: "host-unsupported", ref: "s2", change: "layout" },
          { kind: "field-update", ref: "", field: "TOC" },
          { kind: "field-update", ref: "", field: "REF" },
        ]}
      />,
      { wrapper },
    );

    const list = screen.getByTestId("word-plan-check-this");
    expect(list).toHaveTextContent(
      "Header: Track Changes is on, and this change cannot be recorded",
    );
    expect(list).toHaveTextContent(
      "Page layout: this version of Word cannot make this change",
    );
    expect(list).toHaveTextContent(
      "This document: this table of contents may be out of date. Update it in Word (References > Update Table).",
    );
    expect(list).toHaveTextContent(
      "This document: this REF field may be out of date. Update it in Word (on Windows or Mac: select it and press F9).",
    );
    expect(list).not.toHaveTextContent("story_header1");
  });

  it("reviews a plan from its own data when the document is not available", () => {
    render(<WordProposalCard plan={plan} />, { wrapper });

    expect(screen.getByText("From Word")).toBeInTheDocument();
    expect(screen.getByText(/^Saved draft:/)).toBeInTheDocument();
  });

  it("says which original a partly read chat never read, that its checks could not see it, and copies only the new text", async () => {
    const writeText = vi.fn(() => Promise.resolve());
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    const partlyRead: WordHistorySnapshot = {
      ...snapshot(),
      blocks: [paragraph("b1", "Context")],
      read: new Set(["b1"]),
      revoked: true,
      used: true,
      source: "history",
      partial: { order: ["b1", "b2"], headings: new Map() },
    };
    render(<WordProposalCard plan={plan} snapshot={partlyRead} />, {
      wrapper,
    });

    expect(screen.getByText(/^Saved draft:/)).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: /Paragraph/ }));
    expect(
      screen.getByText(
        "The original text was not read in this chat, so only the new text is shown. Check the passage in Word.",
      ),
    ).toBeVisible();
    expect(screen.queryByTestId("text-comparison-diff")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Copy text" }));
    expect(writeText).toHaveBeenCalledWith("New ending.");
    expect(await screen.findByText("Text copied.")).toBeInTheDocument();
  });

  it("says a removed block was never read instead of showing it as empty", () => {
    const partlyRead: WordHistorySnapshot = {
      ...snapshot(),
      blocks: [paragraph("b1", "Context")],
      read: new Set(["b1"]),
      revoked: true,
      used: true,
      source: "history",
      partial: { order: ["b1", "b2"], headings: new Map() },
    };
    render(
      <WordProposalCard
        plan={{
          ...plan,
          entries: [{ kind: "keep", source: ["b1"] }],
          deleted: [{ source: ["b2"], reason: "Duplicate." }],
        }}
        snapshot={partlyRead}
      />,
      { wrapper },
    );

    fireEvent.click(screen.getByRole("button", { name: /Paragraph/ }));
    expect(
      screen.getByText(
        "The removed text was not read in this chat, so it cannot be shown here. Check the passage in Word.",
      ),
    ).toBeVisible();
    expect(screen.queryByTestId("text-comparison-diff")).toBeNull();
  });

  it("names what the proposal leaves as it was in one line", () => {
    const view = render(
      <WordProposalCard
        plan={plan}
        snapshot={snapshot()}
        notInProposal={["§ 6 Lieferung", "§ 11 Kündigung"]}
      />,
      { wrapper },
    );
    expect(screen.getByTestId("word-plan-not-changed")).toHaveTextContent(
      /^Not changed: § 6 Lieferung, § 11 Kündigung\. Ask for them in your next message\.$/,
    );

    view.rerender(
      <WordProposalCard
        plan={plan}
        snapshot={snapshot()}
        notInProposal={["§ 1", "§ 2", "§ 3", "§ 4", "§ 5", "§ 6"]}
      />,
    );
    expect(screen.getByTestId("word-plan-not-changed")).toHaveTextContent(
      /^Not changed: § 1, § 2, § 3, § 4, § 5 and 1 more\. Ask for them/,
    );

    view.rerender(
      <WordProposalCard
        plan={plan}
        snapshot={snapshot()}
        notInProposal={["", "§ 2"]}
      />,
    );
    expect(screen.getByTestId("word-plan-not-changed")).toHaveTextContent(
      /^Not changed: a part without text, § 2\. /,
    );

    view.rerender(<WordProposalCard plan={plan} snapshot={snapshot()} />);
    expect(screen.queryByTestId("word-plan-not-changed")).toBeNull();
  });

  it("leaves its frame and inset to the decision place it is drawn in", () => {
    render(
      <DecisionPlaceContext.Provider value>
        <WordProposalCard plan={plan} snapshot={snapshot()} testId="card" />
      </DecisionPlaceContext.Provider>,
      { wrapper },
    );

    const card = screen.getByTestId("card");
    expect(card).toHaveClass("word-review--flush");
    expect(card).not.toHaveClass("border");
  });

  it("hands the footer and status to an adapter", () => {
    const onToggleDetails = vi.fn();
    const view = render(
      <WordProposalCard
        plan={plan}
        snapshot={snapshot()}
        adapter={{
          apply: <button type="button">Apply rewrite</button>,
          actions: <button type="button">Copy draft</button>,
          revert: <p>Undo line</p>,
          status: {
            collapsed: false,
            alert: <p>Applied.</p>,
            notice: <p>Blocked here.</p>,
            note: "Draft copied.",
          },
        }}
      />,
      { wrapper },
    );

    expect(screen.queryByText(/^From Word/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Copy text" })).toBeNull();
    for (const text of ["Applied.", "Blocked here.", "Undo line"])
      expect(screen.getByText(text)).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Draft copied.");
    expect(screen.getByRole("button", { name: "Apply rewrite" })).toBeVisible();

    view.rerender(
      <WordProposalCard
        plan={plan}
        snapshot={snapshot()}
        adapter={{
          status: {
            collapsed: true,
            onToggleDetails,
            receipt: <p>Rewrite applied.</p>,
            alert: <p>Applied.</p>,
          },
        }}
      />,
    );
    expect(screen.getByText("Rewrite applied.")).toBeInTheDocument();
    expect(screen.queryByText("Applied.")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show details" }));
    expect(onToggleDetails).toHaveBeenCalledTimes(1);
  });

  it("titles changes a partly read chat cannot place in a section as such, not as the opening", () => {
    const blocks = ["b1", "b2", "b3", "b4", "b5", "b6"].map((ref) =>
      paragraph(ref, `Old ${ref}.`),
    );
    const partlyRead: WordHistorySnapshot = {
      ...snapshot(),
      blocks,
      read: new Set(blocks.map((b) => b.ref)),
      revoked: true,
      used: true,
      source: "history",
      partial: {
        order: blocks.map((b) => b.ref),
        headings: new Map([
          ["b1", { text: "1 Scope", level: 1 }],
          ["b3", { text: "2 Fees", level: 1 }],
          ["b5", undefined],
        ]),
      },
    };
    render(
      <WordProposalCard
        plan={{
          ...plan,
          entries: blocks.map(({ ref }) =>
            ["b2", "b4", "b6"].includes(ref)
              ? {
                  kind: "replace",
                  source: [ref],
                  blocks: [
                    { id: `n-${ref}`, type: "paragraph", text: `New ${ref}.` },
                  ],
                }
              : { kind: "keep", source: [ref] },
          ),
        }}
        snapshot={partlyRead}
      />,
      { wrapper },
    );

    for (const title of ["1 Scope", "2 Fees", "Section not known"])
      expect(
        screen.getByRole("button", { name: new RegExp(`^${title}`) }),
      ).toBeVisible();
    expect(
      screen.queryByRole("button", { name: /^Opening content/ }),
    ).toBeNull();
  });
});
