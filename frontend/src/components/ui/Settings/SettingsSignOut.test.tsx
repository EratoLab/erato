import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  installHostShell,
  removeHostShell,
  shellAnswers,
} from "@/test/hostShellStub";

import { SettingsSignOut } from "./SettingsSignOut";

describe("SettingsSignOut", () => {
  afterEach(() => removeHostShell());

  it("asks with the page's own dialog in a browser", () => {
    const onSignOut = vi.fn();
    render(<SettingsSignOut onSignOut={onSignOut} />);
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveTextContent("Are you sure you want to sign out?");
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(onSignOut).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    fireEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: "Sign out",
      }),
    );
    expect(onSignOut).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["confirm", 1],
    [null, 0],
  ])(
    "asks with the system's question in the app (%s)",
    async (chosen, times) => {
      const request = installHostShell(
        { systemMenus: 1 },
        shellAnswers({ "systemMenus.confirm": { chosen } }),
      );
      const onSignOut = vi.fn();
      render(<SettingsSignOut onSignOut={onSignOut} />);
      fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
      await waitFor(() =>
        expect(request).toHaveBeenCalledWith(
          "systemMenus.confirm",
          expect.objectContaining({
            title: "Sign out",
            message: "Are you sure you want to sign out?",
            cancelLabel: "Cancel",
            actions: [{ id: "confirm", label: "Sign out" }],
          }),
        ),
      );
      await waitFor(() => expect(onSignOut).toHaveBeenCalledTimes(times));
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    },
  );

  it("asks with the page's dialog where the app could not ask", async () => {
    // A host that answers no question: another one is up, or a sheet.
    installHostShell({ systemMenus: 1 }, shellAnswers({}));
    const onSignOut = vi.fn();
    render(<SettingsSignOut onSignOut={onSignOut} />);
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Sign out" }));
    expect(onSignOut).toHaveBeenCalledTimes(1);
  });
});
