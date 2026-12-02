import Markdown from "react-markdown";

const elements = [
  "p",
  "br",
  "strong",
  "em",
  "ul",
  "ol",
  "li",
  "blockquote",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "code",
  "pre",
  "a",
  "hr",
];

/** Restricted CommonMark for administrator-authored notices. */
export function NoticeMarkdown({ children }: { children: string }) {
  return (
    <Markdown
      skipHtml
      allowedElements={elements}
      urlTransform={(url) => (/^https?:\/\//i.test(url) ? url : "")}
      components={{
        a: ({ href, children }) =>
          href ? (
            <a href={href} target="_blank" rel="noopener noreferrer">
              {children}
            </a>
          ) : (
            <>{children}</>
          ),
      }}
    >
      {children}
    </Markdown>
  );
}
