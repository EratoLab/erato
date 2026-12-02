import { describe, expect, it } from "vitest";

import { personInitials } from "./personInitials";

describe("personInitials", () => {
  it("takes the first letters of the first two names", () => {
    expect(personInitials("Robin Example")).toBe("RE");
    expect(personInitials("robin")).toBe("R");
    expect(personInitials("  Ana  María López ")).toBe("AM");
  });

  it("gives none without a name, so no letter stands for the person", () => {
    expect(personInitials(undefined)).toBeUndefined();
    expect(personInitials("")).toBeUndefined();
    expect(personInitials("  ")).toBeUndefined();
    expect(personInitials("🇩🇪 🎉")).toBeUndefined();
  });

  it("skips what is no letter and stays within three code points", () => {
    expect(personInitials("🇩🇪 Hans")).toBe("H");
    expect(personInitials("​Zoe")).toBe("Z");
    // A capital can be longer than its letter: "ﬁ" is "FI".
    const initials = personInitials("ﬁona ﬂores");
    expect(Array.from(initials ?? "").length).toBeLessThanOrEqual(3);
    expect(initials).toBe("FI");
  });
});
