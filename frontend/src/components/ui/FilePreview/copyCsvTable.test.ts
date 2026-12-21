import { expect, it } from "vitest";

import { tableClipboardData } from "./copyCsvTable";

it("escapes markup, pads short rows and keeps line breaks within cells", () => {
  const { html, text } = tableClipboardData(
    [
      ["001", "<img>&", "=A1"],
      ['a\r\n"b"', "c\td"],
    ],
    3,
  );
  const doc = new DOMParser().parseFromString(html, "text/html");
  expect(doc.querySelector("img")).toBeNull();
  expect(
    Array.from(doc.querySelectorAll("td"), (cell) => cell.textContent),
  ).toEqual(["001", "<img>&", "=A1", 'a"b"', "c\td", ""]);
  expect(doc.querySelectorAll("td br")).toHaveLength(1);
  expect(text).toBe('001\t<img>&\t=A1\r\n"a\r\n""b"""\t"c\td"\t');
});
