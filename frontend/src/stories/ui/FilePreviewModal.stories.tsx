import { useEffect, useState } from "react";

import modernWorkbook from "../../../../e2e-tests/test-files/Acme_Inc_Organizational_Data.xlsx?url";
import legacyWorkbook from "../../../../e2e-tests/test-files/sales.xls?url";
import { FilePreviewModal } from "../../components/ui/Modal/FilePreviewModal";
import { FileTypeUtil } from "../../utils/fileTypes";

import type {
  FileCapability,
  FileUploadItem,
} from "@/lib/generated/v1betaApi/v1betaApiSchemas";
import type { Meta, StoryObj } from "@storybook/react";

const presentationCapability: FileCapability = {
  id: "pptx",
  extensions: ["pptx"],
  mime_types: [
    "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  ],
  operations: ["extract_text"],
};

// Eight slides each, with a red outline on the slide's edges and squares
// touching its left and right edges, so any clipping shows.
const deck = (filename: string): FileUploadItem => {
  const url = `/storybook-fixtures/pptx-preview/${filename}`;
  return {
    id: filename,
    filename,
    download_url: url,
    preview_url: url,
    file_contents_unavailable_missing_permissions: false,
    is_sharepoint_file: false,
    file_capability: presentationCapability,
  };
};

const meta: Meta<typeof FilePreviewModal> = {
  title: "UI/FilePreviewModal",
  component: FilePreviewModal,
  parameters: { layout: "fullscreen" },
  args: { isOpen: true, onClose: () => {} },
};

export default meta;
type Story = StoryObj<typeof meta>;

export const WidescreenDeck: Story = {
  args: { file: deck("deck-16x9.pptx") },
};

export const StandardDeck: Story = {
  args: { file: deck("deck-4x3.pptx") },
};

const workbook = (
  filename: string,
  url = `/storybook-fixtures/spreadsheets/${filename}`,
): FileUploadItem => ({
  id: filename,
  filename,
  preview_url: url,
  download_url: url,
  file_contents_unavailable_missing_permissions: false,
  is_sharepoint_file: false,
  file_capability: FileTypeUtil.createMockFileCapability(filename),
});

export const LegacyExcel: Story = {
  args: { file: workbook("sales.xls", legacyWorkbook) },
};

export const EncryptedExcel: Story = {
  args: { file: workbook("encrypted.xls") },
};

export const ModernExcel: Story = {
  args: { file: workbook("Acme_Inc_Organizational_Data.xlsx", modernWorkbook) },
};

const mail = (filename: string): Story => {
  const url = `/storybook-fixtures/mail/${filename}`;
  return {
    args: {
      file: {
        id: filename,
        filename,
        preview_url: url,
        download_url: url,
        file_contents_unavailable_missing_permissions: false,
        is_sharepoint_file: false,
        file_capability: {
          id: "other",
          extensions: ["*"],
          mime_types: ["*/*"],
          operations: [],
        },
      },
    },
  };
};

export const OutlookMessage = mail("update.msg");
export const OutlookPlainText = mail("plain.msg");
export const OutlookAppointment = mail("appointment.msg");
export const EmailMessage = mail("update.eml");
export const EmailThread = mail("thread.eml");

function textStory(filename: string, contents: string): Story {
  return {
    render: function TextStory(args) {
      const [url, setUrl] = useState<string>();
      useEffect(() => {
        const blobUrl = URL.createObjectURL(
          new Blob([contents], { type: "application/octet-stream" }),
        );
        setUrl(blobUrl);
        return () => URL.revokeObjectURL(blobUrl);
      }, []);
      if (!url) return <></>;
      return (
        <FilePreviewModal
          {...args}
          file={{
            id: filename,
            filename,
            preview_url: url,
            download_url: url,
            file_contents_unavailable_missing_permissions: false,
            is_sharepoint_file: false,
            file_capability: {
              id: "other",
              extensions: ["*"],
              mime_types: ["*/*"],
              operations: [],
            },
          }}
        />
      );
    },
  };
}

export const PythonSource = textStory(
  "greetings.py",
  `def greet(name):
    print(f"Hello, {name}! 👋")

for name in ["Zoë", "李", "Jürgen"]:
    greet(name)
`,
);
export const InvalidJson = textStory(
  "draft.json",
  '{\n  "status": "in progress",\n  "tags": ["one",\n',
);
export const InertXml = textStory(
  "example.xml",
  '<document>\n  <script>alert("Hello")</script>\n  <img src="/missing.png">\n</document>',
);
export const TruncatedLog = textStory(
  "server.log",
  "Request received\tGET /api/v1\n".repeat(12000) + "End of original file",
);
export const LongLine = textStory("values.txt", "0123456789 ".repeat(500));
export const EmptyText = textStory("empty.txt", "");
export const BinaryContent = textStory("binary.txt", "binary\0data");
