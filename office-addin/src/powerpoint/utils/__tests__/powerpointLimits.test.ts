import { describe, expect, it, onTestFinished } from "vitest";

import { setPowerPointLimits } from "../../../test/mocks/powerpoint/limits";
import { powerpointLimit } from "../powerpointLimits";

describe("powerpointLimit", () => {
  it("keeps the pane's defaults where the deployment sets nothing", () => {
    expect(powerpointLimit("changes_per_call")).toBe(50);
    expect(powerpointLimit("slides_per_inserted_file")).toBe(40);
    expect(powerpointLimit("slide_pictures_per_answer")).toBe(6);
    expect(powerpointLimit("layouts_per_read")).toBe(8);
  });

  it("takes the deployment's values and keeps the default for one out of range", () => {
    onTestFinished(
      setPowerPointLimits({
        changes_per_call: 200,
        slides_per_inserted_file: 0,
        slide_pictures_per_answer: 2.5,
        layouts_per_read: 51,
      }),
    );
    expect(powerpointLimit("changes_per_call")).toBe(200);
    expect(powerpointLimit("slides_per_inserted_file")).toBe(40);
    expect(powerpointLimit("slide_pictures_per_answer")).toBe(6);
    expect(powerpointLimit("layouts_per_read")).toBe(8);
  });
});
