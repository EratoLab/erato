export interface ParsedAttachment {
  filename: string;
  mimeType: string;
  size: number;
  blobUrl: string;
}

export interface ParsedEmail {
  subject: string | null;
  from: string | null;
  to: string | null;
  cc: string | null;
  date: string | null;
  html: string;
  text: string;
  attachments: (ParsedAttachment | { filename: string })[];
  bodyUnavailable?: boolean;
  cidToBlobUrl: Map<string, string>;
}

export function formatMailbox(m: {
  name?: string;
  address?: string;
}): string | null {
  const name = m.name?.trim();
  const address = m.address?.trim();
  if (name && address) return `${name} <${address}>`;
  if (address) return address;
  if (name) return name;
  return null;
}
