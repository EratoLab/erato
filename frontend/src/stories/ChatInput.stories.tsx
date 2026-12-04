import { useState } from "react";
import { action } from "storybook/actions";

import { recordingFile } from "./helpers/audioRecordingFiles";
import { ChatInput } from "../components/ui/Chat/ChatInput";
import { FilePreviewModal } from "../components/ui/Modal/FilePreviewModal";
import { StaticFeatureConfigProvider } from "../providers/FeatureConfigProvider";

import type { AudioStoryPhase } from "./helpers/audioRecordingFiles";
import type {
  FileCapability,
  FileUploadItem,
} from "@/lib/generated/v1betaApi/v1betaApiSchemas";
import type { Meta, StoryObj } from "@storybook/react";
import type { ReactNode } from "react";

// export const WithCustomTheme: Story = {
//   parameters: {
//     themes: {
//       theme: 'dark', // or 'light'
//     },
//   },
// };

const meta: Meta<typeof ChatInput> = {
  title: "UI/ChatInput",
  component: ChatInput,
  parameters: {
    layout: "fullscreen",
    docs: {
      description: {
        component: "ChatGPT-style input with controls and responsive design",
      },
    },
  },
  tags: ["autodocs"],
  argTypes: {
    onSendMessage: { action: "message sent" },
    handleFileAttachments: {
      action: "handle file attachments",
      description: "Callback when files are added",
    },
    onRegenerate: { action: "regenerate" },
    isLoading: { control: "boolean" },
    disabled: { control: "boolean" },
    showControls: { control: "boolean" },
    acceptedFileTypes: { control: "text" },
  },
  decorators: [
    // Layout only — the provider stack is global, in .storybook/preview.tsx.
    (Story) => (
      <div className="flex h-screen w-full items-center justify-center bg-theme-bg-primary p-0">
        <div className="flex size-full items-center justify-center rounded-lg bg-theme-bg-tertiary p-4 shadow-lg md:w-4/5 lg:w-3/4 xl:w-2/3">
          <div className="w-full max-w-full">
            <Story />
          </div>
        </div>
      </div>
    ),
  ],
};

export default meta;
type Story = StoryObj<typeof meta>;

const defaultArgs = {
  onSendMessage: action("onSendMessage"),
};

const documentCapability: FileCapability = {
  id: "pdf",
  extensions: ["pdf"],
  mime_types: ["application/pdf"],
  operations: ["extract_text"],
};

const longFilenameInitialFiles: FileUploadItem[] = [
  {
    id: "file-1",
    filename:
      "FY2026-enterprise-rollout-supporting-documentation-and-implementation-notes-final-review-v12.pdf",
    download_url: "https://example.com/file-1",
    file_contents_unavailable_missing_permissions: false,
    is_sharepoint_file: false,
    file_capability: documentCapability,
  },
  {
    id: "file-2",
    filename: "quarterly-summary.xlsx",
    download_url: "https://example.com/file-2",
    file_contents_unavailable_missing_permissions: false,
    is_sharepoint_file: false,
    file_capability: documentCapability,
  },
];

export const Default: Story = {
  args: {
    onSendMessage: action("message sent"),
    showControls: true,
    handleFileAttachments: action("handle file attachments"),
    onRegenerate: action("regenerate"),
    showFileTypes: true,
    initialFiles: [] as FileUploadItem[],
  },
  globals: {
    viewport: { value: "desktop", isRotated: false },
  },
};

export const Loading: Story = {
  args: {
    onSendMessage: action("message sent"),
    isLoading: true,
    showControls: true,
    handleFileAttachments: action("handle file attachments"),
    onRegenerate: action("regenerate"),
    showFileTypes: true,
    initialFiles: [] as FileUploadItem[],
  },
};

export const WithInitialAttachments: Story = {
  args: {
    onSendMessage: action("message sent"),
    showControls: true,
    handleFileAttachments: action("handle file attachments"),
    onRegenerate: action("regenerate"),
    showFileTypes: true,
    initialFiles: longFilenameInitialFiles,
  },
  parameters: {
    docs: {
      description: {
        story:
          "Shows the real chat-input layout where uploaded attachments render above the textarea and can use the full input width.",
      },
    },
  },
};

