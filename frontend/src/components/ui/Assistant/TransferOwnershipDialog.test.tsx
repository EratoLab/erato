import { i18n, type Messages } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import enMessages from "@/locales/en/messages.json";

import { TransferOwnershipDialog } from "./TransferOwnershipDialog";

let enableEditSharing = false;
const mutate = vi.fn();
vi.mock("@/providers/FeatureConfigProvider", () => ({
  useAssistantsFeature: () => ({ enableEditSharing }),
}));
vi.mock("@/lib/generated/v1betaApi/v1betaApiComponents", () => ({
  useListTransferRecipients: () => ({ data: [{ id: "ada", name: "Ada" }] }),
  useTransferAssistantOwnership: () => ({ mutate }),
}));

function selectRecipient() {
  const close = vi.fn();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <I18nProvider i18n={i18n}>
        <TransferOwnershipDialog
          assistant={{ id: "helper", name: "Research Helper" }}
          onClose={close}
        />
      </I18nProvider>
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Ada" }));
  return close;
}

describe("ownership transfer confirmation", () => {
  beforeEach(() => {
    mutate.mockClear();
    i18n.load("en", enMessages as unknown as Messages);
    i18n.activate("en");
  });
  it.each([true, false])(
    "explains the handoff with edit sharing %s",
    (enabled) => {
      enableEditSharing = enabled;
      selectRecipient();
      expect(
        screen.getByRole("heading", {
          name: "Give up ownership of this assistant?",
        }),
      ).toBeVisible();
      expect(
        screen.getByText(
          `If you continue, Ada will become the owner of Research Helper. You will no longer own this assistant. You will have ${enabled ? "editor" : "viewer"} access.`,
        ),
      ).toBeVisible();
      expect(mutate).not.toHaveBeenCalled();
      fireEvent.click(
        screen.getByRole("button", { name: "Transfer ownership" }),
      );
      expect(mutate).toHaveBeenCalledWith(
        {
          pathParams: { assistantId: "helper" },
          body: { recipient_user_id: "ada" },
        },
        expect.any(Object),
      );
    },
  );
  it("cancels without sending the transfer", () => {
    const close = selectRecipient();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(close).toHaveBeenCalledOnce();
    expect(mutate).not.toHaveBeenCalled();
  });
});
