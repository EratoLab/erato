import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ThemeProvider } from "@/components/providers/ThemeProvider";
import { useToastStore } from "@/components/ui/Toast/toastStore";
import {
  ORGANIZATION_SUBJECT_ID,
  ORGANIZATION_SUBJECT_ID_TYPE,
} from "@/types/sharing";

import { SharingDialog } from "./SharingDialog";

import type { ShareGrant } from "@/lib/generated/v1betaApi/v1betaApiSchemas";
import type { OrganizationMember } from "@/types/sharing";

const createGrant = vi.fn<(input: { subject_id: string }) => Promise<void>>();
const deleteGrant = vi.fn<(grantId: string) => Promise<void>>();
const changeRole = vi.fn<(id: string, role: string) => Promise<void>>();
let enableEditSharing: boolean;
let grants: ShareGrant[] = [];
let enableDirectOrganizationSharing: boolean;

const members: OrganizationMember[] = [
  {
    id: "ada",
    display_name: "Ada",
    mail: "ada@example.com",
    type: "user",
    subject_type_id: "id",
  },
  { id: "bob", display_name: "Bob", type: "user", subject_type_id: "id" },
];
const group: OrganizationMember = {
  id: "engineering",
  display_name: "Engineering",
  type: "group",
  subject_type_id: "organization_group_id",
};

const directorySearch = vi.fn(
  (_query: string): OrganizationMember[] => members,
);

vi.mock("@/hooks/sharing", () => ({
  useShareGrants: () => ({
    grants,
    isLoading: false,
    error: null,
    createGrant,
    deleteGrant,
    changeRole,
  }),
  useOrganizationMembersSearch: ({
    query,
    subjectTypeFilter,
  }: {
    query: string;
    subjectTypeFilter: string;
  }) => ({
    members: subjectTypeFilter === "group" ? [group] : directorySearch(query),
    isLoading: false,
    error: null,
    isSearching: false,
  }),
}));

vi.mock("@/providers/FeatureConfigProvider", () => ({
  useAssistantsFeature: () => ({
    enableEditSharing,
    enableDirectOrganizationSharing,
  }),
}));

function deferred() {
  let resolve!: () => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const settle = () =>
  act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));

const toastTitles = (variant: string) =>
  useToastStore
    .getState()
    .toasts.filter((toast) => toast.variant === variant)
    .map((toast) => toast.title);

function renderDialog(hasSharepointFiles = false) {
  return render(
    <I18nProvider i18n={i18n}>
      <ThemeProvider
        initialThemeMode="light"
        persistThemeMode={false}
        enableCustomTheme={false}
      >
        <SharingDialog
          isOpen={true}
          onClose={vi.fn()}
          resourceType="assistant"
          resourceId="assistant-1"
          resourceName="Helper"
          hasSharepointFiles={hasSharepointFiles}
        />
      </ThemeProvider>
    </I18nProvider>,
  );
}

const checkbox = (name: "Ada" | "Bob") =>
  screen.getAllByRole("checkbox")[name === "Ada" ? 0 : 1];
const addButton = () => screen.getByRole("button", { name: "Add" });

