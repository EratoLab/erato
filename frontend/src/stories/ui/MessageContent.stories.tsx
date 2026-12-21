import { StaticFeatureConfigProvider } from "@/providers/FeatureConfigProvider";

import { MessageContent } from "../../components/ui/Message/MessageContent";
import { FileTypeUtil } from "../../utils/fileTypes";

import type { ContentPart } from "@/lib/generated/v1betaApi/v1betaApiSchemas";
import type { Decorator, Meta, StoryObj } from "@storybook/react";

// Helper to convert string to ContentPart[]
const textContent = (text: string): ContentPart[] => [
  { content_type: "text", text },
];

const meta = {
  title: "UI/MessageContent",
  component: MessageContent,
  parameters: {
    layout: "centered",
    docs: {
      description: {
        component: `
Text content renderer with markdown support, syntax highlighting, and raw/formatted toggle.

## Features
- Full markdown rendering with react-markdown
- Syntax highlighting for code blocks
- GitHub Flavored Markdown (GFM) support
- Inline and display math equation rendering
- Raw markdown view toggle
- Streaming support with visual cursor
- XSS-safe rendering

## Technical Notes
- Uses \`react-markdown\` with \`remark-gfm\` for parsing
- Uses \`remark-math\` and \`rehype-katex\` for math equations
- Code highlighting via \`react-syntax-highlighter\`
- Memoized to optimize re-renders in chat lists
- Handles incomplete markdown during streaming
- Raw view shows original markdown syntax
        `,
      },
    },
  },
  argTypes: {
    content: {
      control: "text",
      description: "The message text content",
    },
    isStreaming: {
      control: "boolean",
      description: "Whether the content is being streamed",
    },
    showRaw: {
      control: "boolean",
      description: "Toggle between raw markdown and formatted view",
    },
  },
  tags: ["autodocs"],
} satisfies Meta<typeof MessageContent>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Basic: Story = {
  args: {
    content: textContent(
      "This is a simple message without any markdown formatting.",
    ),
  },
};

export const WithMarkdown: Story = {
  args: {
    content: textContent(
      "This message has **bold** and *italic* text.\n\n- List item 1\n- List item 2",
    ),
  },
};

export const RawMarkdownView: Story = {
  args: {
    content: textContent(`# Markdown Example

This shows **bold**, *italic*, and \`inline code\`.

## Code Block

\`\`\`javascript
function hello() {
  console.log("Hello, World!");
}
\`\`\`

### Features
- Lists work great
- Tables are supported
- Links: [OpenAI](https://openai.com)
`),
    showRaw: true,
  },
};

export const FormattedMarkdownView: Story = {
  args: {
    content: textContent(`# Markdown Example

This shows **bold**, *italic*, and \`inline code\`.

## Code Block

\`\`\`javascript
function hello() {
  console.log("Hello, World!");
}
\`\`\`

### Features
- Lists work great
- Tables are supported
- Links: [OpenAI](https://openai.com)
`),
    showRaw: false,
  },
};

export const StreamingWithCursor: Story = {
  args: {
    content: textContent("This is a message being streamed in real-time"),
    isStreaming: true,
  },
};

export const IncompleteMarkdown: Story = {
  args: {
    content: textContent("This has an incomplete **bold marker"),
    isStreaming: true,
  },
};

export const CodeBlock: Story = {
  args: {
    content: textContent(`Here's a Python example:

\`\`\`python
def fibonacci(n):
    if n <= 1:
        return n
    return fibonacci(n-1) + fibonacci(n-2)

# Calculate the 10th Fibonacci number
print(fibonacci(10))
\`\`\`

And some inline \`code\` as well.`),
  },
};

export const Table: Story = {
  args: {
    content: textContent(`## Comparison Table

| Feature | React | Vue | Angular |
|---------|-------|-----|---------|
| Learning Curve | Moderate | Easy | Steep |
| Performance | Fast | Fast | Fast |
| Community | Large | Growing | Large |
| TypeScript | Optional | Optional | Built-in |
`),
  },
};

export const MathEquations: Story = {
  args: {
    content: textContent(`Inline math: $x^2 + y^2 = z^2$

The Navier-Stokes equation for incompressible flow:

$$
\\frac{\\partial \\mathbf{u}}{\\partial t} + (\\mathbf{u} \\cdot \\nabla)\\mathbf{u} = -\\frac{1}{\\rho}\\nabla p + \\nu \\nabla^2 \\mathbf{u} + \\mathbf{f}
$$
`),
  },
  parameters: {
    docs: {
      description: {
        story:
          "Inline and display equations are parsed with remark-math and rendered with KaTeX.",
      },
    },
  },
};

export const ThemedCodeBlocks: Story = {
  args: {
    content: textContent(`## Code with Theme-Aware Styling

Light mode uses a light syntax theme, dark mode uses a dark theme:

\`\`\`javascript
// This code block adapts to your theme
function greet(name) {
  console.log(\`Hello, \${name}!\`);
  return name.toUpperCase();
}
\`\`\`

Inline \`code\` also uses theme colors.
`),
  },
  parameters: {
    docs: {
      description: {
        story:
          "Code blocks automatically switch between light and dark syntax highlighting based on the active theme.",
      },
    },
  },
};

export const ComplexMarkdown: Story = {
  args: {
    content: textContent(`# Complex Markdown Example

This demonstrates various **markdown features** working together.

## Lists and Code

1. First item with \`inline code\`
2. Second item with a [link](https://example.com)
3. Third item with **bold** and *italic*

### Nested List
- Parent item
  - Child with \`code\`
  - Another child
    - Deep nesting

## Code Examples

\`\`\`typescript
interface User {
  id: string;
  name: string;
  email?: string;
}

const greetUser = (user: User): string => {
  return \`Hello, \${user.name}!\`;
};
\`\`\`

## Blockquote

> "The best way to predict the future is to invent it."
> — Alan Kay

## Task List

- [x] Implement markdown rendering
- [x] Add syntax highlighting
- [x] Support GFM features
- [ ] Add mermaid diagrams
- [x] Implement math equations

---

*Thank you for reading!*
`),
  },
};

