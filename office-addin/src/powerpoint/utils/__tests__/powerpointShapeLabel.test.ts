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
      // Newer versions name the kind after a colon; copies get a mark.
      "Rectangle: Rounded Corners 5",
      "Freeform: Shape 7",
      "Arrow: Right 4",
      "Rechteck: abgerundete Ecken 5",
      "Pfeil: nach rechts 4",
      "3D Model 2",
      "Picture 3 (2)",
      "TextBox 5 Copy",
      // French, Spanish and Polish PowerPoint.
      "Titre 1",
      "ZoneTexte 4",
      "Espace réservé du contenu 2",
      "Título 1",
      "CuadroTexto 3",
      "Marcador de contenido 2",
      "Pole tekstowe 3",
      // French puts a space before the colon; Spanish and Polish name the kind as English does.
      "Rectangle : coins arrondis 3",
      "Flèche : droite 5",
      "Forme libre : forme 6",
      "Rectángulo: esquinas redondeadas 4",
      "Flecha: a la derecha 5",
      "Prostokąt: zaokrąglone rogi 3",
      "Strzałka: w prawo 5",
      // Google Slides object ids.
      "Google Shape;87;g2a1b3c4d5e6_0_12",
      "g2a1b3c4d5e6_0_12",
    ])
      expect(isDefaultShapeName(name), name).toBe(true);
  });

  it("leaves an author's own name alone, also where it ends in a number", () => {
    for (const name of [
      "Logo",
      "Revenue chart",
      "Agenda",
      "KPI tile",
      "Revenue 2025",
      "Q3",
      "KPI 1",
      "Phase 2",
      // Charts and tables have no names with a kind after a colon; a year is the author's.
      "Chart: Revenue 2025",
      "Tabelle 2025",
      "Diagramm: Umsatz 2026",
    ])
      expect(isDefaultShapeName(name), name).toBe(false);
  });

  it("names a shape without text by its kind, in plain words and without a number", () => {
    expect(shapeLabel({ name: "3D Model 2", type: "Model3D" })).toEqual({
      kind: "model3d",
    });
    expect(
      shapeLabelText(shapeLabel({ name: "3D Model 2", type: "Model3D" })),
    ).toBe("3D model");
    expect(
      shapeLabel({
        name: "Rectangle: Rounded Corners 5",
        type: "GeometricShape",
      }),
    ).toEqual({ kind: "shape" });
    expect(shapeLabel({ name: "Straight Connector 3", type: "Line" })).toEqual({
      kind: "line",
    });
    expect(shapeLabel({ name: "Freeform: Shape 7", type: "Freeform" })).toEqual(
      {
        kind: "freeform",
      },
    );
    // An author's name stays, number and all.
    expect(shapeLabel({ name: "KPI 1", type: "GeometricShape" })).toEqual({
      kind: "shape",
      text: "KPI 1",
    });
    expect(shapeLabel({ name: "Revenue 2025", type: "Chart" })).toEqual({
      kind: "chart",
      text: "Revenue 2025",
    });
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
