import { t } from "@lingui/core/macro";

/**
 * What a shape is to the user, in the card's words: its role on the slide, or its kind with what
 * tells it apart (a chart's title, a table's header row, its alt text, the first words of its
 * text). PowerPoint's own names ("Title 1", "Titel 1", "Chart 0") are never shown: they mean
 * nothing to the user and are often in another language than the deck.
 */
export type ShapeLabelKind =
  | "title"
  | "subtitle"
  | "footer"
  | "date"
  | "slide_number"
  | "header"
  | "text"
  | "placeholder"
  | "table"
  | "chart"
  | "picture"
  | "smartart"
  | "group"
  | "media"
  | "object"
  | "shape"
  | "line"
  | "freeform"
  | "model3d"
  | "ink";

/** Stored with the receipt and rendered when shown, in the conversation's language. */
export interface ShapeLabel {
  kind: ShapeLabelKind;
  /** Deck content that tells the shape apart; never a default name or an id. */
  text?: string;
}

/** What is known of a shape when the change is checked. */
export interface ShapeLabelSource {
  name: string;
  /** Office.js shape type: Placeholder, GeometricShape, TextBox, Chart, Table, Image… */
  type: string;
  /** Office.js placeholder type: Title, CenterTitle, Subtitle, Body, Footer… */
  placeholderType?: string | null;
  /** What a placeholder holds: Chart, Table, Picture… */
  holds?: string | null;
  /** Raw text; null where the shape has no text frame or it was not read. */
  raw?: string | null;
  table?: { values: string[][] } | null;
  chartTitle?: string | null;
  alt?: string | null;
}

const MAX_LABEL_WORDS = 6;
export const MAX_LABEL_CHARACTERS = 40;
const MAX_HEADER_CELLS = 4;

const ROLES: Record<string, ShapeLabelKind> = {
  Title: "title",
  CenterTitle: "title",
  VerticalTitle: "title",
  Subtitle: "subtitle",
  Footer: "footer",
  Date: "date",
  SlideNumber: "slide_number",
  Header: "header",
};

/** Shape and contained types by the kind the card names them with. */
const KINDS: Record<string, ShapeLabelKind> = {
  Chart: "chart",
  Table: "table",
  Image: "picture",
  Picture: "picture",
  OnlinePicture: "picture",
  Graphic: "picture",
  SmartArt: "smartart",
  Diagram: "smartart",
  Group: "group",
  Media: "media",
  Cameo: "media",
  Ole: "object",
  ContentApp: "object",
  Model3D: "model3d",
  Line: "line",
  Freeform: "freeform",
  Ink: "ink",
};

/**
 * The base names PowerPoint and other tools give placeholders and shapes, in the languages the
 * pane speaks: a shape is named one of these with a number ("Title 1", "Titel 1", "TextBox 12",
 * "Inhaltsplatzhalter 2", "ZoneTexte 4"), newer versions add the shape's kind after a colon
 * ("Rectangle: Rounded Corners 5", "Pfeil: nach rechts 4"), and copies get " (2)" or " Copy".
 */
