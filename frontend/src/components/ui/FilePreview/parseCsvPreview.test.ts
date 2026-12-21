import { describe, expect, it } from "vitest";

import { parseCsvPreview } from "./parseCsvPreview";

const parse = (text: string, truncated = false) =>
  parseCsvPreview({ text, truncated });

describe("parseCsvPreview", () => {
  it("distinguishes decimal commas from separators without a header", () => {
    expect(parse("001;2,40\r\n002;3,70")?.rows).toEqual([
      ["001", "2,40"],
      ["002", "3,70"],
    ]);
  });

  it("uses consistent separators when the other delimiter occurs in prose", () => {
    expect(parse("A;red, blue;3\nB;red, blue, green;5")?.rows[1]).toEqual([
      "B",
      "red, blue, green",
      "5",
    ]);
  });

  it("preserves embedded delimiters, newlines, quotes, empty fields and uneven rows", () => {
    expect(parse('a,b,\r\n"1,2","a""b\r\nc"\n3\n')).toMatchObject({
      columns: 3,
      rows: [["a", "b", ""], ["1,2", 'a"b\r\nc'], ["3"]],
    });
  });

  it.each(['a,"b', '"a"x,b', 'a,b"c'])(
    "rejects malformed quoting in %s",
    (text) => {
      expect(parse(text)).toBeNull();
    },
  );

  it.each(['x,"multi\nline', "x,", "x,last", 'x,"closed"'])(
    "drops an incomplete record at the byte limit (%s)",
    (end) => {
      expect(parse("a,b\n" + end, true)?.rows).toEqual([["a", "b"]]);
    },
  );

  it("only flags excess rows and columns when another exists", () => {
    const row = "x,".repeat(49) + "y";
    const full = (row + "\n").repeat(2000);
    expect(parse(full)).toMatchObject({
      columns: 50,
      moreRows: false,
      moreColumns: false,
    });
    const result = parse("extra," + full + "last");
    expect(result).toMatchObject({
      columns: 50,
      moreRows: true,
      moreColumns: true,
    });
    expect(result?.rows).toHaveLength(2000);
    expect(result?.rows[0]).toHaveLength(50);
  });
});