const swatch = (color: string) =>
  `data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="120" height="90"><rect width="120" height="90" fill="${color}"/><circle cx="42" cy="36" r="16" fill="#fff" fill-opacity=".8"/></svg>`,
  )}`;

const stagedFile = (
  id: string,
  filename: string,
  previewUrl?: string,
): FileUploadItem => ({
  id,
  filename,
  download_url: `https://example.com/${id}`,
  preview_url: previewUrl,
  file_contents_unavailable_missing_permissions: false,
  is_sharepoint_file: false,
  file_capability: documentCapability,
});

/** Seven files as added, pictures and documents mixed. */
const manyStagedFiles: FileUploadItem[] = [
  stagedFile("p1", "Beach photo.png", swatch("#3b82f6")),
  stagedFile("p2", "Whiteboard.png", swatch("#f59e0b")),
  stagedFile("d1", "Quarterly report notes.txt"),
  stagedFile("d2", "Customer list.csv"),
  stagedFile("p3", "Receipt.png", swatch("#10b981")),
  stagedFile("d3", "Meeting minutes 2026-12-03.md"),
  stagedFile("d4", "Travel plan.txt"),
];

export const ManyAttachments: Story = {
  args: {
    ...defaultArgs,
    showControls: true,
    handleFileAttachments: action("handle file attachments"),
    showFileTypes: true,
    initialFiles: manyStagedFiles,
    stagedFilesInRow: true,
  },
  parameters: {
    docs: {
      description: {
        story:
          "Pictures and documents staged together in the web chat's composer. On a phone held in the hand they stand in one sideways row of equal-height tiles; elsewhere they band by kind under a height cap.",
      },
    },
  },
};

export const WithoutControls: Story = {
  args: {
    onSendMessage: action("message sent"),
    showControls: false,
  },
};

export const WithCustomPlaceholder: Story = {
  args: {
    placeholder: "Ask me anything...",
    ...defaultArgs,
  },
};

export const Disabled: Story = {
  args: {
    disabled: true,
    ...defaultArgs,
  },
};

export const WithCustomClassName: Story = {
  args: {
    className: "bg-gray-100",
    ...defaultArgs,
  },
};

export const Mobile: Story = {
  args: {
    onSendMessage: action("message sent"),
    showControls: true,
    handleFileAttachments: action("handle file attachments"),
    onRegenerate: action("regenerate"),
    showFileTypes: true,
    initialFiles: [] as FileUploadItem[],
  },
  globals: {
    viewport: { value: "mobile", isRotated: false },
  },
};

export const Tablet: Story = {
  args: {
    onSendMessage: action("message sent"),
    showControls: true,
    handleFileAttachments: action("handle file attachments"),
    onRegenerate: action("regenerate"),
    showFileTypes: true,
    initialFiles: [] as FileUploadItem[],
  },
  globals: {
    viewport: { value: "tablet", isRotated: false },
  },
};

/**
 * Audio-mode story — overrides the global FeatureConfig so the empty input
 * shows the new static-waveform audio-mode button. Type into the textarea
 * to flip the slot back to the regular send button; clear it to flip back.
 *
 * The recording flow itself can't be exercised here because the backend
 * WebSocket isn't reachable from Storybook — see the standalone
 * `ChatInput/AudioModeButton` stories for the recording visual.
 */
export const AudioModeEnabled: Story = {
  args: {
    onSendMessage: action("message sent"),
    showControls: true,
    handleFileAttachments: action("handle file attachments"),
    onRegenerate: action("regenerate"),
    showFileTypes: true,
    initialFiles: [] as FileUploadItem[],
  },
  decorators: [
    (Story) => (
      <StaticFeatureConfigProvider
        config={{
          upload: { enabled: true },
          chatInput: { autofocus: false, showUsageAdvisory: false },
          audioTranscription: {
            enabled: true,
            maxRecordingDurationSeconds: 1200,
          },
          audioDictation: {
            enabled: false,
            maxRecordingDurationSeconds: 1200,
          },
        }}
      >
        <Story />
      </StaticFeatureConfigProvider>
    ),
  ],
  parameters: {
    docs: {
      description: {
        story:
          "Compose mode with audio transcription enabled. Empty input shows the static-waveform 'audio mode' button in the send slot; typing flips it back to the send button.",
      },
    },
  },
};

