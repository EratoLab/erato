import { i18n } from "@lingui/core";
import { beforeAll, describe, expect, it } from "vitest";

import {
  firstWords,
  isDefaultShapeName,
  readShapeLabel,
  shapeLabel,
  shapeLabelModelText,
  shapeLabelText,
} from "../powerpointShapeLabel";

beforeAll(() => i18n.loadAndActivate({ locale: "en", messages: {} }));

describe("isDefaultShapeName", () => {
  it("knows PowerPoint's own names in English, German and from other tools", () => {
    for (const name of [
      "Title 1",
      "Title 3",
      "Chart 0",
      "Table 0",
      "Content 3",
      "Text 4",
      "TextBox 12",
      "Content Placeholder 2",
      "Titel 1",
      "Inhaltsplatzhalter 2",
      "Textfeld 5",
      "Rechteck 7",
      "Google Shape;104;p3",
      "",
    ])
      expect(isDefaultShapeName(name), name).toBe(true);
  });

  it("leaves an author's own name alone", () => {
    for (const name of ["Logo", "Revenue chart", "Agenda", "KPI tile"])
      expect(isDefaultShapeName(name), name).toBe(false);
  });
});

describe("shapeLabel", () => {
  it("names a placeholder by its role, never by its name", () => {
    expect(
      shapeLabel({
        name: "Titel 1",
        type: "Placeholder",
        placeholderType: "Title",
      }),
    ).toEqual({ kind: "title" });
    expect(
      shapeLabel({
        name: "Subtitle 2",
        type: "Placeholder",
        placeholderType: "Subtitle",
        raw: "Q3",
      }),
    ).toEqual({ kind: "subtitle" });
    expect(
      shapeLabel({
        name: "Slide Number Placeholder 6",
        type: "Placeholder",
        placeholderType: "SlideNumber",
      }),
    ).toEqual({ kind: "slide_number" });
  });

  it("names a chart by its title, a table by its header row, then by alt text", () => {
    expect(
      shapeLabel({
        name: "Chart 0",
        type: "Chart",
        chartTitle: "Revenue by region",
      }),
    ).toEqual({ kind: "chart", text: "Revenue by region" });
    expect(
      shapeLabel({ name: "Chart 0", type: "Chart", alt: "Bars per quarter" }),
    ).toEqual({ kind: "chart", text: "Bars per quarter" });
    expect(shapeLabel({ name: "Chart 0", type: "Chart" })).toEqual({
      kind: "chart",
    });
    expect(
      shapeLabel({
        name: "Table 0",
        type: "Table",
        table: {
          values: [
            ["Region", "FY2025", "FY2026"],
            ["North", "1", "2"],
          ],
        },
      }),
    ).toEqual({ kind: "table", text: "Region | FY2025 | FY2026" });
    expect(
      shapeLabel({
        name: "Content Placeholder 2",
        type: "Placeholder",
        placeholderType: "Content",
        holds: "Table",
        table: { values: [["", ""]] },
      }),
    ).toEqual({ kind: "table" });
  });

  it("names a text by its first words, paragraphs apart, and a picture by its alt text", () => {
    expect(
      shapeLabel({
        name: "Content 3",
        type: "Placeholder",
        placeholderType: "Body",
        raw: "Revenue rose in every region\rEurope up 12 %",
      }),
    ).toEqual({ kind: "text", text: "Revenue rose in every region / Europe…" });
    expect(
      shapeLabel({
        name: "Picture 4",
        type: "Image",
        alt: "The team at the offsite",
      }),
    ).toEqual({ kind: "picture", text: "The team at the offsite" });
    expect(shapeLabel({ name: "Picture 4", type: "Image" })).toEqual({
      kind: "picture",
    });
  });

  it("takes an author's own name only where nothing else tells the shape apart", () => {
    expect(shapeLabel({ name: "Badge", type: "GeometricShape" })).toEqual({
      kind: "shape",
      text: "Badge",
    });
    expect(shapeLabel({ name: "Rectangle 5", type: "GeometricShape" })).toEqual(
      { kind: "shape" },
    );
    expect(
      shapeLabel({ name: "Badge", type: "GeometricShape", raw: "New" }),
    ).toEqual({ kind: "text", text: "New" });
    expect(
      shapeLabel({
        name: "Picture Placeholder 4",
        type: "Placeholder",
        raw: "",
      }),
    ).toEqual({ kind: "placeholder" });
  });

  it("never shows a default name, whatever the shape", () => {
    const names = [
      "Title 3",
      "Chart 0",
      "Table 0",
      "Text 4",
      "Inhaltsplatzhalter 2",
    ];
    for (const name of names)
      for (const type of [
        "Placeholder",
        "Chart",
        "Table",
        "TextBox",
        "Image",
        "Group",
        "GeometricShape",
      ]) {
        const label = shapeLabel({ name, type });
        expect(shapeLabelText(label)).not.toContain(name);
        expect(shapeLabelModelText(label)).not.toContain(name);
      }
  });
});

describe("firstWords", () => {
  it("cuts at six words or 40 characters, with …", () => {
    expect(firstWords("one two three four five six seven")).toBe(
      "one two three four five six…",
    );
    expect(
      firstWords("Supercalifragilisticexpialidocious and more words"),
    ).toBe("Supercalifragilisticexpialidocious and…");
    expect(firstWords("short")).toBe("short");
  });
});

describe("readShapeLabel", () => {
  it("reads a stored label and refuses anything else", () => {
    expect(readShapeLabel({ kind: "chart", text: "Revenue" })).toEqual({
      kind: "chart",
      text: "Revenue",
    });
    expect(readShapeLabel({ kind: "title" })).toEqual({ kind: "title" });
    expect(readShapeLabel({ kind: "name", text: "Chart 0" })).toBeNull();
    expect(readShapeLabel("Chart 0")).toBeNull();
    expect(readShapeLabel(null)).toBeNull();
  });
});