/* eslint-disable lingui/no-unlocalized-strings -- names to recognise, never shown */
const DEFAULT_BASES = [
  // English, and python-pptx
  "Title",
  "Subtitle",
  "Vertical Title",
  "Text Placeholder",
  "Vertical Text Placeholder",
  "Content Placeholder",
  "Vertical Content Placeholder",
  "Picture Placeholder",
  "Online Image Placeholder",
  "Chart Placeholder",
  "Table Placeholder",
  "SmartArt Placeholder",
  "Media Placeholder",
  "Date Placeholder",
  "Footer Placeholder",
  "Slide Number Placeholder",
  "Header Placeholder",
  "Title Placeholder",
  "Placeholder",
  "Content",
  "Text",
  "TextBox",
  "Text Box",
  "Picture",
  "Graphic",
  "Chart",
  "Table",
  "Diagram",
  "Group",
  "Shape",
  "Rectangle",
  "Rounded Rectangle",
  "Oval",
  "Line",
  "Connector",
  "Straight Connector",
  "Straight Arrow Connector",
  "Elbow Connector",
  "Curved Connector",
  "Freeform",
  "Arrow",
  "Right Arrow",
  "Isosceles Triangle",
  "Right Triangle",
  "Flowchart",
  "Callout",
  "Star",
  "Ink",
  "3D Model",
  "Object",
  // German
  "Titel",
  "Untertitel",
  "Textplatzhalter",
  "Inhaltsplatzhalter",
  "Bildplatzhalter",
  "Diagrammplatzhalter",
  "Tabellenplatzhalter",
  "SmartArt-Platzhalter",
  "Medienplatzhalter",
  "Datumsplatzhalter",
  "Fußzeilenplatzhalter",
  "Foliennummernplatzhalter",
  "Kopfzeilenplatzhalter",
  "Platzhalter",
  "Inhalt",
  "Textfeld",
  "Bild",
  "Grafik",
  "Diagramm",
  "Tabelle",
  "Gruppieren",
  "Gruppe",
  "Form",
  "Rechteck",
  "Abgerundetes Rechteck",
  "Ellipse",
  "Linie",
  "Verbinder",
  "Gerader Verbinder",
  "Gerade Verbindung mit Pfeil",
  "Gewinkelte Verbindung",
  "Freihandform",
  "Pfeil",
  "Pfeil nach rechts",
  "Gleichschenkliges Dreieck",
  "Rechtwinkliges Dreieck",
  "Flussdiagramm",
  "Legende",
  "Stern",
  "Freihand",
  "3D-Modell",
  "Objekt",
  // French
  "Titre",
  "Sous-titre",
  "Espace réservé du texte",
  "Espace réservé du contenu",
  "Espace réservé de l'image",
  "Espace réservé du graphique",
  "Espace réservé du tableau",
  "Espace réservé de la date",
  "Espace réservé du pied de page",
  "Espace réservé du numéro de diapositive",
  "ZoneTexte",
  "Zone de texte",
  "Image",
  "Graphique",
  "Tableau",
  "Groupe",
  "Forme",
  "Connecteur droit",
  "Connecteur droit avec flèche",
  "Forme libre",
  "Flèche",
  "Triangle isocèle",
  "Rectangle à coins arrondis",
  "Organigramme",
  "Légende",
  "Étoile",
  "Modèle 3D",
  "Objet",
  "Encre",
  // Spanish
  "Título",
  "Subtítulo",
  "Marcador de texto",
  "Marcador de contenido",
  "Marcador de posición de imagen",
  "Marcador de gráfico",
  "Marcador de tabla",
  "Marcador de fecha",
  "Marcador de pie de página",
  "Marcador de número de diapositiva",
  "CuadroTexto",
  "Cuadro de texto",
  "Imagen",
  "Gráfico",
  "Tabla",
  "Grupo",
  "Forma",
  "Rectángulo",
  "Rectángulo redondeado",
  "Elipse",
  "Conector recto",
  "Conector recto de flecha",
  "Forma libre",
  "Flecha",
  "Triángulo isósceles",
  "Diagrama de flujo",
  "Llamada",
  "Estrella",
  "Modelo 3D",
  "Objeto",
  "Tinta",
  // Polish
  "Tytuł",
  "Podtytuł",
  "Symbol zastępczy tekstu",
  "Symbol zastępczy zawartości",
  "Pole tekstowe",
  "Obraz",
  "Wykres",
  "Tabela",
  "Grupa",
  "Kształt",
  "Prostokąt",
  "Elipsa",
  "Łącznik prosty",
  "Dowolny kształt",
  "Strzałka",
  "Model 3D",
  "Obiekt",
];

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Autoshapes, whose newer default names give a kind after a colon: "Rectangle: Rounded Corners 3",
 * French with a space before it ("Flèche : droite 5"). Charts, tables and text have no such names,
 * so "Chart: Revenue 2025" is an author's.
 */
