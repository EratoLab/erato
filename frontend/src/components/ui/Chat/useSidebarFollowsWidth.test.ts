import { renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  forgetSidebarWidth,
  useSidebarFollowsWidth,
} from "./useSidebarFollowsWidth";

describe("useSidebarFollowsWidth", () => {
  beforeEach(() => forgetSidebarWidth());

  const mount = (narrow: boolean, collapsed: boolean, enabled = true) => {
    const toggle = vi.fn();
    const hook = renderHook(
      (props: { narrow: boolean; collapsed: boolean }) =>
        useSidebarFollowsWidth({ enabled, toggle, ...props }),
      { initialProps: { narrow, collapsed } },
    );
    return { toggle, ...hook };
  };

  it("opens the sidebar when the app starts wide", () => {
    const { toggle } = mount(false, true);
    expect(toggle).toHaveBeenCalledTimes(1);
  });

  it("opens it on unfolding and closes it on folding", () => {
    const { toggle, rerender } = mount(true, true);
    expect(toggle).not.toHaveBeenCalled();

    rerender({ narrow: false, collapsed: true });
    expect(toggle).toHaveBeenCalledTimes(1);

    rerender({ narrow: true, collapsed: false });
    expect(toggle).toHaveBeenCalledTimes(2);
  });

  it("leaves a sidebar the person closed on a wide screen alone", () => {
    const { toggle, rerender, unmount } = mount(false, true);
    expect(toggle).toHaveBeenCalledTimes(1);
    // The person collapses it; another page mounts the sidebar again.
    rerender({ narrow: false, collapsed: true });
    unmount();
    const again = mount(false, true);
    expect(toggle).toHaveBeenCalledTimes(1);
    expect(again.toggle).not.toHaveBeenCalled();
  });

  it("starts a phone's drawer shut, also when it was left open wide", () => {
    const { toggle } = mount(true, false);
    expect(toggle).toHaveBeenCalledTimes(1);
    const shut = mount(true, true);
    expect(shut.toggle).not.toHaveBeenCalled();
  });

  it("changes nothing outside a host app", () => {
    const { toggle } = mount(false, true, false);
    expect(toggle).not.toHaveBeenCalled();
  });
});
