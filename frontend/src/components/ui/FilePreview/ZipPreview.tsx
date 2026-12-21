import { t } from "@lingui/core/macro";
import { useEffect, useRef, useState } from "react";

import { fetchWithAuthRecovery } from "@/auth/authRecovery";
import { Alert } from "@/components/ui/Feedback/Alert";
import { formatFileSize } from "@/components/ui/FileUpload/FilePreviewBase";
import { FilePreviewLoading } from "@/components/ui/FileUpload/FilePreviewLoading";
import {
  ChevronRightIcon,
  FileTextIcon,
  FolderIcon,
  LockIcon,
} from "@/components/ui/icons";

import {
  EncryptedDirectory,
  readZipPreview,
  ZipTooLarge,
} from "./readZipDirectory";

import type { ZipFolder } from "./readZipDirectory";

type Listing = Awaited<ReturnType<typeof readZipPreview>>;

export function ZipPreview({ url }: { url: string }) {
  const [result, setResult] = useState<
    Listing | "large" | "encrypted" | "error"
  >();
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    void fetchWithAuthRecovery(() => fetch(url, { signal }), "file-preview")
      .then(readZipPreview)
      .then((data) => {
        if (!signal.aborted) setResult(data);
      })
      .catch((error: unknown) => {
        if (!signal.aborted)
          setResult(
            error instanceof ZipTooLarge
              ? "large"
              : error instanceof EncryptedDirectory
                ? "encrypted"
                : "error",
          );
      });
    return () => controller.abort();
  }, [url]);
  if (!result) return <FilePreviewLoading />;
  if (typeof result === "string")
    return (
      <Alert type="warning">
        {result === "large"
          ? t`This archive exceeds the 25 MiB preview limit. Download the ZIP to view its contents.`
          : result === "encrypted"
            ? t`The archive directory is encrypted. Download the ZIP to view its contents.`
            : t`Unable to read the archive directory. It may be damaged, encrypted or unsupported.`}
      </Alert>
    );
  return <ZipBrowser listing={result} />;
}

function ZipBrowser({ listing }: { listing: Listing }) {
  const { root, shown, total, partial } = listing;
  const [path, setPath] = useState<{ name: string; folder: ZipFolder }[]>([]);
  const current = path.at(-1)?.folder ?? root;
  const nav = useRef<HTMLElement>(null);
  const folders = Array.from(current.folders).sort(([a], [b]) =>
    a.localeCompare(b),
  );
  const files = [...current.files].sort((a, b) => a.name.localeCompare(b.name));
  const crumbs = [{ name: t`Root`, folder: root }, ...path];
  function navigate(next: typeof path) {
    setPath(next);
    nav.current?.focus();
  }
  if (!partial && !root.files.length && !root.folders.size)
    return <Alert type="info">{t`This ZIP archive is empty.`}</Alert>;
  return (
    <div className="flex flex-col gap-3 text-sm text-theme-fg-primary">
      {partial && (
        <Alert type="info">{t`Partial listing. Some entries exceed the preview limits for directory size, entry count or folder depth.`}</Alert>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <nav
          ref={nav}
          tabIndex={-1}
          aria-label={t`Archive path`}
          className="flex min-w-0 flex-wrap items-center gap-1"
        >
          {crumbs.map(({ name }, index) => (
            <span key={index} className="flex min-w-0 items-center gap-1">
              {index > 0 && (
                <ChevronRightIcon
                  aria-hidden
                  className="size-4 shrink-0 text-theme-fg-secondary"
                />
              )}
              {index === path.length ? (
                <bdi
                  aria-current="page"
                  className="whitespace-pre-wrap font-semibold [overflow-wrap:anywhere]"
                >
                  {name || "/"}
                </bdi>
              ) : (
                <button
                  type="button"
                  className="whitespace-pre-wrap rounded px-1 underline underline-offset-4 [overflow-wrap:anywhere]"
                  onClick={() => navigate(path.slice(0, index))}
                >
                  <bdi>{name || "/"}</bdi>
                </button>
              )}
            </span>
          ))}
        </nav>
        <span className="text-theme-fg-secondary">
          {total === undefined
            ? t`Files shown: ${shown}`
            : shown === total
              ? t`Files in archive: ${total}`
              : t`Showing ${shown} of ${total} files`}
        </span>
      </div>
      <div className="overflow-hidden rounded-lg border border-theme-border">
        <div className="flex justify-between gap-3 bg-theme-bg-secondary px-3 py-2 text-xs font-medium text-theme-fg-secondary">
          <span>{t`Name`}</span>
          <span>{t`Uncompressed size`}</span>
        </div>
        <ul
          key={path.length}
          className="max-h-[50vh] divide-y divide-theme-border overflow-y-auto"
          aria-live="polite"
        >
          {folders.map(([name, folder]) => (
            <li key={name}>
              <button
                type="button"
                onClick={() => navigate([...path, { name, folder }])}
                className="flex w-full items-center gap-3 px-3 py-2.5 text-left font-medium hover:bg-theme-bg-secondary focus-visible:outline-offset-[-2px]"
              >
                <FolderIcon aria-hidden className="size-5 shrink-0" />
                <bdi className="whitespace-pre-wrap [overflow-wrap:anywhere]">
                  {name || "/"}
                </bdi>
                <ChevronRightIcon
                  aria-hidden
                  className="ml-auto size-4 shrink-0 text-theme-fg-secondary"
                />
              </button>
            </li>
          ))}
          {files.map(({ name, size, encrypted }, index) => (
            <li key={index} className="flex items-center gap-3 px-3 py-2.5">
              <FileTextIcon
                aria-hidden
                className="size-5 shrink-0 text-theme-fg-secondary"
              />
              <bdi className="whitespace-pre-wrap [overflow-wrap:anywhere]">
                {name || "/"}
              </bdi>
              {encrypted && (
                <span role="img" aria-label={t`Encrypted file`}>
                  <LockIcon aria-hidden className="size-4 shrink-0" />
                </span>
              )}
              <span className="ml-auto shrink-0 tabular-nums text-theme-fg-secondary">
                {size === undefined ? "—" : formatFileSize(size)}
              </span>
            </li>
          ))}
        </ul>
        {!folders.length && !files.length && (
          <div className="p-5 text-center text-theme-fg-secondary">
            {partial
              ? t`No entries shown in this folder.`
              : t`This folder is empty.`}
          </div>
        )}
      </div>
    </div>
  );
}