const COLON_BASES = [
  ...[
    "Rectangle",
    "Rounded Rectangle",
    "Oval",
    "Arrow",
    "Freeform",
    "Flowchart",
  ],
  ...["Callout", "Star", "Speech Bubble", "Connector", "Isosceles Triangle"],
  ...["Right Triangle", "Rechteck", "Ellipse", "Pfeil", "Freihandform"],
  ...[
    "Flussdiagramm",
    "Legende",
    "Stern",
    "Sprechblase",
    "Verbinder",
    "Flèche",
  ],
  ...[
    "Forme libre",
    "Organigramme",
    "Légende",
    "Étoile",
    "Bulle",
    "Connecteur",
  ],
  ...["Rectángulo", "Flecha", "Forma libre", "Diagrama de flujo", "Llamada"],
  ...["Estrella", "Bocadillo", "Conector", "Elipse", "Prostokąt", "Strzałka"],
  ...[
    "Dowolny kształt",
    "Schemat blokowy",
    "Gwiazda",
    "Dymek",
    "Łącznik",
    "Elipsa",
  ],
];

const alternatives = (bases: readonly string[]) =>
  bases
    .map(escaped)
    .sort((a, b) => b.length - a.length)
    .join("|");

/**
 * A base name and a number, with a kind after a colon and a copy's mark where PowerPoint adds them.
 * A year ("Tabelle 2025") is the author's number, not PowerPoint's count.
 */
const DEFAULT_NAME = new RegExp(
  `^(?:${alternatives(DEFAULT_BASES)}|(?:${alternatives(COLON_BASES)})\\s?:\\s*[^:\\d][^:]*?)` +
    `\\s*(?!(?:19|20)\\d\\d(?!\\d))\\d+(?:\\s*\\(\\d+\\))?(?:\\s+(?:Copy|Kopie|copie|copia|kopia))?$`,
  "iu",
);

/** Google Slides' names and object ids: "Google Shape;104;p3", "g2a1b3c4d5e6_0_12". */
const GOOGLE_NAME = /^(?:Google Shape;\d+;[\w-]+|g[0-9a-f]{6,}(?:_\d+)+)$/i;
/* eslint-enable lingui/no-unlocalized-strings */

/**
 * PowerPoint's and other tools' own names for a shape, by their known patterns in the pane's
 * languages. A name of the author's that happens to end in a number ("Revenue 2025", "KPI 1",
 * "Q3") is not one.
 */
export function isDefaultShapeName(name: string): boolean {
  const trimmed = name.trim().replace(/\s+/g, " ");
  return (
    trimmed === "" || DEFAULT_NAME.test(trimmed) || GOOGLE_NAME.test(trimmed)
  );
}