/**
 * Both audio features enabled — the dictation microphone button and the
 * audio-mode waveform button live side by side. They are mutually
 * exclusive at runtime: starting dictation disables the audio-mode button
 * and vice versa.
 */
export const AudioModeAndDictationEnabled: Story = {
  args: {
    onSendMessage: action("message sent"),
    showControls: true,
    handleFileAttachments: action("handle file attachments"),
    onRegenerate: action("regenerate"),
    showFileTypes: true,
    initialFiles: [] as FileUploadItem[],
  },
  decorators: [
    (Story) => (
      <StaticFeatureConfigProvider
        config={{
          upload: { enabled: true },
          chatInput: { autofocus: false, showUsageAdvisory: false },
          audioTranscription: {
            enabled: true,
            maxRecordingDurationSeconds: 1200,
          },
          audioDictation: {
            enabled: true,
            maxRecordingDurationSeconds: 1200,
          },
        }}
      >
        <Story />
      </StaticFeatureConfigProvider>
    ),
  ],
};

const audioTranscriptionConfig = (Story: () => ReactNode) => (
  <StaticFeatureConfigProvider
    config={{
      upload: { enabled: true },
      chatInput: { autofocus: false, showUsageAdvisory: false },
      audioTranscription: { enabled: true, maxRecordingDurationSeconds: 1200 },
      audioDictation: { enabled: false, maxRecordingDurationSeconds: 1200 },
    }}
  >
    <Story />
  </StaticFeatureConfigProvider>
);

/** The composer with one staged recording; activating its tile opens the preview with the transcript. */
const RecordingComposer = ({ phase }: { phase: AudioStoryPhase }) => {
  const [preview, setPreview] = useState<FileUploadItem | null>(null);
  return (
    <>
      <ChatInput
        onSendMessage={action("message sent")}
        handleFileAttachments={action("handle file attachments")}
        showControls
        showFileTypes
        initialFiles={[recordingFile(`recording-${phase}`, phase)]}
        onFilePreview={setPreview}
        stagedFilesInRow
      />
      <FilePreviewModal
        isOpen={preview !== null}
        onClose={() => setPreview(null)}
        file={preview}
      />
    </>
  );
};

const recordingStory = (phase: AudioStoryPhase, story: string): Story => ({
  render: () => <RecordingComposer phase={phase} />,
  decorators: [audioTranscriptionConfig],
  parameters: { docs: { description: { story } } },
});

/**
 * A recording's transcription status lives on its own file tile: a spinner
 * and "Transcribing · 0:42" while it runs, the error colours and "Couldn't
 * transcribe" when it fails. Send waits for every recording to finish.
 */
export const AudioRecording = recordingStory(
  "recording",
  "Still recording: the tile spins and counts the length, and a placeholder holds the two lines its words will take; Send waits. Its × cancels the transcription and stays usable while the rest of the composer is locked.",
);
export const AudioSpeaking = recordingStory(
  "speaking",
  "Still recording, with the first 30 s transcribed: the tile shows the first words, clamped to two lines, in place of the generated file name (kept for the tooltip and the accessible name), and More opens the preview.",
);
export const AudioTranscribing = recordingStory(
  "transcribing",
  "Transcribing: the tile spins and keeps the placeholder until words arrive; Send waits until the transcript is ready, and the tile's × cancels the transcription.",
);
export const AudioStopped = recordingStory(
  "stopped",
  "Stopped while the server still works through it: the tile reads the length the recorder measured, not the chunks the server has taken up, shows the transcript so far, and More opens the preview with all of it.",
);
export const AudioTranscriptReady = recordingStory(
  "completed",
  "Transcript ready: Send is free, the tile shows the transcript's first words, and More opens the player and the whole transcript.",
);
export const AudioFailed = recordingStory(
  "failed",
  "Couldn't transcribe: the tile takes the error colours and names the error on hover and in the preview. Retry is offered only for a recording this composer made, which a story cannot hold; see UI/FileAttachmentsPreview AudioStatuses.",
);
