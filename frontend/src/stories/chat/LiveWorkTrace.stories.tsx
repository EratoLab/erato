import { MessageContent } from "../../components/ui/Message/MessageContent";

import type { ContentPart } from "../../lib/generated/v1betaApi/v1betaApiSchemas";
import type { Meta, StoryObj } from "@storybook/react";

const call = (
  id: string,
  name: string,
  serverName: string,
  status: "success" | "in_progress" | "error",
): ContentPart =>
  ({
    content_type: "tool_use",
    status,
    tool_call_id: id,
    tool_name: name,
    display:
      serverName === "desktop" || serverName === "word"
        ? {
            title: name,
            client_namespace: serverName,
            description_truncated: false,
          }
        : {
            title: name,
            server_name: serverName,
            description_truncated: false,
            read_only: true,
          },
    input: { id },
    output: status === "success" ? { ok: true } : null,
    progress_message: null,
    started_at: null,
    ended_at: null,
  }) as unknown as ContentPart;

const reasoning = (text: string): ContentPart => ({
  content_type: "reasoning",
  text,
});

const intro: ContentPart = {
  content_type: "text",
  text: "I'll compare the meeting notes, mails and Teams messages and build a weekly overview.",
};

const planning = reasoning(
  "**Planning the overview**\n\nFirst the meetings with their times, then the mails.",
);
const checking = reasoning(
  "**Checking the mail index**\n\nHow far back does the local index reach?",
);

const steps: ContentPart[] = [
  planning,
  call("a", "get_account_info", "Granola", "success"),
  call("b", "get_agent_brief", "Granola", "success"),
  call("c", "list_sidecar_mailboxes", "desktop", "success"),
  call("e", "get_sidecar_document", "desktop", "error"),
];

function LiveTrace({
  content,
  width,
}: {
  content: ContentPart[];
  width: number;
}) {
  return (
    <div style={{ width }}>
      <MessageContent
        messageId="live-work-trace"
        content={content}
        isStreaming
        createdAt="2026-12-07T10:00:00Z"
      />
    </div>
  );
}

const meta = {
  title: "Chat/Trace: live work",
  component: LiveTrace,
  parameters: {
    layout: "padded",
    docs: {
      description: {
        component:
          "A run while Erato works, with Activity while responding on Compact (the default): one step stays open, from the second on the stretch folds into one line that names what runs now (a tool, or the reasoning section being written) and counts the steps so far by source.",
      },
    },
  },
} satisfies Meta<typeof LiveTrace>;

export default meta;
type Story = StoryObj<typeof meta>;

export const OneStep: Story = {
  args: { content: [intro, planning], width: 720 },
};

export const ToolRunning: Story = {
  args: {
    content: [
      intro,
      ...steps,
      call("d", "search_meetings", "Granola", "in_progress"),
    ],
    width: 720,
  },
};

export const Reasoning: Story = {
  args: { content: [intro, ...steps, checking], width: 720 },
};

export const ReasoningInPane: Story = {
  args: { content: [intro, ...steps, checking], width: 360 },
};

export const InWordPane: Story = {
  args: {
    content: [
      intro,
      planning,
      call("w1", "read_document_blocks", "word", "success"),
      call("w2", "read_document_blocks", "word", "success"),
      call("w3", "search_meetings", "Granola", "in_progress"),
    ],
    width: 360,
  },
};
