import { describe, expect, it } from "vitest";

import schema from "@/lib/shell/contract/systemMenus.v1.schema.json";

import { SHELL_TEXT_MAX, shellText } from "./text";

describe("shellText", () => {
  it("keeps the contract's limit", () => {
    expect(SHELL_TEXT_MAX).toBe(schema.$defs.Text.maxLength);
  });

  it("cuts a longer text at the limit, counting code points", () => {
    expect(shellText("short")).toBe("short");
    expect(shellText("abcdef", 4)).toBe("abc…");
    const faces = "😀".repeat(5);
    expect(Array.from(shellText(faces, 4))).toHaveLength(4);
    expect(shellText(faces, 5)).toBe(faces);
  });

  it("never cuts inside what a person sees as one character", () => {
    const family = "👩‍👩‍👧";
    // Five code points each: the first fits before the ellipsis in nine, not
    // in seven, and neither is ever cut in two.
    expect(shellText(`ab${family}${family}`, 9)).toBe(`ab${family}…`);
    expect(shellText(`ab${family}${family}`, 7)).toBe("ab…");
  });
});
