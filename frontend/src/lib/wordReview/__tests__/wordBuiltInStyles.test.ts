import { describe, expect, it } from "vitest";

import {
  wordBuiltInParagraphStyle,
  wordHeadingStyle,
  wordListRoleStyle,
  wordListStyleRole,
} from "../wordBuiltInStyles";

describe("wordBuiltInParagraphStyle", () => {
  it("goes by the name before the first comma, as Word does", () => {
    expect(wordBuiltInParagraphStyle("heading 2,h2")).toBe("Heading2");
    expect(wordBuiltInParagraphStyle("Normal,N")).toBe("Normal");
    expect(wordBuiltInParagraphStyle("toc 1,Contents")).toBe("Toc1");
    expect(wordBuiltInParagraphStyle("h2,heading 2")).toBeUndefined();
    expect(wordBuiltInParagraphStyle("Heading2")).toBeUndefined();
  });
});

describe("wordHeadingStyle", () => {
  const custom = { id: "Heading2", name: "Heading2" };
  const localized = { id: "berschrift2", name: "heading 2" };

  it("takes Word's built-in heading by name before a style with its ID", () => {
    expect(wordHeadingStyle([custom, localized], 2)).toBe(localized);
    expect(
      wordHeadingStyle([custom, { ...localized, name: "heading 2,h2" }], 2)?.id,
    ).toBe("berschrift2");
    expect(wordHeadingStyle([custom], 2)).toBe(custom);
    expect(wordHeadingStyle([custom, localized], 3)).toBeUndefined();
  });
});

describe("wordListStyleRole", () => {
  it("knows List Bullet and List Number by their canonical names, by level", () => {
    expect(wordListStyleRole("List Bullet")).toEqual({
      ordered: false,
      level: 0,
    });
    expect(wordListStyleRole("list bullet 2,Aufzählung 2")).toEqual({
      ordered: false,
      level: 1,
    });
    expect(wordListStyleRole("List Number 5")).toEqual({
      ordered: true,
      level: 4,
    });
  });

  it("knows no other style, and no style by its ID or a later alias", () => {
    for (const name of [
      "List Paragraph",
      "List Continue",
      "List Bullet 10",
      "List Number 1",
      "ListBullet",
      "Aufzählung,List Bullet",
      "List Bullets",
    ])
      expect(wordListStyleRole(name)).toBeUndefined();
    // Never a Paragraph.styleBuiltIn name: the in-place writer keeps setting these by name.
    expect(wordBuiltInParagraphStyle("List Bullet")).toBeUndefined();
  });
});

describe("wordListRoleStyle", () => {
  const styles = [
    { id: "Aufzaehlung", listRole: { ordered: false, level: 0 } },
    { id: "Nummer2", listRole: { ordered: true, level: 1 } },
    { id: "ListBullet2" },
  ];

  it("takes the style the capture found for the kind and level", () => {
    expect(wordListRoleStyle(styles, false, 0)?.id).toBe("Aufzaehlung");
    expect(wordListRoleStyle(styles, true, 1)?.id).toBe("Nummer2");
    expect(wordListRoleStyle(styles, true, 0)).toBeUndefined();
    expect(wordListRoleStyle(styles, false, 1)).toBeUndefined();
  });
});
