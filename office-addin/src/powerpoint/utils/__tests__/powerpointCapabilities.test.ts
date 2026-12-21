import { describe, expect, it } from "vitest";

import { requirementsUpTo } from "../../../test/mocks/powerpoint/fakePowerPoint";
import {
  POWERPOINT_WRITE_SUPPORT_ARG,
  chartAccess,
  hiddenAccess,
  notesAccess,
  powerpointCapabilities,
  powerpointNotWritable,
  powerpointWriteSupportText,
  powerpointWrittenBySlideCopy,
  slideCopyBlock,
  slideCopyable,
} from "../powerpointCapabilities";
import {
  POWERPOINT_PRESENTATION_FACET_ID,
  powerpointRoundTripOffered,
  resolvePowerPointFacet,
} from "../powerpointFacet";
import { powerpointReadSupport } from "../powerpointReadSupport";
import { POWERPOINT_NOT_WRITABLE } from "../powerpointWriteGuard";

const host = (platform: string, set = "1.10", fileApi = true) =>
  powerpointReadSupport(requirementsUpTo(set), { platform, fileApi });

/** The hosts the pane knows, by Office's diagnostics.platform. */
const HOSTS = {
  windows: host("PC"),
  mac: host("Mac"),
  web: host("OfficeOnline"),
  ipad: host("iOS", "1.10", false),
  ltsc: host("PC", "1.5"),
};