export const Footnotes: Story = {
  args: {
    content: textContent(`# Footnotes example

First sentence with single footnote.[^1]

[^1]: http://example.com/example1

Second sentence with multiple footnotes.[^2][^3]

[^2]: http://example.com/example2
[^3]: http://example.com/example3

Another sentence without footnotes.

Second sentence with text-named footnote.[^footnote]

[^footnote]: http://example.com/example-footnote

Another sentence without footnotes.
`),
  },
};

const withCitationChips: Decorator = (Story) => (
  <StaticFeatureConfigProvider
    config={{ citations: { style: "inline_chips" } }}
  >
    <Story />
  </StaticFeatureConfigProvider>
);

export const InlineCitationChips: Story = {
  decorators: [withCitationChips],
  args: {
    content: textContent(
      [
        "Yes. Trips longer than four hours each way[^1] may be booked in first class, and the ticket goes on the company card.[^5]",
        "",
        "Many companies draw the line at a similar trip length, and some tie it to whether you work during the trip instead.[^2][^3][^4]",
        "",
        "- Seat reservations count as part of the fare.[^5][^6]",
        "- Submit the report within 30 days of your return.[^7][^8][^9][^2][^3][^4]",
        "",
        "| Trip | Class |",
        "| --- | --- |",
        "| Over four hours[^1] | First |",
        "| Up to four hours | Second[^5] |",
        "",
        "[^1]: [Travel policy](erato-file://file_policy#page=4)",
        "[^2]: [When first class on the train pays off](https://travel-weekly.example/first-class)",
        "[^3]: [Rail class rules in travel policies](https://hr-journal.example/rail)",
        "[^4]: [Working on the train](https://www.worklaw.example/working-time)",
        "[^5]: [Expense guide](erato-file://file_expenses)",
        "[^6]: [Are rail discount cards tax-free?](https://tax-guide.example/rail-cards)",
        "[^7]: https://expense-deadlines.example/deadlines",
        "[^8]: [Reisekostenabrechnung_Richtlinie_2026_final_freigegeben_v3.pdf](erato-file://file_long)",
        "[^9]: [Every rule in one place: a very long page title about business travel, classes, seat reservations and deadlines](https://long-titles.example/travel)",
      ].join("\n"),
    ),
    filesById: {
      file_policy: {
        id: "file_policy",
        filename: "Travel policy 2026.pdf",
        download_url: "https://files.example.com/travel-policy.pdf",
        preview_url: "https://files.example.com/preview/travel-policy.pdf",
        file_contents_unavailable_missing_permissions: false,
        is_sharepoint_file: false,
        file_capability: FileTypeUtil.createMockFileCapability(
          "Travel policy 2026.pdf",
        ),
      },
      file_expenses: {
        id: "file_expenses",
        filename: "Expense guide.docx",
        download_url: "https://files.example.com/expense-guide.docx",
        preview_url: "https://files.example.com/preview/expense-guide.docx",
        file_contents_unavailable_missing_permissions: false,
        is_sharepoint_file: false,
        file_capability:
          FileTypeUtil.createMockFileCapability("Expense guide.docx"),
      },
    },
  },
  parameters: {
    docs: {
      description: {
        story:
          '`frontend.citation_style = "inline_chips"`: sources show as chips where the answer cites them. Hover or tap a chip for its sources.',
      },
    },
  },
};

export const ResolvedFileLinksInMarkdown: Story = {
  args: {
    content: textContent(
      [
        "Here are the documents you asked for:",
        "",
        "- [Quarterly Report](erato-file://file_123?page=4)",
        "- [Design Spec](erato-file://file_abc#page=2)",
        "",
        "These should resolve to the file download URLs with the page anchors.",
        "",
        "Raw autolink example:",
        "erato-file://file_123?page=7",
      ].join("\n"),
    ),
    filesById: {
      file_123: {
        id: "file_123",
        filename: "quarterly-report.pdf",
        download_url:
          "https://files.example.com/downloads/quarterly-report.pdf",
        file_contents_unavailable_missing_permissions: false,
        is_sharepoint_file: false,
        file_capability: FileTypeUtil.createMockFileCapability(
          "quarterly-report.pdf",
        ),
      },
      file_abc: {
        id: "file_abc",
        filename: "design-spec.pdf",
        download_url: "https://files.example.com/downloads/design-spec.pdf",
        file_contents_unavailable_missing_permissions: false,
        is_sharepoint_file: false,
        file_capability:
          FileTypeUtil.createMockFileCapability("design-spec.pdf"),
      },
    },
  },
  parameters: {
    docs: {
      description: {
        story:
          "Demonstrates how `erato-file://` markdown links are resolved using the file download map.",
      },
    },
  },
};

export const ResolvedImageFileInMarkdown: Story = {
  args: {
    content: textContent("![A generated image](erato-file://file_image)"),
    filesById: {
      file_image: {
        id: "file_image",
        filename: "generated-image.png",
        download_url: "https://files.example.com/downloads/generated-image.png",
        file_contents_unavailable_missing_permissions: false,
        is_sharepoint_file: false,
        preview_url: "https://files.example.com/preview/generated-image.png",
        file_capability: FileTypeUtil.createMockFileCapability(
          "generated-image.png",
        ),
      },
    },
  },
  parameters: {
    docs: {
      description: {
        story:
          "Demonstrates markdown image syntax with an `erato-file://` URL.",
      },
    },
  },
};
