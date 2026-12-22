import { describe, expect, it } from "vitest";

import { FileTypeUtil } from "./fileTypes";

describe("FileTypeUtil Word templates", () => {
  it("treats a .dotx template as a Word document", () => {
    expect(
      FileTypeUtil.validateMetadata({
        filename: "Fictive Letter.dotx",
        mimeType:
          "application/vnd.openxmlformats-officedocument.wordprocessingml.template",
      }),
    ).toEqual({ valid: true, fileType: "document" });
    expect(FileTypeUtil.getFileTypeFromMetadata("memo.DOTX", "")).toBe(
      "document",
    );
  });

  it("keeps macro-enabled templates out", () => {
    expect(
      FileTypeUtil.getFileTypeFromMetadata(
        "memo.dotm",
        "application/vnd.ms-word.template.macroEnabled.12",
      ),
    ).toBe("other");
  });
});
