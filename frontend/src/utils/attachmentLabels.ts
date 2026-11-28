import { t } from "@lingui/core/macro";

/** What an attachment's (x) is called, in the composer and in its app bar. */
export const removeAttachmentLabel = (filename: string): string =>
  `${t({ id: "common.remove", message: "Remove" })} ${filename}`;
