import { afterEach, describe, expect, it } from "vitest";

import {
  requestComposerStart,
  takeComposerStart,
  useComposerStartStore,
} from "./composerStart";

describe("composerStart", () => {
  afterEach(() => {
    useComposerStartStore.setState({ pending: null });
  });

  it("hands a start to the composer once", () => {
    requestComposerStart("voice", 1_000);
    expect(takeComposerStart(2_000)).toBe("voice");
    expect(takeComposerStart(2_000)).toBeNull();
  });

  it("drops a start that waited too long", () => {
    requestComposerStart("transcribe", 1_000);
    expect(takeComposerStart(1_000 + 30_001)).toBeNull();
    expect(useComposerStartStore.getState().pending).toBeNull();
  });

  it("keeps only the latest start", () => {
    requestComposerStart("voice", 1_000);
    requestComposerStart("dictate", 1_500);
    expect(takeComposerStart(2_000)).toBe("dictate");
  });
});
