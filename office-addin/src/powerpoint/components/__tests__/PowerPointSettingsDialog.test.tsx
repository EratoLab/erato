import { i18n } from "@lingui/core";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { PowerPointSettingsDialog } from "../PowerPointSettingsDialog";

import type { AddinSettingsHostContribution } from "../../../core/AddinSettingsDialogCore";

vi.mock("../../../core/AddinSettingsDialogCore", () => ({
  AddinSettingsDialogCore: (props: {
    hostContribution?: AddinSettingsHostContribution;
  }) => (
    <div data-has-host-tab={props.hostContribution?.content != null}>
      {props.hostContribution?.serversToolsEntities}
    </div>
  ),
}));

const server: {
  tools: {
    qualified_name: string;
    title: string;
    client_actions?: string[];
  }[];
} = { tools: [] };

vi.mock("@erato/frontend/library", () => ({
  DocumentIcon: () => <svg />,
  EntityRow: ({
    name,
    caption,
    children,
    "data-testid": testId,
  }: {
    name: string;
    caption: string;
    children: React.ReactNode;
    "data-testid"?: string;
  }) => (
    <div data-testid={testId}>
      <span>{name}</span>
      <span>{caption}</span>
      {children}
    </div>
  ),
  useApprovalTools: () => server.tools,
  approvalToolRows: (tools: { qualified_name: string; title: string }[]) =>
    tools.map((tool) => ({
      qualifiedName: tool.qualified_name,
      label: tool.title,
    })),
  ClientToolDecisionList: ({
    tools,
    defaultDecision,
    "data-testid": testId,
  }: {
    tools: { qualifiedName: string; label: string }[];
    defaultDecision: string;
    "data-testid"?: string;
  }) => (
    <ul data-testid={testId} data-default={defaultDecision}>
      {tools.map((tool) => (
        <li key={tool.qualifiedName} data-key={tool.qualifiedName}>
          {tool.label}
        </li>
      ))}
    </ul>
  ),
}));

const WORD_TOOL = {
  qualified_name: "word/apply_document_plan",
  title: "Change the document",
  client_actions: ["word.apply_document_plan"],
};
const POWERPOINT_TOOL = {
  qualified_name: "powerpoint/powerpoint_apply_changes",
  title: "Change the open PowerPoint presentation",
  client_actions: [
    "powerpoint.change_slides",
    "powerpoint.delete_slides",
    "powerpoint.replace_slides",
  ],
};
const row = () => screen.queryByTestId("servers-tools-powerpoint-actions-row");

describe("PowerPointSettingsDialog", () => {
  beforeEach(() => {
    i18n.load("en", {});
    i18n.activate("en");
    server.tools = [];
  });
  afterEach(cleanup);

  it("shows no PowerPoint actions row while the server lists no PowerPoint change tool", () => {
    server.tools = [
      WORD_TOOL,
      { qualified_name: "powerpoint/powerpoint_read_slide", title: "Read" },
    ];
    render(<PowerPointSettingsDialog isOpen onClose={() => {}} />);

    expect(row()).toBeNull();
  });

  it("lets the user set the server's PowerPoint changes back to Ask, on every device", () => {
    server.tools = [WORD_TOOL, POWERPOINT_TOOL];
    const { container } = render(
      <PowerPointSettingsDialog isOpen onClose={() => {}} />,
    );

    expect(row()).toHaveTextContent("PowerPoint actions");
    expect(row()).toHaveTextContent("Built into PowerPoint · every device");
    const list = screen.getByTestId("powerpoint-server-tool-decisions");
    expect(list).toHaveAttribute("data-default", "ask");
    expect(list.querySelector("li")).toHaveAttribute(
      "data-key",
      "powerpoint/powerpoint_apply_changes",
    );
    expect(list).not.toHaveTextContent("Change the document");
    expect(container.firstElementChild).toHaveAttribute(
      "data-has-host-tab",
      "false",
    );
  });
});