describe("SharingDialog", () => {
  beforeEach(() => {
    delete window.ASSISTANT_GROUP_SHARING_NOTICE;
    delete window.SHARING_USER_DISPLAY_MODE;
    directorySearch.mockImplementation(() => members);
    createGrant.mockReset();
    deleteGrant.mockReset();
    changeRole.mockReset();
    enableEditSharing = false;
    grants = [];
    enableDirectOrganizationSharing = true;
    useToastStore.setState({ toasts: [] });
  });

  it("shows the group sharing notice before the SharePoint warning and recipient controls", () => {
    window.ASSISTANT_GROUP_SHARING_NOTICE = "  Select a group you belong to.  ";
    renderDialog(true);

    const notice = screen.getByRole("note");
    const warning = screen.getByText(/This assistant has Sharepoint files/);
    expect(notice).toBeVisible();
    expect(notice).toHaveTextContent("Select a group you belong to.");
    expect(notice).toAppearBefore(warning);
    expect(warning).toAppearBefore(screen.getByRole("searchbox"));
  });

  it.each([undefined, "", "  \t "])(
    "hides a blank group sharing notice (%s)",
    (value) => {
      window.ASSISTANT_GROUP_SHARING_NOTICE = value;
      renderDialog();
      expect(screen.queryByRole("note")).toBeNull();
    },
  );

  it("grants the selected namesake from email search and identifies their grant after reopening", async () => {
    window.SHARING_USER_DISPLAY_MODE = "name_and_email";
    const directory = ["john.one", "john.two"].map((id) => ({
      id,
      display_name: "John Doe",
      type: "user" as const,
      subject_type_id: "organization_user_id",
      mail: `${id}@example.com`,
    }));
    directorySearch.mockImplementation((query) =>
      query
        ? directory.filter((user) => user.mail.startsWith(query.toLowerCase()))
        : directory.slice(0, 1),
    );
    createGrant.mockImplementation(async ({ subject_id }) => {
      const profile = directory.find((user) => user.id === subject_id)!;
      grants.push({
        id: "stored-grant",
        subject_id,
        subject_type: "user",
        subject_id_type: profile.subject_type_id,
        user_profile: profile,
        role: "viewer",
        resource_id: "assistant-1",
        resource_type: "assistant",
        created_at: "2026-01-01T00:00:00Z",
        updated_at: "2026-01-01T00:00:00Z",
      });
    });
    const first = renderDialog();
    const label = "John Doe <john.two@example.com>";
    expect(screen.queryByText(label)).toBeNull();
    fireEvent.change(screen.getByRole("searchbox"), {
      target: { value: "JOHN." },
    });
    fireEvent.click(
      await screen.findByRole("checkbox", { name: `Select ${label}` }),
    );
    expect(
      screen.getByRole("checkbox", {
        name: "Select John Doe <john.one@example.com>",
      }),
    ).not.toBeChecked();
    expect(
      screen.getByRole("list", { name: "Selected recipients" }),
    ).toHaveTextContent(label);
    fireEvent.click(addButton());
    await settle();
    expect(createGrant).toHaveBeenCalledWith(
      expect.objectContaining({ subject_id: "john.two" }),
    );
    first.unmount();
    renderDialog();
    expect(screen.getByText(label)).toBeVisible();
    fireEvent.click(
      screen.getByRole("button", { name: `Remove access for ${label}` }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    expect(deleteGrant).toHaveBeenCalledWith("stored-grant");
  });

  it("offers the full organization in Groups when enabled", async () => {
    createGrant.mockResolvedValue();
    renderDialog();

    fireEvent.click(screen.getByRole("tab", { name: "Groups" }));
    expect(screen.getByText("Full organization")).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole("checkbox")[0]);
    fireEvent.click(addButton());
    await settle();

    expect(createGrant).toHaveBeenCalledWith({
      subject_type: "organization",
      subject_id_type: ORGANIZATION_SUBJECT_ID_TYPE,
      subject_id: ORGANIZATION_SUBJECT_ID,
      role: "viewer",
    });
  });

  it("hides the organization target and still grants access to users and groups when disabled", async () => {
    enableDirectOrganizationSharing = false;
    createGrant.mockResolvedValue();
    renderDialog();

    fireEvent.click(screen.getByRole("checkbox", { name: "Select Ada" }));
    fireEvent.click(addButton());
    await settle();
    expect(createGrant).toHaveBeenCalledWith(
      expect.objectContaining({ subject_type: "user", subject_id: "ada" }),
    );

    fireEvent.click(screen.getByRole("tab", { name: "Groups" }));
    expect(screen.queryByText("Full organization")).not.toBeInTheDocument();
    expect(screen.getByText("Engineering")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(addButton());
    await settle();

    expect(createGrant).toHaveBeenCalledWith(
      expect.objectContaining({
        subject_type: "organization_group",
        subject_id: "engineering",
      }),
    );
  });

  it("sends each grant once when Add is clicked again while it is pending", async () => {
    const pending = deferred();
    createGrant.mockReturnValue(pending.promise);
    renderDialog();

    fireEvent.click(checkbox("Ada"));
    fireEvent.click(checkbox("Bob"));
    fireEvent.click(addButton());
    fireEvent.click(addButton());

    expect(createGrant).toHaveBeenCalledTimes(2);
    expect(addButton()).toBeDisabled();
    expect(addButton()).toHaveAttribute("aria-busy", "true");

    pending.resolve();
    await settle();

    expect(toastTitles("success")).toEqual(["Access granted successfully"]);
    expect(checkbox("Ada")).not.toBeChecked();
    expect(checkbox("Bob")).not.toBeChecked();
  });

  it("keeps only the failed subjects selected, so a retry resends just those", async () => {
    createGrant.mockImplementation(async ({ subject_id }) => {
      if (subject_id === "bob") throw new Error("boom");
    });
    vi.spyOn(console, "error").mockImplementation(() => {});
    renderDialog();

    fireEvent.click(checkbox("Ada"));
    fireEvent.click(checkbox("Bob"));
    fireEvent.click(addButton());
    await settle();

    expect(toastTitles("error")).toEqual(["Failed to grant access"]);
    expect(checkbox("Ada")).not.toBeChecked();
    expect(checkbox("Bob")).toBeChecked();

    createGrant.mockClear();
    createGrant.mockResolvedValue();
    fireEvent.click(addButton());
    await settle();

    expect(createGrant).toHaveBeenCalledTimes(1);
    expect(createGrant).toHaveBeenCalledWith(
      expect.objectContaining({ subject_id: "bob" }),
    );
    expect(toastTitles("error")).toEqual([]);
    expect(toastTitles("success")).toEqual(["Access granted successfully"]);
  });

  it("changes an existing viewer grant to editor", () => {
    enableEditSharing = true;
    grants = [
      {
        id: "grant-1",
        resource_type: "assistant",
        resource_id: "assistant-1",
        subject_type: "user",
        subject_id_type: "id",
        subject_id: "ada",
        role: "viewer",
        created_at: "2026-01-01T00:00:00Z",
        updated_at: "2026-01-01T00:00:00Z",
      },
    ];
    changeRole.mockResolvedValue(undefined);
    renderDialog();
    fireEvent.change(
      screen.getByRole("combobox", { name: "Access role for ada" }),
      { target: { value: "editor" } },
    );
    expect(changeRole).toHaveBeenCalledWith("grant-1", "editor");
  });

  it("lists and removes an existing organization grant when the target is disabled", async () => {
    enableDirectOrganizationSharing = false;
    grants = [
      {
        id: "grant-1",
        resource_type: "assistant",
        resource_id: "assistant-1",
        subject_type: "organization",
        subject_id_type: ORGANIZATION_SUBJECT_ID_TYPE,
        subject_id: ORGANIZATION_SUBJECT_ID,
        role: "viewer",
        created_at: "2026-01-01T00:00:00Z",
        updated_at: "2026-01-01T00:00:00Z",
      },
    ];
    const pending = deferred();
    deleteGrant.mockReturnValue(pending.promise);
    renderDialog();

    expect(screen.getByText("Full organization")).toBeInTheDocument();
    const confirmRemoval = () => {
      fireEvent.click(
        screen.getByRole("button", { name: /^Remove access for/ }),
      );
      fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    };
    confirmRemoval();
    confirmRemoval();

    expect(deleteGrant).toHaveBeenCalledTimes(1);
    expect(deleteGrant).toHaveBeenCalledWith("grant-1");

    pending.resolve();
    await settle();

    expect(toastTitles("success")).toEqual(["Access removed successfully"]);
  });

  it("keeps one grant's failed removal on screen while another grant is removed", async () => {
    const grant = (id: string, subject: string): ShareGrant => ({
      id,
      resource_type: "assistant",
      resource_id: "assistant-1",
      subject_type: "user",
      subject_id_type: "id",
      subject_id: subject,
      role: "viewer",
      created_at: "2026-01-01T00:00:00Z",
      updated_at: "2026-01-01T00:00:00Z",
    });
    grants = [grant("grant-1", "carol"), grant("grant-2", "dave")];
    deleteGrant.mockImplementation((grantId) =>
      grantId === "grant-1"
        ? Promise.reject(new Error("boom"))
        : Promise.resolve(),
    );
    vi.spyOn(console, "error").mockImplementation(() => {});
    renderDialog();

    const confirmRemoval = (index: number) => {
      fireEvent.click(
        screen.getAllByRole("button", { name: /^Remove access for/ })[index],
      );
      fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    };
    confirmRemoval(0);
    await settle();
    confirmRemoval(1);
    await settle();

    expect(toastTitles("error")).toEqual(["Failed to remove access"]);
    expect(toastTitles("success")).toEqual(["Access removed successfully"]);
  });
});
