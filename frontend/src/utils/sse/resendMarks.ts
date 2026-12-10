import { FrontendRequestError } from "@/utils/errorReport";

/** Counts the resends of a request (1, 2, …); the first send has none. */
export const RESEND_HEADER = "X-Erato-Resend";

/**
 * A gateway's error page in place of the server's answer: the request may
 * never have reached the server, so it counts as no answer. Our server's own
 * 503 (plain text or JSON) is an answer.
 */
export const isGatewayAnswer = (error: unknown): boolean => {
  const response = error instanceof FrontendRequestError && error.response;
  if (!response) return false;
  const { status, body = "", headers } = response;
  const isPage =
    body.trim().startsWith("<") ||
    (headers?.["content-type"] ?? "").includes("html");
  return status === 502 || status === 504 || (status === 503 && isPage);
};