const oneLine = (text: string) =>
  text
    .replace(/[\r\n\v\u2028\u2029]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

/** Paragraphs and line breaks as " / ", so the first words of a list still read as a list. */
const paragraphs = (text: string) =>
  text
    .split(/[\r\n\v\u2028\u2029]+/)
    .map(oneLine)
    .filter(Boolean)
    .join(" / ");

/** At most a few words and MAX_LABEL_CHARACTERS of `text`, with "…" where it was cut. */
export function firstWords(text: string): string {
  const line = paragraphs(text);
  const words = line.split(" ");
  const kept: string[] = [];
  let counted = 0;
  for (const word of words) {
    if (counted === MAX_LABEL_WORDS) break;
    kept.push(word);
    if (word !== "/") counted++;
  }
  let shown = kept.join(" ");
  if (shown.length > MAX_LABEL_CHARACTERS)
    shown = shown.slice(0, MAX_LABEL_CHARACTERS - 1).trimEnd();
  shown = shown.replace(/\s*\/$/, "");
  return shown.length < line.length ? `${shown}…` : shown;
}

/** A table's header row as the card names the table by: its first cells with text. */
function headerRow(values: readonly (readonly string[])[]): string {
  const cells = (values[0] ?? [])
    .map((cell) => oneLine(cell))
    .filter(Boolean)
    .slice(0, MAX_HEADER_CELLS);
  if (cells.length === 0) return "";
  const joined = cells.join(" | ");
  const more = (values[0] ?? []).filter((cell) => oneLine(cell)).length;
  return joined.length > MAX_LABEL_CHARACTERS
    ? `${joined.slice(0, MAX_LABEL_CHARACTERS - 1).trimEnd()}…`
    : more > cells.length
      ? `${joined} | …`
      : joined;
}

const own = (text: string | null | undefined) =>
  text && oneLine(text) ? firstWords(text) : undefined;

/**
 * The shape as the card names it: a placeholder by its role, a chart by its title, a table by
 * its header row, any shape by its alt text or the first words of its text, then a name its
 * author gave it; PowerPoint's own names never.
 */
export function shapeLabel(shape: ShapeLabelSource): ShapeLabel {
  const role = ROLES[shape.placeholderType ?? ""];
  if (role) return { kind: role };
  const kind = KINDS[shape.type] ?? KINDS[shape.holds ?? ""];
  const alt = own(shape.alt);
  const named = isDefaultShapeName(shape.name) ? undefined : own(shape.name);
  const text = own(shape.raw);
  const described = (found: ShapeLabelKind, first?: string): ShapeLabel => {
    const shown = first ?? alt ?? named;
    return shown ? { kind: found, text: shown } : { kind: found };
  };
  if (kind === "chart") return described("chart", own(shape.chartTitle));
  if (kind === "table")
    return described(
      "table",
      shape.table ? headerRow(shape.table.values) || undefined : undefined,
    );
  if (kind) return described(kind, alt ?? text);
  if (alt) return { kind: "text", text: alt };
  if (text) return { kind: "text", text };
  if (shape.type === "Placeholder") return { kind: "placeholder" };
  if (named) return { kind: "shape", text: named };
  return { kind: shape.type === "TextBox" ? "text" : "shape" };
}

/** The label as the card shows it, in the active language. */
export function shapeLabelText(label: ShapeLabel): string {
  const text = label.text;
  switch (label.kind) {
    case "title":
      return t({ id: "officeAddin.powerpoint.label.title", message: "Title" });
    case "subtitle":
      return t({
        id: "officeAddin.powerpoint.label.subtitle",
        message: "Subtitle",
      });
    case "footer":
      return t({
        id: "officeAddin.powerpoint.label.footer",
        message: "Footer",
      });
    case "date":
      return t({ id: "officeAddin.powerpoint.label.date", message: "Date" });
    case "slide_number":
      return t({
        id: "officeAddin.powerpoint.label.slideNumber",
        message: "Slide number",
      });
    case "header":
      return t({
        id: "officeAddin.powerpoint.label.header",
        message: "Header",
      });
    case "placeholder":
      return t({
        id: "officeAddin.powerpoint.label.placeholder",
        message: "Empty placeholder",
      });
    case "text":
      return text
        ? t({
            id: "officeAddin.powerpoint.label.textNamed",
            message: `Text “${text}”`,
          })
        : t({ id: "officeAddin.powerpoint.label.text", message: "Text box" });
    case "table":
      return text
        ? t({
            id: "officeAddin.powerpoint.label.tableNamed",
            message: `Table “${text}”`,
          })
        : t({ id: "officeAddin.powerpoint.label.table", message: "Table" });
    case "chart":
      return text
        ? t({
            id: "officeAddin.powerpoint.label.chartNamed",
            message: `Chart “${text}”`,
          })
        : t({ id: "officeAddin.powerpoint.label.chart", message: "Chart" });
    case "picture":
      return text
        ? t({
            id: "officeAddin.powerpoint.label.pictureNamed",
            message: `Picture “${text}”`,
          })
        : t({ id: "officeAddin.powerpoint.label.picture", message: "Picture" });
    case "smartart":
      return text
        ? t({
            id: "officeAddin.powerpoint.label.smartArtNamed",
            message: `SmartArt “${text}”`,
          })
        : t({
            id: "officeAddin.powerpoint.label.smartArt",
            message: "SmartArt",
          });
    case "group":
      return text
        ? t({
            id: "officeAddin.powerpoint.label.groupNamed",
            message: `Group “${text}”`,
          })
        : t({ id: "officeAddin.powerpoint.label.group", message: "Group" });
    case "media":
      return text
        ? t({
            id: "officeAddin.powerpoint.label.mediaNamed",
            message: `Video or audio “${text}”`,
          })
        : t({
            id: "officeAddin.powerpoint.label.media",
            message: "Video or audio",
          });
    case "object":
      return text
        ? t({
            id: "officeAddin.powerpoint.label.objectNamed",
            message: `Object “${text}”`,
          })
        : t({ id: "officeAddin.powerpoint.label.object", message: "Object" });
    case "shape":
      return text
        ? t({
            id: "officeAddin.powerpoint.label.shapeNamed",
            message: `Shape “${text}”`,
          })
        : t({ id: "officeAddin.powerpoint.label.shape", message: "Shape" });
    case "line":
      return text
        ? t({
            id: "officeAddin.powerpoint.label.lineNamed",
            message: `Line “${text}”`,
          })
        : t({ id: "officeAddin.powerpoint.label.line", message: "Line" });
    case "freeform":
      return text
        ? t({
            id: "officeAddin.powerpoint.label.freeformNamed",
            message: `Freeform “${text}”`,
          })
        : t({
            id: "officeAddin.powerpoint.label.freeform",
            message: "Freeform",
          });
    case "model3d":
      return text
        ? t({
            id: "officeAddin.powerpoint.label.model3dNamed",
            message: `3D model “${text}”`,
          })
        : t({
            id: "officeAddin.powerpoint.label.model3d",
            message: "3D model",
          });
    case "ink":
      return text
        ? t({
            id: "officeAddin.powerpoint.label.inkNamed",
            message: `Ink “${text}”`,
          })
        : t({ id: "officeAddin.powerpoint.label.ink", message: "Ink" });
  }
}

/* eslint-disable lingui/no-unlocalized-strings -- the model's receipts are English */
const MODEL_KINDS: Record<ShapeLabelKind, string> = {
  title: "the title",
  subtitle: "the subtitle",
  footer: "the footer",
  date: "the date",
  slide_number: "the slide number",
  header: "the header",
  placeholder: "an empty placeholder",
  text: "the text box",
  table: "the table",
  chart: "the chart",
  picture: "the picture",
  smartart: "the SmartArt",
  group: "the group",
  media: "the video or audio",
  object: "the object",
  shape: "the shape",
  line: "the line",
  freeform: "the freeform",
  model3d: "the 3D model",
  ink: "the ink",
};
/* eslint-enable lingui/no-unlocalized-strings */

/** The label in the model's receipts, which are English: "the chart “Revenue by region”". */
export function shapeLabelModelText(label: ShapeLabel): string {
  const kind = label.kind === "text" && label.text ? "the text" : undefined;
  const base = kind ?? MODEL_KINDS[label.kind];
  return label.text ? `${base} “${label.text}”` : base;
}

const KIND_SET = new Set<string>(Object.keys(MODEL_KINDS));

/** A label as a stored receipt has it, or null for anything else. */
export function readShapeLabel(value: unknown): ShapeLabel | null {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    return null;
  const { kind, text } = value as Record<string, unknown>;
  if (typeof kind !== "string" || !KIND_SET.has(kind)) return null;
  // A stored label was cut when the change was checked; a longer one is cut here, never reworded.
  const shown =
    typeof text === "string" && text
      ? oneLine(text).slice(0, MAX_LABEL_CHARACTERS * 2)
      : "";
  return shown
    ? { kind: kind as ShapeLabelKind, text: shown }
    : { kind: kind as ShapeLabelKind };
}