describe("the capability matrix", () => {
  it("is built per host from the read support's flags and the package's offer", () => {
    const rows = Object.fromEntries(
      Object.entries(HOSTS).map(([name, support]) => [
        name,
        powerpointCapabilities(support, { roundTripOffered: true }),
      ]),
    );
    expect(rows).toEqual({
      windows: {
        slides: "operation",
        notes: "slide_copy",
        chartData: "slide_copy",
        hidden: "slide_copy",
        master: "operation",
        exportShowsNotes: true,
      },
      // Mac exports are not known to keep notes: a slide whose export has no notes page stays a flag.
      mac: {
        slides: "operation",
        notes: "slide_copy",
        chartData: "slide_copy",
        hidden: "slide_copy",
        master: "none",
        exportShowsNotes: false,
      },
      web: {
        slides: "none",
        notes: "none",
        chartData: "none",
        hidden: "none",
        master: "none",
        exportShowsNotes: false,
      },
      ipad: {
        slides: "none",
        notes: "none",
        chartData: "none",
        hidden: "none",
        master: "none",
        exportShowsNotes: false,
      },
      ltsc: {
        slides: "none",
        notes: "none",
        chartData: "none",
        hidden: "none",
        master: "none",
        exportShowsNotes: false,
      },
    });
    // A package that does not offer the operations leaves them out on every host.
    for (const support of Object.values(HOSTS)) {
      const caps = powerpointCapabilities(support);
      expect([caps.notes, caps.chartData, caps.hidden]).toEqual([
        "none",
        "none",
        "none",
      ]);
    }
  });

  it("applies a master from a file only where apply_master was measured: Windows", () => {
    const master = (support: (typeof HOSTS)["mac"]) =>
      powerpointCapabilities(support).master;
    expect(master(HOSTS.windows)).toBe("operation");
    for (const name of ["mac", "web", "ipad", "ltsc"] as const)
      expect(master(HOSTS[name])).toBe("none");
    expect(master({ ...HOSTS.windows, writes: false })).toBe("none");
  });

  it("follows each flag: no round trip, no copy writes; no writes, nothing", () => {
    const windows = HOSTS.windows;
    expect(
      powerpointCapabilities(
        { ...windows, roundTrip: false },
        { roundTripOffered: true },
      ),
    ).toMatchObject({ slides: "operation", notes: "none", chartData: "none" });
    expect(
      powerpointCapabilities(
        { ...windows, writes: false },
        { roundTripOffered: true },
      ),
    ).toMatchObject({ slides: "none", notes: "none" });
  });

  it("gives each content its access, never fixed wording", () => {
    const mac = powerpointCapabilities(HOSTS.mac, { roundTripOffered: true });
    const web = powerpointCapabilities(HOSTS.web, { roundTripOffered: true });
    const slide = { copyable: true, notesKnown: true, notesCut: false };
    expect(notesAccess(mac, slide)).toEqual({
      writable: true,
      operation: "set_notes",
    });
    const flagged = { writable: false, kind: "speaker_notes" };
    // Unknown notes (an export without a notes page on a host where that says nothing).
    expect(notesAccess(mac, { ...slide, notesKnown: false })).toEqual(flagged);
    // Notes every read cuts: set_notes would drop their end.
    expect(notesAccess(mac, { ...slide, notesCut: true })).toEqual(flagged);
    // A slide the round trip cannot copy on this host.
    expect(notesAccess(mac, { ...slide, copyable: false })).toEqual(flagged);
    expect(notesAccess(web, slide)).toEqual(flagged);
    const chart = { refused: false, copyable: true };
    expect(chartAccess(mac, chart)).toEqual({
      writable: true,
      operation: "set_chart_data",
    });
    for (const facts of [
      { ...chart, refused: true },
      { ...chart, copyable: false },
    ])
      expect(chartAccess(mac, facts)).toEqual({
        writable: false,
        kind: "chart",
      });
    expect(chartAccess(web, chart)).toEqual({ writable: false, kind: "chart" });
    expect(hiddenAccess(mac, true)).toEqual({
      writable: true,
      operation: "unhide_slide",
    });
    expect(hiddenAccess(mac, false)).toEqual({
      writable: false,
      kind: "hidden",
    });
    expect(hiddenAccess(web, true)).toEqual({
      writable: false,
      kind: "hidden",
    });
  });

  it("copies a slide as the check would: not with comments or links out; on Mac only with notes the file shows", () => {
    const mac = powerpointCapabilities(HOSTS.mac, { roundTripOffered: true });
    const windows = powerpointCapabilities(HOSTS.windows, {
      roundTripOffered: true,
    });
    const plain = {
      notesPage: true,
      notes: "Lead with the West.",
      comments: false,
      linksOut: false,
    };
    expect(slideCopyBlock(mac, plain)).toBeNull();
    expect(slideCopyBlock(windows, plain)).toBeNull();
    // Mac: an export without a notes page, or with an empty one, leaves the notes unknown, and the
    // check keeps every round-trip operation on that slide as a flag (notes_unknown).
    for (const facts of [
      { ...plain, notesPage: false, notes: "" },
      { ...plain, notes: "" },
      { ...plain, notes: "   " },
      null,
    ]) {
      expect(slideCopyBlock(mac, facts)).toBe("notes_unseen");
      expect(slideCopyBlock(windows, facts)).toBeNull();
    }
    // Comments and links out keep a slide as it is on every host.
    for (const caps of [mac, windows]) {
      expect(slideCopyBlock(caps, { ...plain, comments: true })).toBe(
        "comments",
      );
      expect(slideCopyBlock(caps, { ...plain, linksOut: true })).toBe(
        "links_out",
      );
    }
    expect(slideCopyable(mac, plain)).toBe(true);
    expect(slideCopyable(mac, { ...plain, notes: "" })).toBe(false);
  });

  it("lists what is not written and what goes through a copy, from the same matrix", () => {
    const mac = powerpointCapabilities(HOSTS.mac, { roundTripOffered: true });
    const before = powerpointCapabilities(HOSTS.mac);
    expect(powerpointNotWritable(before)).toEqual(POWERPOINT_NOT_WRITABLE);
    expect(powerpointWrittenBySlideCopy(before)).toEqual([]);
    const notWritable = powerpointNotWritable(mac);
    for (const gone of [
      "speaker notes",
      "chart data, labels and formatting",
      "whether a slide is hidden",
    ])
      expect(notWritable).not.toContain(gone);
    expect(notWritable[0]).toMatch(/^chart formatting, and the data of linked/);
    expect(notWritable).toContain("SmartArt");
    expect(powerpointWrittenBySlideCopy(mac)).toEqual([
      "speaker notes (set_notes)",
      "the data, labels and titles of embedded charts (set_chart_data)",
      "whether a slide is hidden (hide_slide, unhide_slide)",
    ]);
  });

  it("writes the facet's write_support line for each host", () => {
    const line = (support: (typeof HOSTS)["mac"], offered = true) =>
      powerpointWriteSupportText(
        powerpointCapabilities(support, { roundTripOffered: offered }),
      );
    expect(line(HOSTS.mac)).toBe(
      "slides, their text, tables and shapes, in place; speaker notes (set_notes), the data, labels and titles of embedded charts (set_chart_data) and whether a slide is hidden (hide_slide, unhide_slide), each by replacing the slide with an updated copy",
    );
    // Windows also applies a master from an uploaded file; Mac does not until it is measured.
    expect(line(HOSTS.windows)).toBe(
      `${line(HOSTS.mac)}; the deck's master from an uploaded file (apply_master)`,
    );
    expect(line(HOSTS.mac, false)).toBe(
      "slides, their text, tables and shapes, in place; speaker notes, chart data and whether a slide is hidden only as flags",
    );
    expect(line(HOSTS.web)).toBe(
      "nothing: this PowerPoint cannot change the presentation from the pane",
    );
    expect(line(HOSTS.ltsc)).toBe(line(HOSTS.web));
  });
});

