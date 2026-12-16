import { useEffect, useState } from "react";

import modernWorkbook from "../../../../e2e-tests/test-files/Acme_Inc_Organizational_Data.xlsx?url";
import interactive from "../../../../e2e-tests/test-files/html-preview/interactive.html?raw";
import isolation from "../../../../e2e-tests/test-files/html-preview/isolation.htm?raw";
import monthlySales from "../../../../e2e-tests/test-files/html-preview/monthly-sales.html?raw";
import quarterlyReport from "../../../../e2e-tests/test-files/html-preview/quarterly-report.html?raw";
import legacyWorkbook from "../../../../e2e-tests/test-files/sales.xls?url";
import corruptZip from "../../../../e2e-tests/test-files/zip-preview/corrupt.zip?url";
import emptyZip from "../../../../e2e-tests/test-files/zip-preview/empty.zip?url";
import encryptedZip from "../../../../e2e-tests/test-files/zip-preview/encrypted.zip?url";
import partialZip from "../../../../e2e-tests/test-files/zip-preview/partial.zip?url";
import projectZip from "../../../../e2e-tests/test-files/zip-preview/project.zip?url";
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

const fixtureFile = (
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
  args: { file: fixtureFile("sales.xls", legacyWorkbook) },
};

export const EncryptedExcel: Story = {
  args: { file: fixtureFile("encrypted.xls") },
};

export const ModernExcel: Story = {
  args: {
    file: fixtureFile("Acme_Inc_Organizational_Data.xlsx", modernWorkbook),
  },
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

export const ZipArchive: Story = {
  args: { file: fixtureFile("project.zip", projectZip) },
};
export const PartialZipArchive: Story = {
  args: { file: fixtureFile("partial.zip", partialZip) },
};
export const EncryptedZipArchive: Story = {
  args: { file: fixtureFile("encrypted.zip", encryptedZip) },
};
export const EmptyZipArchive: Story = {
  args: { file: fixtureFile("empty.zip", emptyZip) },
};
export const CorruptZipArchive: Story = {
  args: { file: fixtureFile("corrupt.zip", corruptZip) },
};

// Keep the upload fixture small but exercise the larger HTML limit here.
export const HtmlReport = textStory(
  "quarterly-report.html",
  quarterlyReport + `<!--${" ".repeat(256 * 1024)}-->`,
);
export const HtmlMonthlySales = textStory("monthly-sales.html", monthlySales);
export const HtmlIsolation = textStory("isolation.htm", isolation);
export const HtmlSourceOnly = textStory("interactive.html", interactive);

export const CsvExport = textStory(
  "orders.csv",
  '\uFEFFOrder;Product;Price;Notes\r\n0012;"Tea ""Earl Grey""";12,50;"Gift wrap; blue\nDeliver Friday"\r\n0013;Coffee;7,95\r\n0014;Cocoa;5,40;=SUM(C2:C3)',
);
export const CsvLarge = textStory(
  "headerless.csv",
  Array.from({ length: 2001 }, (_, i) =>
    [
      String(i + 1).padStart(4, "0"),
      ...Array<string>(48).fill("0"),
      i + 1,
      "extra",
    ].join(","),
  ).join("\n"),
);
export const CsvMalformed = textStory(
  "incomplete.csv",
  'product,notes\nTea,"unfinished field',
);