describe("the package's offer of the round trip", () => {
  const available = new Set([POWERPOINT_PRESENTATION_FACET_ID]);
  const advertising = (...keys: string[]) =>
    new Map([[POWERPOINT_PRESENTATION_FACET_ID, new Set(keys)]]);

  it("is the facet hearing pane_features, where the pane declares notes_chart_write; write_support is only the line", () => {
    const withArg = advertising(
      "presentation_name",
      "read_tier",
      "selection_summary",
      POWERPOINT_WRITE_SUPPORT_ARG,
      "pane_features",
    );
    expect(powerpointRoundTripOffered(withArg)).toBe(true);
    expect(
      powerpointRoundTripOffered(advertising("presentation_name", "read_tier")),
    ).toBe(false);
    expect(powerpointRoundTripOffered(new Map())).toBe(false);
    const facet = resolvePowerPointFacet({
      support: HOSTS.mac,
      presentationName: "Q3",
      selectionSummary: "Nothing is selected.",
      availableFacetIds: available,
      availableFacetArgs: withArg,
    });
    expect(facet?.args?.[POWERPOINT_WRITE_SUPPORT_ARG]).toMatch(
      /speaker notes \(set_notes\).*each by replacing the slide with an updated copy$/,
    );
    const web = resolvePowerPointFacet({
      support: HOSTS.web,
      presentationName: "Q3",
      selectionSummary: "Nothing is selected.",
      availableFacetIds: available,
      availableFacetArgs: withArg,
    });
    expect(web?.args?.[POWERPOINT_WRITE_SUPPORT_ARG]).toBe(
      "nothing: this PowerPoint cannot change the presentation from the pane",
    );
    // An older package lists neither: nothing is sent, and notes stay flags.
    const older = resolvePowerPointFacet({
      support: HOSTS.mac,
      presentationName: "Q3",
      selectionSummary: "Nothing is selected.",
      availableFacetIds: available,
      availableFacetArgs: advertising(
        "presentation_name",
        "read_tier",
        "selection_summary",
      ),
    });
    expect(older?.args).not.toHaveProperty(POWERPOINT_WRITE_SUPPORT_ARG);
  });

  it("lets the declared token alone decide, where write_support and pane_features would have disagreed", () => {
    // A package that advertises write_support but hears no pane_features (the old switch said
    // offered), and one that hears pane_features without write_support (the old switch said not
    // offered): the notes follow the token the pane declares, every time.
    for (const keys of [
      ["presentation_name", POWERPOINT_WRITE_SUPPORT_ARG],
      ["presentation_name", "pane_features"],
      ["presentation_name", POWERPOINT_WRITE_SUPPORT_ARG, "pane_features"],
    ])
      for (const support of [HOSTS.mac, HOSTS.windows, HOSTS.web]) {
        const args = advertising(...keys);
        const declared =
          resolvePowerPointFacet({
            support,
            presentationName: "Q3",
            selectionSummary: "",
            availableFacetIds: available,
            availableFacetArgs: args,
          })
            ?.args?.pane_features?.split(" ")
            .includes("notes_chart_write") ?? false;
        const caps = powerpointCapabilities(support, {
          roundTripOffered: powerpointRoundTripOffered(args),
        });
        expect([keys, support.writes, caps.notes === "slide_copy"]).toEqual([
          keys,
          support.writes,
          declared,
        ]);
      }
  });
});
